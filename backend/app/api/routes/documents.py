from typing import Any

from fastapi import APIRouter, File, Form, Query, Request, Response, UploadFile

from app.api.deps import CurrentUser, SessionDep
from app.core.rate_limit import limiter
from app.models.user import Message
from app.schemas.document import (
    DocumentContentResponse,
    DocumentFromUrl,
    DocumentList,
    DocumentResponse,
    DocumentUpdate,
)
from app.schemas.error import StandardErrorResponse
from app.services.document_service import (
    create_document_from_url,
    get_document_by_id,
    list_documents,
    regenerate_document_summary,
    reprocess_document,
    soft_delete_document,
    update_document_metadata,
    upload_and_process_document,
)

router = APIRouter(prefix="/documents", tags=["documents"])


@router.post(
    path="/upload",
    response_model=DocumentResponse,
    responses={
        202: {
            "model": DocumentResponse,
            "description": "Uploaded and queued; poll the document until processing ends",
        },
        400: {
            "model": StandardErrorResponse,
            "description": "Validation error - invalid file or parameters",
        },
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        409: {"model": StandardErrorResponse, "description": "Already uploaded"},
        413: {"model": StandardErrorResponse, "description": "File too large"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
async def upload_document(
    *,
    response: Response,
    current_user: CurrentUser,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    tags: str | None = Form(default=None),
    language: str = Form(default="en"),
    allow_duplicate: bool = Form(default=False),
) -> Any:
    """Upload a file; the same file already uploaded gets a 409 unless `allow_duplicate`."""
    parsed_tags = [tag.strip() for tag in tags.split(",") if tag.strip()] if tags else []
    document = await upload_and_process_document(
        current_user=current_user,
        file=file,
        title=title,
        tags=parsed_tags,
        language=language,
        allow_duplicate=allow_duplicate,
    )
    if document.status == "processing":
        response.status_code = 202
    return document


@router.post(
    path="/from-url",
    response_model=DocumentResponse,
    status_code=202,
    responses={
        400: {"model": StandardErrorResponse, "description": "Not a public http(s) address"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        413: {"model": StandardErrorResponse, "description": "The page is too large"},
        415: {"model": StandardErrorResponse, "description": "Not a web page or text"},
        422: {"model": StandardErrorResponse, "description": "No readable text on the page"},
        502: {"model": StandardErrorResponse, "description": "The page could not be fetched"},
        504: {"model": StandardErrorResponse, "description": "The page took too long"},
    },
)
@limiter.limit("10/minute")  # type: ignore[misc]
async def create_document_from_url_endpoint(
    request: Request,  # noqa: ARG001 - read by the rate limiter
    *,
    current_user: CurrentUser,
    body: DocumentFromUrl,
) -> Any:
    """Save a web page's readable text as a document; processing then runs as for uploads."""
    return await create_document_from_url(
        current_user=current_user,
        url=body.url,
        title=body.title,
        tags=[tag.strip() for tag in body.tags if tag.strip()],
        language=body.language,
    )


@router.get(
    "",
    response_model=DocumentList,
    include_in_schema=False,
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "Invalid query parameters",
        },
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
@router.get(
    "/",
    response_model=DocumentList,
    responses={
        400: {
            "model": StandardErrorResponse,
            "description": "Invalid query parameters",
        },
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_documents(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    search: str | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
) -> Any:
    documents, total = list_documents(
        session=session,
        current_user=current_user,
        search=search,
        skip=skip,
        limit=limit,
    )
    has_more = (skip + limit) < total
    return DocumentList(
        data=[DocumentResponse.model_validate(document) for document in documents],
        count=total,
        page_size=limit,
        has_more=has_more,
    )


@router.get(
    path="/{document_id}",
    response_model=DocumentResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Document not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_document_by_id(*, session: SessionDep, current_user: CurrentUser, document_id: int) -> Any:
    return get_document_by_id(session=session, current_user=current_user, document_id=document_id)


@router.get(
    path="/{document_id}/content",
    response_model=DocumentContentResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Document not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def read_document_content(
    *, session: SessionDep, current_user: CurrentUser, document_id: int
) -> Any:
    document = get_document_by_id(
        session=session, current_user=current_user, document_id=document_id
    )
    return DocumentContentResponse(
        id=_require_document_id(document.id),
        title=document.title,
        status=document.status,
        content=document.content or "",
        updated_at=document.updated_at,
    )


def _require_document_id(document_id: int | None) -> int:
    if document_id is None:
        raise RuntimeError("Document must be persisted before serialization")
    return document_id


@router.post(
    path="/{document_id}/summary",
    response_model=DocumentResponse,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        404: {"model": StandardErrorResponse, "description": "Document not found"},
        409: {
            "model": StandardErrorResponse,
            "description": "Document content unavailable",
        },
        503: {"model": StandardErrorResponse, "description": "Local AI unavailable"},
    },
)
def regenerate_document_summary_endpoint(
    *, session: SessionDep, current_user: CurrentUser, document_id: int
) -> Any:
    return regenerate_document_summary(
        session=session,
        current_user=current_user,
        document_id=document_id,
    )


@router.post(
    path="/{document_id}/reprocess",
    response_model=DocumentResponse,
    status_code=202,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        404: {"model": StandardErrorResponse, "description": "Document not found"},
        409: {"model": StandardErrorResponse, "description": "Already processing, or file gone"},
    },
)
def reprocess_document_endpoint(
    *, session: SessionDep, current_user: CurrentUser, document_id: int
) -> Any:
    """Extract and embed the document again; poll it until processing ends."""
    return reprocess_document(session=session, current_user=current_user, document_id=document_id)


@router.patch(
    path="/{document_id}",
    response_model=DocumentResponse,
    responses={
        400: {"model": StandardErrorResponse, "description": "Validation error"},
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Document not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def update_document(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    document_id: int,
    body: DocumentUpdate,
) -> Any:
    return update_document_metadata(
        session=session,
        current_user=current_user,
        document_id=document_id,
        payload=body,
    )


@router.delete(
    path="/{document_id}",
    response_model=Message,
    responses={
        401: {"model": StandardErrorResponse, "description": "Authentication required"},
        403: {"model": StandardErrorResponse, "description": "Access denied"},
        404: {"model": StandardErrorResponse, "description": "Document not found"},
        500: {"model": StandardErrorResponse, "description": "Internal server error"},
    },
)
def delete_document(*, session: SessionDep, current_user: CurrentUser, document_id: int) -> Any:
    soft_delete_document(session=session, current_user=current_user, document_id=document_id)
    return Message(message="Document deleted successfully")
