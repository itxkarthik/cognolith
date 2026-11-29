
from sqlmodel import Session, col, func, select

from app import crud
from app.core.database import engine
from app.models.note import Notes, NoteVersions
from app.models.user import User, UserCreate
from app.schemas.note import NoteCreate, NoteUpdate
from app.services import note_service


def _user(session: Session) -> User:
    return crud.create_user(
        session=session,
        user_create=UserCreate(email="versions@example.com", password="secure-password"),
    )


def _note_id(note: Notes) -> int:
    assert note.id is not None
    return note.id


def _snapshot_count(session: Session) -> int:
    return session.exec(select(func.count()).select_from(NoteVersions)).one()


def _versions(session: Session, note: Notes) -> list[NoteVersions]:
    return list(
        session.exec(
            select(NoteVersions)
            .where(col(NoteVersions.note_id) == _note_id(note))
            .order_by(col(NoteVersions.version), col(NoteVersions.id))
        ).all()
    )


def _age_latest_snapshot(session: Session, note: Notes) -> None:
    # Every version so far is older than the interval, so the next edit snapshots again
    for version in _versions(session, note):
        version.created_at -= note_service.NOTE_VERSION_INTERVAL * 2
        session.add(version)
    session.commit()


def test_rapid_autosaves_create_one_snapshot(session: Session) -> None:
    user = _user(session)
    note = note_service.create_note(
        session=session, current_user=user, payload=NoteCreate(title="Draft", content="one")
    )

    for content in ["one two", "one two three", "one two three four"]:
        note = note_service.update_note(
            session=session,
            current_user=user,
            note_id=_note_id(note),
            payload=NoteUpdate(content=content),
        )

    assert _snapshot_count(session) == 1
    assert note.version == 2
    # The version holds the note as it was before the edits, and no note row was added
    [version] = _versions(session, note)
    assert (version.version, version.title, version.content) == (1, "Draft", "one")
    assert session.exec(select(func.count()).select_from(Notes)).one() == 1


def test_snapshot_is_taken_again_after_the_interval(session: Session) -> None:
    user = _user(session)
    note = note_service.create_note(
        session=session, current_user=user, payload=NoteCreate(title="Draft", content="one")
    )
    note = note_service.update_note(
        session=session, current_user=user, note_id=_note_id(note), payload=NoteUpdate(content="two")
    )
    _age_latest_snapshot(session, note)

    note = note_service.update_note(
        session=session, current_user=user, note_id=_note_id(note), payload=NoteUpdate(content="three")
    )

    assert _snapshot_count(session) == 2
    assert note.version == 3


def test_metadata_only_updates_do_not_snapshot(session: Session) -> None:
    user = _user(session)
    note = note_service.create_note(
        session=session, current_user=user, payload=NoteCreate(title="Draft", content="one")
    )

    note_service.update_note(
        session=session, current_user=user, note_id=_note_id(note), payload=NoteUpdate(is_favorite=True)
    )

    assert _snapshot_count(session) == 0


def test_version_history_is_pruned_to_the_retention_limit(session: Session, monkeypatch) -> None:
    monkeypatch.setattr(note_service, "NOTE_VERSION_RETENTION", 2)
    user = _user(session)
    note = note_service.create_note(
        session=session, current_user=user, payload=NoteCreate(title="Draft", content="v0")
    )

    for index in range(1, 5):
        note = note_service.update_note(
            session=session,
            current_user=user,
            note_id=_note_id(note),
            payload=NoteUpdate(content=f"v{index}"),
        )
        _age_latest_snapshot(session, note)

    assert _snapshot_count(session) == 2
    # The newest are kept
    assert [version.content for version in _versions(session, note)] == ["v2", "v3"]


def test_deleting_a_note_for_good_removes_its_versions(session: Session) -> None:
    user = _user(session)
    note = note_service.create_note(
        session=session, current_user=user, payload=NoteCreate(title="Draft", content="one")
    )
    note_service.update_note(
        session=session, current_user=user, note_id=_note_id(note), payload=NoteUpdate(content="two")
    )
    assert _snapshot_count(session) == 1

    session.delete(note)
    session.commit()

    assert _snapshot_count(session) == 0


def test_a_save_snapshots_the_note_as_locked_not_as_read_earlier(session: Session) -> None:
    user = _user(session)
    note = note_service.create_note(
        session=session, current_user=user, payload=NoteCreate(title="Draft", content="first")
    )
    note_id = _note_id(note)
    assert note.content == "first"  # this session now holds the note as read here

    # Another request saves in between and its snapshot ages past the interval
    with Session(engine) as other:
        other_user = other.get(User, user.id)
        assert other_user is not None
        note_service.update_note(
            session=other, current_user=other_user, note_id=note_id, payload=NoteUpdate(content="second")
        )
        for version in other.exec(select(NoteVersions)).all():
            version.created_at -= note_service.NOTE_VERSION_INTERVAL * 2
            other.add(version)
        other.commit()

    note = note_service.update_note(
        session=session, current_user=user, note_id=note_id, payload=NoteUpdate(content="third")
    )

    assert [(v.version, v.content) for v in _versions(session, note)] == [(1, "first"), (2, "second")]
    assert note.version == 3
