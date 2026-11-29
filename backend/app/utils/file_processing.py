import csv
import io
import logging
import posixpath
import re
import xml.etree.ElementTree as ElementTree
from collections.abc import Callable
from pathlib import Path
from zipfile import ZipFile

from docx import Document as DocxDocument
from fastapi import HTTPException
from pypdf import PdfReader

from app.services.web_clipper import readable_markdown
from app.utils.ocr import ocr_image, ocr_pdf, pdf_ocr_available

logger = logging.getLogger(__name__)

_DRAWING_NS = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_OPF_NS = "{http://www.idpf.org/2007/opf}"
_CONTAINER_NS = "{urn:oasis:names:tc:opendocument:xmlns:container}"
_SLIDE = re.compile(r"^ppt/slides/slide(\d+)\.xml$")


def extract_text_from_file(file_path: str) -> str:
    suffix = Path(file_path).suffix.lower()

    if suffix == ".pdf":
        return _extract_pdf_text(file_path)
    if suffix == ".docx":
        return _extract_docx_text(file_path)
    if suffix == ".md":
        return _extract_markdown_text(file_path)
    if suffix == ".txt":
        return _extract_plain_text(file_path)
    if suffix in {".html", ".htm"}:
        return readable_markdown(_extract_plain_text(file_path))[1]
    if suffix == ".csv":
        return _extract_csv_text(file_path)
    if suffix == ".pptx":
        return _from_archive(file_path, "PPTX", _pptx_text)
    if suffix == ".epub":
        return _from_archive(file_path, "EPUB", _epub_text)
    if suffix in {".png", ".jpg", ".jpeg", ".webp"}:
        return ocr_image(file_path)

    raise HTTPException(status_code=400, detail=f"Unsupported file type: {suffix}")


def _extract_pdf_text(file_path: str) -> str:
    try:
        reader = PdfReader(file_path)
        parts: list[str] = []
        for page in reader.pages:
            parts.append(page.extract_text() or "")
        text = "\n".join(parts)
    except Exception:
        logger.exception("Failed to parse PDF", extra={"file_path": file_path})
        raise HTTPException(status_code=400, detail="Failed to read PDF file")
    # No text layer: a scan, so recognise it when the tools are installed
    if not text.strip() and pdf_ocr_available():
        return ocr_pdf(file_path)
    return text


def _extract_docx_text(file_path: str) -> str:
    try:
        doc = DocxDocument(file_path)
        return "\n".join(paragraph.text for paragraph in doc.paragraphs)
    except Exception:
        logger.exception("Failed to parse DOCX", extra={"file_path": file_path})
        raise HTTPException(status_code=400, detail="Failed to read DOCX file")


def _extract_markdown_text(file_path: str) -> str:
    return _extract_plain_text(file_path)


def _extract_plain_text(file_path: str) -> str:
    try:
        with open(file_path, encoding="utf-8-sig", errors="replace") as file:
            return file.read()
    except Exception:
        logger.exception("Failed to parse text file", extra={"file_path": file_path})
        raise HTTPException(status_code=400, detail="Failed to read text file")


def _extract_csv_text(file_path: str) -> str:
    text = _extract_plain_text(file_path)
    try:
        rows = csv.reader(io.StringIO(text))
        return "\n".join(" | ".join(cell.strip() for cell in row) for row in rows if any(row))
    except csv.Error:
        return text  # not quite CSV: its text is still useful


def _xml(archive: ZipFile, name: str) -> ElementTree.Element:
    data = archive.read(name)
    # No document format here needs entities; refusing them rules out entity bombs
    if b"<!ENTITY" in data:
        raise ValueError(f"{name} declares XML entities")
    return ElementTree.fromstring(data)


def _from_archive(file_path: str, label: str, read: Callable[[ZipFile], str]) -> str:
    try:
        with ZipFile(file_path) as archive:
            return read(archive)
    except HTTPException:
        raise
    except Exception:
        logger.exception(f"Failed to parse {label}", extra={"file_path": file_path})
        raise HTTPException(status_code=400, detail=f"Failed to read {label} file")


def _pptx_text(archive: ZipFile) -> str:
    slides = sorted(
        (int(match.group(1)), name)
        for name in archive.namelist()
        if (match := _SLIDE.match(name))
    )
    parts: list[str] = []
    for number, name in slides:
        paragraphs = [
            "".join(run.text or "" for run in paragraph.iter(f"{_DRAWING_NS}t")).strip()
            for paragraph in _xml(archive, name).iter(f"{_DRAWING_NS}p")
        ]
        body = "\n".join(text for text in paragraphs if text)
        if body:
            parts.append(f"## Slide {number}\n\n{body}")
    return "\n\n".join(parts)


def _epub_text(archive: ZipFile) -> str:
    """The book's chapters in reading (spine) order."""
    container = _xml(archive, "META-INF/container.xml")
    rootfile = container.find(f".//{_CONTAINER_NS}rootfile")
    opf_path = rootfile.get("full-path") if rootfile is not None else None
    if not opf_path:
        raise ValueError("EPUB has no package document")
    package = _xml(archive, opf_path)
    base = posixpath.dirname(opf_path)
    manifest = {
        item.get("id"): posixpath.normpath(posixpath.join(base, item.get("href") or ""))
        for item in package.iter(f"{_OPF_NS}item")
    }
    names = set(archive.namelist())
    chapters = [
        manifest[ref.get("idref")]
        for ref in package.iter(f"{_OPF_NS}itemref")
        if manifest.get(ref.get("idref")) in names
    ]
    texts = [
        readable_markdown(archive.read(name).decode("utf-8", errors="replace"))[1]
        for name in chapters
    ]
    return "\n\n".join(text for text in texts if text)
