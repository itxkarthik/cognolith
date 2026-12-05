from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import crud
from app.core.config import settings
from app.main import app
from app.models.document import Document, DocumentStatus
from app.models.note import NoteFolders, NoteLinks, Notes
from app.models.user import User, UserCreate
from app.services.maintenance_scheduler import MaintenanceScheduler
from app.services.trash_service import purge_expired_trash

API = settings.API_V1_STR
PASSWORD = "secure-password"


def _client(session: Session, email: str) -> TestClient:
    crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))
    client = TestClient(app)
    client.post(f"{API}/login/access-token", data={"username": email, "password": PASSWORD}).raise_for_status()
    client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    return client


@pytest.fixture
def owner(session: Session) -> TestClient:
    return _client(session, "trash@example.com")


def _note(client: TestClient, title: str = "Plan") -> int:
    response = client.post(f"{API}/notes/", json={"title": title, "content": "body"})
    response.raise_for_status()
    return response.json()["id"]


def _document(session: Session, tmp_path: Path, name: str = "report.md", **fields: object) -> Document:
    user = session.exec(select(User).where(User.email == "trash@example.com")).one()
    upload = tmp_path / name
    upload.write_text("text")
    document = Document(
        user_id=user.id,
        title=name,
        file_name=name,
        file_path=str(upload),
        file_size=4,
        file_type="markdown",
        mime_type="text/markdown",
        status="completed",
        content="text",
    )
    for field_name, value in fields.items():
        setattr(document, field_name, value)
    session.add(document)
    session.commit()
    session.refresh(document)
    return document


def _trash(client: TestClient) -> dict:
    response = client.get(f"{API}/trash")
    response.raise_for_status()
    return response.json()


def test_a_deleted_note_waits_in_the_trash_and_can_be_restored(owner: TestClient) -> None:
    note_id = _note(owner)
    owner.delete(f"{API}/notes/{note_id}").raise_for_status()

    trash = _trash(owner)
    assert trash["retention_days"] == settings.TRASH_RETENTION_DAYS
    [item] = trash["notes"]
    assert item["id"] == note_id
    deleted_at = datetime.fromisoformat(item["deleted_at"])
    assert datetime.fromisoformat(item["purge_at"]) - deleted_at == timedelta(days=settings.TRASH_RETENTION_DAYS)
    assert owner.get(f"{API}/notes/{note_id}").status_code == 404

    assert owner.post(f"{API}/trash/notes/{note_id}/restore").status_code == 200
    assert owner.get(f"{API}/notes/{note_id}").json()["is_deleted"] is False
    assert _trash(owner)["notes"] == []
    assert owner.post(f"{API}/trash/notes/{note_id}/restore").status_code == 404


def test_only_trashed_notes_can_be_deleted_forever(owner: TestClient, session: Session) -> None:
    note_id = _note(owner)
    assert owner.delete(f"{API}/trash/notes/{note_id}").status_code == 404  # not in the trash

    parent_id = _note(owner, "Parent")
    child = session.get(Notes, note_id)
    assert child is not None
    child.parent_note_id = parent_id
    session.add(child)
    session.commit()
    owner.delete(f"{API}/notes/{parent_id}").raise_for_status()

    assert owner.delete(f"{API}/trash/notes/{parent_id}").status_code == 200
    session.expire_all()
    assert session.get(Notes, parent_id) is None
    # parent_note_id cascades on delete; the live child must survive its parent
    survivor = session.get(Notes, note_id)
    assert survivor is not None and survivor.parent_note_id is None


def test_a_deleted_document_keeps_its_file_until_deleted_forever(
    owner: TestClient, session: Session, tmp_path: Path
) -> None:
    document = _document(session, tmp_path)
    document_id, upload = document.id, Path(document.file_path)
    owner.delete(f"{API}/documents/{document_id}").raise_for_status()

    assert upload.exists()
    [item] = _trash(owner)["documents"]
    assert item["restorable"] is True

    assert owner.post(f"{API}/trash/documents/{document_id}/restore").status_code == 200
    restored = owner.get(f"{API}/documents/{document_id}").json()
    assert restored["status"] == "completed"  # deleting no longer overwrites the status

    owner.delete(f"{API}/documents/{document_id}").raise_for_status()
    assert owner.delete(f"{API}/trash/documents/{document_id}").status_code == 200
    assert not upload.exists()
    session.expire_all()
    assert session.get(Document, document_id) is None


def test_a_document_without_its_file_can_only_be_deleted_forever(
    owner: TestClient, session: Session, tmp_path: Path
) -> None:
    document = _document(session, tmp_path, is_deleted=True, deleted_at=datetime.now(UTC))
    Path(document.file_path).unlink()

    [item] = _trash(owner)["documents"]
    assert item["restorable"] is False
    response = owner.post(f"{API}/trash/documents/{document.id}/restore")
    assert response.status_code == 409
    assert owner.delete(f"{API}/trash/documents/{document.id}").status_code == 200


