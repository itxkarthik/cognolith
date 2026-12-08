"""Markdown notes are stored as typed; only HTML notes go through the HTML sanitizer."""

import pytest
from sqlmodel import Session

from app import crud
from app.models.user import User, UserCreate
from app.schemas.note import NoteCreate, NoteUpdate
from app.services.note_service import create_note, update_note

MARKDOWN = "> A cluster of 2f + 1 nodes tolerates f failures.\n\nIf a < b && b > c -> pick a.\n\n```html\n<div class=\"x\">kept</div>\n```"


@pytest.fixture
def user(session: Session) -> User:
    return crud.create_user(
        session=session,
        user_create=UserCreate(email="markdown-content@example.com", password="secure-password"),
    )


def test_markdown_is_saved_exactly_as_typed(session: Session, user: User) -> None:
    note = create_note(
        session=session, current_user=user, payload=NoteCreate(title="Quotes", content=MARKDOWN)
    )
    assert note.content == MARKDOWN
    assert note.content_preview is not None and "a < b && b > c" in note.content_preview

    assert note.id is not None
    updated = update_note(
        session=session,
        current_user=user,
        note_id=note.id,
        payload=NoteUpdate(content=MARKDOWN + "\n\n> again"),
    )
    assert updated.content == MARKDOWN + "\n\n> again"


def test_html_notes_are_still_sanitized(session: Session, user: User) -> None:
    note = create_note(
        session=session,
        current_user=user,
        payload=NoteCreate(title="Rich", content="<p>ok</p><blink>gone</blink>", content_type="html"),
    )
    assert note.content == "<p>ok</p>gone"
