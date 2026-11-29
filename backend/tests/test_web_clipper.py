import ipaddress
from collections.abc import Callable
from pathlib import Path

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.core.config import settings
from app.main import app
from app.models.document import Document
from app.models.user import UserCreate
from app.services import document_service, web_clipper
from app.services.document_processing import document_processor

PUBLIC = "93.184.216.34"
ARTICLE = """<html><head><title>Ignored</title><meta property="og:title" content="Tides &amp; Moons">
<script>steal()</script><style>p{}</style></head><body>
<nav>Home | About</nav><header>Site banner</header>
<article><h1>How tides work</h1><p>The moon pulls the oceans, which is why there are two tides a day
along most coasts, and their height follows the phase of the moon closely enough to predict.</p>
<ul><li>Spring tides</li><li>Neap tides</li></ul></article>
<footer>Copyright</footer></body></html>"""


@pytest.mark.parametrize(
    ("address", "public"),
    [
        ("8.8.8.8", True),
        ("2606:4700:4700::1111", True),
        ("127.0.0.1", False),
        ("10.1.2.3", False),
        ("172.16.0.1", False),
        ("192.168.1.1", False),
        ("169.254.169.254", False),  # cloud metadata
        ("100.64.0.1", False),  # carrier-grade NAT
        ("0.0.0.0", False),
        ("224.0.0.1", False),
        ("::1", False),
        ("fc00::1", False),
        ("fe80::1", False),
        ("::ffff:127.0.0.1", False),
        ("2002:7f00:1::", False),  # 6to4 wrapping 127.0.0.1
        ("2001:0:4136:e378:8000:63bf:80ff:fffe", False),  # Teredo wrapping 127.0.0.1
    ],
)
def test_only_public_addresses_may_be_fetched(address: str, public: bool) -> None:
    assert web_clipper.is_public_address(ipaddress.ip_address(address)) is public


@pytest.mark.parametrize(
    "url",
    [
        "ftp://example.com/file",
        "file:///etc/passwd",
        "http://user:secret@example.com/",
        "http://example.com:6379/",
        "https://example.com:22/",
        "not a url",
        "http:///nohost",
    ],
)
def test_urls_that_cannot_be_fetched_are_refused(url: str) -> None:
    with pytest.raises(HTTPException) as refused:
        web_clipper.check_url(url)
    assert refused.value.status_code == 400


@pytest.fixture
def web(monkeypatch: pytest.MonkeyPatch) -> Callable[..., list[httpx.Request]]:
    """Fake DNS and HTTP: `web(dns={host: [addresses]}, pages={host: handler})`."""

    def install(
        dns: dict[str, list[str]], pages: dict[str, Callable[[httpx.Request], httpx.Response]]
    ) -> list[httpx.Request]:
        sent: list[httpx.Request] = []

        async def lookup(host: str, port: int) -> list[str]:
            if host not in dns:
                raise OSError("no such host")
            return dns[host]

        def handle(request: httpx.Request) -> httpx.Response:
            sent.append(request)
            return pages[request.headers["host"].split(":")[0]](request)

        monkeypatch.setattr(web_clipper, "_lookup", lookup)
        monkeypatch.setattr(web_clipper, "_transport", httpx.MockTransport(handle))
        return sent

    return install


def _html(body: str, **headers: str) -> Callable[[httpx.Request], httpx.Response]:
    return lambda _: httpx.Response(
        200, text=body, headers={"content-type": "text/html; charset=utf-8", **headers}
    )


@pytest.mark.asyncio
async def test_a_page_is_fetched_from_the_checked_address(web) -> None:
    sent = web({"example.com": [PUBLIC]}, {"example.com": _html(ARTICLE)})

    page = await web_clipper.clip("https://example.com/tides?x=1")

    # Connected to the address that was checked, with the real name for Host and TLS
    assert sent[0].url.host == PUBLIC
    assert sent[0].url.path == "/tides" and sent[0].url.query == b"x=1"
    assert sent[0].headers["host"] == "example.com"
    assert sent[0].extensions["sni_hostname"] == "example.com"
    assert page.url == "https://example.com/tides?x=1"
    assert page.title == "Tides & Moons"
    assert "## " not in page.markdown and "# How tides work" in page.markdown
    assert "- Spring tides\n\n- Neap tides" in page.markdown
    for unwanted in ("steal", "Home | About", "Site banner", "Copyright", "p{}"):
        assert unwanted not in page.markdown


