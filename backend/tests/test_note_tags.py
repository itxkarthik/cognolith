import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.core.config import settings
from app.main import app
from app.models.user import UserCreate

API = f"{settings.API_V1_STR}/notes"
PASSWORD = "secure-password"


def _client(session: Session, email: str) -> TestClient:
    crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))
    client = TestClient(app)
    client.post(
        f"{settings.API_V1_STR}/login/access-token", data={"username": email, "password": PASSWORD}
    ).raise_for_status()
    client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    return client


@pytest.fixture
def owner(session: Session) -> TestClient:
    return _client(session, "tags@example.com")


def _tag(client: TestClient, name: str) -> int:
    response = client.post(f"{API}/tags", json={"name": name})
    response.raise_for_status()
    return response.json()["id"]


def _note(client: TestClient, title: str, tag_ids: list[int]) -> dict:
    response = client.post(f"{API}/", json={"title": title, "content": "body", "tag_ids": tag_ids})
    response.raise_for_status()
    return response.json()


def _get(client: TestClient, note_id: int) -> dict:
    return client.get(f"{API}/{note_id}").json()


def test_a_tag_can_be_renamed_and_recoloured(owner: TestClient) -> None:
    tag_id = _tag(owner, "draft")
    other = _tag(owner, "final")

    renamed = owner.patch(f"{API}/tags/{tag_id}", json={"name": "drafts", "color": "#ff0000"})
    assert renamed.status_code == 200
    assert (renamed.json()["name"], renamed.json()["color"]) == ("drafts", "#ff0000")
    assert owner.patch(f"{API}/tags/{tag_id}", json={"name": "final"}).status_code == 409
    assert owner.patch(f"{API}/tags/{other + 100}", json={"name": "x"}).status_code == 404
    names = {tag["name"] for tag in owner.get(f"{API}/tags").json()}
    assert names == {"drafts", "final"}


def test_deleting_a_tag_removes_it_from_its_notes_only(owner: TestClient) -> None:
    doomed, kept = _tag(owner, "doomed"), _tag(owner, "kept")
    note = _note(owner, "Plan", [doomed, kept])

    assert owner.delete(f"{API}/tags/{doomed}").status_code == 200

    after = _get(owner, note["id"])
    assert after["tag_ids"] == [kept]
    assert after["content"] == "body"
    # An editor still holding the old tags gets a conflict rather than a 400
    assert after["revision"] == note["revision"] + 1
    stale = owner.patch(
        f"{API}/{note['id']}", json={"tag_ids": [doomed, kept], "expected_revision": note["revision"]}
    )
    assert stale.status_code == 409


def test_merging_moves_notes_to_the_remaining_tag(owner: TestClient) -> None:
    source, target, other = _tag(owner, "ml"), _tag(owner, "machine-learning"), _tag(owner, "misc")
    only_source = _note(owner, "One", [source, other])
    both = _note(owner, "Two", [source, target])
    untouched = _note(owner, "Three", [other])

    merged = owner.post(f"{API}/tags/{source}/merge", json={"into_tag_id": target})
    assert merged.status_code == 200
    assert merged.json()["id"] == target

    assert sorted(_get(owner, only_source["id"])["tag_ids"]) == sorted([target, other])
    assert _get(owner, both["id"])["tag_ids"] == [target]
    assert _get(owner, untouched["id"])["revision"] == untouched["revision"]
    assert {tag["id"] for tag in owner.get(f"{API}/tags").json()} == {target, other}


def test_merges_that_cannot_work_are_refused(owner: TestClient, session: Session) -> None:
    tag_id = _tag(owner, "solo")
    stranger = _client(session, "stranger@example.com")
    theirs = _tag(stranger, "theirs")

    assert owner.post(f"{API}/tags/{tag_id}/merge", json={"into_tag_id": tag_id}).status_code == 400
    assert owner.post(f"{API}/tags/{tag_id}/merge", json={"into_tag_id": theirs}).status_code == 404
    assert stranger.post(f"{API}/tags/{tag_id}/merge", json={"into_tag_id": theirs}).status_code == 404
    assert stranger.delete(f"{API}/tags/{tag_id}").status_code == 404
    assert stranger.patch(f"{API}/tags/{tag_id}", json={"name": "mine"}).status_code == 404
    assert [tag["name"] for tag in owner.get(f"{API}/tags").json()] == ["solo"]
