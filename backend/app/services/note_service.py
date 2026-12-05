from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import ColumnElement, delete, func, insert, literal, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload
from sqlmodel import Session, col, or_, select

from app.core.exceptions import ConflictError
from app.models.document import Document
from app.models.note import (
    NoteFolders,
    NoteLinks,
    NoteLinkType,
    Notes,
    NoteTagRelations,
    NoteTags,
    NoteVersions,
)
from app.models.user import User
from app.schemas.note import (
    FolderCreate,
    FolderUpdate,
    NoteCreate,
    NoteUpdate,
    TagCreate,
    TagUpdate,
)
from app.utils.sanitization import strip_all_html
from app.utils.search import contains_ignoring_case
from app.utils.text_processing import (
    create_content_preview,
    extract_wiki_link_titles,
    markdown_to_plain_text,
    normalize_markdown,
)

# Autosave fires after every typing pause; one snapshot per window keeps history
# useful without a row per keystroke burst.
NOTE_VERSION_INTERVAL = timedelta(minutes=10)
NOTE_VERSION_RETENTION = 50
NOTE_CONFLICT_MESSAGE = (
    "This note was changed in another tab or device since you opened it. "
    "Load the latest version or overwrite it with yours."
)
_VERSIONED_FIELDS = {"title", "content"}
# Namespace of the per-user folder-tree lock (pg_advisory_xact_lock's first key)
_FOLDER_TREE_LOCK = 0x464F4C44  # "FOLD"
_FOLDER_NAME_MAX_LENGTH = 255


