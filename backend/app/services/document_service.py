from __future__ import annotations

import asyncio
import hashlib
import html
import io
import logging
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from datetime import UTC, datetime
from pathlib import Path
from threading import Event

from fastapi import HTTPException, UploadFile
from sqlalchemy import delete, func, update
from sqlmodel import Session, col, or_, select
from starlette.datastructures import Headers

from app.ai.chunking import chunking_preferences
from app.ai.document_summary import generate_document_summary
from app.ai.embeddings import generate_embeddings
from app.ai.vectorstore import PgVectorStore
from app.core.config import settings
from app.core.database import engine
from app.core.exceptions import AIServiceUnavailableError, AppError, ConflictError
from app.models.document import Document, DocumentChunks, DocumentEmbeddingStatus
from app.models.user import User
from app.schemas.document import DocumentUpdate
from app.schemas.error import ErrorCode, ErrorDetail
from app.services import web_clipper
from app.services.backup_archive import sha256_file
from app.services.document_processing import (
    ProcessingStoppedError,
    StopRequest,
    document_processor,
)
from app.utils.file_processing import extract_text_from_file
from app.utils.file_validation import validate_upload_file
from app.utils.sanitization import sanitize_plain_text
from app.utils.search import contains_ignoring_case
from app.utils.sync_async import run_coroutine_sync
from app.utils.text_processing import clean_text, create_content_preview, split_text_into_chunks

logger = logging.getLogger(__name__)


def _remove_uploaded_file(file_path: str) -> None:
    try:
        Path(file_path).unlink(missing_ok=True)
    except OSError:
        logger.exception("Failed to remove uploaded file", extra={"file_path": file_path})


def remove_uploaded_files(file_paths: list[str]) -> None:
    """Delete stored uploads; failures are logged so one bad path doesn't stop the rest."""
    for file_path in file_paths:
        _remove_uploaded_file(file_path)


def _mark_document_failed(
    *, session: Session, document_id: int | None, reason: str, stop: Event | None = None
) -> None:
    try:
        session.rollback()
    except Exception:
        pass

    if document_id is None:
        return

    try:
        document = session.get(Document, document_id, with_for_update=True)
        if document is None:
            return
        if not _holds_lease(session, document_id, stop):
            # Another process runs the document now; its run decides the outcome
            session.rollback()
            return

        document.status = "failed"
        document.processing_error = reason
        document.processing_completed_at = datetime.now(UTC)
        session.add(document)
        session.commit()
    except Exception:
        session.rollback()
        logger.exception(
            "Failed to persist document failure state",
            extra={"document_id": document_id},
        )


async def upload_and_process_document(
    *,
    current_user: User,
    file: UploadFile,
    title: str | None = None,
    tags: list[str] | None = None,
    language: str = "en",
    allow_duplicate: bool = False,
) -> Document:
    """
    Save an upload and queue it for processing. The same file already in the library
    is refused with a 409 naming it, unless `allow_duplicate`.
    """
    await _validate_and_prepare(file)
    if current_user.id is None:
        raise HTTPException(status_code=400, detail="Invalid user context")

    # Writing the file and the row are blocking I/O; keep them off the event loop
    document = await asyncio.to_thread(
        _store_upload,
        user_id=current_user.id,
        file=file,
        title=title,
        tags=tags or [],
        language=language,
        allow_duplicate=allow_duplicate,
    )
    if document.id is None:
        raise HTTPException(status_code=500, detail="Failed to save document")

    # Extraction, embedding and the summary run in the background; the client polls
    # the document until its status leaves "processing"
    document_processor.schedule(user_id=current_user.id, document_id=document.id)
    return document


async def create_document_from_url(
    *,
    current_user: User,
    url: str,
    title: str | None = None,
    tags: list[str] | None = None,
    language: str = "en",
) -> Document:
    """Fetch a web page and save its readable text as a Markdown document."""
    if current_user.id is None:
        raise HTTPException(status_code=400, detail="Invalid user context")
    page = await web_clipper.clip(url)
    # Tags stripped; the escaping bleach adds is undone, as the title is shown as text
    page_title = html.unescape(sanitize_plain_text(page.title)) or "Web page"
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", page_title).strip("-.")[:80] or "page"
    upload = UploadFile(
        file=io.BytesIO(page.markdown.encode("utf-8")),
        filename=f"{stem}.md",
        headers=Headers({"content-type": "text/markdown"}),
    )
    await _validate_and_prepare(upload)
    document = await asyncio.to_thread(
        _store_upload,
        user_id=current_user.id,
        file=upload,
        title=title or page_title,
        tags=tags or [],
        language=language,
        source_url=page.url,
    )
    if document.id is None:
        raise HTTPException(status_code=500, detail="Failed to save document")
    document_processor.schedule(user_id=current_user.id, document_id=document.id)
    return document


