"""Blank notes save as blank, and [[links]] resolve when their target note appears later."""

import pytest
from sqlmodel import Session, select

from app import crud
from app.models.note import NoteLinks, NoteLinkType
from app.models.user import User, UserCreate
from app.schemas.note import NoteCreate, NoteUpdate
from app.services import note_service
from app.services.note_service import create_note, soft_delete_note, update_note
from app.services.trash_service import restore_note


@pytest.fixture
def user(session: Session) -> User:
    return crud.create_user(
        session=session,
        user_create=UserCreate(email="late-links@example.com", password="secure-password"),
    )


def _note(session: Session, user: User, title: str, content: str = "") -> int:
    note = create_note(
        session=session, current_user=user, payload=NoteCreate(title=title, content=content)
    )
    assert note.id is not None
    return note.id


def _links_to(session: Session, target_id: int) -> set[int | None]:
    session.expire_all()
    rows = session.exec(
        select(NoteLinks).where(
            NoteLinks.target_note_id == target_id,
            NoteLinks.link_type == NoteLinkType.referenced,
        )
    ).all()
    return {row.source_note_id for row in rows}


def test_a_new_note_can_be_blank(session: Session, user: User) -> None:
    note = create_note(
        session=session, current_user=user, payload=NoteCreate(title="Untitled note")
    )

    assert note.content == ""
    assert note.word_count == 0


def test_content_can_be_cleared(session: Session, user: User) -> None:
    note_id = _note(session, user, "Draft", "some words")

    note = update_note(
        session=session, current_user=user, note_id=note_id, payload=NoteUpdate(content="")
    )

    assert note.content == ""


def test_a_link_written_before_its_target_resolves_when_the_target_is_created(
    session: Session, user: User
) -> None:
    source = _note(session, user, "Trip plans", "See [[Packing list]] first.")

    target = _note(session, user, "Packing list")

    assert _links_to(session, target) == {source}


def test_renaming_a_note_to_a_linked_title_connects_the_link(session: Session, user: User) -> None:
    source = _note(session, user, "Trip plans", "See [[Packing list]] first.")
    target = _note(session, user, "Packing")

    update_note(
        session=session,
        current_user=user,
        note_id=target,
        payload=NoteUpdate(title="Packing list"),
    )

    assert _links_to(session, target) == {source}


def test_renaming_a_note_away_drops_the_links_to_its_old_title(
    session: Session, user: User
) -> None:
    target = _note(session, user, "Packing list")
    _note(session, user, "Trip plans", "See [[Packing list]] first.")

    update_note(
        session=session, current_user=user, note_id=target, payload=NoteUpdate(title="Gear")
    )

    assert _links_to(session, target) == set()


def test_a_note_with_a_related_link_from_a_linking_note_still_saves(
    session: Session, user: User
) -> None:
    # The table holds one link per note pair: a "related" link must not get a second one
    target = _note(session, user, "Packing")
    source = create_note(
        session=session,
        current_user=user,
        payload=NoteCreate(
            title="Trip plans", content="See [[Packing list]].", linked_note_ids=[target]
        ),
    )

    update_note(
        session=session, current_user=user, note_id=target, payload=NoteUpdate(title="Packing list")
    )
    update_note(
        session=session, current_user=user, note_id=target, payload=NoteUpdate(content="socks")
    )

    session.expire_all()
    links = session.exec(select(NoteLinks).where(NoteLinks.target_note_id == target)).all()
    assert [(link.source_note_id, link.link_type) for link in links] == [
        (source.id, NoteLinkType.related)
    ]


def test_an_autosave_that_keeps_the_title_does_not_rescan_incoming_links(
    session: Session, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    note_id = _note(session, user, "Packing list")
    calls: list[int] = []
    monkeypatch.setattr(
        note_service,
        "apply_incoming_wiki_links",
        lambda **kwargs: calls.append(kwargs["target_note"].id),
    )

    # The editor sends the title with every autosave, unchanged or differing only in case
    update_note(
        session=session,
        current_user=user,
        note_id=note_id,
        payload=NoteUpdate(title="Packing list", content="socks"),
    )
    update_note(
        session=session,
        current_user=user,
        note_id=note_id,
        payload=NoteUpdate(title="packing LIST"),
    )

    assert calls == []


def test_another_users_link_never_points_at_this_users_note(session: Session, user: User) -> None:
    other = crud.create_user(
        session=session,
        user_create=UserCreate(email="late-links-other@example.com", password="secure-password"),
    )
    _note(session, other, "Their trip", "See [[Packing list]].")

    target = _note(session, user, "Packing list")

    assert _links_to(session, target) == set()


def test_a_link_written_while_its_target_was_trashed_resolves_on_restore(
    session: Session, user: User
) -> None:
    target = _note(session, user, "Trip plans")
    soft_delete_note(session=session, current_user=user, note_id=target)
    source = _note(session, user, "Ideas", "See [[Trip plans]]")
    assert _links_to(session, target) == set()

    restore_note(session=session, current_user=user, note_id=target)

    assert _links_to(session, target) == {source}
