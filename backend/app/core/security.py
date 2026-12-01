import base64
import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from cryptography.fernet import Fernet, InvalidToken
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher

from app.core.config import settings

password_hash = PasswordHash(
    (
        Argon2Hasher(),
        BcryptHasher(),
    )
)
ALGORITHM = "HS256"


class ProviderTokenEncryptionError(RuntimeError):
    """Raised when Google Drive token encryption cannot be safely performed."""


def _provider_token_fernet(encryption_key: str | None = None) -> Fernet:
    key = encryption_key or settings.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY
    if not key:
        raise ProviderTokenEncryptionError("Google Drive token encryption is not configured")
    try:
        return Fernet(key.encode())
    except (TypeError, ValueError) as error:
        raise ProviderTokenEncryptionError("Google Drive token encryption configuration is invalid") from error


def encrypt_provider_token(value: str, *, encryption_key: str | None = None) -> bytes:
    """Encrypt a provider credential with the dedicated Google Drive key."""
    return _provider_token_fernet(encryption_key).encrypt(value.encode())


def decrypt_provider_token(value: bytes, *, encryption_key: str | None = None) -> str:
    """Decrypt a provider credential without exposing ciphertext failures."""
    try:
        return _provider_token_fernet(encryption_key).decrypt(value).decode()
    except (InvalidToken, UnicodeDecodeError) as error:
        raise ProviderTokenEncryptionError("Google Drive provider token cannot be decrypted") from error


def create_access_token(
    subject: str | Any,
    expires_delta: timedelta,
    token_version: int = 0,
    family_id: str | None = None,
) -> str:
    expire = datetime.now(UTC) + expires_delta
    jti = str(uuid.uuid4())
    # ver must match User.token_version; bumping it revokes every earlier token
    to_encode: dict[str, Any] = {"exp": expire, "sub": str(subject), "jti": jti, "ver": token_version}
    if family_id is not None:
        to_encode["fam"] = family_id  # revoking the sign-in session rejects this token
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt


def decode_access_token(token: str) -> dict[str, Any]:
    """Raise jwt.InvalidTokenError for a forged, malformed or expired token."""
    return jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])


# The audience keeps a challenge from being accepted as an access token: decoding
# one without this audience fails, and so does decoding an access token with it
TWO_FACTOR_AUDIENCE = "two-factor"
TWO_FACTOR_CHALLENGE_MINUTES = 5


def create_two_factor_challenge(user_id: int, token_version: int) -> str:
    """Proof that the password was right, exchanged for tokens with a second factor."""
    claims = {
        "sub": str(user_id),
        "ver": token_version,
        "aud": TWO_FACTOR_AUDIENCE,
        "exp": datetime.now(UTC) + timedelta(minutes=TWO_FACTOR_CHALLENGE_MINUTES),
    }
    return jwt.encode(claims, settings.SECRET_KEY, algorithm=ALGORITHM)


def decode_two_factor_challenge(token: str) -> dict[str, Any]:
    """Raise jwt.InvalidTokenError unless this is an unexpired two-factor challenge."""
    return jwt.decode(
        token,
        settings.SECRET_KEY,
        algorithms=[ALGORITHM],
        audience=TWO_FACTOR_AUDIENCE,
        options={"require": ["exp", "sub", "aud"]},
    )


def _totp_fernet() -> Fernet:
    # Derived from SECRET_KEY, which is always set; changing that key disables 2FA
    digest = hashlib.sha256(b"cognolith-totp-secret:" + settings.SECRET_KEY.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_totp_secret(secret: str) -> bytes:
    return _totp_fernet().encrypt(secret.encode())


def decrypt_totp_secret(value: bytes) -> str:
    return _totp_fernet().decrypt(value).decode()


def generate_refresh_token() -> str:
    """Generate a cryptographically secure refresh token."""
    return secrets.token_urlsafe(64)


def hash_refresh_token(token: str) -> str:
    """Hash a refresh token for secure storage."""
    return hashlib.sha256(token.encode()).hexdigest()


def verify_password(plain_password: str, hashed_password: str) -> tuple[bool, str | None]:
    return password_hash.verify_and_update(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    return password_hash.hash(password)
