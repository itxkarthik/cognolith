import httpx
import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.core.config import settings


def _ready(monkeypatch: pytest.MonkeyPatch, handler) -> dict:
    """GET /health/ready with Ollama's /api/tags answered by `handler`."""
    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        main.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )
    monkeypatch.setattr(settings, "OLLAMA_CHAT_MODEL", "llama3.2:1b")
    monkeypatch.setattr(settings, "OLLAMA_EMBEDDING_MODEL", "nomic-embed-text")
    return TestClient(main.app).get("/health/ready").json()


def test_ollama_answering_without_the_models_is_up_with_the_exact_names_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A different size of the chat model does not count as the configured one
    body = _ready(monkeypatch, lambda request: httpx.Response(200, json={"models": [{"name": "llama3.2:3b"}]}))
    assert body["dependencies"]["ollama"] == "up"
    assert body["ai"]["missing_models"] == ["llama3.2:1b", "nomic-embed-text"]


def test_an_untagged_model_matches_its_latest_tag(monkeypatch: pytest.MonkeyPatch) -> None:
    installed = [{"name": "llama3.2:1b"}, {"name": "nomic-embed-text:latest"}]
    body = _ready(monkeypatch, lambda request: httpx.Response(200, json={"models": installed}))
    assert body["dependencies"]["ollama"] == "up"
    assert body["ai"]["missing_models"] == []


def test_ollama_not_answering_is_down(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    body = _ready(monkeypatch, refuse)
    assert body["dependencies"]["ollama"] == "down"
