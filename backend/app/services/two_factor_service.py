"""Optional TOTP two-factor sign-in, with single-use recovery codes."""

import time
from typing import NamedTuple

from cryptography.fernet import InvalidToken
from sqlmodel import Session

from app import crud  # type: ignore[attr-defined]
from app.core import security, totp
from app.core.config import settings
from app.core.exceptions import AppError
from app.models.user import User
from app.schemas.error import ErrorCode


class TwoFactorSetup(NamedTuple):
    secret: str
    otpauth_uri: str


def _invalid(message: str) -> AppError:
    return AppError(message=message, error_code=ErrorCode.VALIDATION_ERROR, status_code=400)


def _check_password(user: User, password: str) -> None:
    if not security.verify_password(password, user.hashed_password)[0]:
        raise _invalid("The password is incorrect.")


def _locked(session: Session, user: User) -> User:
    """The user row, locked: codes are checked and consumed one request at a time."""
    if user.id is None or (locked := crud.lock_user(session=session, user_id=user.id)) is None:
        raise _invalid("The account was not found.")
    return locked


def start_setup(session: Session, user: User, password: str) -> TwoFactorSetup:
    """A new secret to add to an authenticator app; 2FA stays off until a code confirms it."""
    _check_password(user, password)
    locked = _locked(session, user)
    if locked.totp_enabled:
        session.rollback()
        raise AppError(
            message="Two-factor sign-in is already on.",
            error_code=ErrorCode.CONFLICT,
            status_code=409,
        )
    secret = totp.generate_secret()
    locked.totp_secret = security.encrypt_totp_secret(secret)
    locked.totp_last_counter = None
    session.add(locked)
    session.commit()
    uri = totp.provisioning_uri(secret, account=locked.email, issuer=settings.PROJECT_NAME)
    return TwoFactorSetup(secret=secret, otpauth_uri=uri)


def enable(session: Session, user: User, code: str) -> list[str]:
    """Turn 2FA on once a code from the new secret is right. Returns the recovery codes."""
    locked = _locked(session, user)
    secret = _secret(locked)
    counter = None if secret is None else totp.matching_counter(secret, code, now=time.time())
    if locked.totp_enabled or counter is None:
        session.rollback()
        raise _invalid("The code is not right. Check the app's time and try again.")
    locked.totp_enabled = True
    locked.totp_last_counter = counter
    codes = _new_recovery_codes(locked)
    session.add(locked)
    session.commit()
    return codes


def verify_second_factor(session: Session, user: User, code: str) -> bool:
    """
    Check a code from the app or a recovery code, and use it up: an app code's time
    step can't be used again and a recovery code is removed. Commits either way.
    """
    locked = _locked(session, user)
    if not locked.totp_enabled:
        session.rollback()
        return False
    # Recovery codes are stored hashed, not encrypted: they still work when the secret
    # can't be decrypted (SECRET_KEY changed), so the owner can get in and set up again
    secret = _secret(locked)
    counter = (
        None
        if secret is None
        else totp.matching_counter(secret, code, now=time.time(), after_counter=locked.totp_last_counter)
    )
    if counter is not None:
        locked.totp_last_counter = counter
    else:
        hashed = totp.hash_recovery_code(code)
        remaining = list(locked.totp_recovery_codes or [])
        if hashed not in remaining:
            session.rollback()
            return False
        remaining.remove(hashed)
        locked.totp_recovery_codes = remaining
    session.add(locked)
    session.commit()
    return True


def disable(session: Session, user: User, password: str, code: str) -> None:
    _check_password(user, password)
    if not verify_second_factor(session, user, code):
        raise _invalid("The code is not right.")
    locked = _locked(session, user)
    locked.totp_enabled = False
    locked.totp_secret = None
    locked.totp_last_counter = None
    locked.totp_recovery_codes = None
    session.add(locked)
    session.commit()


def regenerate_recovery_codes(session: Session, user: User, code: str) -> list[str]:
    """New recovery codes; the old ones stop working."""
    if not verify_second_factor(session, user, code):
        raise _invalid("The code is not right.")
    locked = _locked(session, user)
    codes = _new_recovery_codes(locked)
    session.add(locked)
    session.commit()
    return codes


def _new_recovery_codes(user: User) -> list[str]:
    codes = totp.generate_recovery_codes()
    user.totp_recovery_codes = [totp.hash_recovery_code(code) for code in codes]
    return codes


def _secret(user: User) -> str | None:
    if user.totp_secret is None:
        return None
    try:
        return security.decrypt_totp_secret(user.totp_secret)
    except InvalidToken:  # SECRET_KEY changed since setup
        return None
