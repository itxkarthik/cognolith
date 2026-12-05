import logging
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Response
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from app.api.deps import CurrentUser, SessionDep
from app.models.chat import ChatGenerationStatus, ChatMessages, ChatRole, ChatSession
from app.schemas.chat import (
    ChatCreate,
    ChatMessageCreate,
    ChatMessageResponse,
    ChatResponse,
    ChatSessionSummary,
    ChatSessionUpdate,
    ChatSources,
)
from app.schemas.error import StandardErrorResponse
from app.schemas.note import NoteResponse
from app.services.chat_generation import (
    editable_question,
    ensure_no_active_generation,
    ensure_retryable,
    generation_coordinator,
    stream_edited_reply,
    stream_new_reply,
    stream_retry_reply,
    with_sse_keepalive,
)
from app.services.chat_service import (
    convert_chat_to_note,
    create_chat_session,
    delete_chat_session,
    export_chat_markdown,
    get_chat_session_by_id,
    list_chat_sessions,
    send_message_and_get_response,
    update_chat_session,
)
from app.services.note_service import get_note_by_id

logger = logging.getLogger(__name__)


async def _stream_generated_chat_response(
    events: AsyncGenerator[str, None],
) -> AsyncGenerator[str, None]:
    yield ": connected\n\n"
    async for event in with_sse_keepalive(events):
        yield event


# no-transform stops gzip compression in the Next.js proxy from buffering the stream;
# X-Accel-Buffering does the same for nginx.
SSE_RESPONSE_HEADERS = {
    "Cache-Control": "no-cache, no-store, no-transform",
    "X-Accel-Buffering": "no",
}

router = APIRouter(prefix="/chat", tags=["chat"])


class ChatSessionListResponse(BaseModel):
    data: list[ChatSessionSummary]
    count: int
    page_size: int
    has_more: bool


class ConvertChatToNoteRequest(BaseModel):
    title: str | None = Field(default=None, max_length=500)
    folder_id: int | None = None


def _to_chat_message_response(message: ChatMessages) -> ChatMessageResponse:
    return ChatMessageResponse(
        id=_require_id(message.id, "Chat message"),
        session_id=_require_id(message.session_id, "Chat session"),
        role=(message.role.value if isinstance(message.role, ChatRole) else str(message.role)),
        content=message.content,
        model_used=message.model_used,
        tokens_used=message.tokens_used,
        response_time_ms=message.response_time_ms,
        sources=ChatSources.model_validate(message.sources) if message.sources else None,
        generation_status=(
            message.generation_status.value
            if isinstance(message.generation_status, ChatGenerationStatus)
            else message.generation_status
        ),
        generation_error=message.generation_error,
        generation_metadata=message.generation_metadata,
        generation_started_at=message.generation_started_at,
        generation_completed_at=message.generation_completed_at,
        created_at=message.created_at,
        updated_at=message.updated_at,
    )


def _to_chat_response(chat_session: ChatSession) -> ChatResponse:
    return ChatResponse(
        id=_require_id(chat_session.id, "Chat session"),
        user_id=_require_id(chat_session.user_id, "User"),
        title=chat_session.title,
        description=chat_session.description,
        is_archived=chat_session.is_archived,
        is_pinned=chat_session.is_pinned,
        llm_model=chat_session.llm_model,
        last_message_at=chat_session.last_message_at,
        created_at=chat_session.created_at,
        updated_at=chat_session.updated_at,
        messages=[_to_chat_message_response(message) for message in chat_session.messages],
    )


def _require_id(value: int | None, entity_name: str) -> int:
    if value is None:
        raise RuntimeError(f"{entity_name} must be persisted before serialization")
    return value


