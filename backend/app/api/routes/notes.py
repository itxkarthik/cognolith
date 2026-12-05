from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, File, Form, Query, Response, UploadFile

from app.api.deps import CurrentUser, SessionDep
from app.models.note import Notes
from app.models.user import Message
from app.schemas.error import StandardErrorResponse
from app.schemas.graph import (
    GraphAllResponse,
    GraphDocumentNode,
    GraphMembership,
    GraphNodeResponse,
    GraphResponse,
    GraphTagNode,
    LinkSuggestion,
    NoteLinkResponse,
)
from app.schemas.note import (
    DailyNoteRequest,
    DailyNoteSettings,
    FolderCreate,
    FolderResponse,
    FolderUpdate,
    MarkdownImportResult,
    MarkdownImportSkip,
    NoteCreate,
    NoteFromTemplate,
    NoteList,
    NoteResponse,
    NoteUpdate,
    NoteVersionResponse,
    NoteVersionRestore,
    NoteVersionSummary,
    TagCreate,
    TagMerge,
    TagResponse,
    TagUpdate,
    TemplateCreate,
    TemplateResponse,
    TemplateUpdate,
)
from app.services import markdown_vault, template_service
from app.services.note_service import (
    create_folder,
    create_note,
    create_note_link,
    create_tag,
    delete_folder,
    delete_note_link,
    delete_tag,
    get_full_user_graph,
    get_graph_attachments,
    get_note_by_id,
    get_note_graph,
    get_note_version,
    list_folders,
    list_note_versions,
    list_notes,
    list_tags,
    merge_tag,
    rebuild_wiki_links,
    restore_note_version,
    save_note_version,
    soft_delete_note,
    suggest_links,
    update_folder,
    update_note,
    update_tag,
)

router = APIRouter(prefix="/notes", tags=["notes"])


