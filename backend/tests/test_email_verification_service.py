import threading
from datetime import UTC, datetime, timedelta

import pytest
from sqlmodel import Session

from app import crud
from app.core.database import engine
from app.models.user import EmailVerificationCode, UserCreate
from app.services.email_verification_service import (
    RESET_CODE_PURPOSE,
    InvalidVerificationCodeError,
    VerificationCodeExpiredError,
    VerificationRateLimitError,
    check_verification_code,
    issue_verification_code,
    verify_email_code,
)


@pytest.fixture
def unverified_user(session: Session):
    return crud.create_user(
        session=session,
        user_create=UserCreate(
            email="verify@example.com",
            password="secure-password",
            full_name="Verify User",
        ),
        is_verified=False,
    )


def test_programmatic_users_are_verified_by_default(session: Session) -> None:
    user = crud.create_user(
        session=session,
        user_create=UserCreate(
            email="managed@example.com",
            password="secure-password",
        ),
    )

    assert user.is_verified is True


def test_issue_stores_only_hash(session: Session, unverified_user) -> None:
    now = datetime.now(UTC)
    issued = issue_verification_code(session=session, user=unverified_user, now=now)

    record = session.get(EmailVerificationCode, (unverified_user.id, "email"))
    assert issued.code.isdigit()
    assert len(issued.code) == 6
    assert record is not None
    assert record.code_hash != issued.code
    assert record.expires_at == now + timedelta(minutes=10)


def test_wrong_code_locks_after_five_attempts(session: Session, unverified_user) -> None:
    now = datetime.now(UTC)
    issued = issue_verification_code(session=session, user=unverified_user, now=now)
    wrong_code = "000000" if issued.code != "000000" else "000001"

    for _ in range(5):
        with pytest.raises(InvalidVerificationCodeError):
            verify_email_code(
                session=session,
                user=unverified_user,
                code=wrong_code,
                now=now,
            )

    with pytest.raises(InvalidVerificationCodeError):
        verify_email_code(
            session=session,
            user=unverified_user,
            code=wrong_code,
            now=now,
        )


def test_expired_code_is_rejected(session: Session, unverified_user) -> None:
    now = datetime.now(UTC)
    issued = issue_verification_code(session=session, user=unverified_user, now=now)

    with pytest.raises(VerificationCodeExpiredError):
        verify_email_code(
            session=session,
            user=unverified_user,
            code=issued.code,
            now=now + timedelta(minutes=11),
        )


def test_resend_invalidates_previous_code(session: Session, unverified_user) -> None:
    now = datetime.now(UTC)
    first = issue_verification_code(session=session, user=unverified_user, now=now)
    second = issue_verification_code(
        session=session,
        user=unverified_user,
        now=now + timedelta(seconds=61),
    )

    with pytest.raises(InvalidVerificationCodeError):
        verify_email_code(
            session=session,
            user=unverified_user,
            code=first.code,
            now=now + timedelta(seconds=61),
        )

    verify_email_code(
        session=session,
        user=unverified_user,
        code=second.code,
        now=now + timedelta(seconds=61),
    )
    assert unverified_user.is_verified is True


def test_resend_cooldown_and_hourly_limit(session: Session, unverified_user) -> None:
    now = datetime.now(UTC)
    issue_verification_code(session=session, user=unverified_user, now=now)

    with pytest.raises(VerificationRateLimitError):
        issue_verification_code(
            session=session,
            user=unverified_user,
            now=now + timedelta(seconds=30),
        )

    for minute in range(1, 5):
        issue_verification_code(
            session=session,
            user=unverified_user,
            now=now + timedelta(minutes=minute),
        )

    with pytest.raises(VerificationRateLimitError):
        issue_verification_code(
            session=session,
            user=unverified_user,
            now=now + timedelta(minutes=5),
        )


def test_wrong_codes_checked_at_once_each_count(session: Session, unverified_user) -> None:
    issued = issue_verification_code(session=session, user=unverified_user, address=RESET_CODE_PURPOSE)
    wrong = "000000" if issued.code != "000000" else "111111"
    key = (unverified_user.id, "reset")

    def guess() -> None:
        with Session(engine) as own_session, pytest.raises(InvalidVerificationCodeError):
            check_verification_code(
                session=own_session, user=unverified_user, code=wrong, address=RESET_CODE_PURPOSE
            )

    # Another check holds the row; this one must wait for it, not count from a stale read
    with Session(engine) as first:
        held = first.get(EmailVerificationCode, key, with_for_update=True)
        assert held is not None
        second = threading.Thread(target=guess)
        second.start()
        second.join(timeout=1)
        held.failed_attempts += 1
        first.add(held)
        first.commit()
    second.join(timeout=10)
    assert not second.is_alive()

    session.expire_all()
    record = session.get(EmailVerificationCode, key)
    assert record is not None and record.failed_attempts == 2


def test_reset_requests_leave_email_codes_alone(session: Session, unverified_user) -> None:
    now = datetime.now(UTC)
    email_code = issue_verification_code(session=session, user=unverified_user, now=now)
    # A stranger asks for reset codes up to the hourly limit
    for minute in range(5):
        issue_verification_code(
            session=session, user=unverified_user, now=now + timedelta(minutes=minute), address=RESET_CODE_PURPOSE
        )

    verify_email_code(session=session, user=unverified_user, code=email_code.code, now=now + timedelta(minutes=5))
    issue_verification_code(session=session, user=unverified_user, now=now + timedelta(minutes=6))
