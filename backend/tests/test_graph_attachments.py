"""The graph's documents and tags, and suggested links between notes."""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import crud
from app.core.config import settings
from app.main import app
from app.models.document import Document
from app.models.note import NoteLinks, Notes, NoteTagRelations, NoteTags
from app.models.user import User, UserCreate
from app.schemas.note import NoteCreate
from app.services.note_service import create_note, get_graph_attachments, suggest_links

EMAIL = "graph@example.com"
PASSWORD = "secure-password"


@pytest.fixture
def user(session: Session) -> User:
    return crud.create_user(session=session, user_create=UserCreate(email=EMAIL, password=PASSWORD))


def _note(session: Session, user: User, title: str, content: str = "", linked_document_id: int | None = None) -> int:
    payload = NoteCreate(title=title, content=content, linked_document_id=linked_document_id)
    note = create_note(session=session, current_user=user, payload=payload)
    assert note.id is not None
    return note.id


def _document(session: Session, user: User, title: str, is_deleted: bool = False) -> int:
    document = Document(
        user_id=user.id,
        title=title,
        file_name=title,
        file_path=f"/nowhere/{title}",
        file_size=1,
        file_type="csv",
        mime_type="text/csv",
        status="completed",
        content="",
        is_deleted=is_deleted,
    )
    session.add(document)
    session.commit()
    assert document.id is not None
    return document.id


def _tag(session: Session, user: User, name: str, *note_ids: int) -> int:
    assert user.id is not None
    tag = NoteTags(user_id=user.id, name=name)
    session.add(tag)
    session.commit()
    session.add_all(NoteTagRelations(note_id=note_id, tag_id=tag.id) for note_id in note_ids)
    session.commit()
    return tag.id


def test_attachments_pair_notes_with_their_document_and_tags(session: Session, user: User) -> None:
    budget = _document(session, user, "budget.csv")
    _document(session, user, "old.csv", is_deleted=True)
    trip = _note(session, user, "Trip plans", linked_document_id=budget)
    review = _note(session, user, "Weekly review")
    travel = _tag(session, user, "travel", trip, review)

    notes = list(session.exec(select(Notes).where(Notes.user_id == user.id)).all())
    documents, tags, note_documents, note_tags = get_graph_attachments(session=session, current_user=user, notes=notes)

    assert [d.title for d in documents] == ["budget.csv"]
    assert [t.name for t in tags] == ["travel"]
    assert note_documents == [(trip, budget)]
    assert sorted(note_tags) == sorted([(trip, travel), (review, travel)])


def test_suggestions_are_unlinked_live_notes_that_mention_the_title(session: Session, user: User) -> None:
    trip = _note(session, user, "Trip plans")
    mentions = _note(session, user, "Weekly review", "Re-read trip plans before Friday.")
    linked = _note(session, user, "Packing", "See Trip plans.")
    _note(session, user, "Unrelated", "Groceries.")
    session.add(NoteLinks(source_note_id=trip, target_note_id=linked))
    session.commit()

    assert [n.id for n in suggest_links(session=session, current_user=user, note_id=trip)] == [mentions]


def test_a_very_short_title_suggests_nothing(session: Session, user: User) -> None:
    short = _note(session, user, "AI")
    _note(session, user, "Reading", "AI papers to read.")

    assert suggest_links(session=session, current_user=user, note_id=short) == []


def test_the_routes_return_attachments_and_suggestions(session: Session, user: User) -> None:
    trip = _note(session, user, "Trip plans")
    _note(session, user, "Weekly review", "Trip plans are close.")
    client = TestClient(app)
    client.post(f"{settings.API_V1_STR}/login/access-token", data={"username": EMAIL, "password": PASSWORD}).raise_for_status()

    graph = client.get(f"{settings.API_V1_STR}/notes/graph/all").json()
    assert {"documents", "tags", "note_documents", "note_tags"} <= graph.keys()
    suggestions = client.get(f"{settings.API_V1_STR}/notes/{trip}/link-suggestions").json()
    assert [s["title"] for s in suggestions] == ["Weekly review"]
