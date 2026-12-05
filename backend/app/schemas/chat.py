from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils.sanitization import sanitize_plain_text, strip_all_html
from app.utils.validators import validate_no_sql_injection, validate_no_xss


class ChatCreate(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    description: str | None = None

    @field_validator("title", "description", mode="before")
    @classmethod
    def sanitize_strings(cls, value: str | None) -> str | None:
        if value is None:
            return value
        validate_no_xss(value)
        validate_no_sql_injection(value)
        return sanitize_plain_text(value)


class ChatSessionUpdate(BaseModel):
    """Only the fields sent change; `llm_model: null` returns to the default model."""

    title: str | None = Field(default=None, min_length=1, max_length=255)
    is_pinned: bool | None = None
    is_archived: bool | None = None
    llm_model: str | None = Field(
        default=None, min_length=1, max_length=100, pattern=r"^[A-Za-z0-9._:/@-]+$"
    )

    @field_validator("title", mode="before")
    @classmethod
    def sanitize_title(cls, value: str | None) -> str | None:
        if value is None:
            return value
        validate_no_xss(value)
        return sanitize_plain_text(value)


class ChatMessageCreate(BaseModel):
    content: str = Field(min_length=1)
    role: Literal["user", "assistant", "system"] = "user"
    # A note the question is about ("Ask about this note"): always given to the model
    note_id: int | None = Field(default=None, gt=0)

    @field_validator("content", mode="before")
    @classmethod
    def sanitize_content(cls, value: str) -> str:
        # No SQL pattern check: questions about SQL or code comments are normal here, and the
        # text only ever reaches the database through parameterized queries. Line breaks stay:
        # a pasted list or snippet must reach the model as written
        validate_no_xss(value)
        return strip_all_html(value)


class ChatSourceDocument(BaseModel):
    document_id: int
    title: str
    chunk_count: int
    max_score: float | None
    citation_ids: list[int] = Field(default_factory=list)
    origin: Literal["vector", "inventory", "lexical", "hybrid"] = "vector"


class ChatSourceChunk(BaseModel):
    chunk_id: int
    document_id: int
    document_title: str
    chunk_index: int
    chunk_end_index: int | None = None
    score: float | None
    hybrid_score: float | None = None
    preview: str
    citation_id: int | None = None
    origin: Literal["vector", "inventory", "lexical", "hybrid"] = "vector"


class ChatSourceNote(BaseModel):
    note_id: int
    title: str
    score: float | None
    hybrid_score: float | None = None
    preview: str
    citation_id: int | None = None
    origin: Literal["vector", "inventory", "lexical", "hybrid"] = "vector"


class ChatSources(BaseModel):
    documents: list[ChatSourceDocument] = Field(default_factory=list)
    chunks: list[ChatSourceChunk] = Field(default_factory=list)
    notes: list[ChatSourceNote] = Field(default_factory=list)


class ChatMessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, protected_namespaces=())

    id: int
    session_id: int
    role: str
    content: str
    model_used: str | None = None
    tokens_used: int | None = None
    response_time_ms: int | None = None
    sources: ChatSources | None = None
    generation_status: str | None = None
    generation_error: str | None = None
    generation_metadata: dict | None = None
    generation_started_at: datetime | None = None
    generation_completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class ChatMessagePreview(BaseModel):
    role: str
    # The start of the message, enough for a one- or two-line preview
    content: str


class ChatSessionSummary(BaseModel):
    """A chat session as listed in the sidebar: no messages, just their count and the last."""

    id: int
    user_id: int
    title: str | None = None
    description: str | None = None
    is_archived: bool
    is_pinned: bool
    llm_model: str | None = None
    last_message_at: datetime
    created_at: datetime
    updated_at: datetime
    message_count: int
    last_message: ChatMessagePreview | None = None


class ChatResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    title: str | None = None
    description: str | None = None
    is_archived: bool
    is_pinned: bool
    llm_model: str | None = None
    last_message_at: datetime
    created_at: datetime
    updated_at: datetime
    messages: list[ChatMessageResponse] = Field(default_factory=list)