def _store_upload(
    *,
    user_id: int,
    file: UploadFile,
    title: str | None,
    tags: list[str],
    language: str,
    source_url: str | None = None,
    allow_duplicate: bool = True,
) -> Document:
    """In a worker thread, with its own session: save the file, then its document row."""
    saved_path = _save_upload(file)
    try:
        digest = sha256_file(Path(saved_path))
        if not allow_duplicate:
            # shortcut: two identical uploads at the same instant can both pass; harmless, as
            # keeping both is allowed anyway
            _refuse_duplicate(user_id, digest)
        document = Document(
            user_id=user_id,
            title=title or file.filename or "Untitled",
            file_name=file.filename or Path(saved_path).name,
            file_path=saved_path,
            source_url=source_url,
            content_sha256=digest,
            file_size=Path(saved_path).stat().st_size,
            file_type=Path(saved_path).suffix.lower(),
            mime_type=file.content_type or "application/octet-stream",
            tags=tags,
            language=language,
            status="processing",
        )
        with Session(engine) as session:
            session.add(document)
            session.commit()
            session.refresh(document)
            session.expunge(document)
        return document
    except BaseException:
        _remove_uploaded_file(saved_path)
        raise


DUPLICATE_DOCUMENT_CODE = "duplicate_document"


def _refuse_duplicate(user_id: int, digest: str) -> None:
    with Session(engine) as session:
        existing = session.exec(
            select(Document)
            .where(
                col(Document.user_id) == user_id,
                col(Document.content_sha256) == digest,
                col(Document.is_deleted).is_not(True),
            )
            .order_by(col(Document.id))
        ).first()
    if existing is None:
        return
    message = f'This file is already in your library as "{existing.title}".'
    raise AppError(
        message=message,
        error_code=ErrorCode.CONFLICT,
        status_code=409,
        details=[
            ErrorDetail(
                code=DUPLICATE_DOCUMENT_CODE,
                message=message,
                field="document_id",
                value=existing.id,
            )
        ],
    )


def reprocess_document(*, session: Session, current_user: User, document_id: int) -> Document:
    """
    Queue a document to be extracted, chunked and embedded again, with the current
    parser, chunk settings and model. The processing poller picks it up.
    """
    document = session.exec(
        select(Document)
        .where(
            col(Document.id) == document_id,
            col(Document.user_id) == current_user.id,
            col(Document.is_deleted).is_not(True),
        )
        .with_for_update()
        # The locked row, not a copy this session loaded earlier
        .execution_options(populate_existing=True)
    ).first()
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    if document.status == "processing":
        raise ConflictError("This document is already being processed.")
    path = Path(document.file_path)
    if not path.is_file():
        raise ConflictError("This document's file is gone, so it can't be processed again.")
    document.content_sha256 = document.content_sha256 or sha256_file(path)
    document.status = "processing"
    document.processing_attempts = 0  # a fresh start, not a retry of a crashed run
    document.processing_error = None
    session.add(document)
    session.commit()
    session.refresh(document)
    return document


def _check_stop(stop: Event | None) -> None:
    if stop is not None and stop.is_set():
        raise ProcessingStoppedError


def _holds_lease(session: Session, document_id: int, stop: Event | None) -> bool:
    """Whether this run still holds the queue's lease; see StopRequest.holds_lease."""
    return not isinstance(stop, StopRequest) or stop.holds_lease(session, document_id)


def _keep_lease(session: Session, document_id: int, stop: Event | None) -> None:
    # Until this transaction commits, no other process can take the document over
    if not _holds_lease(session, document_id, stop):
        raise ProcessingStoppedError


