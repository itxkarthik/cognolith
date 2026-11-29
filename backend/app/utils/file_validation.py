import re
from zipfile import BadZipFile, ZipFile

import magic
from fastapi import HTTPException, UploadFile

from app.core.config import settings
from app.utils.ocr import ocr_available

# Map file extensions to expected MIME types (magic bytes)
EXTENSION_MIME_MAP: dict[str, list[str]] = {
    ".pdf": ["application/pdf"],
    ".docx": [
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/zip",  # .docx is a zip archive
    ],
    ".pptx": [
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "application/zip",
    ],
    ".epub": ["application/epub+zip", "application/zip"],
    ".md": ["text/plain", "text/x-markdown", "text/markdown"],
    ".txt": ["text/plain"],
    # A page without <html> or a doctype is detected as plain text
    ".html": ["text/html", "text/plain"],
    ".htm": ["text/html", "text/plain"],
    ".csv": ["text/csv", "text/plain", "application/csv"],
    ".png": ["image/png"],
    ".jpg": ["image/jpeg"],
    ".jpeg": ["image/jpeg"],
    ".webp": ["image/webp"],
}
ZIP_EXTENSIONS = {".docx": "DOCX", ".pptx": "PPTX", ".epub": "EPUB"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
_DIMENSIONS = re.compile(r"(\d+)\s*x\s*(\d+)")


async def validate_upload_file(file: UploadFile) -> None:
    """
    Validate an uploaded file by:
    1. Checking extension is allowed
    2. Checking file size
    3. Validating magic bytes match the declared extension
    4. Checking archives for zip bombs and images for decompression bombs
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="Filename is required")

    # 1. Extension check
    ext = _get_extension(file.filename)
    if ext not in settings.ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"File type '{ext}' not allowed. Allowed: {settings.ALLOWED_EXTENSIONS}",
        )
    if ext in IMAGE_EXTENSIONS and not ocr_available():
        raise HTTPException(
            status_code=400,
            detail="Images need text recognition (Tesseract), which isn't installed on this server.",
        )

    if file.size is not None and file.size > settings.MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail=f"File too large. Maximum size: {settings.MAX_FILE_SIZE // (1024 * 1024)} MB",
        )

    # Read only a bounded prefix for signature validation.
    content = await file.read(2048)
    await file.seek(0)  # Reset for downstream consumers

    # 3. Magic bytes validation
    detected_mime = magic.from_buffer(content[:2048], mime=True)
    allowed_mimes = EXTENSION_MIME_MAP.get(ext, [])

    if allowed_mimes and detected_mime not in allowed_mimes:
        raise HTTPException(
            status_code=400,
            detail=f"File content does not match extension '{ext}'. " f"Detected: {detected_mime}",
        )

    if ext in ZIP_EXTENSIONS:
        _validate_zip_archive(file, ZIP_EXTENSIONS[ext])
        await file.seek(0)
    if ext in IMAGE_EXTENSIONS:
        _validate_image_size(magic.from_buffer(content[:2048]))


def _validate_image_size(description: str) -> None:
    """Refuse images whose header claims a size that would exhaust memory when decoded."""
    match = _DIMENSIONS.search(description)
    if match and int(match.group(1)) * int(match.group(2)) > settings.OCR_MAX_PIXELS:
        raise HTTPException(status_code=400, detail="Image dimensions are too large")


def _validate_zip_archive(file: UploadFile, label: str) -> None:
    try:
        with ZipFile(file.file) as archive:
            entries = archive.infolist()
            if len(entries) > settings.MAX_DOCX_ENTRIES:
                raise HTTPException(status_code=400, detail=f"{label} archive contains too many files")

            total_size = 0
            for entry in entries:
                total_size += entry.file_size
                if entry.file_size > settings.MAX_DOCX_ENTRY_SIZE:
                    raise HTTPException(status_code=400, detail=f"{label} archive entry is too large")
                if total_size > settings.MAX_DOCX_UNCOMPRESSED_SIZE:
                    raise HTTPException(
                        status_code=400, detail=f"{label} expanded content is too large"
                    )
                if entry.file_size and (
                    entry.compress_size == 0
                    or entry.file_size / entry.compress_size > settings.MAX_DOCX_COMPRESSION_RATIO
                ):
                    raise HTTPException(
                        status_code=400, detail=f"Highly compressed {label} is not allowed"
                    )
    except BadZipFile as exc:
        raise HTTPException(status_code=400, detail=f"Invalid {label} archive") from exc


def _get_extension(filename: str) -> str:
    """Extract the lowercase file extension."""
    dot_index = filename.rfind(".")
    if dot_index == -1:
        return ""
    return filename[dot_index:].lower()
