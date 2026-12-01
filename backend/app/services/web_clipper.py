"""
Fetch a web page for the user and turn it into readable Markdown.

The server fetches on the user's behalf, so a URL must never reach this machine,
its network or a cloud metadata service: every address a host resolves to must
be public, the connection goes to the address that was checked (not a second
lookup, which DNS rebinding could change), and each redirect is checked again.
"""

import asyncio
import ipaddress
import re
import socket
from dataclasses import dataclass
from html.parser import HTMLParser

import httpx
from fastapi import HTTPException

ALLOWED_PORTS = {80, 443}
MAX_PAGE_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 5
TOTAL_TIMEOUT_SECONDS = 20
HTML_TYPES = {"text/html", "application/xhtml+xml"}
TEXT_TYPES = {"text/plain", "text/markdown"}
USER_AGENT = "CognolithClipper/1.0"

# Replaced in tests; None is httpx's real network transport
_transport: httpx.AsyncBaseTransport | None = None

type IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address


@dataclass
class ClippedPage:
    url: str
    title: str
    markdown: str


def _refuse(status: int, detail: str) -> HTTPException:
    return HTTPException(status_code=status, detail=detail)


def is_public_address(address: IPAddress) -> bool:
    """Globally routable unicast, including any IPv4 address hidden inside an IPv6 one."""
    if isinstance(address, ipaddress.IPv6Address):
        teredo = address.teredo
        for embedded in (address.ipv4_mapped, address.sixtofour, teredo[1] if teredo else None):
            if embedded is not None and not is_public_address(embedded):
                return False
    return address.is_global and not address.is_multicast


def check_url(raw: str) -> httpx.URL:
    """A URL the clipper may fetch, or a 400 saying why not."""
    try:
        url = httpx.URL(raw.strip())
    except (httpx.InvalidURL, TypeError) as exc:
        raise _refuse(400, "That isn't a valid web address.") from exc
    if url.scheme not in {"http", "https"} or not url.host:
        raise _refuse(400, "Only http and https web addresses can be saved.")
    if url.userinfo:
        raise _refuse(400, "Web addresses with a user name or password can't be saved.")
    if (url.port or (443 if url.scheme == "https" else 80)) not in ALLOWED_PORTS:
        raise _refuse(400, "Only web pages on the standard ports (80 and 443) can be saved.")
    return url


async def _lookup(host: str, port: int) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


async def _public_address(url: httpx.URL) -> str:
    """The address to connect to; refuses the host if any address it has isn't public."""
    host = url.raw_host.decode("ascii")
    try:
        addresses = await _lookup(host, url.port or (443 if url.scheme == "https" else 80))
    except OSError as exc:
        raise _refuse(400, "That web address could not be found.") from exc
    # A scope id ("fe80::1%eth0") is only ever on a local address
    parsed = [ipaddress.ip_address(address.split("%", 1)[0]) for address in addresses]
    if not parsed or not all(is_public_address(address) for address in parsed):
        raise _refuse(400, "That address points to a private or local network and can't be saved.")
    return str(parsed[0])


async def _fetch(client: httpx.AsyncClient, raw_url: str) -> tuple[httpx.URL, str, bytes, str | None]:
    url = check_url(raw_url)
    for _ in range(MAX_REDIRECTS + 1):
        address = await _public_address(url)
        host = url.raw_host.decode("ascii")
        request = client.build_request(
            "GET",
            url.copy_with(host=address),
            headers={"Host": url.netloc.decode("ascii"), "User-Agent": USER_AGENT},
            # TLS is checked against the real host name, not the address
            extensions={"sni_hostname": host},
        )
        response = await client.send(request, stream=True)
        try:
            if response.is_redirect:
                location = response.headers.get("location")
                if not location:
                    raise _refuse(502, "The page redirected without saying where.")
                url = check_url(str(url.join(location)))
                continue
            if response.status_code >= 400:
                raise _refuse(502, f"The page could not be fetched (HTTP {response.status_code}).")
            media_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
            if media_type not in HTML_TYPES | TEXT_TYPES:
                raise _refuse(415, "Only web pages and plain text can be saved.")
            declared = response.headers.get("content-length", "")
            if declared.isdigit() and int(declared) > MAX_PAGE_BYTES:
                raise _refuse(413, "That page is too large to save.")
            body = bytearray()
            # Counted after decompression, so a small gzip bomb can't get through
            async for chunk in response.aiter_bytes():
                body.extend(chunk)
                if len(body) > MAX_PAGE_BYTES:
                    raise _refuse(413, "That page is too large to save.")
            return url, media_type, bytes(body), response.charset_encoding
        finally:
            await response.aclose()
    raise _refuse(400, "The page redirected too many times.")


