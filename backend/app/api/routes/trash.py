from typing import Any

from fastapi import APIRouter

from app.api.deps import CurrentUser, SessionDep
from app.models.user import Message
from app.schemas.error import StandardErrorResponse
from app.schemas.trash import TrashResponse
from app.services import trash_service

router = APIRouter(prefix="/trash", tags=["trash"])

_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": StandardErrorResponse, "description": "Authentication required"},
    404: {"model": StandardErrorResponse, "description": "Not in the trash"},
    500: {"model": StandardErrorResponse, "description": "Internal server error"},
}


@router.get(path="", response_model=TrashResponse, responses=_RESPONSES)
def read_trash(*, session: SessionDep, current_user: CurrentUser) -> Any:
    """Deleted notes and documents, most recently deleted first."""
    return trash_service.list_trash(session=session, current_user=current_user)


@router.post(path="/notes/{note_id}/restore", response_model=Message, responses=_RESPONSES)
def restore_note(*, session: SessionDep, current_user: CurrentUser, note_id: int) -> Any:
    trash_service.restore_note(session=session, current_user=current_user, note_id=note_id)
    return Message(message="Note restored")


@router.post(
    path="/documents/{document_id}/restore",
    response_model=Message,
    responses={
        **_RESPONSES,
        409: {"model": StandardErrorResponse, "description": "The file is gone"},
    },
)
def restore_document(*, session: SessionDep, current_user: CurrentUser, document_id: int) -> Any:
    trash_service.restore_document(session=session, current_user=current_user, document_id=document_id)
    return Message(message="Document restored")


@router.delete(path="/notes/{note_id}", response_model=Message, responses=_RESPONSES)
def delete_note_forever(*, session: SessionDep, current_user: CurrentUser, note_id: int) -> Any:
    trash_service.delete_note_forever(session=session, current_user=current_user, note_id=note_id)
    return Message(message="Note deleted forever")


@router.delete(path="/documents/{document_id}", response_model=Message, responses=_RESPONSES)
def delete_document_forever(
    *, session: SessionDep, current_user: CurrentUser, document_id: int
) -> Any:
    trash_service.delete_document_forever(
        session=session, current_user=current_user, document_id=document_id
    )
    return Message(message="Document deleted forever")
