from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils.sanitization import sanitize_plain_text
from app.utils.validators import validate_no_sql_injection, validate_no_xss


class FolderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    name: str
    description: str | None = None
    parent_folder_id: int | None = None
    color: str | None = None
    icon: str | None = None
    emoji: str | None = None
    created_at: datetime
    updated_at: datetime


class TagResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    name: str
    color: str | None = None
    description: str | None = None
    created_at: datetime


class FolderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = None
    parent_folder_id: int | None = None
    color: str | None = Field(default=None, max_length=20)
    icon: str | None = Field(default=None, max_length=50)
    emoji: str | None = Field(default=None, max_length=10)

    @field_validator("name", "description", "color", "icon", "emoji", mode="before")
    @classmethod
    def sanitize_strings(cls, value: str | None) -> str | None:
        if value is None:
            return value
        # Check for XSS patterns first
        validate_no_xss(value)
        # Then sanitize
        return sanitize_plain_text(value)


class FolderUpdate(BaseModel):
    """Fields left out are unchanged; `parent_folder_id: null` moves the folder to the root."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    parent_folder_id: int | None = None
    color: str | None = Field(default=None, max_length=20)
    icon: str | None = Field(default=None, max_length=50)
    emoji: str | None = Field(default=None, max_length=10)

    @field_validator("name", "description", "color", "icon", "emoji", mode="before")
    @classmethod
    def sanitize_strings(cls, value: str | None) -> str | None:
        if value is None:
            return value
        validate_no_xss(value)
        return sanitize_plain_text(value)


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    color: str | None = Field(default=None, max_length=20)
    description: str | None = None

    @field_validator("name", "color", "description", mode="before")
    @classmethod
    def sanitize_strings(cls, value: str | None) -> str | None:
        if value is None:
            return value
        # Check for XSS patterns first
        validate_no_xss(value)
        # Then sanitize
        return sanitize_plain_text(value)


class TagUpdate(BaseModel):
    """Fields left out are unchanged."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    color: str | None = Field(default=None, max_length=20)
    description: str | None = None

    @field_validator("name", "color", "description", mode="before")
    @classmethod
    def sanitize_strings(cls, value: str | None) -> str | None:
        if value is None:
            return value
        validate_no_xss(value)
        return sanitize_plain_text(value)


class TagMerge(BaseModel):
    # The tag that remains; the merged one's notes get it and the merged tag is deleted
    into_tag_id: int


class TemplateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=1000)
    # {{date}} and {{title}} are filled in when a note is made from it
    content: str = Field(min_length=1)

    @field_validator("name", "description", mode="before")
    @classmethod
    def sanitize_strings(cls, value: str | None) -> str | None:
        if value is None:
            return value
        validate_no_xss(value)
        return sanitize_plain_text(value)


class TemplateUpdate(TemplateCreate):
    name: str | None = Field(default=None, min_length=1, max_length=255)  # pyright: ignore[reportIncompatibleVariableOverride]
    content: str | None = Field(default=None, min_length=1)  # pyright: ignore[reportIncompatibleVariableOverride]


class TemplateResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None
    content: str
    usage_count: int
    created_at: datetime
    updated_at: datetime


class NoteFromTemplate(BaseModel):
    # The user's local date, which the server can't know
    date: date
    title: str | None = Field(default=None, min_length=1, max_length=500)
    folder_id: int | None = None


class DailyNoteRequest(BaseModel):
    date: date


class DailyNoteSettings(BaseModel):
    folder_id: int | None = None
    template_id: int | None = None


class MarkdownImportSkip(BaseModel):
    path: str
    reason: str


class MarkdownImportResult(BaseModel):
    notes_created: int
    folders_created: int
    tags_created: int
    skipped_count: int
    # The first 100 skipped files and why
    skipped: list[MarkdownImportSkip]


class NoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    # Empty is allowed: a new note starts blank instead of holding placeholder text
    content: str = ""
    folder_id: int | None = None
    content_type: str = Field(default="markdown", max_length=20)
    keywords: list[str] = Field(default_factory=list)
    tag_ids: list[int] = Field(default_factory=list)
    linked_note_ids: list[int] = Field(default_factory=list)
    is_favorite: bool = False
    is_pinned: bool = False
    linked_document_id: int | None = None
    linked_chat_session_id: int | None = None
    # Idempotency key: a create repeated with the same value returns the same note
    client_request_id: str | None = Field(
        default=None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9-]+$"
    )

    @field_validator("title", mode="before")
    @classmethod
    def sanitize_required_title(cls, value: str) -> str:
        # Check for XSS and SQL injection
        validate_no_xss(value)
        validate_no_sql_injection(value)
        return sanitize_plain_text(value)

    @field_validator("content", mode="before")
    @classmethod
    def sanitize_required_content(cls, value: str) -> str:
        validate_no_xss(value)
        # Sanitized in the service, which knows the content type: HTML escaping corrupts Markdown
        return value

    @field_validator("keywords", mode="before")
    @classmethod
    def sanitize_keywords(cls, value: list[str]) -> list[str]:
        result = []
        for keyword in value:
            validate_no_xss(keyword)
            validate_no_sql_injection(keyword)
            result.append(sanitize_plain_text(keyword))
        return result


class NoteUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    content: str | None = None
    folder_id: int | None = None
    content_type: str | None = Field(default=None, max_length=20)
    keywords: list[str] | None = None
    tag_ids: list[int] | None = None
    linked_note_ids: list[int] | None = None
    is_favorite: bool | None = None
    is_archived: bool | None = None
    is_pinned: bool | None = None
    linked_document_id: int | None = None
    linked_chat_session_id: int | None = None
    # The revision the client last saw; a different current revision is a 409 conflict.
    # Omitted, the update applies unconditionally.
    expected_revision: int | None = Field(default=None, ge=1)

    @field_validator("title", mode="before")
    @classmethod
    def sanitize_optional_title(cls, value: str | None) -> str | None:
        if value is None:
            return value
        validate_no_xss(value)
        validate_no_sql_injection(value)
        return sanitize_plain_text(value)

    @field_validator("content", mode="before")
    @classmethod
    def sanitize_optional_content(cls, value: str | None) -> str | None:
        if value is None:
            return value
        validate_no_xss(value)
        # Sanitized in the service, which knows the content type: HTML escaping corrupts Markdown
        return value

    @field_validator("keywords", mode="before")
    @classmethod
    def sanitize_keywords(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return value
        result = []
        for keyword in value:
            validate_no_xss(keyword)
            validate_no_sql_injection(keyword)
            result.append(sanitize_plain_text(keyword))
        return result


class NoteResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    folder_id: int | None = None
    title: str
    content: str
    content_type: str
    summary: str | None = None
    keywords: list[str]
    tag_ids: list[int] = Field(default_factory=list)
    linked_note_ids: list[int] = Field(default_factory=list)
    version: int
    revision: int
    is_favorite: bool
    is_archived: bool
    is_pinned: bool
    is_deleted: bool
    linked_document_id: int | None = None
    linked_chat_session_id: int | None = None
    created_at: datetime
    updated_at: datetime


class NoteVersionSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    version: int
    title: str
    created_at: datetime


class NoteVersionResponse(NoteVersionSummary):
    content: str


class NoteVersionRestore(BaseModel):
    # As in NoteUpdate: a different current revision is a 409 conflict
    expected_revision: int | None = Field(default=None, ge=1)


class NoteList(BaseModel):
    data: list[NoteResponse]
    count: int
    page_size: int
    has_more: bool
