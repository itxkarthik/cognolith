from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, col, select

from app import crud
from app.core.config import settings
from app.main import app
from app.models.note import NoteVersions
from app.models.user import UserCreate
from app.services import note_service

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
    return _client(session, "history@example.com")


def _new_note(client: TestClient, content: str = "one") -> dict:
    response = client.post(f"{API}/notes/", json={"title": "Plan", "content": content})
    response.raise_for_status()
    return response.json()


def _edit(client: TestClient, note_id: int, content: str) -> dict:
    response = client.patch(f"{API}/notes/{note_id}", json={"content": content})
    response.raise_for_status()
    return response.json()


def _age_versions(session: Session) -> None:
    # Past the snapshot interval, so the next edit takes a snapshot again
    for version in session.exec(select(NoteVersions)).all():
        version.created_at -= note_service.NOTE_VERSION_INTERVAL + timedelta(minutes=1)
        session.add(version)
    session.commit()


def test_versions_are_listed_newest_first_without_content(owner: TestClient, session: Session) -> None:
    note = _new_note(owner)
    assert owner.get(f"{API}/notes/{note['id']}/versions").json() == []

    _edit(owner, note["id"], "two")
    _age_versions(session)
    _edit(owner, note["id"], "three")

    listed = owner.get(f"{API}/notes/{note['id']}/versions").json()
    assert [item["version"] for item in listed] == [2, 1]
    assert "content" not in listed[0]
    assert owner.get(f"{API}/notes/{note['id']}/versions/1").json()["content"] == "one"
    assert owner.get(f"{API}/notes/{note['id']}/versions/2").json()["content"] == "two"
    assert owner.get(f"{API}/notes/{note['id']}/versions/9").status_code == 404


def test_saving_a_version_keeps_the_current_text_once(owner: TestClient) -> None:
    note = _new_note(owner)

    saved = owner.post(f"{API}/notes/{note['id']}/versions")
    assert saved.status_code == 201
    assert saved.json()["version"] == 1
    again = owner.post(f"{API}/notes/{note['id']}/versions")
    assert again.json()["version"] == 1  # nothing changed, so no duplicate

    current = owner.get(f"{API}/notes/{note['id']}").json()
    assert current["version"] == 2
    # Saving a version isn't an edit: an open editor's next save mustn't conflict
    assert current["revision"] == note["revision"]
    assert len(owner.get(f"{API}/notes/{note['id']}/versions").json()) == 1


def test_restoring_keeps_the_replaced_text_as_a_version(owner: TestClient) -> None:
    note = _new_note(owner)
    edited = _edit(owner, note["id"], "two")  # snapshot v1 = "one"
    edited = _edit(owner, note["id"], "three")  # inside the interval: no snapshot

    restored = owner.post(
        f"{API}/notes/{note['id']}/versions/1/restore",
        json={"expected_revision": edited["revision"]},
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["content"] == "one"

    # "three" was never snapshotted by the interval, but the restore kept it
    listed = owner.get(f"{API}/notes/{note['id']}/versions").json()
    assert [item["version"] for item in listed] == [2, 1]
    assert owner.get(f"{API}/notes/{note['id']}/versions/2").json()["content"] == "three"


def test_restoring_from_a_stale_revision_is_a_conflict(owner: TestClient, session: Session) -> None:
    note = _new_note(owner)
    _edit(owner, note["id"], "two")

    response = owner.post(
        f"{API}/notes/{note['id']}/versions/1/restore", json={"expected_revision": note["revision"]}
    )
    assert response.status_code == 409
    assert owner.get(f"{API}/notes/{note['id']}").json()["content"] == "two"
    versions = session.exec(select(NoteVersions).order_by(col(NoteVersions.version))).all()
    assert [v.content for v in versions] == ["one"]


def test_another_users_note_history_is_not_found(owner: TestClient, session: Session) -> None:
    note = _new_note(owner)
    _edit(owner, note["id"], "two")
    stranger = _client(session, "stranger@example.com")

    base = f"{API}/notes/{note['id']}/versions"
    assert stranger.get(base).status_code == 404
    assert stranger.get(f"{base}/1").status_code == 404
    assert stranger.post(base).status_code == 404
    assert stranger.post(f"{base}/1/restore", json={}).status_code == 404
    assert owner.get(f"{API}/notes/{note['id']}").json()["content"] == "two"
