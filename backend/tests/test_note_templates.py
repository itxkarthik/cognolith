import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.core.config import settings
from app.core.database import engine
from app.main import app
from app.models.user import User, UserCreate
from app.services import template_service

API = f"{settings.API_V1_STR}/notes"
PASSWORD = "secure-password"


def _login(email: str) -> TestClient:
    client = TestClient(app)
    client.post(
        f"{settings.API_V1_STR}/login/access-token", data={"username": email, "password": PASSWORD}
    ).raise_for_status()
    client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    return client


def _client(session: Session, email: str) -> TestClient:
    crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))
    return _login(email)


@pytest.fixture
def owner(session: Session) -> TestClient:
    return _client(session, "daily@example.com")


def _post(client: TestClient, path: str, body: dict) -> dict:
    response = client.post(f"{API}{path}", json=body)
    assert response.status_code in (200, 201), response.text
    return response.json()


def test_a_template_fills_in_its_variables_and_counts_its_uses(owner: TestClient) -> None:
    template = _post(
        owner,
        "/templates",
        {"name": "Meeting", "content": "# {{ title }}\nDate: {{date}}\nKeep {{other}}"},
    )

    note = _post(owner, f"/templates/{template['id']}/notes", {"date": "2026-03-04", "title": "Standup"})
    assert note["title"] == "Standup"
    assert note["content"].startswith("# Standup\nDate: 2026-03-04\nKeep {{other}}")
    untitled = _post(owner, f"/templates/{template['id']}/notes", {"date": "2026-03-05"})
    assert untitled["title"] == "Meeting"

    listed = owner.get(f"{API}/templates").json()
    assert [(t["name"], t["usage_count"]) for t in listed] == [("Meeting", 2)]
    renamed = owner.patch(f"{API}/templates/{template['id']}", json={"name": "Sync", "content": None})
    assert (renamed.json()["name"], renamed.json()["content"]) == ("Sync", template["content"])


def test_templates_belong_to_their_owner(owner: TestClient, session: Session) -> None:
    template = _post(owner, "/templates", {"name": "Mine", "content": "x"})
    stranger = _client(session, "stranger@example.com")

    path = f"{API}/templates/{template['id']}"
    assert stranger.get(f"{API}/templates").json() == []
    assert stranger.patch(path, json={"name": "Taken"}).status_code == 404
    assert stranger.post(f"{path}/notes", json={"date": "2026-01-01"}).status_code == 404
    assert stranger.patch(f"{API}/daily/settings", json={"template_id": template["id"]}).status_code == 404
    assert stranger.delete(path).status_code == 404
    assert owner.delete(path).status_code == 200
    assert owner.get(f"{API}/templates").json() == []


def test_today_opens_the_same_note_and_creates_a_new_one_each_day(owner: TestClient) -> None:
    first = owner.post(f"{API}/daily", json={"date": "2026-11-30"})
    again = owner.post(f"{API}/daily", json={"date": "2026-11-30"})
    tomorrow = owner.post(f"{API}/daily", json={"date": "2026-12-01"})

    assert (first.status_code, again.status_code, tomorrow.status_code) == (201, 200, 201)
    assert first.json()["id"] == again.json()["id"] != tomorrow.json()["id"]
    assert first.json()["title"] == "2026-11-30"
    assert first.json()["content"].startswith("# 2026-11-30")
    folders = owner.get(f"{API}/folders").json()
    assert [folder["name"] for folder in folders] == ["Daily"]
    assert first.json()["folder_id"] == folders[0]["id"]
    assert owner.get(f"{API}/daily/settings").json()["folder_id"] == folders[0]["id"]

    # Trashed: the next "Today" starts a fresh note rather than reviving it
    owner.delete(f"{API}/{first.json()['id']}").raise_for_status()
    assert owner.post(f"{API}/daily", json={"date": "2026-11-30"}).status_code == 201


def test_daily_notes_use_the_chosen_folder_and_template(owner: TestClient) -> None:
    journal = _post(owner, "/folders", {"name": "Journal"})
    template = _post(owner, "/templates", {"name": "Day", "content": "## {{title}}\n- [ ] plan"})
    chosen = owner.patch(
        f"{API}/daily/settings", json={"folder_id": journal["id"], "template_id": template["id"]}
    )
    assert chosen.json() == {"folder_id": journal["id"], "template_id": template["id"]}

    # Changing one leaves the other as it is
    owner.patch(f"{API}/daily/settings", json={"template_id": None}).raise_for_status()
    owner.patch(f"{API}/daily/settings", json={"template_id": template["id"]}).raise_for_status()
    assert owner.get(f"{API}/daily/settings").json()["folder_id"] == journal["id"]

    note = _post(owner, "/daily", {"date": "2026-02-01"})
    assert note["folder_id"] == journal["id"]
    assert note["content"].startswith("## 2026-02-01\n- [ ] plan")

    # Deleting the template clears the setting; daily notes fall back to a heading
    owner.delete(f"{API}/templates/{template['id']}").raise_for_status()
    assert owner.get(f"{API}/daily/settings").json()["template_id"] is None
    assert _post(owner, "/daily", {"date": "2026-02-02"})["content"].startswith("# 2026-02-02")


def test_two_tabs_pressing_today_at_once_get_one_note(
    owner: TestClient, session: Session, monkeypatch
) -> None:
    user = crud.get_user_by_email(session=session, email="daily@example.com")
    assert user is not None
    # With no settings row yet, the two inserts of it would serialize the requests
    owner.patch(f"{API}/daily/settings", json={}).raise_for_status()
    # Both requests meet here, after the lock is taken, so without the lock both
    # would look for the note before either made it. With it the second waits at
    # the lock and the first gives up waiting.
    meet = threading.Barrier(2, timeout=1)
    preferences = template_service._preferences  # pyright: ignore[reportPrivateUsage]

    def meeting_preferences(*args: object) -> object:
        found = preferences(*args)  # pyright: ignore[reportArgumentType]
        try:
            meet.wait()
        except threading.BrokenBarrierError:
            pass
        return found

    monkeypatch.setattr(template_service, "_preferences", meeting_preferences)

    def press() -> int | None:
        with Session(engine) as own_session:
            own_user = own_session.get(User, user.id)
            assert own_user is not None
            note, _ = template_service.open_daily_note(
                session=own_session, current_user=own_user, day=date(2026, 7, 7)
            )
            return note.id

    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = [future.result() for future in [pool.submit(press), pool.submit(press)]]

    assert ids[0] == ids[1]
    titles = [note["title"] for note in owner.get(f"{API}/").json()["data"]]
    assert titles.count("2026-07-07") == 1
    assert len(owner.get(f"{API}/folders").json()) == 1
