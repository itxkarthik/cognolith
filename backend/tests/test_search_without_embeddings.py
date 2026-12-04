"""Search answers from title and text matches when no embedding model is available."""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.api.routes import search as search_route
from app.core.config import settings
from app.main import app
from app.models.user import UserCreate

API = settings.API_V1_STR
PASSWORD = "secure-password"


@pytest.fixture
def client(session: Session, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    async def no_model(**_: object) -> tuple[list[float], str]:
        raise RuntimeError("embedding model not installed")

    monkeypatch.setattr(search_route, "generate_embedding", no_model)
    email = "search-offline-model@example.com"
    crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))
    test_client = TestClient(app)
    test_client.post(
        f"{API}/login/access-token", data={"username": email, "password": PASSWORD}
    ).raise_for_status()
    test_client.headers[settings.CSRF_HEADER_NAME] = (
        test_client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    )
    return test_client


def test_a_title_match_is_found_without_an_embedding_model(client: TestClient) -> None:
    client.post(
        f"{API}/notes/", json={"title": "Trip plans", "content": "Book flights early."}
    ).raise_for_status()

    response = client.get(f"{API}/search", params={"query": "trip plans"})

    assert response.status_code == 200
    body = response.json()
    assert [item["title"] for item in body["results"]] == ["Trip plans"]
    assert body["semantic_available"] is False
