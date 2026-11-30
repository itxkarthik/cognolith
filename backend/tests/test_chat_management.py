import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlmodel import Session, col, select

from app import crud
from app.core.config import settings
from app.main import app
from app.models.chat import ChatGenerationStatus, ChatMessages, ChatSession
from app.models.user import User, UserCreate
from app.schemas.chat import ChatSessionUpdate
from app.services import chat_generation
from app.services.chat_generation import (
    create_edited_messages,
    create_generation_messages,
    generation_coordinator,
)
from app.services.chat_service import (
    delete_chat_session,
    export_chat_markdown,
    list_chat_sessions,
    update_chat_session,
)

PASSWORD = "secure-password"


def _user(session: Session, email: str = "chats@example.com") -> User:
    return crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))


def _chat(session: Session, user: User, title: str = "Chat") -> ChatSession:
    chat_session = ChatSession(user_id=user.id, title=title)
    session.add(chat_session)
    session.commit()
    session.refresh(chat_session)
    return chat_session


def _ask(
    session: Session,
    user: User,
    chat_session: ChatSession,
    question: str,
    answer: str = "An answer",
    status: ChatGenerationStatus = ChatGenerationStatus.completed,
) -> tuple[ChatMessages, ChatMessages]:
    asked, reply, _ = create_generation_messages(
        session=session, user=user, chat_session=chat_session, content=question
    )
    _finish(session, reply, answer, status)
    return asked, reply


def _finish(
    session: Session, reply: ChatMessages, answer: str, status: ChatGenerationStatus
) -> None:
    assert reply.id is not None and reply.session_id is not None
    generation_coordinator.finish(session_id=reply.session_id, message_id=reply.id)
    reply.content = answer
    reply.generation_status = status
    session.add(reply)
    session.commit()


def _contents(session: Session, chat_session: ChatSession) -> list[str]:
    return list(
        session.exec(
            select(ChatMessages.content)
            .where(ChatMessages.session_id == chat_session.id)
            .order_by(col(ChatMessages.id))
        ).all()
    )


def test_editing_a_question_replaces_it_and_what_followed(session: Session) -> None:
    user = _user(session)
    chat_session = _chat(session, user)
    other = _chat(session, user, "Other")
    first, _ = _ask(session, user, chat_session, "First question", "First answer")
    _ask(session, user, chat_session, "Second question", "Second answer")
    _ask(session, user, other, "Elsewhere", "Untouched")
    assert first.id is not None

    edited, reply, _ = create_edited_messages(
        session=session,
        user=user,
        chat_session=chat_session,
        message_id=first.id,
        content="First question, reworded",
    )
    _finish(session, reply, "New answer", ChatGenerationStatus.completed)

    assert _contents(session, chat_session) == ["First question, reworded", "New answer"]
    assert edited.id is not None and edited.id > first.id
    assert _contents(session, other) == ["Elsewhere", "Untouched"]


def test_an_edit_that_loses_the_race_keeps_the_chat(session: Session) -> None:
    user = _user(session)
    chat_session = _chat(session, user)
    first, _ = _ask(session, user, chat_session, "Question", "Answer")
    assert chat_session.id is not None and first.id is not None
    generation_coordinator.start(session_id=chat_session.id, message_id=10**9)
    try:
        with pytest.raises(HTTPException) as raised:
            create_edited_messages(
                session=session,
                user=user,
                chat_session=chat_session,
                message_id=first.id,
                content="Edited",
            )
        assert raised.value.status_code == 409
    finally:
        generation_coordinator.finish(session_id=chat_session.id, message_id=10**9)
    session.expire_all()
    assert _contents(session, chat_session) == ["Question", "Answer"]


