import asyncio
import logging
from typing import Any

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, delete, func, select

from app import crud
from app.api.deps import CurrentUser, SessionDep, get_current_active_superuser
from app.api.routes.auth import clear_auth_cookies, set_auth_cookies
from app.core.config import settings
from app.core.database import engine
from app.core.exceptions import AppError, ExternalServiceError
from app.core.rate_limit import limiter
from app.core.security import get_password_hash, verify_password
from app.models.backup import DriveConnectionStatus
from app.models.document import Document
from app.models.user import (
    EmailChangeConfirmed,
    LlmProvider,
    Message,
    PasswordUpdated,
    Token,
    UpdatePassword,
    User,
    UserCreate,
    UserMe,
    UserPublic,
    UserRegister,
    UserSettings,
    UsersPublic,
    UserUpdate,
    UserUpdateMe,
    normalize_email,
)
from app.schemas.error import ErrorCode, StandardErrorResponse
from app.schemas.settings import OllamaModelOption, UserAISettingsResponse, UserAISettingsUpdate
from app.schemas.verification import (
    DeleteAccountRequest,
    EmailChangeConfirmRequest,
    EmailChangeRequest,
    PasswordResetConfirm,
    PasswordResetRequest,
    ResendVerificationRequest,
    ResendVerificationResponse,
    VerificationChallenge,
    VerifyEmailRequest,
)
from app.services import auth_service
from app.services.document_service import remove_uploaded_files
from app.services.email_service import (
    EmailDeliveryError,
    send_email_change_code,
    send_password_reset_code,
    send_security_notice,
    send_verification_email,
)
from app.services.email_verification_service import (
    PASSWORD_RESET_PURPOSE,
    InvalidVerificationCodeError,
    IssuedVerificationCode,
    VerificationCodeExpiredError,
    VerificationRateLimitError,
    check_verification_code,
    issue_verification_code,
    mask_email,
    verify_email_code,
)
from app.services.google_drive_oauth import GoogleDriveOAuthService

router = APIRouter(prefix="/users", tags=["users"])
logger = logging.getLogger(__name__)


