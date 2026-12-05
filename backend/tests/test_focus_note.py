""" "Ask about this note": the note is always the answer's first source, and only the owner's."""

from collections.abc import AsyncIterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, col, select

from app import crud
from app.ai.rag import PreparedRAGResponse, RAGContextSource, _with_focus_note
from app.core.config import settings
from app.main import app
from app.models.chat import ChatGenerationStatus, ChatMessages, ChatRole, ChatSession
from app.models.note import Notes
from app.models.user import User, UserCreate
from app.services import chat_generation

API = settings.API_V1_STR
PASSWORD = "secure-password"


def _user(session: Session, email: str) -> User:
    return crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))


def _note(session: Session, user: User, title: str, *, deleted: bool = False) -> Notes:
    note = Notes(user_id=user.id, title=title, content=f"{title} body", is_deleted=deleted)
    session.add(note)
    session.commit()
    session.refresh(note)
    return note


def _source(citation_id: int, source_type: str, source_id: int) -> RAGContextSource:
    return RAGContextSource(
        citation_id=citation_id,
        source_type=source_type,
        source_id=source_id,
        title=f"{source_type} {source_id}",
        content="match",
        vector_score=0.8,
        hybrid_score=0.8,
    )


def test_the_focused_note_comes_first_once(session: Session) -> None:
    user = _user(session, "focus@example.com")
    note = _note(session, user, "Trip plans")
    assert user.id is not None and note.id is not None
    found = [_source(1, "document", 7), _source(2, "note", note.id)]

    sources = _with_focus_note(session=session, user_id=user.id, note_id=note.id, sources=found)

    assert [(s.citation_id, s.source_type, s.source_id) for s in sources] == [
        (1, "note", note.id),
        (2, "document", 7),
    ]
    assert sources[0].content == "Trip plans body" and sources[0].origin == "focus"


def test_another_users_or_a_trashed_note_is_not_added(session: Session) -> None:
    owner = _user(session, "owner@example.com")
    other = _user(session, "other@example.com")
    theirs = _note(session, other, "Their secrets")
    trashed = _note(session, owner, "Old", deleted=True)
    assert owner.id is not None and theirs.id is not None and trashed.id is not None
    found = [_source(1, "document", 7)]

    for note_id in (theirs.id, trashed.id):
        sources = _with_focus_note(
            session=session, user_id=owner.id, note_id=note_id, sources=found
        )
        assert [(s.source_type, s.source_id) for s in sources] == [("document", 7)]


def test_asking_about_another_users_note_is_not_found(session: Session) -> None:
    _user(session, "asker@example.com")
    other = _user(session, "victim@example.com")
    theirs = _note(session, other, "Private")
    browser = TestClient(app)
    login = browser.post(
        f"{API}/login/access-token", data={"username": "asker@example.com", "password": PASSWORD}
    )
    assert login.status_code == 200
    headers = {settings.CSRF_HEADER_NAME: browser.cookies.get(settings.CSRF_COOKIE_NAME) or ""}
    chat = browser.post(f"{API}/chat/sessions", json={"title": "Q"}, headers=headers)
    assert chat.status_code == 200

    response = browser.post(
        f"{API}/chat/sessions/{chat.json()['id']}/messages/stream",
        json={"content": "What does it say?", "note_id": theirs.id},
        headers=headers,
    )

    assert response.status_code == 404


class _QuietModel:
    def __init__(self, **_: object) -> None:
        self.usage = type("Usage", (), {"generated_tokens": 1})()

    async def stream_response(self, *, messages: object) -> AsyncIterator[str]:
        del messages
        yield "ok"


async def _drain(stream: AsyncIterator[str]) -> None:
    async for _ in stream:
        pass


@pytest.mark.asyncio
async def test_a_retry_or_an_edit_still_reads_the_note(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = _user(session, "retry-focus@example.com")
    chat = ChatSession(user_id=user.id, title="Trip plans")
    session.add(chat)
    session.commit()
    assert user.id is not None and chat.id is not None
    focus: list[int | None] = []

    def prepared(**kwargs: Any) -> PreparedRAGResponse:
        focus.append(kwargs.get("focus_note_id"))
        return PreparedRAGResponse(
            messages=[], context_sources=[], context_chunks=[], grounded=False, diagnostics={}
        )

    monkeypatch.setattr(chat_generation, "LLMService", _QuietModel)
    monkeypatch.setattr(chat_generation, "_prepare_rag_in_own_session", prepared)

    await _drain(
        chat_generation.stream_new_reply(
            user_id=user.id, session_id=chat.id, content="When?", focus_note_id=42
        )
    )
    session.expire_all()
    question, reply = session.exec(
        select(ChatMessages)
        .where(ChatMessages.session_id == chat.id)
        .order_by(col(ChatMessages.id))
    ).all()
    assert question.role == ChatRole.user and reply.id is not None and question.id is not None
    reply.generation_status = ChatGenerationStatus.failed
    session.add(reply)
    session.commit()

    await _drain(
        chat_generation.stream_retry_reply(
            user_id=user.id, session_id=chat.id, failed_message_id=reply.id
        )
    )
    await _drain(
        chat_generation.stream_edited_reply(
            user_id=user.id, session_id=chat.id, message_id=question.id, content="When, exactly?"
        )
    )

    assert focus == [42, 42, 42]