def test_only_this_chats_questions_can_be_edited(session: Session) -> None:
    user = _user(session)
    chat_session = _chat(session, user)
    other = _chat(session, user, "Other")
    _, reply = _ask(session, user, chat_session, "Question")
    elsewhere, _ = _ask(session, user, other, "Elsewhere")
    for message in (reply, elsewhere):
        assert message.id is not None
        with pytest.raises(HTTPException) as raised:
            create_edited_messages(
                session=session,
                user=user,
                chat_session=chat_session,
                message_id=message.id,
                content="Edited",
            )
        assert raised.value.status_code == 404
    assert _contents(session, other) == ["Elsewhere", "An answer"]


def test_update_renames_pins_and_sets_then_clears_the_model(session: Session) -> None:
    user = _user(session)
    chat_session = _chat(session, user, "Old")
    assert chat_session.id is not None
    update = ChatSessionUpdate.model_validate(
        {"title": "New", "is_pinned": True, "llm_model": "llama3.2:3b"}
    )
    updated = update_chat_session(
        session=session, current_user=user, chat_session_id=chat_session.id, payload=update
    )
    assert (updated.title, updated.is_pinned, updated.llm_model) == ("New", True, "llama3.2:3b")

    # Only the model can be cleared; an absent field is left alone
    clear = ChatSessionUpdate.model_validate({"llm_model": None, "title": None})
    updated = update_chat_session(
        session=session, current_user=user, chat_session_id=chat_session.id, payload=clear
    )
    assert (updated.title, updated.is_pinned, updated.llm_model) == ("New", True, None)

    stranger = _user(session, "stranger@example.com")
    with pytest.raises(HTTPException):
        update_chat_session(
            session=session, current_user=stranger, chat_session_id=chat_session.id, payload=update
        )


def test_the_chat_model_is_used_for_its_replies(session: Session) -> None:
    user = _user(session)
    chat_session = _chat(session, user)
    question, _ = _ask(session, user, chat_session, "Question")
    assert user.id is not None and chat_session.id is not None and question.id is not None
    default = chat_generation._load_reply_context(
        user_id=user.id, session_id=chat_session.id, question_id=question.id
    )
    chat_session.llm_model = "chosen-model:1b"
    session.add(chat_session)
    session.commit()
    chosen = chat_generation._load_reply_context(
        user_id=user.id, session_id=chat_session.id, question_id=question.id
    )
    assert chosen.llm_config.model == "chosen-model:1b"
    assert default.llm_config.model != "chosen-model:1b"


def test_search_finds_titles_and_messages_and_pinned_come_first(session: Session) -> None:
    user = _user(session)
    stranger = _user(session, "stranger@example.com")
    titled = _chat(session, user, "Kubernetes notes")
    talked = _chat(session, user, "Untitled")
    _ask(session, user, talked, "How do pods restart in kubernetes?")
    _chat(session, user, "Unrelated")
    theirs = _chat(session, stranger, "Kubernetes too")
    pinned = _chat(session, user, "Pinned, old")
    pinned.is_pinned = True
    session.add(pinned)
    session.commit()

    found, total = list_chat_sessions(session=session, current_user=user, search="KUBERNETES")
    assert total == 2
    assert {item.id for item in found} == {titled.id, talked.id}
    assert theirs.id not in {item.id for item in found}
    # A literal %, not a wildcard
    assert list_chat_sessions(session=session, current_user=user, search="%")[1] == 0

    everything, _ = list_chat_sessions(session=session, current_user=user)
    assert everything[0].id == pinned.id


def test_delete_removes_the_chat_but_not_while_a_reply_is_written(session: Session) -> None:
    user = _user(session)
    chat_session = _chat(session, user)
    _ask(session, user, chat_session, "Question")
    assert chat_session.id is not None
    chat_id = chat_session.id

    generation_coordinator.start(session_id=chat_id, message_id=10**9)
    try:
        with pytest.raises(HTTPException) as raised:
            delete_chat_session(session=session, current_user=user, chat_session_id=chat_id)
        assert raised.value.status_code == 409
    finally:
        generation_coordinator.finish(session_id=chat_id, message_id=10**9)

    stranger = _user(session, "stranger@example.com")
    with pytest.raises(HTTPException):
        delete_chat_session(session=session, current_user=stranger, chat_session_id=chat_id)

    delete_chat_session(session=session, current_user=user, chat_session_id=chat_id)
    session.expire_all()
    assert session.get(ChatSession, chat_id) is None
    assert not session.exec(select(ChatMessages).where(ChatMessages.session_id == chat_id)).all()


