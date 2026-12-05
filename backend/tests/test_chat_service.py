from datetime import timedelta
from types import SimpleNamespace
from typing import cast
from unittest import TestCase
from unittest.mock import patch

from fastapi import HTTPException
from sqlmodel import Session

from app.ai.rag import RAGResult
from app.core.exceptions import AIServiceUnavailableError
from app.models.chat import ChatMessages, ChatRole
from app.models.user import User
from app.schemas.chat import ChatMessageCreate
from app.services.chat_service import send_message_and_get_response


class FakeSession:
    def __init__(self) -> None:
        self.added: list[object] = []
        self.commit_count = 0
        self.rollback_count = 0

    def add(self, value: object) -> None:
        self.added.append(value)

    def commit(self) -> None:
        self.commit_count += 1

    def rollback(self) -> None:
        self.rollback_count += 1

    def refresh(self, _: object) -> None:
        return None


def _chat_context() -> tuple[FakeSession, SimpleNamespace, SimpleNamespace]:
    return (
        FakeSession(),
        SimpleNamespace(id=1),
        SimpleNamespace(id=7, title="Test chat", last_message_at=None),
    )


class ChatServiceTests(TestCase):
    def test_unavailable_ai_does_not_persist_partial_conversation(self) -> None:
        session, current_user, chat_session = _chat_context()

        with (
            patch(
                "app.services.chat_service.get_chat_session_by_id",
                return_value=chat_session,
            ),
            patch(
                "app.services.chat_service._invoke_rag",
                side_effect=ConnectionError("Ollama is down"),
            ),
            patch("app.services.chat_service._acquire_chat_generation_lock"),
        ):
            with self.assertRaises(AIServiceUnavailableError):
                send_message_and_get_response(
                    session=cast(Session, session),
                    current_user=cast(User, current_user),
                    chat_session_id=chat_session.id,
                    payload=ChatMessageCreate(content="Hello", role="user"),
                )

        self.assertEqual(session.added, [])
        self.assertEqual(session.commit_count, 0)
        self.assertEqual(session.rollback_count, 1)

    def test_successful_chat_commits_user_and_assistant_together(self) -> None:
        session, current_user, chat_session = _chat_context()

        with (
            patch(
                "app.services.chat_service.get_chat_session_by_id",
                return_value=chat_session,
            ),
            patch(
                "app.services.chat_service._invoke_rag",
                return_value=RAGResult(
                    answer="Grounded answer",
                    sources={"documents": [], "chunks": []},
                    generated_tokens=42,
                ),
            ),
            patch("app.services.chat_service._acquire_chat_generation_lock"),
        ):
            user_message, assistant_message = send_message_and_get_response(
                session=cast(Session, session),
                current_user=cast(User, current_user),
                chat_session_id=chat_session.id,
                payload=ChatMessageCreate(content="Hello", role="user"),
            )

        self.assertEqual(user_message.content, "Hello")
        self.assertEqual(assistant_message.content, "Grounded answer")
        # The model's reported token count, not a word count
        self.assertEqual(assistant_message.tokens_used, 42)
        self.assertEqual(session.commit_count, 1)
        self.assertEqual(session.rollback_count, 0)
        self.assertEqual(session.added, [user_message, assistant_message, chat_session])

    def test_chat_history_passes_assistant_source_metadata_to_rag(self) -> None:
        session, current_user, chat_session = _chat_context()
        chat_session.messages = [
            ChatMessages(id=1, session_id=7, role=ChatRole.user, content="What are my projects?"),
            ChatMessages(
                id=2,
                session_id=7,
                role=ChatRole.assistant,
                content="GoTorrent [1]",
                sources={
                    "documents": [{"document_id": 22}],
                    "chunks": [],
                    "notes": [],
                },
            ),
        ]

        with (
            patch(
                "app.services.chat_service.get_chat_session_by_id",
                return_value=chat_session,
            ),
            patch(
                "app.services.chat_service._invoke_rag",
                return_value=RAGResult(
                    answer="Grounded answer",
                    sources={"documents": [], "chunks": [], "notes": []},
                ),
            ) as invoke_rag,
            patch("app.services.chat_service._acquire_chat_generation_lock"),
        ):
            send_message_and_get_response(
                session=cast(Session, session),
                current_user=cast(User, current_user),
                chat_session_id=chat_session.id,
                payload=ChatMessageCreate(content="Tell me more about the project", role="user"),
            )

        history = invoke_rag.call_args.kwargs["conversation_history"]
        self.assertEqual(history[-1]["sources"]["documents"][0]["document_id"], 22)

    def test_concurrent_send_is_rejected_before_rag_runs(self) -> None:
        session, current_user, chat_session = _chat_context()

        with (
            patch(
                "app.services.chat_service.get_chat_session_by_id",
                return_value=chat_session,
            ),
            patch(
                "app.services.chat_service._acquire_chat_generation_lock",
                side_effect=HTTPException(
                    status_code=409,
                    detail="A reply is already being generated for this chat session.",
                ),
            ),
            patch("app.services.chat_service._invoke_rag") as invoke_rag,
        ):
            with self.assertRaises(HTTPException) as raised:
                send_message_and_get_response(
                    session=cast(Session, session),
                    current_user=cast(User, current_user),
                    chat_session_id=chat_session.id,
                    payload=ChatMessageCreate(content="Hello", role="user"),
                )

        self.assertEqual(raised.exception.status_code, 409)
        invoke_rag.assert_not_called()
        self.assertEqual(session.added, [])
        self.assertEqual(session.commit_count, 0)

    def test_last_message_time_is_recorded_in_utc(self) -> None:
        session, current_user, chat_session = _chat_context()

        with (
            patch(
                "app.services.chat_service.get_chat_session_by_id",
                return_value=chat_session,
            ),
            patch(
                "app.services.chat_service._invoke_rag",
                return_value=RAGResult(
                    answer="Grounded answer",
                    sources={"documents": [], "chunks": []},
                    generated_tokens=42,
                ),
            ),
            patch("app.services.chat_service._acquire_chat_generation_lock"),
        ):
            send_message_and_get_response(
                session=cast(Session, session),
                current_user=cast(User, current_user),
                chat_session_id=chat_session.id,
                payload=ChatMessageCreate(content="Hello", role="user"),
            )

        self.assertEqual(chat_session.last_message_at.utcoffset(), timedelta(0))


class ChatMessageContentTests(TestCase):
    def test_questions_about_sql_and_code_comments_are_accepted(self) -> None:
        for question in (
            "How do I write a UNION SELECT in Postgres?",
            "Explain /* comments */ in CSS",
            "What does x = 1 -- \nmean in SQL?",
        ):
            self.assertEqual(ChatMessageCreate(content=question).content, question)

    def test_line_breaks_in_a_question_are_kept(self) -> None:
        question = "Sort this list:\n- pears\n- apples\n\n  indented line"
        self.assertEqual(ChatMessageCreate(content=question).content, question)

    def test_script_markup_is_still_refused(self) -> None:
        with self.assertRaises(ValueError):
            ChatMessageCreate(content="<script>alert(1)</script>")
