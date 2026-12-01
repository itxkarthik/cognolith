"""Text recognition through the tesseract and pdftoppm programs, when installed."""

import logging
import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import HTTPException

from app.core.config import settings

logger = logging.getLogger(__name__)


def ocr_available() -> bool:
    return shutil.which("tesseract") is not None


def pdf_ocr_available() -> bool:
    return ocr_available() and shutil.which("pdftoppm") is not None


def _run(command: list[str]) -> str:
    try:
        result = subprocess.run(  # noqa: S603 - fixed program, file paths as arguments
            command,
            capture_output=True,
            timeout=settings.OCR_TIMEOUT_SECONDS,
            check=True,
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=422, detail="Text recognition took too long") from exc
    except (OSError, subprocess.CalledProcessError) as exc:
        logger.warning("OCR command failed", extra={"program": command[0]})
        raise HTTPException(status_code=400, detail="Text recognition failed for this file") from exc
    return result.stdout.decode("utf-8", errors="replace")


def ocr_image(path: str) -> str:
    # Paths are server-made upload names, never starting with "-"
    return _run(["tesseract", path, "stdout"]).strip()


def ocr_pdf(path: str) -> str:
    """Recognise the text of a scanned PDF, page by page, up to OCR_MAX_PAGES."""
    with tempfile.TemporaryDirectory(prefix="ocr-") as workdir:
        prefix = str(Path(workdir) / "page")
        _run(["pdftoppm", "-r", "200", "-png", "-l", str(settings.OCR_MAX_PAGES), path, prefix])
        pages = sorted(Path(workdir).glob("page*.png"), key=lambda page: int(page.stem.split("-")[-1]))
        return "\n\n".join(ocr_image(str(page)) for page in pages).strip()
