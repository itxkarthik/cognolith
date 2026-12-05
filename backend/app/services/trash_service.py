"""
The trash: deleted notes and documents, which can be restored or deleted forever
until the maintenance job purges them TRASH_RETENTION_DAYS after deletion.
"""

import logging
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import ColumnElement, and_, delete, update
from sqlmodel import Session, col, select

from app.core.config import settings
from app.core.exceptions import ConflictError
from app.models.document import Document, DocumentStatus
from app.models.note import NoteFolders, NoteLinks, Notes
from app.models.user import User
from app.schemas.trash import TrashItem, TrashResponse
from app.services.document_service import remove_uploaded_files
from app.services.note_service import apply_incoming_wiki_links

logger = logging.getLogger(__name__)

FILE_GONE_MESSAGE = "This document's file is gone, so it can only be deleted forever."
PREVIEW_CHARS = 600


def _retention() -> timedelta:
    return timedelta(days=settings.TRASH_RETENTION_DAYS)


def _purge_at(deleted_at: datetime | None) -> datetime | None:
    return deleted_at + _retention() if deleted_at else None


def _has_file(document: Document) -> bool:
    return Path(document.file_path).is_file()


def list_trash(*, session: Session, current_user: User) -> TrashResponse:
    notes = session.exec(
        select(Notes)
        .where(col(Notes.user_id) == current_user.id, col(Notes.is_deleted).is_(True))
        .order_by(col(Notes.deleted_at).desc().nulls_last(), col(Notes.id).desc())
    ).all()
    documents = session.exec(
        select(Document)
        .where(col(Document.user_id) == current_user.id, col(Document.is_deleted).is_(True))
        .order_by(col(Document.deleted_at).desc().nulls_last(), col(Document.id).desc())
    ).all()
    return TrashResponse(
        retention_days=settings.TRASH_RETENTION_DAYS,
        notes=_note_items(session=session, user_id=current_user.id, notes=notes),
        documents=[
            TrashItem(
                id=d.id or 0,
                title=d.title,
                deleted_at=d.deleted_at,
                purge_at=_purge_at(d.deleted_at),
                restorable=_has_file(d),
            )
            for d in documents
        ],
    )


def _note_items(
    *, session: Session, user_id: int | None, notes: Sequence[Notes]
) -> list[TrashItem]:
    """Trash rows for notes, with folder names and incoming links fetched in one query each."""
    note_ids = [n.id for n in notes if n.id is not None]
    folder_ids = {n.folder_id for n in notes if n.folder_id is not None}
    folders: dict[int | None, str] = {}
    if folder_ids:
        folders = dict(
            session.exec(
                select(NoteFolders.id, NoteFolders.name).where(
                    col(NoteFolders.id).in_(folder_ids), col(NoteFolders.user_id) == user_id
                )
            ).all()
        )
    linked_from: dict[int | None, list[str]] = {}
    if note_ids:
        rows = session.exec(
            select(NoteLinks.target_note_id, Notes.title)
            .join(Notes, col(Notes.id) == col(NoteLinks.source_note_id))
            .where(
                col(NoteLinks.target_note_id).in_(note_ids),
                col(Notes.user_id) == user_id,
                col(Notes.is_deleted).is_(False),
            )
            .order_by(col(Notes.title))
        ).all()
        for target_id, title in rows:
            titles = linked_from.setdefault(target_id, [])
            if title not in titles:
                titles.append(title)
    return [
        TrashItem(
            id=n.id or 0,
            title=n.title,
            deleted_at=n.deleted_at,
            purge_at=_purge_at(n.deleted_at),
            folder=folders.get(n.folder_id),
            preview=n.content[:PREVIEW_CHARS].strip() or None,
            word_count=len(n.content.split()),
            linked_from=linked_from.get(n.id, []),
        )
        for n in notes
    ]


def _trashed_note(*, session: Session, current_user: User, note_id: int) -> Notes:
    note = session.exec(
        select(Notes)
        .where(
            col(Notes.id) == note_id,
            col(Notes.user_id) == current_user.id,
            col(Notes.is_deleted).is_(True),
        )
        .with_for_update()
    ).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found in the trash")
    return note


def _trashed_document(*, session: Session, current_user: User, document_id: int) -> Document:
    document = session.exec(
        select(Document)
        .where(
            col(Document.id) == document_id,
            col(Document.user_id) == current_user.id,
            col(Document.is_deleted).is_(True),
        )
        .with_for_update()
    ).first()
    if not document:
        raise HTTPException(status_code=404, detail="Document not found in the trash")
    return document


def restore_note(*, session: Session, current_user: User, note_id: int) -> None:
    note = _trashed_note(session=session, current_user=current_user, note_id=note_id)
    note.is_deleted = False
    note.deleted_at = None
    note.revision += 1
    session.add(note)
    # [[links]] to its title written while it was in the trash connect now
    if note.user_id is not None:
        apply_incoming_wiki_links(session=session, user_id=note.user_id, target_note=note)
    session.commit()


def restore_document(*, session: Session, current_user: User, document_id: int) -> None:
    document = _trashed_document(
        session=session, current_user=current_user, document_id=document_id
    )
    if not _has_file(document):
        raise ConflictError(FILE_GONE_MESSAGE)
    if document.status == DocumentStatus.deleted:
        # Deleted before files were kept, or restored from a backup without its text:
        # the processing queue extracts it again
        document.status = DocumentStatus.processing
        document.processing_attempts = 0
        document.processing_error = None
    document.is_deleted = False
    document.deleted_at = None
    session.add(document)
    session.commit()


def delete_note_forever(*, session: Session, current_user: User, note_id: int) -> None:
    note = _trashed_note(session=session, current_user=current_user, note_id=note_id)
    _purge_notes(session=session, condition=col(Notes.id) == note.id)
    session.commit()


def delete_document_forever(*, session: Session, current_user: User, document_id: int) -> None:
    document = _trashed_document(
        session=session, current_user=current_user, document_id=document_id
    )
    paths = _purge_documents(session=session, condition=col(Document.id) == document.id)
    session.commit()
    remove_uploaded_files(paths)


def purge_expired_trash(session: Session, now: datetime | None = None) -> int:
    """Delete notes and documents in the trash longer than the retention period."""
    cutoff = (now or datetime.now(UTC)) - _retention()
    purged = _purge_notes(
        session=session,
        condition=and_(col(Notes.is_deleted).is_(True), col(Notes.deleted_at) < cutoff),
    )
    paths = _purge_documents(
        session=session,
        condition=and_(col(Document.is_deleted).is_(True), col(Document.deleted_at) < cutoff),
    )
    session.commit()
    # Files go only after their rows are gone, so a failed purge loses nothing
    remove_uploaded_files(paths)
    return purged + len(paths)


def _purge_notes(*, session: Session, condition: ColumnElement[bool]) -> int:
    doomed = select(Notes.id).where(condition)
    # parent_note_id cascades on delete: a live child must not go with its parent
    session.exec(
        update(Notes)
        .where(col(Notes.parent_note_id).in_(doomed))
        .values(parent_note_id=None)
        .execution_options(synchronize_session=False)
    )
    # The condition is checked again by the delete, so a note restored meanwhile stays
    result = session.exec(
        delete(Notes)
        .where(condition)
        .returning(col(Notes.id))
        .execution_options(synchronize_session=False)
    )
    return len(result.all())


def _purge_documents(*, session: Session, condition: ColumnElement[bool]) -> list[str]:
    result = session.exec(
        delete(Document)
        .where(condition)
        .returning(col(Document.file_path))
        .execution_options(synchronize_session=False)
    )
    return list(result.scalars().all())