@pytest.mark.asyncio
async def test_a_host_with_any_private_address_is_refused(web) -> None:
    sent = web({"mixed.example": [PUBLIC, "10.0.0.5"]}, {})
    with pytest.raises(HTTPException) as refused:
        await web_clipper.clip("http://mixed.example/")
    assert refused.value.status_code == 400
    assert sent == []


@pytest.mark.asyncio
async def test_each_redirect_is_checked_again(web) -> None:
    def to_metadata(_: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "http://metadata.internal/latest"})

    sent = web(
        {"example.com": [PUBLIC], "metadata.internal": ["169.254.169.254"]},
        {"example.com": to_metadata},
    )
    with pytest.raises(HTTPException) as refused:
        await web_clipper.clip("https://example.com/")
    assert refused.value.status_code == 400
    assert [request.headers["host"] for request in sent] == ["example.com"]

    def to_ftp(_: httpx.Request) -> httpx.Response:
        return httpx.Response(301, headers={"location": "ftp://example.com/x"})

    web({"example.com": [PUBLIC]}, {"example.com": to_ftp})
    with pytest.raises(HTTPException):
        await web_clipper.clip("https://example.com/")


@pytest.mark.asyncio
async def test_redirect_loops_large_pages_and_other_types_are_refused(web, monkeypatch) -> None:
    loop = lambda request: httpx.Response(302, headers={"location": str(request.url.path)})  # noqa: E731
    web({"example.com": [PUBLIC]}, {"example.com": loop})
    with pytest.raises(HTTPException) as refused:
        await web_clipper.clip("https://example.com/a")
    assert "too many" in refused.value.detail

    monkeypatch.setattr(web_clipper, "MAX_PAGE_BYTES", 100)
    web({"example.com": [PUBLIC]}, {"example.com": _html("x" * 101)})
    with pytest.raises(HTTPException) as refused:
        await web_clipper.clip("https://example.com/")
    assert refused.value.status_code == 413

    image = lambda _: httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})  # noqa: E731
    web({"example.com": [PUBLIC]}, {"example.com": image})
    with pytest.raises(HTTPException) as refused:
        await web_clipper.clip("https://example.com/")
    assert refused.value.status_code == 415

    web({"example.com": [PUBLIC]}, {"example.com": _html("<script>only()</script>")})
    with pytest.raises(HTTPException) as refused:
        await web_clipper.clip("https://example.com/")
    assert refused.value.status_code == 422


@pytest.mark.asyncio
async def test_a_clipped_page_becomes_a_processed_document(
    web, session: Session, tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr(settings, "UPLOAD_DIR", tmp_path)
    web({"example.com": [PUBLIC]}, {"example.com": _html(ARTICLE)})
    user = crud.create_user(
        session=session, user_create=UserCreate(email="clip@example.com", password="secure-password")
    )

    document = await document_service.create_document_from_url(
        current_user=user, url="https://example.com/tides", tags=["ocean"]
    )
    assert (document.title, document.source_url, document.file_type) == (
        "Tides & Moons",
        "https://example.com/tides",
        ".md",
    )
    await document_processor.wait_idle()

    session.expire_all()
    processed = session.get(Document, document.id)
    assert processed is not None and processed.status == "completed"
    assert processed.content is not None and "The moon pulls the oceans" in processed.content
    assert processed.tags == ["ocean"]


def test_the_endpoint_needs_a_user_and_refuses_local_addresses(session: Session) -> None:
    client = TestClient(app)
    path = f"{settings.API_V1_STR}/documents/from-url"
    assert client.post(path, json={"url": "https://example.com"}).status_code in (401, 403)

    crud.create_user(session=session, user_create=UserCreate(email="c@example.com", password="secure-password"))
    client.post(
        f"{settings.API_V1_STR}/login/access-token",
        data={"username": "c@example.com", "password": "secure-password"},
    ).raise_for_status()
    client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    for url in ("http://127.0.0.1/", "http://localhost/", "http://[::1]/", "http://2130706433/"):
        response = client.post(path, json={"url": url})
        assert response.status_code == 400, (url, response.text)