def create_note(*, session: Session, current_user: User, payload: NoteCreate) -> Notes:
    """
    Create a note with its tags and links in one transaction.

    A create sent again with the same `client_request_id` (an offline replay whose
    response was lost, or two tabs replaying) returns the note it already created.
    """
    user_id = _require_persisted_id(current_user.id, "User")
    request_id = payload.client_request_id
    if request_id is not None:
        created = _note_created_by(session=session, user_id=user_id, request_id=request_id)
        if created is not None:
            return created
    if payload.folder_id is not None:
        _lock_folder_tree(session=session, user_id=user_id)
    _validate_folder_access(session=session, user_id=user_id, folder_id=payload.folder_id)
    _validate_document_access(
        session=session, user_id=user_id, document_id=payload.linked_document_id
    )

    clean_content = (
        payload.content if payload.content_type == "html" else normalize_markdown(payload.content)
    )
    preview_source = (
        strip_all_html(clean_content)
        if payload.content_type == "html"
        else markdown_to_plain_text(clean_content)
    )
    note = Notes(
        user_id=user_id,
        folder_id=payload.folder_id,
        title=payload.title,
        content=clean_content,
        content_type=payload.content_type,
        content_preview=create_content_preview(preview_source, max_length=200),
        keywords=payload.keywords,
        is_favorite=payload.is_favorite,
        is_pinned=payload.is_pinned,
        linked_document_id=payload.linked_document_id,
        linked_chat_session_id=payload.linked_chat_session_id,
        word_count=len(preview_source.split()),
        char_count=len(preview_source),
        read_time_minutes=(max(1, len(preview_source.split()) // 200) if preview_source else 1),
        client_request_id=request_id,
    )
    try:
        session.add(note)
        session.flush()  # assigns the id the relationships refer to
        if payload.tag_ids:
            _apply_note_tags(session=session, user_id=user_id, note=note, tag_ids=payload.tag_ids)
        if payload.linked_note_ids:
            _apply_note_links(
                session=session,
                current_user=current_user,
                source_note=note,
                target_note_ids=payload.linked_note_ids,
            )
        _apply_wiki_links(
            session=session, current_user=current_user, source_note=note, content=clean_content
        )
        _apply_incoming_wiki_links(session=session, user_id=user_id, target_note=note)
        session.commit()
    except IntegrityError:
        session.rollback()
        # A concurrent send of the same create won the unique (user, request id) index
        created = (
            _note_created_by(session=session, user_id=user_id, request_id=request_id)
            if request_id is not None
            else None
        )
        if created is None:
            raise
        return created
    except BaseException:
        session.rollback()  # e.g. an invalid tag: no note without its relations
        raise

    note_id = _require_persisted_id(note.id, "Note")
    return get_note_by_id(session=session, current_user=current_user, note_id=note_id)


def _note_created_by(*, session: Session, user_id: int, request_id: str) -> Notes | None:
    """
    The note a create with this client request id already made, with its relations.
    Deleted since: 404, so a late replay doesn't bring it back.
    """
    note = (
        session.exec(
            select(Notes)
            .where(Notes.user_id == user_id, Notes.client_request_id == request_id)
            .options(joinedload(Notes.tags))  # pyright: ignore[reportArgumentType]
        )
        .unique()
        .first()
    )
    if note is not None and note.is_deleted:
        raise HTTPException(status_code=404, detail="Note not found")
    return note


def list_notes(
    *,
    session: Session,
    current_user: User,
    folder_id: int | None = None,
    tag_id: int | None = None,
    search: str | None = None,
    skip: int = 0,
    limit: int = 20,
) -> tuple[list[Notes], int]:
    """
    List notes with efficient database queries.

    Performance improvements:
    - Uses joinedload to eagerly fetch tags (prevents N+1 queries)
    - Uses SQL COUNT(*) for efficient counting (not fetching all rows)
    - Applies LIMIT/OFFSET at database level for pagination
    """
    # Build base statement with filters
    base_where = [Notes.user_id == current_user.id, col(Notes.is_deleted).is_not(True)]

    if folder_id is not None:
        base_where.append(Notes.folder_id == folder_id)

    if tag_id is not None:
        tagged_note_ids = select(NoteTagRelations.note_id).where(NoteTagRelations.tag_id == tag_id)
        base_where.append(col(Notes.id).in_(tagged_note_ids))

    if search:
        base_where.append(
            or_(
                contains_ignoring_case(Notes.title, search),
                contains_ignoring_case(Notes.content, search),
            )
        )

    # For counting: use SELECT COUNT(*) without joinedload
    count_statement = select(func.count()).select_from(Notes).where(*base_where)
    total_count = session.exec(count_statement).one() or 0

    # For fetching data: include eager loading and pagination
    statement = select(Notes).where(*base_where)
    statement = statement.options(joinedload(Notes.tags))  # pyright: ignore[reportArgumentType]
    statement = statement.order_by(col(Notes.updated_at).desc())
    statement = statement.limit(limit).offset(skip)

    notes = session.exec(statement).unique().all()

    return list(notes), total_count


def list_folders(*, session: Session, current_user: User) -> list[NoteFolders]:
    statement = (
        select(NoteFolders)
        .where(
            NoteFolders.user_id == current_user.id,
            col(NoteFolders.is_deleted).is_not(True),
        )
        .order_by(col(NoteFolders.sort_order).asc(), col(NoteFolders.name).asc())
    )
    return list(session.exec(statement).all())


def list_tags(*, session: Session, current_user: User) -> list[NoteTags]:
    statement = (
        select(NoteTags)
        .where(NoteTags.user_id == current_user.id)
        .order_by(col(NoteTags.name).asc())
    )
    return list(session.exec(statement).all())


def get_note_by_id(*, session: Session, current_user: User, note_id: int) -> Notes:
    note = (
        session.exec(
            select(Notes)
            .where(
                Notes.id == note_id,
                Notes.user_id == current_user.id,
                col(Notes.is_deleted).is_not(True),
            )
            .options(joinedload(Notes.tags))  # pyright: ignore[reportArgumentType]
        )
        .unique()
        .first()
    )
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    return note


def update_note(
    *,
    session: Session,
    current_user: User,
    note_id: int,
    payload: NoteUpdate,
    force_snapshot: bool = False,
) -> Notes:
    user_id = _require_persisted_id(current_user.id, "User")
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    update_data = payload.model_dump(exclude_unset=True, exclude={"expected_revision"})
    if not update_data:
        return note
    if update_data.get("folder_id") is not None:
        _lock_folder_tree(session=session, user_id=user_id)
    # Lock the row until commit and reload it: two saves made from one revision can't
    # both pass the check, and a waiting save snapshots the text and version it locked
    _lock_and_reload(session=session, note=note)
    if payload.expected_revision is not None and note.revision != payload.expected_revision:
        raise ConflictError(NOTE_CONFLICT_MESSAGE)

    _validate_folder_access(
        session=session, user_id=user_id, folder_id=update_data.get("folder_id")
    )
    _validate_document_access(
        session=session,
        user_id=user_id,
        document_id=update_data.get("linked_document_id"),
    )

    # Autosave sends the title every time: only a real rename re-points incoming [[links]]
    old_title = note.title
    if _should_snapshot(session=session, note=note, update_data=update_data, force=force_snapshot):
        _create_version_snapshot(session=session, note=note)
        note.version = (note.version or 1) + 1

    for field_name, value in update_data.items():
        if field_name in {"tag_ids", "linked_note_ids"}:
            continue
        if field_name == "content" and value is not None:
            resolved_content_type = update_data.get("content_type", note.content_type)
            cleaned = value if resolved_content_type == "html" else normalize_markdown(value)
            preview_source = (
                strip_all_html(cleaned)
                if resolved_content_type == "html"
                else markdown_to_plain_text(cleaned)
            )
            note.content = cleaned
            note.content_preview = create_content_preview(preview_source, max_length=200)
            note.word_count = len(preview_source.split())
            note.char_count = len(preview_source)
            note.read_time_minutes = (
                max(1, len(preview_source.split()) // 200) if preview_source else 1
            )
            continue
        setattr(note, field_name, value)

    note.last_edited_at = datetime.now(UTC)
    note.revision += 1

    # Tags and links are saved under the same row lock as the revision: committed
    # separately, an older save could overwrite them after a newer one finished
    if payload.tag_ids is not None:
        _apply_note_tags(session=session, user_id=user_id, note=note, tag_ids=payload.tag_ids)
    if payload.linked_note_ids is not None:
        _apply_note_links(
            session=session,
            current_user=current_user,
            source_note=note,
            target_note_ids=payload.linked_note_ids,
        )
    if payload.content is not None:
        _apply_wiki_links(
            session=session, current_user=current_user, source_note=note, content=note.content
        )
    if note.title.casefold() != old_title.casefold():
        _apply_incoming_wiki_links(session=session, user_id=user_id, target_note=note)

    # Snapshot, pruning, relationships and update commit together, so a failed update
    # leaves nothing half-applied
    session.add(note)
    _prune_version_history(session=session, note=note)
    session.commit()
    persisted_note_id = _require_persisted_id(note.id, "Note")
    return get_note_by_id(session=session, current_user=current_user, note_id=persisted_note_id)


def list_note_versions(*, session: Session, current_user: User, note_id: int) -> list[NoteVersions]:
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    return list(
        session.exec(
            select(NoteVersions)
            .where(col(NoteVersions.note_id) == note.id)
            .order_by(col(NoteVersions.version).desc(), col(NoteVersions.id).desc())
        ).all()
    )


def get_note_version(
    *, session: Session, current_user: User, note_id: int, version: int
) -> NoteVersions:
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    found = session.exec(
        select(NoteVersions)
        .where(col(NoteVersions.note_id) == note.id, col(NoteVersions.version) == version)
        .order_by(col(NoteVersions.id).desc())
        .limit(1)
    ).first()
    if not found:
        raise HTTPException(status_code=404, detail="Version not found")
    return found


def save_note_version(*, session: Session, current_user: User, note_id: int) -> NoteVersions:
    """Keep the note's current text as a version now, whatever the snapshot interval."""
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    _lock_and_reload(session=session, note=note)
    previous = _latest_version(session=session, note_id=_require_persisted_id(note.id, "Note"))
    if previous is not None and _same_text(previous, note):
        session.rollback()
        return previous
    saved = _create_version_snapshot(session=session, note=note)
    note.version = (note.version or 1) + 1
    session.add(note)
    _prune_version_history(session=session, note=note)
    session.commit()
    session.refresh(saved)
    return saved


def restore_note_version(
    *,
    session: Session,
    current_user: User,
    note_id: int,
    version: int,
    expected_revision: int | None,
) -> Notes:
    """Bring back a version's text; the text it replaces is kept as a version first."""
    found = get_note_version(
        session=session, current_user=current_user, note_id=note_id, version=version
    )
    return update_note(
        session=session,
        current_user=current_user,
        note_id=note_id,
        payload=NoteUpdate(
            title=found.title, content=found.content, expected_revision=expected_revision
        ),
        force_snapshot=True,
    )


def soft_delete_note(*, session: Session, current_user: User, note_id: int) -> None:
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    note.is_deleted = True
    note.deleted_at = datetime.now(UTC)
    session.add(note)
    session.commit()


def create_folder(*, session: Session, current_user: User, payload: FolderCreate) -> NoteFolders:
    user_id = _require_persisted_id(current_user.id, "User")
    _lock_folder_tree(session=session, user_id=user_id)
    _validate_folder_access(session=session, user_id=user_id, folder_id=payload.parent_folder_id)
    _ensure_folder_name_free(
        session=session, user_id=user_id, parent_id=payload.parent_folder_id, name=payload.name
    )
    folder = NoteFolders(
        user_id=user_id,
        name=payload.name,
        description=payload.description,
        parent_folder_id=payload.parent_folder_id,
        color=payload.color,
        icon=payload.icon,
        emoji=payload.emoji,
    )
    session.add(folder)
    session.commit()
    session.refresh(folder)
    return folder


def update_folder(
    *, session: Session, current_user: User, folder_id: int, payload: FolderUpdate
) -> NoteFolders:
    user_id = _require_persisted_id(current_user.id, "User")
    # Before the cycle check: two crossed moves would each pass it unserialized
    _lock_folder_tree(session=session, user_id=user_id)
    folder = _get_folder(session=session, user_id=user_id, folder_id=folder_id)
    changes = payload.model_dump(exclude_unset=True)
    if "name" in changes and changes["name"] is None:
        raise HTTPException(status_code=422, detail="Folder name cannot be empty")

    parent_id = changes.get("parent_folder_id", folder.parent_folder_id)
    if "parent_folder_id" in changes and parent_id is not None:
        _validate_folder_access(session=session, user_id=user_id, folder_id=parent_id)
        if parent_id in _folder_subtree_ids(session=session, user_id=user_id, root_id=folder_id):
            raise HTTPException(
                status_code=409, detail="A folder can't be moved into itself or its subfolders"
            )
    name = changes.get("name", folder.name)
    if name != folder.name or parent_id != folder.parent_folder_id:
        _ensure_folder_name_free(
            session=session, user_id=user_id, parent_id=parent_id, name=name, exclude_id=folder_id
        )

    for field, value in changes.items():
        setattr(folder, field, value)
    session.add(folder)
    session.commit()
    session.refresh(folder)
    return folder


def delete_folder(*, session: Session, current_user: User, folder_id: int) -> None:
    """
    Delete a folder and move its notes and subfolders up to its parent (the root for a
    top-level folder), in one transaction. Nothing inside is hidden or lost; a subfolder
    whose name is taken in the parent gets a numbered suffix.
    """
    user_id = _require_persisted_id(current_user.id, "User")
    # Before collecting the contents: nothing can be added to the folder meanwhile
    _lock_folder_tree(session=session, user_id=user_id)
    folder = _get_folder(session=session, user_id=user_id, folder_id=folder_id)
    parent_id = folder.parent_folder_id

    session.exec(
        update(Notes)
        .where(col(Notes.user_id) == user_id, col(Notes.folder_id) == folder_id)
        .values(folder_id=parent_id, revision=col(Notes.revision) + 1)
    )
    children = session.exec(
        select(NoteFolders)
        .where(NoteFolders.user_id == user_id, NoteFolders.parent_folder_id == folder_id)
        .order_by(col(NoteFolders.name).asc(), col(NoteFolders.id).asc())
    ).all()
    taken = _folder_names(session=session, user_id=user_id, parent_id=parent_id)
    for child in children:
        child.name = _unique_folder_name(child.name, taken)
        taken.add(child.name)
        child.parent_folder_id = parent_id
        session.add(child)
    # Write the moves first: `subfolders` cascades delete-orphan, so the folder must
    # have no children left when it is deleted
    session.flush()
    session.expire(folder, ["subfolders", "notes"])
    # The emptied row is removed rather than flagged: a flagged row would still hold
    # its name in the unique (user, name, parent) constraint
    session.delete(folder)
    session.commit()


def _get_folder(*, session: Session, user_id: int, folder_id: int) -> NoteFolders:
    folder = session.exec(
        select(NoteFolders).where(
            NoteFolders.id == folder_id,
            NoteFolders.user_id == user_id,
            col(NoteFolders.is_deleted).is_not(True),
        )
    ).first()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    return folder


def _in_folder_parent(parent_id: int | None) -> ColumnElement[bool]:
    column = col(NoteFolders.parent_folder_id)
    return column.is_(None) if parent_id is None else column == parent_id


def _folder_names(*, session: Session, user_id: int, parent_id: int | None) -> set[str]:
    # Soft-deleted rows count: the unique constraint covers them too
    return set(
        session.exec(
            select(NoteFolders.name).where(
                NoteFolders.user_id == user_id, _in_folder_parent(parent_id)
            )
        ).all()
    )


def _ensure_folder_name_free(
    *,
    session: Session,
    user_id: int,
    parent_id: int | None,
    name: str,
    exclude_id: int | None = None,
) -> None:
    statement = select(NoteFolders.id).where(
        NoteFolders.user_id == user_id, NoteFolders.name == name, _in_folder_parent(parent_id)
    )
    if exclude_id is not None:
        statement = statement.where(NoteFolders.id != exclude_id)
    if session.exec(statement).first() is not None:
        raise HTTPException(status_code=409, detail="A folder with this name already exists here")


def _unique_folder_name(name: str, taken: set[str]) -> str:
    """`name`, or "name (2)", "name (3)", ... shortened so it still fits the column."""
    if name not in taken:
        return name
    suffix = 2
    while True:
        marker = f" ({suffix})"
        candidate = name[: _FOLDER_NAME_MAX_LENGTH - len(marker)].rstrip() + marker
        if candidate not in taken:
            return candidate
        suffix += 1


def _lock_folder_tree(*, session: Session, user_id: int) -> None:
    """
    Serialize changes to one user's folder tree until the transaction ends.

    Taken by every write that moves, deletes or places something in a folder, and
    before any row lock, so the checks that follow (cycles, names, a folder's
    contents) can't be invalidated by a concurrent write before commit.
    """
    session.exec(select(func.pg_advisory_xact_lock(_FOLDER_TREE_LOCK, user_id))).one()


def _folder_subtree_ids(*, session: Session, user_id: int, root_id: int) -> set[int]:
    """The folder and all folders below it."""
    subtree = {root_id}
    frontier = {root_id}
    while frontier:
        children = session.exec(
            select(NoteFolders.id).where(
                NoteFolders.user_id == user_id, col(NoteFolders.parent_folder_id).in_(frontier)
            )
        ).all()
        frontier = {child for child in children if child is not None} - subtree
        subtree |= frontier
    return subtree


def move_note_to_folder(
    *, session: Session, current_user: User, note_id: int, folder_id: int | None
) -> Notes:
    user_id = _require_persisted_id(current_user.id, "User")
    _lock_folder_tree(session=session, user_id=user_id)
    _validate_folder_access(session=session, user_id=user_id, folder_id=folder_id)
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    note.revision = session.exec(
        select(Notes.revision).where(col(Notes.id) == note.id).with_for_update()
    ).one()
    note.folder_id = folder_id
    note.revision += 1
    session.add(note)
    session.commit()
    session.refresh(note)
    return note


def create_tag(*, session: Session, current_user: User, payload: TagCreate) -> NoteTags:
    user_id = _require_persisted_id(current_user.id, "User")
    existing = session.exec(
        select(NoteTags).where(
            NoteTags.user_id == current_user.id,
            NoteTags.name == payload.name,
        )
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="Tag already exists")

    tag = NoteTags(
        user_id=user_id,
        name=payload.name,
        color=payload.color,
        description=payload.description,
    )
    session.add(tag)
    session.commit()
    session.refresh(tag)
    return tag


TAG_NAME_TAKEN = "A tag with that name already exists; merge the two instead."


def _locked_tags(*, session: Session, user_id: int, tag_ids: list[int]) -> dict[int, NoteTags]:
    """The user's tags with these ids, row-locked in id order so two merges can't deadlock."""
    tags = session.exec(
        select(NoteTags)
        .where(col(NoteTags.user_id) == user_id, col(NoteTags.id).in_(tag_ids))
        .order_by(col(NoteTags.id))
        .with_for_update()
    ).all()
    found = {tag.id: tag for tag in tags}
    if len(found) != len(set(tag_ids)):
        raise HTTPException(status_code=404, detail="Tag not found")
    return found


def _touch_notes_tagged(*, session: Session, tag_id: int) -> None:
    # Their tags change, so an editor holding the old ones gets a conflict, not a 400
    session.exec(
        update(Notes)
        .where(
            col(Notes.id).in_(
                select(NoteTagRelations.note_id).where(col(NoteTagRelations.tag_id) == tag_id)
            )
        )
        .values(revision=col(Notes.revision) + 1)
        .execution_options(synchronize_session=False)
    )


def update_tag(
    *, session: Session, current_user: User, tag_id: int, payload: TagUpdate
) -> NoteTags:
    user_id = _require_persisted_id(current_user.id, "User")
    tag = _locked_tags(session=session, user_id=user_id, tag_ids=[tag_id])[tag_id]
    for field_name, value in payload.model_dump(exclude_unset=True).items():
        if field_name == "name" and value is None:
            continue
        setattr(tag, field_name, value)
    session.add(tag)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise ConflictError(TAG_NAME_TAKEN) from exc
    session.refresh(tag)
    return tag


def delete_tag(*, session: Session, current_user: User, tag_id: int) -> None:
    """Delete a tag; its notes keep everything else."""
    user_id = _require_persisted_id(current_user.id, "User")
    _locked_tags(session=session, user_id=user_id, tag_ids=[tag_id])
    _touch_notes_tagged(session=session, tag_id=tag_id)
    # The relation rows go with it (ON DELETE CASCADE)
    session.exec(delete(NoteTags).where(col(NoteTags.id) == tag_id))
    session.commit()


def merge_tag(
    *, session: Session, current_user: User, tag_id: int, into_tag_id: int
) -> NoteTags:
    """Give the tag's notes `into_tag_id` instead, then delete the tag."""
    if tag_id == into_tag_id:
        raise HTTPException(status_code=400, detail="A tag can't be merged into itself")
    user_id = _require_persisted_id(current_user.id, "User")
    target = _locked_tags(session=session, user_id=user_id, tag_ids=[tag_id, into_tag_id])[
        into_tag_id
    ]
    _touch_notes_tagged(session=session, tag_id=tag_id)
    already_tagged = select(NoteTagRelations.note_id).where(
        col(NoteTagRelations.tag_id) == into_tag_id
    )
    session.exec(
        insert(NoteTagRelations).from_select(
            ["note_id", "tag_id"],
            select(col(NoteTagRelations.note_id), literal(into_tag_id)).where(
                col(NoteTagRelations.tag_id) == tag_id,
                col(NoteTagRelations.note_id).not_in(already_tagged),
            ),
        )
    )
    session.exec(delete(NoteTags).where(col(NoteTags.id) == tag_id))
    session.commit()
    session.refresh(target)
    return target


def assign_tags_to_note(
    *, session: Session, current_user: User, note_id: int, tag_ids: list[int]
) -> Notes:
    user_id = _require_persisted_id(current_user.id, "User")
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    _apply_note_tags(session=session, user_id=user_id, note=note, tag_ids=tag_ids)
    session.add(note)
    session.commit()
    session.refresh(note)
    return note


def _apply_note_tags(*, session: Session, user_id: int, note: Notes, tag_ids: list[int]) -> None:
    """Set a note's tags without committing."""
    tags = (
        session.exec(
            select(NoteTags).where(NoteTags.user_id == user_id, col(NoteTags.id).in_(tag_ids))
        ).all()
        if tag_ids
        else []
    )
    if len(tags) != len(set(tag_ids)):
        raise HTTPException(status_code=400, detail="One or more tags are invalid")
    note.tags = list(tags)


def remove_tag_from_note(
    *, session: Session, current_user: User, note_id: int, tag_id: int
) -> Notes:
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    note.tags = [tag for tag in note.tags if tag.id != tag_id]
    session.add(note)
    session.commit()
    session.refresh(note)
    return note


def sync_note_links(
    *,
    session: Session,
    current_user: User,
    source_note_id: int,
    target_note_ids: list[int],
) -> None:
    source_note = get_note_by_id(session=session, current_user=current_user, note_id=source_note_id)
    _apply_note_links(
        session=session,
        current_user=current_user,
        source_note=source_note,
        target_note_ids=target_note_ids,
    )
    session.commit()


def _apply_note_links(
    *, session: Session, current_user: User, source_note: Notes, target_note_ids: list[int]
) -> None:
    """Set a note's outgoing links without committing."""
    valid_target_ids = set(target_note_ids) - {source_note.id}

    for target_id in valid_target_ids:
        get_note_by_id(session=session, current_user=current_user, note_id=target_id)

    existing_links = session.exec(
        select(NoteLinks).where(NoteLinks.source_note_id == source_note.id)
    ).all()

    for link in existing_links:
        if link.target_note_id not in valid_target_ids:
            session.delete(link)

    for target_id in valid_target_ids:
        already_exists = any(link.target_note_id == target_id for link in existing_links)
        if not already_exists:
            session.add(NoteLinks(source_note_id=source_note.id, target_note_id=target_id))


def sync_wiki_links(
    *, session: Session, current_user: User, source_note_id: int, content: str
) -> tuple[int, int]:
    """Synchronize Obsidian-style [[Note title]] links for one note."""
    source_note = get_note_by_id(session=session, current_user=current_user, note_id=source_note_id)
    added, removed = _apply_wiki_links(
        session=session, current_user=current_user, source_note=source_note, content=content
    )
    if added or removed:
        session.commit()
    return added, removed


def _apply_wiki_links(
    *, session: Session, current_user: User, source_note: Notes, content: str
) -> tuple[int, int]:
    """Match a note's [[Note title]] links to its content without committing."""
    requested_titles = {title.casefold() for title in extract_wiki_link_titles(content)}
    user_notes = session.exec(
        select(Notes).where(
            Notes.user_id == current_user.id,
            col(Notes.is_deleted).is_not(True),
        )
    ).all()
    target_ids = {
        note.id
        for note in user_notes
        if note.id != source_note.id and note.title.casefold() in requested_titles
    }

    existing_links = session.exec(
        select(NoteLinks).where(NoteLinks.source_note_id == source_note.id)
    ).all()
    referenced_links = [
        link for link in existing_links if link.link_type == NoteLinkType.referenced
    ]
    existing_pairs = {(link.source_note_id, link.target_note_id) for link in existing_links}
    removed = 0
    added = 0

    for link in referenced_links:
        if link.target_note_id not in target_ids:
            session.delete(link)
            removed += 1

    for target_id in target_ids:
        if (source_note.id, target_id) not in existing_pairs:
            session.add(
                NoteLinks(
                    source_note_id=source_note.id,
                    target_note_id=target_id,
                    link_type=NoteLinkType.referenced,
                )
            )
            added += 1

    return added, removed


def _apply_incoming_wiki_links(*, session: Session, user_id: int, target_note: Notes) -> None:
    """Point other notes' [[Title]] links at a note created or renamed after they were written.

    _apply_wiki_links only runs when the linking note is saved, so without this a link
    written before its target existed (or to the target's new name) stayed unresolved.
    """
    title = target_note.title.casefold()
    # One link per note pair, of any type: a "related" link already connects the pair
    links = {
        link.source_note_id: link
        for link in session.exec(
            select(NoteLinks).where(NoteLinks.target_note_id == target_note.id)
        ).all()
    }
    # Only notes that mention the title, or link here now, can change: an import of N
    # notes doesn't parse the whole vault N times.
    # shortcut: SQL lower() is not casefold() ("ß" vs "ss"), so such a link is missed until
    # its note is saved again; fine for a personal vault.
    sources = session.exec(
        select(Notes).where(
            Notes.user_id == user_id,
            Notes.id != target_note.id,
            col(Notes.is_deleted).is_not(True),
            or_(contains_ignoring_case(Notes.content, target_note.title), col(Notes.id).in_(links)),
        )
    ).all()
    for source in sources:
        wants = title in {name.casefold() for name in extract_wiki_link_titles(source.content)}
        link = links.get(source.id)
        if wants and link is None:
            session.add(
                NoteLinks(
                    source_note_id=source.id,
                    target_note_id=target_note.id,
                    link_type=NoteLinkType.referenced,
                )
            )
        elif link is not None and link.link_type == NoteLinkType.referenced and not wants:
            session.delete(link)  # renamed away from the title the source links to


def rebuild_wiki_links(*, session: Session, current_user: User) -> tuple[int, int]:
    """Rebuild wiki-link edges for all active notes owned by a user."""
    notes = session.exec(
        select(Notes).where(
            Notes.user_id == current_user.id,
            col(Notes.is_deleted).is_not(True),
        )
    ).all()
    added = 0
    removed = 0
    for note in notes:
        note_added, note_removed = sync_wiki_links(
            session=session,
            current_user=current_user,
            source_note_id=_require_persisted_id(note.id, "Note"),
            content=note.content,
        )
        added += note_added
        removed += note_removed
    return added, removed


def link_note_to_document(
    *, session: Session, current_user: User, note_id: int, document_id: int | None
) -> Notes:
    user_id = _require_persisted_id(current_user.id, "User")
    _validate_document_access(session=session, user_id=user_id, document_id=document_id)
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    note.linked_document_id = document_id
    session.add(note)
    session.commit()
    session.refresh(note)
    return note


def get_note_graph(
    *, session: Session, current_user: User, note_id: int
) -> tuple[list[Notes], list[NoteLinks]]:
    """
    Get a note and all its connected notes (depth=1).
    Returns a tuple of (nodes, edges) for knowledge graph visualization.
    """
    # Get the center note
    center_note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)

    # Get all outbound links (source_links) and inbound links (target_links)
    all_links = session.exec(
        select(NoteLinks).where(
            (NoteLinks.source_note_id == center_note.id)
            | (NoteLinks.target_note_id == center_note.id)
        )
    ).all()

    # Collect all connected note IDs
    connected_ids = {center_note.id}
    for link in all_links:
        connected_ids.add(link.source_note_id)
        connected_ids.add(link.target_note_id)

    # Get all connected notes
    nodes = session.exec(
        select(Notes).where(
            col(Notes.id).in_(connected_ids),
            Notes.user_id == current_user.id,
            col(Notes.is_deleted).is_not(True),
        )
    ).all()

    return list(nodes), list(all_links)


def get_full_user_graph(
    *, session: Session, current_user: User, limit: int = 500, offset: int = 0
) -> tuple[list[Notes], list[NoteLinks]]:
    """
    Get all notes and links for a user with pagination.
    Useful for building full knowledge graph visualization.
    """
    # Get all user notes (with limit/offset for pagination)
    nodes = session.exec(
        select(Notes)
        .where(
            Notes.user_id == current_user.id,
            col(Notes.is_deleted).is_not(True),
        )
        .order_by(col(Notes.updated_at).desc())
        .limit(limit)
        .offset(offset)
    ).all()

    node_ids = {node.id for node in nodes}

    # Get all links where both source and target are in the nodes list
    edges = session.exec(
        select(NoteLinks).where(
            col(NoteLinks.source_note_id).in_(node_ids),
            col(NoteLinks.target_note_id).in_(node_ids),
        )
    ).all()

    return list(nodes), list(edges)


def get_graph_attachments(
    *, session: Session, current_user: User, notes: list[Notes], limit: int = 500
) -> tuple[list[Document], list[NoteTags], list[tuple[int, int]], list[tuple[int, int]]]:
    """The user's documents and the tags on `notes`, with (note, document) and (note, tag) pairs."""
    documents = list(
        session.exec(
            select(Document)
            .where(Document.user_id == current_user.id, col(Document.is_deleted).is_not(True))
            .order_by(col(Document.updated_at).desc())
            .limit(limit)
        ).all()
    )
    document_ids = {document.id for document in documents}
    note_documents = [
        (note.id, note.linked_document_id)
        for note in notes
        if note.id is not None
        and note.linked_document_id is not None
        and note.linked_document_id in document_ids
    ]
    note_ids = [note.id for note in notes if note.id is not None]
    rows: list[tuple[int, NoteTags]] = (
        list(
            session.exec(
                select(NoteTagRelations.note_id, NoteTags)
                .join(NoteTags, col(NoteTags.id) == col(NoteTagRelations.tag_id))
                .where(col(NoteTagRelations.note_id).in_(note_ids), NoteTags.user_id == current_user.id)
            ).all()
        )
        if note_ids
        else []
    )
    tags = list({tag.id: tag for _, tag in rows}.values())
    note_tags = [(note_id, tag.id) for note_id, tag in rows]
    return documents, tags, note_documents, note_tags


def suggest_links(*, session: Session, current_user: User, note_id: int, limit: int = 3) -> list[Notes]:
    """Notes whose text mentions this note's title but that aren't linked to it either way."""
    note = get_note_by_id(session=session, current_user=current_user, note_id=note_id)
    title = note.title.strip()
    # A very short title would match half the workspace
    if len(title) < 3:
        return []
    linked = select(NoteLinks.source_note_id).where(NoteLinks.target_note_id == note_id).union(
        select(NoteLinks.target_note_id).where(NoteLinks.source_note_id == note_id)
    )
    return list(
        session.exec(
            select(Notes)
            .where(
                Notes.user_id == current_user.id,
                col(Notes.is_deleted).is_not(True),
                col(Notes.id) != note_id,
                col(Notes.id).not_in(linked),
                contains_ignoring_case(Notes.content, title),
            )
            .order_by(col(Notes.updated_at).desc())
            .limit(limit)
        ).all()
    )


def create_note_link(
    *,
    session: Session,
    current_user: User,
    source_note_id: int,
    target_note_id: int,
    link_type: str = "related",
    description: str | None = None,
) -> NoteLinks:
    """Create a link between two notes."""
    # Verify both notes belong to the user
    get_note_by_id(session=session, current_user=current_user, note_id=source_note_id)
    get_note_by_id(session=session, current_user=current_user, note_id=target_note_id)

    if source_note_id == target_note_id:
        raise HTTPException(status_code=400, detail="Cannot link a note to itself")

    # Check if link already exists
    existing = session.exec(
        select(NoteLinks).where(
            NoteLinks.source_note_id == source_note_id,
            NoteLinks.target_note_id == target_note_id,
        )
    ).first()

    if existing:
        raise HTTPException(status_code=409, detail="Link already exists")

    link = NoteLinks(
        source_note_id=source_note_id,
        target_note_id=target_note_id,
        link_type=NoteLinkType(link_type),
        description=description,
    )
    session.add(link)
    session.commit()
    session.refresh(link)
    return link


def delete_note_link(
    *, session: Session, current_user: User, source_note_id: int, target_note_id: int
) -> None:
    """Delete a link between two notes."""
    # Verify both notes belong to the user
    get_note_by_id(session=session, current_user=current_user, note_id=source_note_id)
    get_note_by_id(session=session, current_user=current_user, note_id=target_note_id)

    link = session.exec(
        select(NoteLinks).where(
            NoteLinks.source_note_id == source_note_id,
            NoteLinks.target_note_id == target_note_id,
        )
    ).first()

    if not link:
        raise HTTPException(status_code=404, detail="Link not found")

    session.delete(link)
    session.commit()


def _validate_folder_access(*, session: Session, user_id: int, folder_id: int | None) -> None:
    if folder_id is None:
        return
    folder = session.exec(
        select(NoteFolders).where(
            NoteFolders.id == folder_id,
            NoteFolders.user_id == user_id,
            col(NoteFolders.is_deleted).is_not(True),
        )
    ).first()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")


def _validate_document_access(*, session: Session, user_id: int, document_id: int | None) -> None:
    if document_id is None:
        return
    document = session.exec(
        select(Document).where(
            Document.id == document_id,
            Document.user_id == user_id,
            col(Document.is_deleted).is_not(True),
        )
    ).first()
    if not document:
        raise HTTPException(status_code=404, detail="Linked document not found")


def _create_version_snapshot(*, session: Session, note: Notes) -> NoteVersions:
    snapshot = NoteVersions(
        note_id=_require_persisted_id(note.id, "Note"),
        version=note.version,
        title=note.title,
        content=note.content,
    )
    session.add(snapshot)
    session.flush()
    return snapshot


def _lock_and_reload(*, session: Session, note: Notes) -> None:
    # Overwrite what was read before the lock, so callers act on the locked row
    session.exec(
        select(Notes)
        .where(col(Notes.id) == note.id)
        .with_for_update(of=Notes)
        .execution_options(populate_existing=True)
    ).one()


def _same_text(version: NoteVersions, note: Notes) -> bool:
    return version.title == note.title and version.content == note.content


def _latest_version(*, session: Session, note_id: int) -> NoteVersions | None:
    return session.exec(
        select(NoteVersions)
        .where(col(NoteVersions.note_id) == note_id)
        .order_by(col(NoteVersions.version).desc(), col(NoteVersions.id).desc())
        .limit(1)
    ).first()


def _should_snapshot(
    *, session: Session, note: Notes, update_data: dict[str, object], force: bool = False
) -> bool:
    """
    Snapshot only real title/content edits, at most once per interval. Forced (a
    restore), it snapshots unless the newest version already holds the current text.
    """
    changed = any(
        field_name in update_data and update_data[field_name] != getattr(note, field_name)
        for field_name in _VERSIONED_FIELDS
    )
    if not changed:
        return False
    previous = _latest_version(session=session, note_id=_require_persisted_id(note.id, "Note"))
    if previous is None:
        return True
    if force:
        return not _same_text(previous, note)
    return datetime.now(UTC) - previous.created_at >= NOTE_VERSION_INTERVAL


def _prune_version_history(*, session: Session, note: Notes) -> None:
    """Drop the note's versions beyond the retention limit, oldest first."""
    note_id = _require_persisted_id(note.id, "Note")
    kept = (
        select(NoteVersions.id)
        .where(col(NoteVersions.note_id) == note_id)
        .order_by(col(NoteVersions.version).desc(), col(NoteVersions.id).desc())
        .limit(NOTE_VERSION_RETENTION)
    )
    session.exec(
        delete(NoteVersions).where(
            col(NoteVersions.note_id) == note_id, col(NoteVersions.id).not_in(kept)
        )
    )
    session.flush()


def _require_persisted_id(value: int | None, entity_name: str) -> int:
    if value is None:
        raise RuntimeError(f"{entity_name} must be persisted before use")
    return value
