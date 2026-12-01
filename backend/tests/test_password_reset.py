from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.main import app
from app.models.user import EmailVerificationCode, User, UserCreate

API = "/api/v1/users/password-reset"
EMAIL = "reset@example.com"
OLD_PASSWORD = "old-secure-password"
NEW_PASSWORD = "new-secure-password"


@pytest.fixture
def mail(monkeypatch) -> dict[str, list]:
    sent: dict[str, list] = {"codes": [], "notices": [], "verification": []}
    monkeypatch.setattr(
        "app.api.routes.user.send_password_reset_code",
        lambda *, recipient, code, recipient_name=None: sent["codes"].append((recipient, code)),
    )
    monkeypatch.setattr(
        "app.services.email_service.send_security_notice",
        lambda *, recipient, subject, body, recipient_name=None: sent["notices"].append(subject),
    )
    monkeypatch.setattr(
        "app.api.routes.user.send_verification_email",
        lambda *, recipient, code, recipient_name=None: sent["verification"].append(code),
    )
    return sent


def _user(session: Session, *, is_verified: bool = True) -> User:
    return crud.create_user(
        session=session,
        user_create=UserCreate(email=EMAIL, password=OLD_PASSWORD),
        is_verified=is_verified,
    )


def _login(client: TestClient, password: str) -> int:
    return client.post(
        "/api/v1/login/access-token", data={"username": EMAIL, "password": password}
    ).status_code


def _end_cooldown(session: Session) -> None:
    user = crud.get_user_by_email(session=session, email=EMAIL)
    assert user is not None
    record = session.get(EmailVerificationCode, (user.id, "reset"))
    assert record is not None
    record.resend_available_at = datetime.now(UTC) - timedelta(seconds=1)
    session.add(record)
    session.commit()


def _confirm(code: str, password: str = NEW_PASSWORD) -> int:
    return TestClient(app).post(
        f"{API}/confirm", json={"email": EMAIL, "code": code, "new_password": password}
    ).status_code


def test_a_request_answers_the_same_whether_or_not_the_account_exists(
    session: Session, mail: dict[str, list]
) -> None:
    _user(session)
    client = TestClient(app)

    unknown = client.post(f"{API}/request", json={"email": "nobody@example.com"})
    known = client.post(f"{API}/request", json={"email": EMAIL.upper()})

    assert unknown.status_code == known.status_code == 202
    assert unknown.json() == known.json()
    assert [recipient for recipient, _ in mail["codes"]] == [EMAIL]


def test_resetting_changes_the_password_and_signs_out_everywhere(
    session: Session, mail: dict[str, list]
) -> None:
    _user(session)
    signed_in = TestClient(app)
    assert _login(signed_in, OLD_PASSWORD) == 200
    TestClient(app).post(f"{API}/request", json={"email": EMAIL}).raise_for_status()
    [(_, code)] = mail["codes"]

    assert _confirm(code) == 200

    assert signed_in.get("/api/v1/users/me").status_code == 401  # the old session is gone
    assert _login(TestClient(app), OLD_PASSWORD) != 200
    assert _login(TestClient(app), NEW_PASSWORD) == 200
    assert [notice for notice in mail["notices"] if not notice.startswith("New sign-in")] == [
        "Your Cognolith password was reset"
    ]
    assert _confirm(code, "another-password") == 400  # a code works once


def test_a_wrong_or_expired_code_changes_nothing(session: Session, mail: dict[str, list]) -> None:
    user = _user(session)
    TestClient(app).post(f"{API}/request", json={"email": EMAIL}).raise_for_status()
    [(_, code)] = mail["codes"]

    assert _confirm("000000" if code != "000000" else "111111") == 400
    record = session.get(EmailVerificationCode, (user.id, "reset"))
    assert record is not None
    record.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    session.add(record)
    session.commit()
    assert _confirm(code) == 410
    assert _login(TestClient(app), OLD_PASSWORD) == 200


def test_reset_and_signup_codes_cannot_stand_in_for_each_other(
    session: Session, mail: dict[str, list]
) -> None:
    client = TestClient(app)
    client.post("/api/v1/users/signup", json={"email": EMAIL, "password": OLD_PASSWORD}).raise_for_status()
    [signup_code] = mail["verification"]
    assert _confirm(signup_code) == 400

    # Reset codes have their own row, so this needs no wait after the signup code
    client.post(f"{API}/request", json={"email": EMAIL}).raise_for_status()
    [(_, reset_code)] = mail["codes"]
    verify = client.post("/api/v1/users/verify-email", json={"email": EMAIL, "code": reset_code})
    assert verify.status_code == 400

    # Resetting proves the inbox, so the account is verified as well
    assert _confirm(reset_code) == 200
    user = crud.get_user_by_email(session=session, email=EMAIL)
    assert user is not None
    session.refresh(user)
    assert user.is_verified is True


def test_repeat_requests_and_inactive_accounts_send_nothing(
    session: Session, mail: dict[str, list]
) -> None:
    user = _user(session)
    client = TestClient(app)
    for _ in range(2):  # the second is inside the resend cooldown
        assert client.post(f"{API}/request", json={"email": EMAIL}).status_code == 202
    assert len(mail["codes"]) == 1

    user.is_active = False
    session.add(user)
    session.commit()
    _end_cooldown(session)
    assert client.post(f"{API}/request", json={"email": EMAIL}).status_code == 202
    assert len(mail["codes"]) == 1
    assert _confirm(mail["codes"][0][1]) == 400