def _to_note_response(note: Any) -> NoteResponse:
    return NoteResponse(
        id=note.id,
        user_id=note.user_id,
        folder_id=note.folder_id,
        title=note.title,
        content=note.content,
        content_type=note.content_type,
        summary=note.summary,
        keywords=note.keywords or [],
        tag_ids=[tag.id for tag in note.tags],
        linked_note_ids=[link.target_note_id for link in note.source_links],
        version=note.version,
        revision=note.revision,
        is_favorite=note.is_favorite,
        is_archived=note.is_archived,
        is_pinned=note.is_pinned,
        is_deleted=note.is_deleted,
        linked_document_id=note.linked_document_id,
        linked_chat_session_id=note.linked_chat_session_id,
        created_at=note.created_at,
        updated_at=note.updated_at,
    )


@router.post(
    path="/sessions",
    response_model=ChatResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def create_chat_session_endpoint(
    *, session: SessionDep, current_user: CurrentUser, body: ChatCreate
) -> Any:
    chat_session = create_chat_session(session=session, current_user=current_user, payload=body)
    return _to_chat_response(chat_session)


@router.get(
    path="/sessions",
    response_model=ChatSessionListResponse,
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "Invalid query parameters",
        },
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def list_chat_sessions_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    search: str | None = Query(default=None, max_length=200),
) -> Any:
    sessions, count = list_chat_sessions(
        session=session,
        current_user=current_user,
        skip=skip,
        limit=limit,
        search=search,
    )
    has_more = (skip + limit) < count
    return ChatSessionListResponse(
        data=sessions,
        count=count,
        page_size=limit,
        has_more=has_more,
    )


@router.get(
    path="/sessions/{session_id}",
    response_model=ChatResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Chat session not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def get_chat_session_endpoint(
    *, session: SessionDep, current_user: CurrentUser, session_id: int
) -> Any:
    chat_session = get_chat_session_by_id(
        session=session,
        current_user=current_user,
        chat_session_id=session_id,
    )
    return _to_chat_response(chat_session)


@router.patch(path="/sessions/{session_id}", response_model=ChatResponse)
def update_chat_session_endpoint(
    *, session: SessionDep, current_user: CurrentUser, session_id: int, body: ChatSessionUpdate
) -> Any:
    """Rename, pin, archive or choose the model of a chat."""
    chat_session = update_chat_session(
        session=session, current_user=current_user, chat_session_id=session_id, payload=body
    )
    return _to_chat_response(chat_session)


@router.delete(path="/sessions/{session_id}", status_code=204)
def delete_chat_session_endpoint(
    *, session: SessionDep, current_user: CurrentUser, session_id: int
) -> Response:
    delete_chat_session(session=session, current_user=current_user, chat_session_id=session_id)
    return Response(status_code=204)


@router.get(path="/sessions/{session_id}/export", response_class=PlainTextResponse)
def export_chat_session_endpoint(
    *, session: SessionDep, current_user: CurrentUser, session_id: int
) -> PlainTextResponse:
    markdown = export_chat_markdown(
        session=session, current_user=current_user, chat_session_id=session_id
    )
    return PlainTextResponse(
        markdown,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="chat-{session_id}.md"'},
    )


@router.post(
    path="/sessions/{session_id}/messages",
    response_model=ChatMessageResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Chat session not found"},
        409: {
            "model": StandardErrorResponse,
            "description": "A reply is already being generated",
        },
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
        503: {"model": StandardErrorResponse, "description": "LLM service unavailable"},
    },
)
def send_message_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    session_id: int,
    body: ChatMessageCreate,
) -> Any:
    _, assistant_message = send_message_and_get_response(
        session=session,
        current_user=current_user,
        chat_session_id=session_id,
        payload=body,
    )
    return _to_chat_message_response(assistant_message)