def to_note_response(note: Notes) -> NoteResponse:
    return NoteResponse(
        id=_require_id(note.id, "Note"),
        user_id=_require_id(note.user_id, "User"),
        folder_id=note.folder_id,
        title=note.title,
        content=note.content,
        content_type=note.content_type,
        summary=note.summary,
        keywords=note.keywords or [],
        tag_ids=[tag.id for tag in note.tags],
        linked_note_ids=[
            _require_id(link.target_note_id, "Linked note") for link in note.source_links
        ],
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


def _require_id(value: int | None, entity_name: str) -> int:
    if value is None:
        raise RuntimeError(f"{entity_name} must be persisted before serialization")
    return value


@router.post(
    path="",
    response_model=NoteResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
@router.post(path="/", response_model=NoteResponse, include_in_schema=False)
def create_note_endpoint(
    *, session: SessionDep, current_user: CurrentUser, body: NoteCreate
) -> Any:
    note = create_note(session=session, current_user=current_user, payload=body)
    return to_note_response(note)


@router.get(
    path="",
    response_model=NoteList,
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "Invalid query parameters",
        },
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
@router.get(path="/", response_model=NoteList, include_in_schema=False)
def read_notes(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    folder_id: int | None = Query(default=None),
    tag_id: int | None = Query(default=None),
    search: str | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
) -> Any:
    notes, total = list_notes(
        session=session,
        current_user=current_user,
        folder_id=folder_id,
        tag_id=tag_id,
        search=search,
        skip=skip,
        limit=limit,
    )
    has_more = (skip + limit) < total
    return NoteList(
        data=[to_note_response(note) for note in notes],
        count=total,
        page_size=limit,
        has_more=has_more,
    )


@router.get(
    path="/folders",
    response_model=list[FolderResponse],
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_folders(*, session: SessionDep, current_user: CurrentUser) -> Any:
    return list_folders(session=session, current_user=current_user)


@router.get(
    path="/tags",
    response_model=list[TagResponse],
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_tags(*, session: SessionDep, current_user: CurrentUser) -> Any:
    return list_tags(session=session, current_user=current_user)


_TEMPLATE_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": StandardErrorResponse, "description": "Authentication required"},
    404: {"model": StandardErrorResponse, "description": "Template not found"},
}


@router.get(path="/templates", response_model=list[TemplateResponse], responses=_TEMPLATE_RESPONSES)
def read_templates(*, session: SessionDep, current_user: CurrentUser) -> Any:
    return template_service.list_templates(session=session, current_user=current_user)


@router.post(path="/templates", response_model=TemplateResponse, responses=_TEMPLATE_RESPONSES)
def create_template_endpoint(
    *, session: SessionDep, current_user: CurrentUser, body: TemplateCreate
) -> Any:
    """Save a template; `{{date}}` and `{{title}}` in its content are filled in on use."""
    return template_service.create_template(
        session=session, current_user=current_user, payload=body
    )


@router.patch(
    path="/templates/{template_id}", response_model=TemplateResponse, responses=_TEMPLATE_RESPONSES
)
def update_template_endpoint(
    *, session: SessionDep, current_user: CurrentUser, template_id: int, body: TemplateUpdate
) -> Any:
    return template_service.update_template(
        session=session, current_user=current_user, template_id=template_id, payload=body
    )


@router.delete(
    path="/templates/{template_id}", response_model=Message, responses=_TEMPLATE_RESPONSES
)
def delete_template_endpoint(
    *, session: SessionDep, current_user: CurrentUser, template_id: int
) -> Any:
    template_service.delete_template(
        session=session, current_user=current_user, template_id=template_id
    )
    return Message(message="Template deleted")


@router.post(
    path="/templates/{template_id}/notes",
    response_model=NoteResponse,
    responses=_TEMPLATE_RESPONSES,
)
def create_note_from_template_endpoint(
    *, session: SessionDep, current_user: CurrentUser, template_id: int, body: NoteFromTemplate
) -> Any:
    """Create a note from a template, titled `title` or the template's name."""
    note = template_service.create_note_from_template(
        session=session, current_user=current_user, template_id=template_id, payload=body
    )
    return to_note_response(note)


@router.post(path="/daily", response_model=NoteResponse, responses=_TEMPLATE_RESPONSES)
def open_daily_note_endpoint(
    *, response: Response, session: SessionDep, current_user: CurrentUser, body: DailyNoteRequest
) -> Any:
    """Open the daily note for `date`, creating it (201) from the daily template if needed."""
    note, created = template_service.open_daily_note(
        session=session, current_user=current_user, day=body.date
    )
    if created:
        response.status_code = 201
    return to_note_response(note)


@router.get(path="/daily/settings", response_model=DailyNoteSettings, responses=_TEMPLATE_RESPONSES)
def read_daily_settings(*, session: SessionDep, current_user: CurrentUser) -> Any:
    return template_service.get_daily_settings(session=session, current_user=current_user)


@router.patch(
    path="/daily/settings",
    response_model=DailyNoteSettings,
    responses={
        **_TEMPLATE_RESPONSES,
        404: {"model": StandardErrorResponse, "description": "Folder or template not found"},
    },
)
def update_daily_settings(
    *, session: SessionDep, current_user: CurrentUser, body: DailyNoteSettings
) -> Any:
    """Choose the daily-notes folder (none: a "Daily" folder) and template (none: a heading)."""
    return template_service.update_daily_settings(
        session=session, current_user=current_user, payload=body
    )


@router.get(
    path="/export",
    response_class=Response,
    responses={
        200: {"content": {"application/zip": {}}, "description": "A zip of Markdown files"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        404: {"model": StandardErrorResponse, "description": "Note or folder not found"},
    },
)
def export_notes_markdown(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    folder_id: int | None = None,
    note_id: int | None = None,
) -> Response:
    """Download one note, a folder (with its subfolders) or every note as Markdown."""
    data = markdown_vault.export_markdown(
        session=session, current_user=current_user, folder_id=folder_id, note_id=note_id
    )
    filename = markdown_vault.export_filename(datetime.now(UTC))
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post(
    path="/import",
    response_model=MarkdownImportResult,
    responses={
        400: {"model": StandardErrorResponse, "description": "Not a usable archive"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        404: {"model": StandardErrorResponse, "description": "Folder not found"},
    },
)
def import_notes_markdown(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    file: UploadFile = File(...),
    folder_id: int | None = Form(default=None),
) -> Any:
    """
    Import a .zip of Markdown files (an Obsidian vault, say) or one .md file. Folders
    in the zip become folders, front-matter `title` and `tags` are used, and
    [[wiki links]] become note links.
    """
    report = markdown_vault.import_markdown(
        session=session,
        current_user=current_user,
        data=file.file.read(),  # the request body limit already bounds the size
        filename=file.filename or "",
        folder_id=folder_id,
    )
    return MarkdownImportResult(
        notes_created=report.notes_created,
        folders_created=report.folders_created,
        tags_created=report.tags_created,
        skipped_count=report.skipped_count,
        skipped=[MarkdownImportSkip(path=path, reason=reason) for path, reason in report.skipped],
    )


@router.get(
    path="/{note_id}",
    response_model=NoteResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Note not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_note_by_id(*, session: SessionDep, current_user: CurrentUser, note_id: int) -> Any:
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    return to_note_response(note)


@router.patch(
    path="/{note_id}",
    response_model=NoteResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Note not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def update_note_endpoint(
    *, session: SessionDep, current_user: CurrentUser, note_id: int, body: NoteUpdate
) -> Any:
    note = update_note(session=session, current_user=current_user, note_id=note_id, payload=body)
    return to_note_response(note)


_VERSION_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": StandardErrorResponse, "description": "Authentication required"},
    404: {"model": StandardErrorResponse, "description": "Note or version not found"},
    500: {"model": StandardErrorResponse, "description": "Internal server error"},
}


@router.get(
    path="/{note_id}/versions",
    response_model=list[NoteVersionSummary],
    responses=_VERSION_RESPONSES,
)
def read_note_versions(*, session: SessionDep, current_user: CurrentUser, note_id: int) -> Any:
    """Earlier versions of the note, newest first."""
    return list_note_versions(session=session, current_user=current_user, note_id=note_id)


@router.post(
    path="/{note_id}/versions",
    response_model=NoteVersionSummary,
    status_code=201,
    responses=_VERSION_RESPONSES,
)
def save_note_version_endpoint(
    *, session: SessionDep, current_user: CurrentUser, note_id: int
) -> Any:
    """Keep the current text as a version; returns the newest one if it already matches."""
    return save_note_version(session=session, current_user=current_user, note_id=note_id)


@router.get(
    path="/{note_id}/versions/{version}",
    response_model=NoteVersionResponse,
    responses=_VERSION_RESPONSES,
)
def read_note_version(
    *, session: SessionDep, current_user: CurrentUser, note_id: int, version: int
) -> Any:
    return get_note_version(
        session=session, current_user=current_user, note_id=note_id, version=version
    )


@router.post(
    path="/{note_id}/versions/{version}/restore",
    response_model=NoteResponse,
    responses={
        **_VERSION_RESPONSES,
        409: {"model": StandardErrorResponse, "description": "The note changed since"},
    },
)
def restore_note_version_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    note_id: int,
    version: int,
    body: NoteVersionRestore,
) -> Any:
    note = restore_note_version(
        session=session,
        current_user=current_user,
        note_id=note_id,
        version=version,
        expected_revision=body.expected_revision,
    )
    return to_note_response(note)


@router.delete(
    path="/{note_id}",
    response_model=Message,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Note not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def delete_note_endpoint(*, session: SessionDep, current_user: CurrentUser, note_id: int) -> Any:
    soft_delete_note(session=session, current_user=current_user, note_id=note_id)
    return Message(message="Note deleted successfully")


@router.post(
    path="/folders",
    response_model=FolderResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def create_folder_endpoint(
    *, session: SessionDep, current_user: CurrentUser, body: FolderCreate
) -> Any:
    return create_folder(session=session, current_user=current_user, payload=body)


@router.patch(
    path="/folders/{folder_id}",
    response_model=FolderResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        404: {"model": StandardErrorResponse, "description": "Folder not found"},
        409: {
            "model": StandardErrorResponse,
            "description": "Name taken in the target folder, or a move into its own subfolder",
        },
        422: {"model": StandardErrorResponse, "description": "Validation error"},
    },
)
def update_folder_endpoint(
    *, session: SessionDep, current_user: CurrentUser, folder_id: int, body: FolderUpdate
) -> Any:
    """Rename, restyle or move a folder."""
    return update_folder(
        session=session, current_user=current_user, folder_id=folder_id, payload=body
    )


@router.delete(
    path="/folders/{folder_id}",
    response_model=Message,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        404: {"model": StandardErrorResponse, "description": "Folder not found"},
    },
)
def delete_folder_endpoint(
    *, session: SessionDep, current_user: CurrentUser, folder_id: int
) -> Any:
    """Delete a folder and its subfolders; their notes go to the trash."""
    delete_folder(session=session, current_user=current_user, folder_id=folder_id)
    return Message(message="Folder deleted; its notes are in the trash")


@router.post(
    path="/tags",
    response_model=TagResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def create_tag_endpoint(*, session: SessionDep, current_user: CurrentUser, body: TagCreate) -> Any:
    return create_tag(session=session, current_user=current_user, payload=body)


_TAG_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": StandardErrorResponse, "description": "Authentication required"},
    404: {"model": StandardErrorResponse, "description": "Tag not found"},
    500: {"model": StandardErrorResponse, "description": "Internal server error"},
}


@router.patch(
    path="/tags/{tag_id}",
    response_model=TagResponse,
    responses={
        **_TAG_RESPONSES,
        409: {"model": StandardErrorResponse, "description": "Another tag has that name"},
    },
)
def update_tag_endpoint(
    *, session: SessionDep, current_user: CurrentUser, tag_id: int, body: TagUpdate
) -> Any:
    """Rename, recolour or describe a tag."""
    return update_tag(session=session, current_user=current_user, tag_id=tag_id, payload=body)


@router.delete(path="/tags/{tag_id}", response_model=Message, responses=_TAG_RESPONSES)
def delete_tag_endpoint(*, session: SessionDep, current_user: CurrentUser, tag_id: int) -> Any:
    """Delete a tag; it is removed from its notes, which are otherwise unchanged."""
    delete_tag(session=session, current_user=current_user, tag_id=tag_id)
    return Message(message="Tag deleted")


@router.post(path="/tags/{tag_id}/merge", response_model=TagResponse, responses=_TAG_RESPONSES)
def merge_tag_endpoint(
    *, session: SessionDep, current_user: CurrentUser, tag_id: int, body: TagMerge
) -> Any:
    """Move the tag's notes to `into_tag_id` and delete the tag; returns the remaining tag."""
    return merge_tag(
        session=session, current_user=current_user, tag_id=tag_id, into_tag_id=body.into_tag_id
    )


# ==================== Knowledge Graph Endpoints ====================


@router.post(
    path="/graph/rebuild",
    response_model=Message,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def rebuild_graph_endpoint(*, session: SessionDep, current_user: CurrentUser) -> Any:
    """Rebuild graph edges from Obsidian-style wiki links in note content."""
    added, removed = rebuild_wiki_links(session=session, current_user=current_user)
    return Message(message=f"Graph rebuilt: {added} links added, {removed} removed")


@router.get(
    path="/{note_id}/graph",
    response_model=GraphResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Note not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def get_note_graph_endpoint(*, session: SessionDep, current_user: CurrentUser, note_id: int) -> Any:
    """
    Get knowledge graph for a specific note.
    Returns the note and all directly connected notes (depth=1) with their links.
    """
    nodes, edges = get_note_graph(session=session, current_user=current_user, note_id=note_id)

    node_responses = [GraphNodeResponse.model_validate(node) for node in nodes]
    edge_responses = [NoteLinkResponse.model_validate(edge) for edge in edges]

    return GraphResponse(nodes=node_responses, edges=edge_responses, center_node_id=note_id)


@router.get(
    path="/graph/all",
    response_model=GraphAllResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def get_full_graph_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    limit: int = Query(default=500, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
) -> Any:
    """
    Get full knowledge graph for the user with pagination.
    Returns all notes and their interconnections.
    """
    nodes, edges = get_full_user_graph(
        session=session, current_user=current_user, limit=limit, offset=offset
    )

    node_responses = [GraphNodeResponse.model_validate(node) for node in nodes]
    edge_responses = [NoteLinkResponse.model_validate(edge) for edge in edges]

    documents, tags, note_documents, note_tags = get_graph_attachments(
        session=session, current_user=current_user, notes=nodes
    )

    has_more = len(nodes) == limit
    return GraphAllResponse(
        nodes=node_responses,
        edges=edge_responses,
        documents=[
            GraphDocumentNode(id=d.id or 0, title=d.title, file_type=d.file_type) for d in documents
        ],
        tags=[GraphTagNode(id=tag.id, name=tag.name) for tag in tags],
        note_documents=[GraphMembership(note_id=n, target_id=d) for n, d in note_documents],
        note_tags=[GraphMembership(note_id=n, target_id=tag) for n, tag in note_tags],
        has_more=has_more,
    )


@router.get(
    path="/{note_id}/link-suggestions",
    response_model=list[LinkSuggestion],
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        404: {"model": StandardErrorResponse, "description": "Note not found"},
    },
)
def link_suggestions_endpoint(
    *, session: SessionDep, current_user: CurrentUser, note_id: int
) -> Any:
    """Notes that mention this note's title without linking to it."""
    notes = suggest_links(session=session, current_user=current_user, note_id=note_id)
    return [LinkSuggestion(id=note.id or 0, title=note.title) for note in notes]


@router.post(
    path="/{source_id}/links/{target_id}",
    response_model=Message,
    responses={
        400: {"model": StandardErrorResponse, "description": "Invalid link"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Note not found"},
        409: {"model": StandardErrorResponse, "description": "Link already exists"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def create_link_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    source_id: int,
    target_id: int,
    link_type: str = Query(default="related", pattern="^(related|referenced|parent|child)$"),
    description: str | None = Query(default=None),
) -> Any:
    """Create a link between two notes."""
    create_note_link(
        session=session,
        current_user=current_user,
        source_note_id=source_id,
        target_note_id=target_id,
        link_type=link_type,
        description=description,
    )
    return Message(message="Link created successfully")


@router.delete(
    path="/{source_id}/links/{target_id}",
    response_model=Message,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Link not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def delete_link_endpoint(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    source_id: int,
    target_id: int,
) -> Any:
    """Delete a link between two notes."""
    delete_note_link(
        session=session,
        current_user=current_user,
        source_note_id=source_id,
        target_note_id=target_id,
    )
    return Message(message="Link deleted successfully")
