"""Time-based one-time passwords (RFC 6238, the codes authenticator apps show)."""

import base64
import hashlib
import hmac
import secrets
import struct
from urllib.parse import quote, urlencode

STEP_SECONDS = 30
DIGITS = 6
# Codes from the step before or after are accepted too, for clock drift
DRIFT_STEPS = 1


def generate_secret() -> str:
    """A 160-bit secret in base32, the form authenticator apps take."""
    return base64.b32encode(secrets.token_bytes(20)).decode()


def code_at(secret: str, counter: int, *, digits: int = DIGITS, digest: str = "sha1") -> str:
    key = base64.b32decode(secret, casefold=True)
    mac = hmac.new(key, struct.pack(">Q", counter), digest).digest()
    offset = mac[-1] & 0x0F
    value = struct.unpack(">I", mac[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % 10**digits).zfill(digits)


def matching_counter(
    secret: str, code: str, *, now: float, after_counter: int | None = None
) -> int | None:
    """
    The time step `code` belongs to, or None. Steps at or before `after_counter`
    were already used, so a code can't be replayed.
    """
    code = code.strip().replace(" ", "")
    if len(code) != DIGITS or not code.isdigit():
        return None
    current = int(now) // STEP_SECONDS
    for counter in range(current - DRIFT_STEPS, current + DRIFT_STEPS + 1):
        if after_counter is not None and counter <= after_counter:
            continue
        if hmac.compare_digest(code_at(secret, counter), code):
            return counter
    return None


def provisioning_uri(secret: str, *, account: str, issuer: str) -> str:
    """The otpauth:// link an authenticator app imports (usually shown as a QR code)."""
    label = quote(f"{issuer}:{account}")
    query = urlencode({"secret": secret, "issuer": issuer, "digits": DIGITS, "period": STEP_SECONDS})
    return f"otpauth://totp/{label}?{query}"


def generate_recovery_codes(count: int = 10) -> list[str]:
    """Single-use codes for when the phone is lost, like `k7d3q-9xm2p`."""
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o or 1/l/i to misread
    return [
        "-".join("".join(secrets.choice(alphabet) for _ in range(5)) for _ in range(2))
        for _ in range(count)
    ]


def hash_recovery_code(code: str) -> str:
    # 50 random bits each, so a fast hash is enough; normalizing forgives typing
    normalized = code.strip().lower().replace(" ", "").replace("-", "")
    return hashlib.sha256(normalized.encode()).hexdigest()