def _decode(body: bytes, charset: str | None) -> str:
    try:
        return body.decode(charset or "utf-8", errors="replace")
    except LookupError:
        return body.decode("utf-8", errors="replace")


_SKIPPED = {"script", "style", "noscript", "template", "svg", "nav", "header", "footer", "aside", "form", "iframe", "button", "select"}
_BLOCKS = {"p", "div", "section", "article", "main", "br", "tr", "blockquote", "pre", "ul", "ol", "table", "figure", "li", "h1", "h2", "h3", "h4", "h5", "h6"}
_MAIN = {"article", "main"}


class _Readable(HTMLParser):
    """The page's text as simple Markdown, from <article> or <main> when it has one."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.meta_title = ""
        self._in_title = False
        self._skip = 0
        self._main = 0
        self.body: list[str] = []
        self.main: list[str] = []

    def _emit(self, text: str) -> None:
        self.body.append(text)
        if self._main:
            self.main.append(text)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "title":
            self._in_title = True
        elif tag == "meta":
            values = dict(attrs)
            if values.get("property") == "og:title" and values.get("content"):
                self.meta_title = values["content"] or ""
        if tag in _SKIPPED:
            self._skip += 1
        if tag in _MAIN:
            self._main += 1
        if self._skip or tag not in _BLOCKS:
            return
        self._emit("\n\n")
        if tag[0] == "h" and tag[1:].isdigit():
            self._emit("#" * int(tag[1]) + " ")
        elif tag == "li":
            self._emit("- ")

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False
        if tag in _SKIPPED and self._skip:
            self._skip -= 1
        if not self._skip and tag in _BLOCKS:
            self._emit("\n\n")
        if tag in _MAIN and self._main:
            self._main -= 1

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
        elif not self._skip:
            self._emit(re.sub(r"\s+", " ", data))


def _tidy(parts: list[str]) -> str:
    lines = [line.strip() for line in "".join(parts).split("\n")]
    text = "\n".join(line for line in lines if line not in {"-", "#"})
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def readable_markdown(html: str) -> tuple[str, str]:
    """The page's title and its readable text."""
    parser = _Readable()
    parser.feed(html)
    parser.close()
    main = _tidy(parser.main)
    body = main if len(main) >= 200 else _tidy(parser.body)
    title = re.sub(r"\s+", " ", parser.meta_title or parser.title).strip()
    return title, body


async def clip(raw_url: str) -> ClippedPage:
    """Fetch `raw_url` and return its readable content."""
    try:
        async with asyncio.timeout(TOTAL_TIMEOUT_SECONDS):
            async with httpx.AsyncClient(
                transport=_transport,
                trust_env=False,  # a configured proxy would connect to whatever it is given
                follow_redirects=False,
                timeout=httpx.Timeout(10.0),
            ) as client:
                url, media_type, body, charset = await _fetch(client, raw_url)
    except TimeoutError as exc:
        raise _refuse(504, "The page took too long to load.") from exc
    except httpx.HTTPError as exc:
        raise _refuse(502, "The page could not be fetched.") from exc

    text = _decode(body, charset)
    if media_type in HTML_TYPES:
        title, content = readable_markdown(text)
    else:
        title, content = "", text.strip()
    if not content:
        raise _refuse(422, "No readable text was found on that page.")
    title = (title or url.host or "Web page")[:255]
    return ClippedPage(
        url=str(url), title=title, markdown=f"# {title}\n\nSource: <{url}>\n\n{content}\n"
    )