@router.post(
    path="/sessions/{session_id}/messages/stream",
    responses={
        200: {"description": "Server-Sent Events stream of chat response"},
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Chat session not found"},
        409: {
            "model": StandardErrorResponse,
            "description": "A reply is already being generated",
        },
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
        503: {"model": StandardErrorResponse, "description": "LLM service unavailable"},
    },
)
def stream_message_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    session_id: int,
    body: ChatMessageCreate,
) -> StreamingResponse:
    """
    Stream the reply as Server-Sent Events, each `event: <name>` with a JSON `data` line.

    Events: `generation_started`, `retrieval_complete`, `token` (a `delta` of text),
    `answer_reset` (discard the text so far), `sources`, then one of `completed`,
    `cancelled` or `error`, which ends the stream. Comment lines keep the
    connection alive.
    """
    if current_user.id is None:
        raise ValueError("Authenticated user has no id")
    get_chat_session_by_id(session=session, current_user=current_user, chat_session_id=session_id)
    if body.note_id is not None:
        # 404 for a note that isn't the user's, before anything is written
        get_note_by_id(session=session, current_user=current_user, note_id=body.note_id)
    ensure_no_active_generation(session_id)
    return StreamingResponse(
        _stream_generated_chat_response(
            stream_new_reply(
                user_id=current_user.id,
                session_id=session_id,
                content=body.content,
                focus_note_id=body.note_id,
            )
        ),
        media_type="text/event-stream",
        headers=SSE_RESPONSE_HEADERS,
    )


@router.post(path="/sessions/{session_id}/messages/{message_id}/cancel")
def cancel_message_endpoint(
    *, session: SessionDep, current_user: CurrentUser, session_id: int, message_id: int
) -> dict[str, str]:
    get_chat_session_by_id(session=session, current_user=current_user, chat_session_id=session_id)
    message = session.get(ChatMessages, message_id)
    if message is None or message.session_id != session_id or message.role != ChatRole.assistant:
        raise HTTPException(status_code=404, detail="Assistant message not found")
    if not generation_coordinator.cancel(message_id):
        raise HTTPException(status_code=409, detail="This reply is not currently generating.")
    return {"message": "Cancellation requested."}


@router.post(path="/sessions/{session_id}/messages/{message_id}/edit/stream")
def edit_message_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    session_id: int,
    message_id: int,
    body: ChatMessageCreate,
) -> StreamingResponse:
    """Replace a question and everything after it, then stream the new answer (SSE as above)."""
    if current_user.id is None:
        raise ValueError("Authenticated user has no id")
    get_chat_session_by_id(session=session, current_user=current_user, chat_session_id=session_id)
    editable_question(session=session, chat_session_id=session_id, message_id=message_id)
    ensure_no_active_generation(session_id)
    return StreamingResponse(
        _stream_generated_chat_response(
            stream_edited_reply(
                user_id=current_user.id,
                session_id=session_id,
                message_id=message_id,
                content=body.content,
            )
        ),
        media_type="text/event-stream",
        headers=SSE_RESPONSE_HEADERS,
    )


@router.post(path="/sessions/{session_id}/messages/{message_id}/retry/stream")
def retry_message_endpoint(
    *, session: SessionDep, current_user: CurrentUser, session_id: int, message_id: int
) -> StreamingResponse:
    if current_user.id is None:
        raise ValueError("Authenticated user has no id")
    chat_session = get_chat_session_by_id(
        session=session, current_user=current_user, chat_session_id=session_id
    )
    ensure_retryable(session=session, chat_session=chat_session, failed_message_id=message_id)
    return StreamingResponse(
        _stream_generated_chat_response(
            stream_retry_reply(
                user_id=current_user.id, session_id=session_id, failed_message_id=message_id
            )
        ),
        media_type="text/event-stream",
        headers=SSE_RESPONSE_HEADERS,
    )


@router.post(
    path="/sessions/{session_id}/to-note",
    response_model=NoteResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Chat session not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def convert_chat_to_note_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    session_id: int,
    body: ConvertChatToNoteRequest,
) -> Any:
    note = convert_chat_to_note(
        session=session,
        current_user=current_user,
        chat_session_id=session_id,
        title=body.title,
        folder_id=body.folder_id,
    )
    return _to_note_response(note)
