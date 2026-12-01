import shutil
import struct
import zlib
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

import pytest
from fastapi import HTTPException, UploadFile
from pypdf import PdfWriter

from app.core.config import Settings, settings
from app.utils import file_processing, file_validation
from app.utils.file_processing import extract_text_from_file
from app.utils.file_validation import validate_upload_file
from app.utils.ocr import ocr_image, ocr_pdf

A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'


@pytest.fixture(autouse=True)
def default_file_types(monkeypatch: pytest.MonkeyPatch) -> None:
    # A local .env may pin an older list
    default = Settings.model_fields["ALLOWED_EXTENSIONS"].default
    monkeypatch.setattr(settings, "ALLOWED_EXTENSIONS", default)


def _zip(files: dict[str, str | bytes], *, stored_first: str | None = None) -> bytes:
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        if stored_first:
            archive.writestr(stored_first, files[stored_first], compress_type=ZIP_STORED)
        for name, content in files.items():
            if name != stored_first:
                archive.writestr(name, content)
    return buffer.getvalue()


def _slide(*paragraphs: str, prolog: str = "") -> str:
    body = "".join(f"<a:p><a:r><a:t>{text}</a:t></a:r></a:p>" for text in paragraphs)
    return f'{prolog}<p:sld xmlns:p="urn:p" {A}><p:txBody>{body}</p:txBody></p:sld>'


def _pptx(**slides: str) -> bytes:
    return _zip({"[Content_Types].xml": "<Types/>", **{f"ppt/slides/{n}.xml": x for n, x in slides.items()}})


def _epub() -> bytes:
    opf = """<package xmlns="http://www.idpf.org/2007/opf"><manifest>
      <item id="one" href="text/one.xhtml"/><item id="two" href="text/two.xhtml"/>
      <item id="css" href="style.css"/></manifest>
      <spine><itemref idref="two"/><itemref idref="one"/><itemref idref="missing"/></spine></package>"""
    return _zip(
        {
            "mimetype": "application/epub+zip",
            "META-INF/container.xml": '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            '<rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
            "OEBPS/content.opf": opf,
            "OEBPS/text/one.xhtml": "<!DOCTYPE html><html><body><p>Chapter one text.</p></body></html>",
            "OEBPS/text/two.xhtml": "<html><body><script>x()</script><p>Prologue first.</p></body></html>",
            "OEBPS/style.css": "p{}",
        },
        stored_first="mimetype",
    )


def _png(width: int, height: int, *, pixels: bool = True) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
    image = zlib.compress(b"".join(b"\x00" + b"\xff" * width for _ in range(height))) if pixels else b""
    return b"\x89PNG\r\n\x1a\n" + header + chunk(b"IDAT", image) + chunk(b"IEND", b"")


async def _validate(name: str, data: bytes) -> None:
    await validate_upload_file(UploadFile(filename=name, file=BytesIO(data)))


def _write(tmp_path: Path, name: str, data: bytes | str) -> str:
    path = tmp_path / name
    path.write_bytes(data.encode() if isinstance(data, str) else data)
    return str(path)


@pytest.mark.asyncio
async def test_each_new_type_is_accepted_and_its_text_extracted(tmp_path: Path) -> None:
    samples: dict[str, tuple[bytes, str]] = {
        "page.html": (
            b"<html><head><script>steal()</script></head><body><nav>Menu</nav><h2>Notes</h2><p>Kept text.</p></body></html>",
            "## Notes\n\nKept text.",
        ),
        "data.csv": (b'name,city\n"Doe, Jane",Paris\n\nSam,Oslo\n', "name | city\nDoe, Jane | Paris\nSam | Oslo"),
        "deck.pptx": (
            _pptx(slide10=_slide("Last"), slide2=_slide("Second", "point"), slide1=_slide("")),
            "## Slide 2\n\nSecond\npoint\n\n## Slide 10\n\nLast",
        ),
        "book.epub": (_epub(), "Prologue first.\n\nChapter one text."),
    }
    for name, (data, expected) in samples.items():
        await _validate(name, data)
        assert extract_text_from_file(_write(tmp_path, name, data)) == expected, name


@pytest.mark.asyncio
async def test_hostile_or_mislabelled_files_are_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The content check must hold whether or not this machine has Tesseract
    monkeypatch.setattr("app.utils.file_validation.ocr_available", lambda: True)
    with pytest.raises(HTTPException, match="compressed PPTX"):
        await _validate("bomb.pptx", _pptx(slide1="A" * 1_000_000))
    with pytest.raises(HTTPException, match="does not match"):
        await _validate("photo.jpg", _png(4, 4))
    with pytest.raises(HTTPException, match="does not match"):
        await _validate("deck.pptx", b"%PDF-1.4 not a deck")

    entity = _slide("&a;", prolog='<?xml version="1.0"?><!DOCTYPE p [<!ENTITY a "boom">]>')
    with pytest.raises(HTTPException, match="Failed to read PPTX"):
        extract_text_from_file(_write(tmp_path, "entity.pptx", _pptx(slide1=entity)))
    with pytest.raises(HTTPException, match="Failed to read EPUB"):
        extract_text_from_file(_write(tmp_path, "empty.epub", _zip({"mimetype": "x"})))


@pytest.mark.asyncio
async def test_images_need_ocr_and_a_sane_size(monkeypatch) -> None:
    monkeypatch.setattr(file_validation, "ocr_available", lambda: True)
    await _validate("scan.png", _png(64, 64))
    # A small file whose header claims a vast image would exhaust memory when decoded
    with pytest.raises(HTTPException, match="dimensions are too large"):
        await _validate("huge.png", _png(100_000, 100_000, pixels=False))

    monkeypatch.setattr(file_validation, "ocr_available", lambda: False)
    with pytest.raises(HTTPException, match="Tesseract"):
        await _validate("scan.png", _png(64, 64))


def _pdf(tmp_path: Path) -> str:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    path = tmp_path / "scan.pdf"
    with path.open("wb") as output:
        writer.write(output)
    return str(path)


def test_a_pdf_without_text_is_recognised_when_ocr_is_installed(tmp_path: Path, monkeypatch) -> None:
    path = _pdf(tmp_path)
    monkeypatch.setattr(file_processing, "pdf_ocr_available", lambda: True)
    monkeypatch.setattr(file_processing, "ocr_pdf", lambda _: "recognised words")
    assert extract_text_from_file(path) == "recognised words"

    monkeypatch.setattr(file_processing, "pdf_ocr_available", lambda: False)
    assert extract_text_from_file(path).strip() == ""


@pytest.mark.skipif(
    shutil.which("tesseract") is None or shutil.which("pdftoppm") is None,
    reason="tesseract and pdftoppm are not installed",
)
def test_the_ocr_programs_run_on_real_files(tmp_path: Path) -> None:
    # Blank pages: nothing to read, but both programs must run cleanly
    assert ocr_image(_write(tmp_path, "blank.png", _png(200, 200))) == ""
    assert ocr_pdf(_pdf(tmp_path)) == ""