def test_export_has_questions_and_finished_answers(session: Session) -> None:
    user = _user(session)
    chat_session = _chat(session, user, "Trip plans")
    _ask(session, user, chat_session, "Where to go?", "Lisbon")
    _ask(session, user, chat_session, "When?", "half-written", ChatGenerationStatus.failed)
    assert chat_session.id is not None
    session.expire_all()

    markdown = export_chat_markdown(
        session=session, current_user=user, chat_session_id=chat_session.id
    )
    assert markdown.startswith("# Trip plans\n")
    assert markdown.index("Where to go?") < markdown.index("Lisbon") < markdown.index("When?")
    assert "half-written" not in markdown


def test_the_api_validates_and_exports(session: Session) -> None:
    _user(session)
    stranger = _user(session, "stranger@example.com")
    chat_session = _chat(session, stranger, "Someone else's")
    client = TestClient(app)
    client.post(
        f"{settings.API_V1_STR}/login/access-token",
        data={"username": "chats@example.com", "password": PASSWORD},
    ).raise_for_status()
    client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    theirs = f"{settings.API_V1_STR}/chat/sessions/{chat_session.id}"
    assert client.patch(theirs, json={"title": "Mine now"}).status_code in {403, 404}
    assert client.get(f"{theirs}/export").status_code in {403, 404}
    assert client.delete(theirs).status_code in {403, 404}

    created = client.post(f"{settings.API_V1_STR}/chat/sessions", json={"title": "API chat"})
    assert created.status_code in {200, 201}, created.text
    path = f"{settings.API_V1_STR}/chat/sessions/{created.json()['id']}"
    assert client.patch(path, json={"llm_model": "bad model; rm"}).status_code == 422
    assert client.patch(path, json={"title": ""}).status_code == 422
    renamed = client.patch(path, json={"title": "Renamed", "llm_model": "qwen2.5:7b"})
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["llm_model"] == "qwen2.5:7b"

    exported = client.get(f"{path}/export")
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/markdown")
    assert exported.text.startswith("# Renamed")

    assert client.delete(path).status_code == 204
    assert client.get(path).status_code == 404


def test_a_retried_earlier_answer_survives_an_edit_and_exports_beside_its_question(
    session: Session,
) -> None:
    from app.services.chat_generation import create_retry_message

    user = _user(session)
    chat_session = _chat(session, user)
    _, failed = _ask(session, user, chat_session, "Q1", "broken", ChatGenerationStatus.failed)
    second, _ = _ask(session, user, chat_session, "Q2", "A2")
    assert failed.id is not None and second.id is not None and chat_session.id is not None
    _, retry, _ = create_retry_message(
        session=session, user=user, chat_session=chat_session, failed_message_id=failed.id
    )
    _finish(session, retry, "A1 retried", ChatGenerationStatus.completed)
    session.expire_all()

    # The retry is newer than Q2 but shown above it, beside Q1
    markdown = export_chat_markdown(session=session, current_user=user, chat_session_id=chat_session.id)
    assert markdown.index("Q1") < markdown.index("A1 retried") < markdown.index("Q2")

    _, reply, _ = create_edited_messages(
        session=session, user=user, chat_session=chat_session, message_id=second.id, content="Q2 again"
    )
    _finish(session, reply, "A2 again", ChatGenerationStatus.completed)
    assert _contents(session, chat_session) == ["Q1", "broken", "A1 retried", "Q2 again", "A2 again"]