def process_existing_document(
    session: Session,
    user_id: int,
    document_id: int,
    stop: Event | None = None,
) -> Document:
    """
    Extract, chunk, embed and summarise a document. Blocking: it runs in a worker
    thread, and checks `stop` between steps so shutdown doesn't wait for a whole run.
    """
    # Locked, then the lease: a run that lost its lease may still be writing the
    # document, and this waits for it to commit or roll back
    document = session.get(Document, document_id, with_for_update=True)
    if document is None or document.user_id != user_id:
        raise ValueError("Document is unavailable for processing")
    if document.is_deleted:
        raise ValueError("Deleted documents cannot be processed")
    _keep_lease(session, document_id, stop)
    if document.status != "processing":
        # Finished by the process that held it before this one's claim
        session.rollback()
        return document

    document.status = "processing"
    document.processing_attempts += 1
    document.embedding_status = DocumentEmbeddingStatus.pending
    document.processing_started_at = datetime.now(UTC)
    document.processing_completed_at = None
    document.processing_error = None
    document.content = None
    document.content_preview = None
    document.summary = None
    document.keywords = []
    document.word_count = None
    document.page_count = None
    document.chunk_count = 0
    session.exec(delete(DocumentChunks).where(col(DocumentChunks.document_id) == document_id))
    session.add(document)
    session.commit()

    try:
        content = clean_text(_extract_text(document.file_path, stop))
        _check_stop(stop)
        chunk_size, chunk_overlap = chunking_preferences(session, user_id)
        chunks = split_text_into_chunks(content, chunk_size=chunk_size, overlap=chunk_overlap)
        document.content = content
        document.content_preview = create_content_preview(content)
        document.word_count = len(content.split()) if content else 0
        document.chunk_count = len(chunks)

        chunk_rows: list[DocumentChunks] = []
        for index, chunk_content in enumerate(chunks):
            chunk_row = DocumentChunks(
                document_id=document.id,
                chunk_index=index,
                content=chunk_content,
                content_hash=hashlib.sha256(chunk_content.encode("utf-8")).hexdigest(),
                vector_id=f"doc-{document.id}-chunk-{index}",
                token_count=len(chunk_content.split()),
                char_count=len(chunk_content),
            )
            session.add(chunk_row)
            chunk_rows.append(chunk_row)
        session.flush()

        document.embedding_status = DocumentEmbeddingStatus.indexed
        if chunk_rows:
            try:
                embeddings, embedding_model = run_coroutine_sync(
                    generate_embeddings(
                        session=session,
                        user_id=user_id,
                        texts=[chunk.content for chunk in chunk_rows],
                    )
                )
                PgVectorStore(session=session).store_document_chunk_embeddings(
                    chunks=chunk_rows,
                    embeddings=embeddings,
                    user_id=user_id,
                    model=embedding_model,
                )
            except Exception:
                document.embedding_status = DocumentEmbeddingStatus.failed
                logger.exception(
                    "Failed to generate document embeddings; content remains available",
                    extra={"document_id": document.id, "user_id": user_id},
                )

        _check_stop(stop)
        if content:
            try:
                document.summary = run_coroutine_sync(
                    generate_document_summary(
                        session=session,
                        user_id=user_id,
                        title=document.title,
                        content=content,
                    )
                )
            except Exception:
                document.summary = None
                logger.exception(
                    "Failed to generate document summary; content remains available",
                    extra={"document_id": document.id, "user_id": user_id},
                )

        document.status = "completed"
        document.processing_completed_at = datetime.now(UTC)
        session.add(document)
        _keep_lease(session, document_id, stop)
        session.commit()
        session.refresh(document)
        return document
    except ProcessingStoppedError:
        session.rollback()
        if not (isinstance(stop, StopRequest) and stop.lease_lost):
            _uncount_attempt(session=session, document_id=document_id)
        raise
    except Exception as exc:
        logger.exception(
            "Document processing failed",
            extra={"document_id": document_id, "user_id": user_id},
        )
        # Extraction raises HTTPException with a reason worth showing ("Failed to read
        # PDF file"); anything else stays generic
        reason = (
            exc.detail
            if isinstance(exc, HTTPException) and isinstance(exc.detail, str)
            else "Unexpected server error during document processing"
        )
        _mark_document_failed(session=session, document_id=document_id, reason=reason, stop=stop)
        raise


# How often a waiting job checks for shutdown
STOP_POLL_SECONDS = 0.2


def _extract_text(file_path: str, stop: Event | None = None) -> str:
    """
    Extract a file's text in a thread of its own, so a parser that hangs can be timed
    out (PDF/DOCX parsing can't be interrupted).

    The timeout frees the processing slot and fails the document; the thread finishes
    in the background, its result discarded.
    """
    timeout = settings.DOCUMENT_EXTRACTION_TIMEOUT_SECONDS
    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="extract-text")
    future = executor.submit(extract_text_from_file, file_path)
    executor.shutdown(wait=False)
    deadline = time.monotonic() + timeout
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise HTTPException(
                status_code=422,
                detail=f"Text extraction took longer than {timeout:g} seconds",
            )
        try:
            return future.result(timeout=min(STOP_POLL_SECONDS, remaining))
        except FuturesTimeoutError:
            _check_stop(stop)


