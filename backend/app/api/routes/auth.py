from datetime import UTC, datetime
from typing import Annotated, Any

import jwt
import segno
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, Field

from app import crud  # type: ignore[attr-defined]
from app.api.deps import CurrentUser, SessionDep, TokenDep
from app.core import security
from app.core.config import settings
from app.core.csrf import (
    existing_csrf_token,
    generate_csrf_token,
    get_csrf_token,
    set_csrf_cookie,
)
from app.core.exceptions import AppError
from app.core.rate_limit import hit_guessing_alert_limit, hit_login_email_limit, limiter
from app.models.user import Message, Token, User, UserPublic, UserSettings
from app.schemas.error import ErrorCode, ErrorDetail, StandardErrorResponse
from app.services import auth_service, two_factor_service
from app.services.email_service import send_security_notice_quietly

router = APIRouter(tags=["login"])


@router.get(
    path="/csrf-token",
    responses={
        200: {"description": "CSRF token successfully generated"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
async def get_csrf_token_endpoint(request: Request, response: Response) -> dict[str, Any]:
    """
    Get a CSRF token for use in subsequent state-changing requests.

    This endpoint provides a CSRF token that must be included in the X-CSRF-Token
    header for POST, PUT, PATCH, and DELETE requests.

    The token is set in a cookie and must also be sent back in the header for validation.
    """
    return await get_csrf_token(request, response)  # type: ignore[no-any-return]


def set_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: str,
    csrf_token: str | None = None,
) -> None:
    secure = settings.ENVIRONMENT != "local"

    response.set_cookie(
        key=settings.ACCESS_TOKEN_COOKIE_NAME,
        value=access_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )
    response.set_cookie(
        key=settings.REFRESH_TOKEN_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
        path="/",
    )
    # A fresh CSRF token per sign-in. Refresh passes the current one through, so
    # requests already in flight with it don't fail.
    set_csrf_cookie(response, csrf_token or generate_csrf_token())


REFRESH_ALREADY_ROTATED_DETAIL = "Session already refreshed by another request"


def clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key=settings.ACCESS_TOKEN_COOKIE_NAME, path="/")
    response.delete_cookie(key=settings.REFRESH_TOKEN_COOKIE_NAME, path="/")
    response.delete_cookie(key=settings.CSRF_COOKIE_NAME, path="/")


def _refresh_failed(detail: str) -> JSONResponse:
    # The client can't remove httpOnly cookies. Left in place, a revoked session's
    # access cookie keeps the browser looking signed in until it expires.
    failed = JSONResponse(status_code=401, content={"detail": detail})
    clear_auth_cookies(failed)
    return failed


@router.post(
    path="/login/access-token",
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "Invalid credentials or inactive user",
        },
        403: {
            "model": StandardErrorResponse,
            "description": "Email not verified, or a two-factor code is needed (see /login/2fa)",
        },
        429: {"model": StandardErrorResponse, "description": "Too many login attempts"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
@limiter.limit(settings.LOGIN_RATE_LIMIT)  # type: ignore[misc]
def login_access_token(
    request: Request,
    response: Response,
    session: SessionDep,
    background_tasks: BackgroundTasks,
    form_data: Annotated[OAuth2PasswordRequestForm, Depends()],
) -> Token:
    """
    OAuth2 token login, get an access token for future requests.
    Rate limited per client IP and per account.
    """
    if not hit_login_email_limit(form_data.username):
        raise HTTPException(
            status_code=429, detail="Too many login attempts for this account. Try again later."
        )

    user = crud.authenticate(session=session, email=form_data.username, password=form_data.password)
    if not user:
        raise HTTPException(status_code=400, detail="Incorrect Email or Password")
    elif not user.is_active:
        raise HTTPException(status_code=400, detail="Inactive user")
    elif not user.is_verified:
        raise AppError(
            message="Verify your email before signing in.",
            error_code=ErrorCode.EMAIL_NOT_VERIFIED,
            status_code=403,
        )

    if user.totp_enabled:
        if user.id is None:
            raise HTTPException(status_code=400, detail="Incorrect Email or Password")
        challenge = security.create_two_factor_challenge(user.id, user.token_version)
        raise AppError(
            message="Enter the code from your authenticator app.",
            error_code=ErrorCode.TWO_FACTOR_REQUIRED,
            # 403 like an unverified email: clients treat 401 as an expired session
            status_code=403,
            details=[
                ErrorDetail(
                    code="two_factor_challenge",
                    message="Send this with the code to /login/2fa within 5 minutes.",
                    field="challenge",
                    value=challenge,
                )
            ],
        )

    return _sign_in(request, response, session, background_tasks, user)


class TwoFactorLogin(BaseModel):
    challenge: str = Field(max_length=2000)
    # Six digits from the app, or a recovery code like k7d3q-9xm2p
    code: str = Field(min_length=6, max_length=20)


@router.post(
    path="/login/2fa",
    responses={
        400: {"model": StandardErrorResponse, "description": "Wrong code or expired challenge"},
        429: {"model": StandardErrorResponse, "description": "Too many login attempts"},
    },
)
@limiter.limit(settings.LOGIN_RATE_LIMIT)  # type: ignore[misc]
def login_two_factor(
    request: Request,
    response: Response,
    session: SessionDep,
    background_tasks: BackgroundTasks,
    body: TwoFactorLogin,
) -> Token:
    """Finish a sign-in that needs a second factor: the password step's challenge and a code."""
    claims: dict[str, Any] = {}
    user = None
    try:
        claims = security.decode_two_factor_challenge(body.challenge)
        user = session.get(User, int(claims["sub"]))
    except (jwt.InvalidTokenError, ValueError):
        pass
    if (
        user is None
        or claims.get("ver") != user.token_version
        or not user.is_active
        or not user.totp_enabled
    ):
        raise HTTPException(status_code=400, detail="This sign-in expired. Sign in again.")
    # Codes are guessable one at a time, so attempts count against the account too
    if not hit_login_email_limit(user.email):
        # Whoever is here knows the password; the owner must hear about it. Sent inline:
        # a raised error skips background tasks, and only this caller waits for it
        if hit_guessing_alert_limit(user.email):
            send_security_notice_quietly(
                recipient=user.email,
                subject=f"Someone is trying to sign in to your {settings.PROJECT_NAME} account",
                body=(
                    "Someone entered your password correctly but not your two-factor code, "
                    "several times. Change your password now."
                ),
                recipient_name=user.full_name,
            )
        raise HTTPException(
            status_code=429, detail="Too many login attempts for this account. Try again later."
        )
    if not two_factor_service.verify_second_factor(session, user, body.code):
        raise HTTPException(status_code=400, detail="The code is not right.")
    return _sign_in(request, response, session, background_tasks, user)


def _sign_in(
    request: Request,
    response: Response,
    session: SessionDep,
    background_tasks: BackgroundTasks,
    user: User,
) -> Token:
    client = auth_service.client_info(request)
    token_pair = auth_service.create_token_pair(session=session, user=user, client=client)
    set_auth_cookies(
        response,
        access_token=token_pair.access_token,
        refresh_token=token_pair.refresh_token,
    )
    preferences = session.get(UserSettings, user.id)
    if preferences is None or preferences.email_notifications:
        background_tasks.add_task(
            send_security_notice_quietly,
            recipient=user.email,
            subject=f"New sign-in to your {settings.PROJECT_NAME} account",
            body=(
                f"Someone signed in to your account at {datetime.now(UTC):%Y-%m-%d %H:%M} UTC.\n"
                f"Device: {client.user_agent or 'unknown'}\n"
                f"IP address: {client.ip_address or 'unknown'}\n\n"
                "You can see and sign out your sessions in Settings."
            ),
            recipient_name=user.full_name,
        )
    return Token(access_token=token_pair.access_token)


@router.post(
    path="/auth/refresh",
    response_model=Token,
    responses={
        400: {"model": StandardErrorResponse, "description": "Invalid token format"},
        401: {
            "model": StandardErrorResponse,
            "description": "Invalid or expired refresh token",
        },
        409: {
            "model": StandardErrorResponse,
            "description": "Already refreshed by a concurrent request; retry with the current cookies",
        },
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def refresh_access_token(
    request: Request,
    response: Response,
    session: SessionDep,
) -> Any:
    """
    Exchange the refresh-token cookie for a new access + refresh token pair.
    The old refresh token is revoked (rotation). The refresh token is only
    accepted from its httpOnly cookie, never from the request body.

    A refresh that fails ends the session and deletes the auth cookies.
    """
    refresh_token = request.cookies.get(settings.REFRESH_TOKEN_COOKIE_NAME)
    if not refresh_token:
        return _refresh_failed("Missing refresh token")

    # Identity comes only from the refresh token's owner, never the access-token cookie
    try:
        token_pair = auth_service.refresh_access_token_from_refresh(
            session=session,
            refresh_token=refresh_token,
            client=auth_service.client_info(request),
        )
    except auth_service.RefreshAlreadyRotatedError:
        # No new tokens and no cookie changes: the concurrent refresh set them
        raise HTTPException(status_code=409, detail=REFRESH_ALREADY_ROTATED_DETAIL)
    except ValueError:
        return _refresh_failed("Invalid or expired refresh token")

    set_auth_cookies(
        response,
        access_token=token_pair.access_token,
        refresh_token=token_pair.refresh_token,
        csrf_token=existing_csrf_token(request),
    )

    return Token(access_token=token_pair.access_token)


@router.post(
    path="/auth/logout",
    response_model=Message,
    responses={
        400: {"model": StandardErrorResponse, "description": "Invalid token"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def logout(
    response: Response, session: SessionDep, token: TokenDep, current_user: CurrentUser
) -> Message:
    """Blacklist the current access token and revoke all the user's refresh tokens."""
    _blacklist_access_token(session, _access_token_payload(token))
    auth_service.revoke_all_user_tokens(
        session=session, user_id=_authenticated_user_id(current_user)
    )
    clear_auth_cookies(response)

    return Message(message="Successfully logged out")


@router.post(
    path="/login/test-token",
    response_model=UserPublic,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def test_token(current_user: CurrentUser) -> Any:
    return current_user


class RevokeTokenRequest(BaseModel):
    """Request model for explicit token revocation."""

    reason: str | None = None  # Optional reason for audit logging


class TokenInfoResponse(BaseModel):
    """Response model for token information."""

    user_id: int
    jti: str | None
    expires_at: datetime | None
    is_blacklisted: bool | None
    is_expired: bool | None
    issued_at: datetime | None


@router.post(
    path="/auth/revoke-token",
    response_model=Message,
    responses={
        400: {"model": StandardErrorResponse, "description": "Invalid token"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def revoke_current_token(
    request: Request,
    response: Response,
    session: SessionDep,
    token: TokenDep,
    current_user: CurrentUser,
    body: RevokeTokenRequest = RevokeTokenRequest(),
) -> Message:
    """
    Sign out this session only: blacklist its access token and revoke its refresh
    token family, leaving the user's other sessions signed in.
    """
    _blacklist_access_token(session, _access_token_payload(token))

    # The session's refresh token must die too, or it could mint new access tokens
    refresh_token = request.cookies.get(settings.REFRESH_TOKEN_COOKIE_NAME)
    if refresh_token:
        auth_service.revoke_refresh_token_family(
            session=session,
            refresh_token=refresh_token,
            user_id=_authenticated_user_id(current_user),
        )

    clear_auth_cookies(response)

    return Message(message="Token revoked successfully")


@router.post(
    path="/auth/revoke-all",
    response_model=Message,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def revoke_all_user_tokens_endpoint(
    response: Response, session: SessionDep, current_user: CurrentUser
) -> Message:
    """
    Sign out everywhere: every refresh token is revoked and every access token
    issued so far is rejected.
    """
    auth_service.end_all_sessions(session=session, user=current_user)
    clear_auth_cookies(response)

    return Message(message="All tokens revoked successfully")


def _access_token_payload(token: str) -> dict[str, Any]:
    # CurrentUser has validated this token; decoding fails only if it expired since
    try:
        return security.decode_access_token(token)
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=400, detail="Invalid token")


def _blacklist_access_token(session: SessionDep, payload: dict[str, Any]) -> None:
    jti = payload.get("jti")
    if jti:
        auth_service.revoke_access_token(
            session=session, jti=jti, expires_at=datetime.fromtimestamp(payload["exp"], tz=UTC)
        )


def _authenticated_user_id(current_user: User) -> int:
    if current_user.id is None:
        raise HTTPException(status_code=401, detail="Invalid authenticated user")
    return current_user.id


@router.get(
    path="/auth/token-info",
    response_model=TokenInfoResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Invalid token"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def get_token_info_endpoint(
    session: SessionDep, token: TokenDep, current_user: CurrentUser
) -> TokenInfoResponse:
    """Describe the current access token: its user, ID, issue and expiry times, and revocation."""
    payload = _access_token_payload(token)
    token_info = auth_service.get_token_info(session=session, token_payload=payload)

    return TokenInfoResponse(
        user_id=token_info["user_id"],
        jti=token_info["jti"],
        expires_at=token_info["expires_at"],
        is_blacklisted=token_info["is_blacklisted"],
        is_expired=token_info["is_expired"],
        issued_at=(
            datetime.fromtimestamp(payload.get("iat", 0), tz=UTC) if payload.get("iat") else None
        ),
    )


class SignInSessionResponse(BaseModel):
    id: str
    user_agent: str | None
    ip_address: str | None
    signed_in_at: datetime
    last_used_at: datetime
    expires_at: datetime
    current: bool


@router.get(path="/auth/sessions", response_model=list[SignInSessionResponse])
def list_sessions_endpoint(
    request: Request, session: SessionDep, current_user: CurrentUser
) -> list[SignInSessionResponse]:
    """The devices signed in to this account; `current` marks this one."""
    sessions = auth_service.list_sign_in_sessions(
        session=session,
        user_id=_authenticated_user_id(current_user),
        current_refresh_token=request.cookies.get(settings.REFRESH_TOKEN_COOKIE_NAME),
    )
    return [
        SignInSessionResponse(
            id=item.family_id,
            user_agent=item.user_agent,
            ip_address=item.ip_address,
            signed_in_at=item.signed_in_at,
            last_used_at=item.last_used_at,
            expires_at=item.expires_at,
            current=item.current,
        )
        for item in sessions
    ]


@router.delete(path="/auth/sessions/{session_id}", status_code=204)
def revoke_session_endpoint(
    session_id: str, session: SessionDep, current_user: CurrentUser
) -> Response:
    """Sign a device out. Its access token stops working at once."""
    if not auth_service.revoke_sign_in_session(
        session=session, user_id=_authenticated_user_id(current_user), family_id=session_id
    ):
        raise HTTPException(status_code=404, detail="Session not found")
    return Response(status_code=204)


class TwoFactorStatus(BaseModel):
    enabled: bool
    recovery_codes_left: int


class PasswordConfirmation(BaseModel):
    password: str = Field(min_length=1, max_length=128)


class TwoFactorCode(BaseModel):
    code: str = Field(min_length=6, max_length=20)


class TwoFactorDisable(PasswordConfirmation, TwoFactorCode):
    pass


class TwoFactorSetupResponse(BaseModel):
    secret: str
    otpauth_uri: str
    # The otpauth link as a QR code (an SVG data URI) for a phone's authenticator to scan.
    # Drawn here, so the secret never goes to a third-party QR service.
    qr_svg: str


class RecoveryCodes(BaseModel):
    """Shown once: only their hashes are kept."""

    recovery_codes: list[str]


def _limit_secret_checks(user: User) -> None:
    """Password and code checks here are guessable too: they share the account's sign-in limit."""
    if not hit_login_email_limit(user.email):
        raise HTTPException(
            status_code=429, detail="Too many attempts for this account. Try again later."
        )


@router.get(path="/auth/2fa", response_model=TwoFactorStatus)
def two_factor_status(current_user: CurrentUser) -> TwoFactorStatus:
    return TwoFactorStatus(
        enabled=current_user.totp_enabled,
        recovery_codes_left=len(current_user.totp_recovery_codes or []),
    )


@router.post(path="/auth/2fa/setup", response_model=TwoFactorSetupResponse)
def two_factor_setup(
    body: PasswordConfirmation, session: SessionDep, current_user: CurrentUser
) -> TwoFactorSetupResponse:
    """A new secret for the authenticator app. 2FA turns on once /enable gets a code."""
    _limit_secret_checks(current_user)
    setup = two_factor_service.start_setup(session, current_user, body.password)
    qr_svg = segno.make(setup.otpauth_uri, error="m").svg_data_uri(scale=4, border=2)
    return TwoFactorSetupResponse(
        secret=setup.secret, otpauth_uri=setup.otpauth_uri, qr_svg=qr_svg
    )


@router.post(path="/auth/2fa/enable", response_model=RecoveryCodes)
def two_factor_enable(
    body: TwoFactorCode, session: SessionDep, current_user: CurrentUser
) -> RecoveryCodes:
    return RecoveryCodes(recovery_codes=two_factor_service.enable(session, current_user, body.code))


@router.post(path="/auth/2fa/disable", response_model=Message)
def two_factor_disable(
    body: TwoFactorDisable, session: SessionDep, current_user: CurrentUser
) -> Message:
    _limit_secret_checks(current_user)
    two_factor_service.disable(session, current_user, body.password, body.code)
    return Message(message="Two-factor sign-in is off")


@router.post(path="/auth/2fa/recovery-codes", response_model=RecoveryCodes)
def two_factor_recovery_codes(
    body: TwoFactorCode, session: SessionDep, current_user: CurrentUser
) -> RecoveryCodes:
    """Replace the recovery codes; the old ones stop working."""
    _limit_secret_checks(current_user)
    codes = two_factor_service.regenerate_recovery_codes(session, current_user, body.code)
    return RecoveryCodes(recovery_codes=codes)