def test_restoring_an_old_deleted_document_queues_it_again(
    owner: TestClient, session: Session, tmp_path: Path
) -> None:
    # Deleted before this change, or restored from a backup: status "deleted", no text
    document = _document(
        session, tmp_path, is_deleted=True, status=DocumentStatus.deleted, processing_attempts=3
    )

    assert owner.post(f"{API}/trash/documents/{document.id}/restore").status_code == 200
    session.refresh(document)
    assert document.status == DocumentStatus.processing
    assert document.processing_attempts == 0
    assert document.is_deleted is False


def test_the_purge_removes_only_trash_past_the_retention_period(
    owner: TestClient, session: Session, tmp_path: Path
) -> None:
    now = datetime.now(UTC)
    expired = now - timedelta(days=settings.TRASH_RETENTION_DAYS, minutes=1)
    recent = now - timedelta(days=settings.TRASH_RETENTION_DAYS - 1)

    old_note, new_note, live_note, undated_note = (_note(owner, t) for t in ("Old", "New", "Live", "Undated"))
    for note_id, deleted_at in ((old_note, expired), (new_note, recent), (undated_note, None)):
        note = session.get(Notes, note_id)
        assert note is not None
        note.is_deleted, note.deleted_at = True, deleted_at
        session.add(note)
    session.commit()
    old_doc = _document(session, tmp_path, "old.md", is_deleted=True, deleted_at=expired)
    new_doc = _document(session, tmp_path, "new.md", is_deleted=True, deleted_at=recent)
    live_doc = _document(session, tmp_path, "live.md", deleted_at=expired)  # not deleted
    old_doc_id, old_file = old_doc.id, Path(old_doc.file_path)
    kept = [(doc.id, Path(doc.file_path)) for doc in (new_doc, live_doc)]

    assert purge_expired_trash(session, now) == 2

    session.expire_all()
    assert session.get(Notes, old_note) is None
    assert all(session.get(Notes, i) is not None for i in (new_note, live_note, undated_note))
    assert session.get(Document, old_doc_id) is None
    assert not old_file.exists()
    for document_id, upload in kept:
        assert session.get(Document, document_id) is not None
        assert upload.exists()


def test_another_users_trash_is_out_of_reach(owner: TestClient, session: Session, tmp_path: Path) -> None:
    note_id = _note(owner)
    owner.delete(f"{API}/notes/{note_id}").raise_for_status()
    document = _document(session, tmp_path, is_deleted=True, deleted_at=datetime.now(UTC))
    stranger = _client(session, "stranger@example.com")

    assert _trash(stranger) == {"retention_days": settings.TRASH_RETENTION_DAYS, "notes": [], "documents": []}
    assert stranger.post(f"{API}/trash/notes/{note_id}/restore").status_code == 404
    assert stranger.delete(f"{API}/trash/notes/{note_id}").status_code == 404
    assert stranger.post(f"{API}/trash/documents/{document.id}/restore").status_code == 404
    assert stranger.delete(f"{API}/trash/documents/{document.id}").status_code == 404
    assert len(_trash(owner)["notes"]) == 1
    assert Path(document.file_path).exists()


def test_the_maintenance_job_purges_the_trash(owner: TestClient, session: Session) -> None:
    note_id = _note(owner)
    note = session.get(Notes, note_id)
    assert note is not None
    note.is_deleted = True
    note.deleted_at = datetime.now(UTC) - timedelta(days=settings.TRASH_RETENTION_DAYS + 1)
    session.add(note)
    session.commit()

    MaintenanceScheduler().run_once()

    session.expire_all()
    assert session.get(Notes, note_id) is None


def test_a_trashed_note_shows_its_folder_text_and_the_live_notes_linking_to_it(owner: TestClient, session: Session) -> None:
    user = session.exec(select(User).where(User.email == "trash@example.com")).one()
    folder = NoteFolders(user_id=user.id, name="Travel")
    session.add(folder)
    session.commit()
    target = _note(owner, "Old packing ideas")
    live, trashed = _note(owner, "Trip plans"), _note(owner, "Scratch")
    owner.patch(f"{API}/notes/{target}", json={"folder_id": folder.id, "content": "Pack light for Lisbon."}).raise_for_status()
    for source in (live, trashed):
        session.add(NoteLinks(source_note_id=source, target_note_id=target))
    session.commit()
    owner.delete(f"{API}/notes/{target}").raise_for_status()
    owner.delete(f"{API}/notes/{trashed}").raise_for_status()

    item = next(n for n in _trash(owner)["notes"] if n["id"] == target)
    assert item["folder"] == "Travel"
    assert item["preview"] == "Pack light for Lisbon."
    assert item["word_count"] == 4
    assert item["linked_from"] == ["Trip plans"]  # the trashed linker is left out
