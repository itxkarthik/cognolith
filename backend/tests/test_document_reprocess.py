from io import BytesIO
from pathlib import Path

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.core.config import settings
from app.core.exceptions import AppError, ConflictError
from app.main import app
from app.models.document import Document
from app.models.user import User, UserCreate
from app.services import document_service
from app.services.document_processing import document_processor

PASSWORD = "secure-password"


@pytest.fixture(autouse=True)
def uploads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(settings, "UPLOAD_DIR", tmp_path)
    return tmp_path


def _user(session: Session, email: str = "docs@example.com") -> User:
    return crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))


async def _upload(
    user: User, text: bytes, name: str = "atlas.txt", *, allow_duplicate: bool = False
) -> Document:
    return await document_service.upload_and_process_document(
        current_user=user,
        file=UploadFile(filename=name, file=BytesIO(text)),
        allow_duplicate=allow_duplicate,
    )


@pytest.mark.asyncio
async def test_the_same_file_twice_is_refused_unless_asked(session: Session, uploads: Path) -> None:
    user = _user(session)
    first = await _upload(user, b"Launch window is Friday.")
    await document_processor.wait_idle()

    with pytest.raises(AppError) as refused:
        await _upload(user, b"Launch window is Friday.", name="copy.txt")
    assert refused.value.status_code == 409
    assert refused.value.details[0].value == first.id
    assert len(list(uploads.iterdir())) == 1  # the refused copy isn't left on disk

    kept = await _upload(user, b"Launch window is Friday.", name="copy.txt", allow_duplicate=True)
    assert kept.id != first.id
    # Another user, or a different file, is never a duplicate
    await _upload(_user(session, "other@example.com"), b"Launch window is Friday.")
    await _upload(user, b"Launch window is Saturday.")
    await document_processor.wait_idle()


@pytest.mark.asyncio
async def test_a_trashed_original_does_not_block_a_new_upload(session: Session) -> None:
    user = _user(session)
    first = await _upload(user, b"Old notes.")
    await document_processor.wait_idle()
    document_service.soft_delete_document(session=session, current_user=user, document_id=first.id or 0)

    again = await _upload(user, b"Old notes.")
    assert again.id != first.id
    await document_processor.wait_idle()


def test_the_api_names_the_existing_document(session: Session, monkeypatch) -> None:
    # Not processed here: running the app's lifespan would shut the shared processor down
    monkeypatch.setattr(document_processor, "schedule", lambda **_: False)
    _user(session)
    client = TestClient(app)
    client.post(
        f"{settings.API_V1_STR}/login/access-token",
        data={"username": "docs@example.com", "password": PASSWORD},
    ).raise_for_status()
    client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    path = f"{settings.API_V1_STR}/documents/upload"

    first = client.post(path, files={"file": ("a.txt", b"same bytes")})
    assert first.status_code == 202, first.text
    second = client.post(path, files={"file": ("b.txt", b"same bytes")})
    assert second.status_code == 409
    body = second.json()
    assert body["details"][0]["code"] == "duplicate_document"
    assert body["details"][0]["value"] == first.json()["id"]
    assert '"a.txt"' in body["message"]
    both = client.post(path, files={"file": ("b.txt", b"same bytes")}, data={"allow_duplicate": "true"})
    assert both.status_code == 202


@pytest.mark.asyncio
async def test_reprocessing_extracts_the_file_again(session: Session) -> None:
    user = _user(session)
    document = await _upload(user, b"First version of the text.")
    await document_processor.wait_idle()
    session.expire_all()  # processing ran in other sessions
    document_id = document.id or 0
    stored = session.get(Document, document_id)
    assert stored is not None
    # As if the parser improved: the same file now yields new text; and an old row has no hash
    Path(stored.file_path).write_bytes(b"Second version of the text.")
    stored.content_sha256 = None
    stored.processing_attempts = 3
    session.add(stored)
    session.commit()

    queued = document_service.reprocess_document(
        session=session, current_user=user, document_id=document_id
    )
    assert (queued.status, queued.processing_attempts, queued.processing_error) == ("processing", 0, None)
    assert queued.content_sha256 is not None
    with pytest.raises(ConflictError):
        document_service.reprocess_document(session=session, current_user=user, document_id=document_id)
    session.rollback()  # a request's session ends here, releasing the row lock

    document_processor.schedule(user_id=user.id or 0, document_id=document_id)
    await document_processor.wait_idle()
    session.expire_all()
    done = session.get(Document, document_id)
    assert done is not None and done.status == "completed"
    assert done.content is not None and "Second version" in done.content


@pytest.mark.asyncio
async def test_reprocess_refuses_strangers_and_missing_files(session: Session) -> None:
    user = _user(session)
    document = await _upload(user, b"Some text.")
    await document_processor.wait_idle()
    session.expire_all()  # processing ran in other sessions
    document_id = document.id or 0

    with pytest.raises(HTTPException) as refused:
        document_service.reprocess_document(
            session=session, current_user=_user(session, "x@example.com"), document_id=document_id
        )
    assert refused.value.status_code == 404

    Path(document.file_path).unlink()
    with pytest.raises(ConflictError, match="file is gone"):
        document_service.reprocess_document(session=session, current_user=user, document_id=document_id)
