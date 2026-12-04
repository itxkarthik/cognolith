import base64
import threading
import time
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.core import totp
from app.core.config import settings
from app.core.database import engine
from app.core.rate_limit import limiter
from app.main import app
from app.models.user import User, UserCreate, UserSettings
from app.services import two_factor_service

PASSWORD = "secure-password"
EMAIL = "twofactor@example.com"
API = settings.API_V1_STR


@pytest.fixture(autouse=True)
def _fresh_limits() -> Iterator[None]:
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def notices(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    sent: list[dict[str, Any]] = []
    monkeypatch.setattr(
        "app.services.email_service.send_security_notice", lambda **kwargs: sent.append(kwargs)
    )
    return sent


def _user(session: Session) -> User:
    return crud.create_user(session=session, user_create=UserCreate(email=EMAIL, password=PASSWORD))


def _client(user_agent: str = "TestBrowser/1.0") -> TestClient:
    return TestClient(app, headers={"user-agent": user_agent})


def _login(client: TestClient) -> Any:
    response = client.post(f"{API}/login/access-token", data={"username": EMAIL, "password": PASSWORD})
    if response.status_code == 200:
        client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    return response


def _now_code(secret: str, steps_ahead: int = 0) -> str:
    return totp.code_at(secret, int(time.time()) // totp.STEP_SECONDS + steps_ahead)


def _turn_on(client: TestClient) -> tuple[str, list[str]]:
    setup = client.post(f"{API}/auth/2fa/setup", json={"password": PASSWORD})
    assert setup.status_code == 200, setup.text
    secret = setup.json()["secret"]
    assert setup.json()["otpauth_uri"].startswith("otpauth://totp/")
    # A phone scans this: the link drawn as a QR code, with no outside QR service
    assert setup.json()["qr_svg"].startswith("data:image/svg+xml")
    enabled = client.post(f"{API}/auth/2fa/enable", json={"code": _now_code(secret)})
    assert enabled.status_code == 200, enabled.text
    return secret, enabled.json()["recovery_codes"]


@pytest.mark.parametrize(
    ("timestamp", "expected"),
    [(59, "94287082"), (1111111109, "07081804"), (1234567890, "89005924"), (2000000000, "69279037")],
)
def test_codes_match_the_rfc_6238_vectors(timestamp: int, expected: str) -> None:
    secret = base64.b32encode(b"12345678901234567890").decode()
    assert totp.code_at(secret, timestamp // 30, digits=8) == expected


def test_a_code_is_accepted_once_and_only_near_its_time() -> None:
    secret = totp.generate_secret()
    now = 1_700_000_000.0
    step = int(now) // 30
    assert totp.matching_counter(secret, totp.code_at(secret, step - 1), now=now) == step - 1
    assert totp.matching_counter(secret, totp.code_at(secret, step - 2), now=now) is None
    assert totp.matching_counter(secret, totp.code_at(secret, step), now=now, after_counter=step) is None
    assert totp.matching_counter(secret, "12345", now=now) is None
    assert totp.matching_counter(secret, "abcdef", now=now) is None


def test_sign_in_with_two_factor(session: Session, notices: list[dict[str, Any]]) -> None:
    _user(session)
    owner = _client()
    assert _login(owner).status_code == 200
    secret, recovery_codes = _turn_on(owner)
    assert len(recovery_codes) == 10
    stored = session.get(User, owner.get(f"{API}/users/me").json()["id"])
    session.refresh(stored)
    assert stored is not None and stored.totp_secret is not None
    assert secret.encode() not in stored.totp_secret  # encrypted at rest
    assert recovery_codes[0] not in (stored.totp_recovery_codes or [])  # only hashes

    device = _client("OtherDevice/2.0")
    password_step = _login(device)
    assert password_step.status_code == 403
    body = password_step.json()
    assert body["error"] == "two_factor_required"
    challenge = body["details"][0]["value"]
    assert "access_token" not in device.cookies

    # The challenge proves only the password: it is no access token
    as_bearer = device.get(f"{API}/users/me", headers={"Authorization": f"Bearer {challenge}"})
    assert as_bearer.status_code == 401

    finish = f"{API}/login/2fa"
    assert device.post(finish, json={"challenge": challenge, "code": "000000"}).status_code == 400
    assert device.post(finish, json={"challenge": "forged", "code": _now_code(secret, 1)}).status_code == 400
    # The step used to turn 2FA on can't be used again
    assert device.post(finish, json={"challenge": challenge, "code": _now_code(secret)}).status_code == 400
    notices.clear()
    signed_in = device.post(finish, json={"challenge": challenge, "code": _now_code(secret, 1)})
    assert signed_in.status_code == 200, signed_in.text
    assert device.cookies.get(settings.ACCESS_TOKEN_COOKIE_NAME)
    assert len(notices) == 1 and "OtherDevice/2.0" in notices[0]["body"]

    # A recovery code works once (5 code attempts a minute were used up above)
    limiter.reset()
    again = _login(_client())
    retry = {"challenge": again.json()["details"][0]["value"], "code": recovery_codes[0].upper()}
    assert _client().post(finish, json=retry).status_code == 200
    assert _client().post(finish, json=retry).status_code == 400
    assert owner.get(f"{API}/auth/2fa").json() == {"enabled": True, "recovery_codes_left": 9}


def test_turning_two_factor_off_needs_the_password_and_a_code(session: Session) -> None:
    _user(session)
    client = _client()
    _login(client)
    secret, recovery_codes = _turn_on(client)
    off = f"{API}/auth/2fa/disable"
    assert client.post(off, json={"password": "wrong-password", "code": _now_code(secret, 1)}).status_code == 400
    assert client.post(off, json={"password": PASSWORD, "code": "000000"}).status_code == 400
    assert client.post(off, json={"password": PASSWORD, "code": recovery_codes[1]}).status_code == 200
    assert client.get(f"{API}/auth/2fa").json() == {"enabled": False, "recovery_codes_left": 0}
    assert _login(_client()).status_code == 200
    # Setup also asks for the password, so a stolen session can't lock the owner out
    assert client.post(f"{API}/auth/2fa/setup", json={"password": "wrong-password"}).status_code == 400


def test_a_recovery_code_used_twice_at_once_works_once(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = _user(session)
    client = _client()
    _login(client)
    _, recovery_codes = _turn_on(client)
    hash_code = totp.hash_recovery_code
    barrier = threading.Barrier(2, timeout=1)

    def meet_then_hash(code: str) -> str:
        # Both requests would read the codes here; with the row lock only one gets in
        try:
            barrier.wait()
        except threading.BrokenBarrierError:
            pass
        return hash_code(code)

    monkeypatch.setattr(totp, "hash_recovery_code", meet_then_hash)
    results: list[bool] = []

    def use() -> None:
        with Session(engine) as own:
            fresh = own.get(User, user.id)
            assert fresh is not None
            results.append(two_factor_service.verify_second_factor(own, fresh, recovery_codes[0]))

    threads = [threading.Thread(target=use) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(results) == [False, True]


def test_sessions_list_devices_and_revoking_one_signs_it_out_at_once(
    session: Session, notices: list[dict[str, Any]]
) -> None:
    _user(session)
    laptop, phone = _client("Laptop/1.0"), _client("Phone/1.0")
    _login(laptop)
    _login(phone)
    assert len(notices) == 2

    listed = laptop.get(f"{API}/auth/sessions").json()
    assert {item["user_agent"] for item in listed} == {"Laptop/1.0", "Phone/1.0"}
    assert [item["user_agent"] for item in listed if item["current"]] == ["Laptop/1.0"]
    assert all(item["ip_address"] for item in listed)

    phone_session = next(item["id"] for item in listed if item["user_agent"] == "Phone/1.0")
    assert phone.get(f"{API}/users/me").status_code == 200
    assert laptop.delete(f"{API}/auth/sessions/{phone_session}").status_code == 204
    # Its unexpired access token stops working too, not only its refresh token
    assert phone.get(f"{API}/users/me").status_code == 401
    assert laptop.get(f"{API}/users/me").status_code == 200
    assert [item["user_agent"] for item in laptop.get(f"{API}/auth/sessions").json()] == ["Laptop/1.0"]
    assert laptop.delete(f"{API}/auth/sessions/{phone_session}").status_code == 404

    stranger = crud.create_user(
        session=session, user_create=UserCreate(email="stranger@example.com", password=PASSWORD)
    )
    other = _client()
    other.post(f"{API}/login/access-token", data={"username": stranger.email, "password": PASSWORD})
    other.headers[settings.CSRF_HEADER_NAME] = other.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    laptop_session = next(item["id"] for item in listed if item["current"])
    assert other.delete(f"{API}/auth/sessions/{laptop_session}").status_code == 404
    assert laptop.get(f"{API}/users/me").status_code == 200


def test_no_sign_in_email_when_notifications_are_off(
    session: Session, notices: list[dict[str, Any]]
) -> None:
    user = _user(session)
    session.add(UserSettings(user_id=user.id, email_notifications=False))
    session.commit()
    assert _login(_client()).status_code == 200
    assert notices == []


def test_the_owner_hears_when_someone_keeps_guessing_codes(
    session: Session, notices: list[dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    from limits import parse

    from app.core import rate_limit

    _user(session)
    owner = _client()
    _login(owner)
    _turn_on(owner)
    monkeypatch.setattr(rate_limit, "_login_email_limit", parse("2/15minutes"))
    limiter.reset()
    challenge = _login(_client()).json()["details"][0]["value"]  # 1st account hit
    notices.clear()

    guess = {"challenge": challenge, "code": "000000"}
    attacker = _client()
    assert attacker.post(f"{API}/login/2fa", json=guess).status_code == 400
    assert notices == []
    statuses = [attacker.post(f"{API}/login/2fa", json=guess).status_code for _ in range(3)]
    assert statuses == [429, 429, 429]
    assert len(notices) == 1  # one warning, not one per attempt
    assert "not your two-factor code" in notices[0]["body"]


def test_recovery_codes_still_work_when_the_secret_cannot_be_read(session: Session) -> None:
    user = _user(session)
    client = _client()
    _login(client)
    secret, recovery_codes = _turn_on(client)
    stored = session.get(User, user.id)
    assert stored is not None
    session.refresh(stored)
    stored.totp_secret = b"encrypted with an older SECRET_KEY"
    session.add(stored)
    session.commit()

    assert not two_factor_service.verify_second_factor(session, stored, _now_code(secret, 1))
    assert two_factor_service.verify_second_factor(session, stored, recovery_codes[0])


def test_code_checks_in_settings_share_the_account_limit(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    from limits import parse

    from app.core import rate_limit

    _user(session)
    client = _client()
    _login(client)
    _turn_on(client)
    monkeypatch.setattr(rate_limit, "_login_email_limit", parse("2/15minutes"))
    limiter.reset()
    # A stolen session can't guess its way to fresh recovery codes, from any number of IPs
    statuses = [
        client.post(f"{API}/auth/2fa/recovery-codes", json={"code": "000000"}).status_code
        for _ in range(3)
    ]
    assert statuses == [400, 400, 429]
    off = {"password": PASSWORD, "code": "000000"}
    assert client.post(f"{API}/auth/2fa/disable", json=off).status_code == 429