@router.get(
    path="/",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=UsersPublic,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {
            "model": StandardErrorResponse,
            "description": "Admin privileges required",
        },
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_users(session: SessionDep, skip: int = 0, limit: int = 100) -> Any:
    """
    Retrieve Users
    """
    count_statement = select(func.count()).select_from(User)
    count = session.exec(count_statement).one()

    statement = select(User).order_by(col(User.created_at).desc()).offset(skip).limit(limit)
    users = session.exec(statement).all()

    return UsersPublic(
        data=[UserPublic.model_validate(user) for user in users],
        count=count,
    )


@router.post(
    path="/",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=UserPublic,
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "User with this email already exists",
        },
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {
            "model": StandardErrorResponse,
            "description": "Admin privileges required",
        },
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def create_user(*, session: SessionDep, user_in: UserCreate) -> Any:
    """
    Create new user
    """
    user = crud.get_user_by_email(session=session, email=user_in.email)
    if user:
        raise HTTPException(
            status_code=400,
            detail="The user with this email already exists in the system.",
        )

    user = crud.create_user(session=session, user_create=user_in)

    return user


@router.patch(
    path="/me",
    response_model=UserMe,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        409: {"model": StandardErrorResponse, "description": "Email already in use"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def update_user_me(*, session: SessionDep, user_in: UserUpdateMe, current_user: CurrentUser) -> Any:
    """
    Update own user
    """
    if user_in.email is not None and user_in.email != current_user.email:
        raise AppError(
            message="Use the email change endpoint to verify a new email address.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    user_data = user_in.model_dump(exclude_unset=True)
    current_user.sqlmodel_update(user_data)
    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    return current_user


@router.patch(
    path="/me/password",
    response_model=PasswordUpdated,
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "Invalid current password",
        },
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def update_password_me(
    *,
    request: Request,
    response: Response,
    session: SessionDep,
    body: UpdatePassword,
    current_user: CurrentUser,
) -> Any:
    """
    Update current user password.

    Every other session is signed out; this one continues with a fresh token pair.
    """
    verified, _ = verify_password(body.current_password, current_user.hashed_password)
    if not verified:
        raise HTTPException(status_code=400, detail="Incorrect Password")
    if body.current_password == body.new_password:
        raise HTTPException(
            status_code=400,
            detail="New password cannot be same as old password",
        )
    current_user.hashed_password = get_password_hash(body.new_password)
    auth_service.end_all_sessions(session=session, user=current_user)
    access_token = _start_fresh_session(
        request=request, response=response, session=session, user=current_user
    )
    return PasswordUpdated(message="Password updated successfully", access_token=access_token)


def _start_fresh_session(
    *, request: Request, response: Response, session: SessionDep, user: User
) -> str | None:
    """
    Issue a new token pair for the caller after end_all_sessions. Returns the access
    token for a bearer client, which can't read it from the cookies; the refresh
    token stays cookie-only, as at login.
    """
    token_pair = auth_service.create_token_pair(session=session, user=user)
    set_auth_cookies(
        response,
        token_pair.access_token,
        token_pair.refresh_token,
        csrf_token=request.cookies.get(settings.CSRF_COOKIE_NAME),
    )
    return None if request.state.auth_via_cookie else token_pair.access_token


@router.get(
    path="/me",
    response_model=UserMe,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_user_me(current_user: CurrentUser) -> Any:
    """
    Get current user.
    """
    return current_user


def _model_base(name: str) -> str:
    return name.split(":", maxsplit=1)[0].strip().casefold()


def _parse_chat_models(payload: dict[str, Any], embedding_model: str) -> list[OllamaModelOption]:
    embedding_base = _model_base(embedding_model)
    models: list[OllamaModelOption] = []
    for item in payload.get("models", []):
        if not isinstance(item, dict):
            continue
        name = str(item.get("name", "")).strip()
        if not name or _model_base(name) == embedding_base:
            continue
        models.append(
            OllamaModelOption(
                name=name,
                size=int(item.get("size") or 0),
                modified_at=item.get("modified_at"),
            )
        )
    return sorted(models, key=lambda model: model.name.casefold())


async def _fetch_chat_models(
    embedding_model: str,
) -> tuple[bool, list[OllamaModelOption]]:
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            response = await client.get(f"{settings.OLLAMA_BASE_URL.rstrip('/')}/api/tags")
            response.raise_for_status()
            return True, _parse_chat_models(response.json(), embedding_model)
    except (httpx.HTTPError, ValueError, TypeError):
        return False, []


def _resolve_user_ai_settings(session: SessionDep, user_id: int) -> UserSettings:
    preferences = session.get(UserSettings, user_id)
    if preferences is not None:
        return preferences
    return UserSettings(user_id=user_id)


def _current_user_id(current_user: User) -> int:
    if current_user.id is None:
        raise HTTPException(status_code=401, detail="Invalid authenticated user")
    return current_user.id


@router.get(
    path="/me/ai-settings",
    response_model=UserAISettingsResponse,
    responses={401: {"model": StandardErrorResponse, "description": "Authentication required"}},
)
async def read_user_ai_settings(
    session: SessionDep, current_user: CurrentUser
) -> UserAISettingsResponse:
    preferences = _resolve_user_ai_settings(session, _current_user_id(current_user))
    ollama_available, models = await _fetch_chat_models(preferences.embedding_model)
    return UserAISettingsResponse(
        llm_model=preferences.llm_model,
        embedding_model=preferences.embedding_model,
        ollama_available=ollama_available,
        available_models=models,
        rag_diagnostics_enabled=preferences.rag_diagnostics_enabled,
    )


@router.patch(
    path="/me/ai-settings",
    response_model=UserAISettingsResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Model is not installed"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        503: {"model": StandardErrorResponse, "description": "Ollama unavailable"},
    },
)
async def update_user_ai_settings(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    body: UserAISettingsUpdate,
) -> UserAISettingsResponse:
    preferences = _resolve_user_ai_settings(session, _current_user_id(current_user))
    ollama_available, models = await _fetch_chat_models(preferences.embedding_model)
    installed_names = {model.name for model in models}
    if body.llm_model is not None and not ollama_available:
        raise HTTPException(status_code=503, detail="Ollama is unavailable")
    if body.llm_model is not None and body.llm_model not in installed_names:
        raise HTTPException(status_code=400, detail="Selected model is not installed")

    if body.llm_model is not None:
        preferences.llm_provider = LlmProvider.ollama
        preferences.llm_model = body.llm_model
    if body.rag_diagnostics_enabled is not None:
        preferences.rag_diagnostics_enabled = body.rag_diagnostics_enabled
    session.add(preferences)
    session.commit()
    session.refresh(preferences)

    return UserAISettingsResponse(
        llm_model=preferences.llm_model,
        embedding_model=preferences.embedding_model,
        ollama_available=ollama_available,
        available_models=models,
        rag_diagnostics_enabled=preferences.rag_diagnostics_enabled,
    )


@router.delete(
    path="/me",
    response_model=Message,
    responses={
        400: {"model": StandardErrorResponse, "description": "Incorrect password"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {
            "model": StandardErrorResponse,
            "description": "Superuser cannot delete self",
        },
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
async def delete_user_me(
    response: Response,
    session: SessionDep,
    current_user: CurrentUser,
    body: DeleteAccountRequest,
) -> Any:
    """
    Delete the current user after re-checking their password.

    The Google Drive authorization is revoked and uploaded files are removed from
    disk; backups already in the user's own Drive are left for them to manage.
    """
    password_valid, _ = verify_password(body.password, current_user.hashed_password)
    if not password_valid:
        raise AppError(
            message="Current password is incorrect.",
            error_code=ErrorCode.AUTHENTICATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    if current_user.is_superuser:
        raise HTTPException(
            status_code=403,
            detail="Superuser is not allowed to delete themself",
        )

    await _delete_account(session=session, user=current_user)
    clear_auth_cookies(response)
    return Message(message="User Deleted Successfully")


async def _delete_account(*, session: SessionDep, user: User) -> None:
    """
    Remove an account and everything it owns.

    ON DELETE rules remove the user's notes, documents, chats, tokens and backup
    records. The Google Drive authorization is revoked first; uploaded files are
    removed only after the rows are gone, so a failed delete never loses data.
    """
    if user.id is None:
        raise AppError(message="Invalid user")
    connection = user.google_drive_connection
    if connection is not None and connection.status != DriveConnectionStatus.disconnected:
        await GoogleDriveOAuthService(session=session).disconnect(connection)
    # Blocking DB and file work stays off the event loop
    await asyncio.to_thread(_purge_account_data, user.id)


def _purge_account_data(user_id: int) -> None:
    with Session(engine) as session:
        file_paths = list(
            session.exec(select(Document.file_path).where(Document.user_id == user_id)).all()
        )
        session.exec(delete(User).where(col(User.id) == user_id))
        session.commit()
    remove_uploaded_files(file_paths)


@router.post(
    path="/signup",
    response_model=VerificationChallenge,
    status_code=status.HTTP_201_CREATED,
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "User with this email already exists",
        },
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
@limiter.limit(settings.SIGNUP_RATE_LIMIT)  # type: ignore[misc]
def register_user(
    request: Request, session: SessionDep, user_in: UserRegister
) -> VerificationChallenge:
    """
    Register a new user
    """
    user = crud.get_user_by_email(session=session, email=user_in.email)
    if user:
        raise AppError(
            message="The user with this email already exists",
            error_code=ErrorCode.CONFLICT,
            status_code=status.HTTP_409_CONFLICT,
        )
    user_create = UserCreate.model_validate(user_in)
    user = crud.create_user(
        session=session,
        user_create=user_create,
        is_verified=False,
    )
    issued = issue_verification_code(session=session, user=user)
    try:
        send_verification_email(
            recipient=user.email,
            code=issued.code,
            recipient_name=user.full_name,
        )
    except EmailDeliveryError as exc:
        raise ExternalServiceError(
            "Your account was created, but the verification email could not be sent. "
            "Please retry from the verification page."
        ) from exc
    return VerificationChallenge(
        masked_email=mask_email(user.email),
        expires_at=issued.expires_at,
        resend_available_at=issued.resend_available_at,
    )


@router.post(path="/verify-email", response_model=Token)
@limiter.limit("10/minute")  # type: ignore[misc]
def verify_email(
    request: Request,
    response: Response,
    session: SessionDep,
    body: VerifyEmailRequest,
) -> Token:
    user = crud.get_user_by_email(session=session, email=str(body.email))
    if user is None or user.is_verified:
        raise AppError(
            message="Invalid or expired verification code.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    try:
        verify_email_code(session=session, user=user, code=body.code)
    except VerificationCodeExpiredError as exc:
        raise AppError(
            message="Verification code has expired.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_410_GONE,
        ) from exc
    except InvalidVerificationCodeError as exc:
        raise AppError(
            message="Invalid or expired verification code.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    token_pair = auth_service.create_token_pair(session=session, user=user)
    set_auth_cookies(response, token_pair.access_token, token_pair.refresh_token)
    return Token(access_token=token_pair.access_token, token_type=token_pair.token_type)


@router.post(
    path="/resend-verification",
    response_model=ResendVerificationResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
@limiter.limit("5/minute")  # type: ignore[misc]
def resend_verification(
    request: Request,
    session: SessionDep,
    body: ResendVerificationRequest,
) -> ResendVerificationResponse:
    user = crud.get_user_by_email(session=session, email=str(body.email))
    if user is None or user.is_verified:
        return ResendVerificationResponse()
    try:
        issued = issue_verification_code(session=session, user=user)
        send_verification_email(
            recipient=user.email,
            code=issued.code,
            recipient_name=user.full_name,
        )
    except VerificationRateLimitError:
        pass
    except EmailDeliveryError:
        logger.warning("Verification email delivery failed for user %s", user.id)
    return ResendVerificationResponse()


PASSWORD_RESET_SENT = "If an account exists for that email, a reset code is on its way."


def _send_password_reset_code(*, recipient: str, code: str, recipient_name: str | None) -> None:
    try:
        send_password_reset_code(recipient=recipient, code=code, recipient_name=recipient_name)
    except EmailDeliveryError:
        logger.warning("Password reset email could not be delivered")


@router.post(
    path="/password-reset/request",
    response_model=Message,
    status_code=status.HTTP_202_ACCEPTED,
)
@limiter.limit("5/minute")  # type: ignore[misc]
def request_password_reset(
    request: Request,
    session: SessionDep,
    body: PasswordResetRequest,
    background_tasks: BackgroundTasks,
) -> Message:
    """
    Email a reset code. The answer is the same whether or not the account exists, and
    the email is sent after responding, so the timing doesn't tell either. Per email,
    the code's resend cooldown and hourly cap apply.
    """
    user = crud.get_user_by_email(session=session, email=str(body.email))
    if user is not None and user.is_active:
        try:
            issued = issue_verification_code(
                session=session, user=user, address=PASSWORD_RESET_PURPOSE
            )
        except VerificationRateLimitError:
            pass
        else:
            background_tasks.add_task(
                _send_password_reset_code,
                recipient=user.email,
                code=issued.code,
                recipient_name=user.full_name,
            )
    return Message(message=PASSWORD_RESET_SENT)


@router.post(
    path="/password-reset/confirm",
    response_model=Message,
    responses={
        400: {"model": StandardErrorResponse, "description": "Invalid reset code"},
        410: {"model": StandardErrorResponse, "description": "Reset code expired"},
    },
)
@limiter.limit("10/minute")  # type: ignore[misc]
def confirm_password_reset(
    request: Request,
    session: SessionDep,
    body: PasswordResetConfirm,
    background_tasks: BackgroundTasks,
) -> Message:
    """Set a new password with an emailed code, and sign out every session."""
    invalid = AppError(
        message="Invalid or expired reset code.",
        error_code=ErrorCode.VALIDATION_ERROR,
        status_code=status.HTTP_400_BAD_REQUEST,
    )
    user = crud.get_user_by_email(session=session, email=str(body.email))
    if user is None or not user.is_active:
        raise invalid
    try:
        check_verification_code(
            session=session, user=user, code=body.code, address=PASSWORD_RESET_PURPOSE
        )
    except VerificationCodeExpiredError as exc:
        raise AppError(
            message="Reset code has expired.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_410_GONE,
        ) from exc
    except InvalidVerificationCodeError as exc:
        raise invalid from exc

    user.hashed_password = get_password_hash(body.new_password)
    # The code reached this inbox, which is what signup verification proves too
    user.is_verified = True
    auth_service.end_all_sessions(session=session, user=user)
    session.commit()
    background_tasks.add_task(
        _notify,
        recipient=user.email,
        subject=f"Your {settings.PROJECT_NAME} password was reset",
        body="Your password was just reset, and every device was signed out.",
        recipient_name=user.full_name,
    )
    return Message(message="Password reset. Sign in with your new password.")


@router.post(
    path="/me/email-change",
    response_model=VerificationChallenge,
    status_code=status.HTTP_202_ACCEPTED,
)
def change_email(
    session: SessionDep,
    current_user: CurrentUser,
    body: EmailChangeRequest,
) -> VerificationChallenge:
    """
    Start an email change: a code goes to the new address, and the current
    address stays in use until the code is confirmed.
    """
    password_valid, _ = verify_password(body.password, current_user.hashed_password)
    if not password_valid:
        raise AppError(
            message="Current password is incorrect.",
            error_code=ErrorCode.AUTHENTICATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    new_email = normalize_email(str(body.new_email))
    if new_email == current_user.email:
        raise AppError(
            message="The new email address is the same as the current one.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    _ensure_email_available(session=session, email=new_email, user=current_user)

    current_user.pending_email = new_email
    session.add(current_user)
    issued = _issue_code(session=session, user=current_user, address=new_email)
    try:
        send_email_change_code(
            recipient=new_email, code=issued.code, recipient_name=current_user.full_name
        )
    except EmailDeliveryError as exc:
        # No code arrived, so there is nothing to confirm
        current_user.pending_email = None
        session.add(current_user)
        session.commit()
        raise ExternalServiceError("Verification email could not be delivered.") from exc
    return VerificationChallenge(
        masked_email=mask_email(new_email),
        expires_at=issued.expires_at,
        resend_available_at=issued.resend_available_at,
    )


@router.post(
    path="/me/email-change/confirm",
    response_model=EmailChangeConfirmed,
    responses={
        400: {"model": StandardErrorResponse, "description": "Invalid code"},
        409: {"model": StandardErrorResponse, "description": "Email already in use"},
        410: {"model": StandardErrorResponse, "description": "Code expired"},
    },
)
def confirm_email_change(
    request: Request,
    response: Response,
    session: SessionDep,
    current_user: CurrentUser,
    body: EmailChangeConfirmRequest,
) -> Any:
    """
    Switch to the pending address once its code is confirmed. Other sessions are
    signed out and the previous address is told about the change.
    """
    new_email = _require_pending_email(current_user)
    _check_code(session=session, user=current_user, code=body.code, address=new_email)
    _ensure_email_available(session=session, email=new_email, user=current_user)

    previous_email = current_user.email
    current_user.email = new_email
    current_user.pending_email = None
    try:
        auth_service.end_all_sessions(session=session, user=current_user)
    except IntegrityError as exc:
        # Another account claimed the address between the check and the commit
        session.rollback()
        raise _email_taken_error() from exc
    access_token = _start_fresh_session(
        request=request, response=response, session=session, user=current_user
    )
    _notify(
        recipient=previous_email,
        subject=f"Your {settings.PROJECT_NAME} email address was changed",
        body=f"The email address on your account was changed to {mask_email(new_email)}.",
        recipient_name=current_user.full_name,
    )
    session.refresh(current_user)
    return EmailChangeConfirmed.model_validate(current_user, update={"access_token": access_token})


@router.post(
    path="/me/email-change/resend",
    response_model=VerificationChallenge,
    responses={
        400: {"model": StandardErrorResponse, "description": "No email change pending"},
        429: {"model": StandardErrorResponse, "description": "Too many codes requested"},
    },
)
def resend_email_change_code(session: SessionDep, current_user: CurrentUser) -> Any:
    """Send a fresh code to the pending address; the previous code stops working."""
    new_email = _require_pending_email(current_user)
    issued = _issue_code(session=session, user=current_user, address=new_email)
    try:
        send_email_change_code(
            recipient=new_email, code=issued.code, recipient_name=current_user.full_name
        )
    except EmailDeliveryError as exc:
        raise ExternalServiceError("Verification email could not be delivered.") from exc
    return VerificationChallenge(
        masked_email=mask_email(new_email),
        expires_at=issued.expires_at,
        resend_available_at=issued.resend_available_at,
    )


@router.delete(path="/me/email-change", response_model=UserMe)
def cancel_email_change(session: SessionDep, current_user: CurrentUser) -> Any:
    """Drop an unconfirmed email change; the current address is unaffected."""
    current_user.pending_email = None
    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    return current_user


def _require_pending_email(user: User) -> str:
    if user.pending_email is None:
        raise AppError(
            message="There is no email change in progress.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    return user.pending_email


def _email_taken_error() -> AppError:
    return AppError(
        message="An account already uses this email address.",
        error_code=ErrorCode.CONFLICT,
        status_code=status.HTTP_409_CONFLICT,
    )


def _ensure_email_available(*, session: SessionDep, email: str, user: User) -> None:
    existing = crud.get_user_by_email(session=session, email=email)
    if existing is not None and existing.id != user.id:
        raise _email_taken_error()


def _issue_code(*, session: SessionDep, user: User, address: str) -> IssuedVerificationCode:
    try:
        return issue_verification_code(session=session, user=user, address=address)
    except VerificationRateLimitError as exc:
        raise AppError(
            message="Too many codes requested. Try again later.",
            error_code=ErrorCode.RATE_LIMITED,
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        ) from exc


def _check_code(*, session: SessionDep, user: User, code: str, address: str) -> None:
    """Validate an email-change code, mapping failures to the same responses as signup."""
    try:
        check_verification_code(session=session, user=user, code=code, address=address)
    except VerificationCodeExpiredError as exc:
        raise AppError(
            message="Verification code has expired.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_410_GONE,
        ) from exc
    except InvalidVerificationCodeError as exc:
        raise AppError(
            message="Invalid or expired verification code.",
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc


def _notify(*, recipient: str, subject: str, body: str, recipient_name: str | None) -> None:
    """Security notices are best effort; a delivery failure must not undo the change."""
    try:
        send_security_notice(
            recipient=recipient, subject=subject, body=body, recipient_name=recipient_name
        )
    except EmailDeliveryError:
        logger.warning("Security notice could not be delivered")


@router.get(
    path="/{user_id}",
    response_model=UserPublic,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Insufficient privileges"},
        404: {"model": StandardErrorResponse, "description": "User not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_user_by_id(user_id: int, session: SessionDep, current_user: CurrentUser) -> Any:
    """
    Get a specific user by id
    """
    user = session.get(User, user_id)
    if user == current_user:
        return user
    if not current_user.is_superuser:
        raise HTTPException(
            status_code=403,
            detail="The user doesn't have enough priviledges",
        )
    if user is None:
        raise HTTPException(
            status_code=404,
            detail="User not found",
        )
    return user


@router.patch(
    path="/{user_id}",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=UserPublic,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {
            "model": StandardErrorResponse,
            "description": "Admin privileges required",
        },
        404: {"model": StandardErrorResponse, "description": "User not found"},
        409: {"model": StandardErrorResponse, "description": "Email already in use"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def update_user(*, session: SessionDep, user_id: int, user_in: UserUpdate) -> Any:
    """
    Update a user.
    """
    db_user = session.get(User, user_id)
    if not db_user:
        raise HTTPException(
            status_code=404,
            detail="The user with this id does not exist",
        )
    if user_in.email:
        existing_user = crud.get_user_by_email(session=session, email=user_in.email)
        if existing_user and existing_user.id != user_id:
            raise HTTPException(status_code=409, detail="User with this email already exists")

    db_user = crud.update_user(session=session, db_user=db_user, user_in=user_in)
    return db_user


@router.delete(
    path="/{user_id}",
    dependencies=[Depends(get_current_active_superuser)],
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {
            "model": StandardErrorResponse,
            "description": "Admin privileges or cannot delete self",
        },
        404: {"model": StandardErrorResponse, "description": "User not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
async def delete_user(session: SessionDep, current_user: CurrentUser, user_id: int) -> Message:
    """
    Delete a user and everything they own.
    """
    user = session.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user == current_user:
        raise HTTPException(
            status_code=403, detail="Super users are not allowed to delete themselves"
        )
    await _delete_account(session=session, user=user)
    return Message(message="User deleted successfully")