def _uncount_attempt(*, session: Session, document_id: int) -> None:
    try:
        session.rollback()
        session.exec(
            update(Document)
            .where(col(Document.id) == document_id, col(Document.processing_attempts) > 0)
            .values(processing_attempts=col(Document.processing_attempts) - 1)
        )
        session.commit()
    except Exception:
        session.rollback()
        logger.exception("Could not restore the processing attempt count", extra={"document_id": document_id})


async def _validate_and_prepare(file: UploadFile) -> None:
    await validate_upload_file(file)


def _save_upload(file: UploadFile) -> str:
    """Copy the spooled upload to the upload directory. Blocking; called in a worker thread."""
    upload_dir = Path(settings.UPLOAD_DIR)
    upload_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(file.filename or "").suffix.lower()
    unique_name = f"{uuid.uuid4().hex}{ext}"
    destination = upload_dir / unique_name

    total_size = 0
    try:
        with open(destination, "wb") as output:
            while chunk := file.file.read(settings.UPLOAD_CHUNK_SIZE):
                total_size += len(chunk)
                if total_size > settings.MAX_FILE_SIZE:
                    raise HTTPException(
                        status_code=413,
                        detail=(
                            "File too large. Maximum size: "
                            f"{settings.MAX_FILE_SIZE // (1024 * 1024)} MB"
                        ),
                    )
                output.write(chunk)
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        file.file.seek(0)

    return str(destination)


def list_documents(
    *,
    session: Session,
    current_user: User,
    search: str | None = None,
    skip: int = 0,
    limit: int = 20,
) -> tuple[list[Document], int]:
    """
    List documents with efficient pagination.

    Performance improvements:
    - Uses SQL COUNT(*) for efficient counting (not fetching all rows)
    - Uses database LIMIT/OFFSET instead of in-memory slicing
    """
    base_where = [
        Document.user_id == current_user.id,
        col(Document.is_deleted).is_(False),
    ]

    if search:
        # Content is matched through the chunks, whose lower(content) has a trigram
        # index; the raw documents.content column has none
        matching_chunk = select(DocumentChunks.id).where(
            DocumentChunks.document_id == Document.id,
            contains_ignoring_case(DocumentChunks.content, search),
        )
        base_where.append(
            or_(contains_ignoring_case(Document.title, search), matching_chunk.exists())
        )

    # Get total count using efficient SQL COUNT
    count_statement = select(func.count()).select_from(Document).where(*base_where)
    total_count = session.exec(count_statement).one() or 0

    # Fetch documents with pagination
    statement = select(Document).where(*base_where).order_by(col(Document.updated_at).desc())
    statement = statement.limit(limit).offset(skip)

    data = session.exec(statement).all()
    return list(data), total_count


def get_document_by_id(*, session: Session, current_user: User, document_id: int) -> Document:
    document = session.exec(
        select(Document).where(
            Document.id == document_id,
            Document.user_id == current_user.id,
            col(Document.is_deleted).is_(False),
        )
    ).first()
    if not document:
        raise HTTPException(status_code=404, detail="Document not found")
    return document


def update_document_metadata(
    *, session: Session, current_user: User, document_id: int, payload: DocumentUpdate
) -> Document:
    document = get_document_by_id(
        session=session, current_user=current_user, document_id=document_id
    )

    update_data = payload.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(document, key, value)

    session.add(document)
    session.commit()
    session.refresh(document)
    return document


def regenerate_document_summary(
    *, session: Session, current_user: User, document_id: int
) -> Document:
    document = get_document_by_id(
        session=session, current_user=current_user, document_id=document_id
    )
    if current_user.id is None:
        raise HTTPException(status_code=400, detail="Invalid user context")
    if not document.content:
        raise HTTPException(status_code=409, detail="Document content is not available")

    try:
        document.summary = run_coroutine_sync(
            generate_document_summary(
                session=session,
                user_id=current_user.id,
                title=document.title,
                content=document.content,
            )
        )
    except Exception as exc:
        logger.exception(
            "Failed to regenerate document summary",
            extra={"document_id": document.id, "user_id": current_user.id},
        )
        raise AIServiceUnavailableError(
            "The local model could not generate this document summary."
        ) from exc

    session.add(document)
    session.commit()
    session.refresh(document)
    return document


def soft_delete_document(*, session: Session, current_user: User, document_id: int) -> None:
    document = get_document_by_id(
        session=session, current_user=current_user, document_id=document_id
    )
    # The file stays until the trash is purged, so the document can be restored
    document.is_deleted = True
    document.deleted_at = datetime.now(UTC)
    session.add(document)
    session.commit()
