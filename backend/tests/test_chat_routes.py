from datetime import UTC, datetime
from unittest import TestCase

import pytest

from app.api.routes.chat import (
    _stream_generated_chat_response,
    _to_chat_message_response,
)
from app.models.chat import ChatGenerationStatus, ChatMessages, ChatRole
from app.services.chat_generation import encode_sse


class ChatRouteSerializationTests(TestCase):
    def test_serializes_enum_role_as_api_value(self) -> None:
        now = datetime.now(UTC)
        message = ChatMessages(
            id=1,
            session_id=2,
            role=ChatRole.user,
            content="Hello",
            created_at=now,
            updated_at=now,
        )

        response = _to_chat_message_response(message)

        self.assertEqual(response.role, "user")

    def test_serializes_assistant_generation_lifecycle(self) -> None:
        now = datetime.now(UTC)
        message = ChatMessages(
            id=3,
            session_id=2,
            role=ChatRole.assistant,
            content="Partial",
            generation_status=ChatGenerationStatus.cancelled,
            generation_error=None,
            generation_metadata={"repair_attempted": False},
            generation_started_at=now,
            generation_completed_at=now,
            created_at=now,
            updated_at=now,
        )

        response = _to_chat_message_response(message)

        assert response.generation_status == "cancelled"
        assert response.generation_metadata == {"repair_attempted": False}


def test_structured_sse_uses_named_json_event() -> None:
    event = encode_sse("token", {"message_id": 2, "delta": "hello\nworld"})

    assert event.startswith("event: token\n")
    assert '"delta":"hello\\nworld"' in event
    assert event.endswith("\n\n")


@pytest.mark.asyncio
async def test_generated_chat_stream_opens_before_generation_events() -> None:
    async def generated_events():
        yield encode_sse("token", {"message_id": 2, "delta": "Ready"})
        yield encode_sse("completed", {"message": {"id": 2}})

    stream = _stream_generated_chat_response(generated_events())

    assert await anext(stream) == ": connected\n\n"
    remaining = [event async for event in stream]
    assert remaining[0].startswith("event: token")
    assert remaining[-1].startswith("event: completed")
