"""
Markdown export and import, for moving notes to and from other tools (Obsidian or
any folder of .md files). Not a backup: ids, versions and links other than
[[wiki links]] are not carried over.
"""

import io
import re
import unicodedata
import zipfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import PurePosixPath
from typing import Any

import yaml
from fastapi import HTTPException
from pydantic import ValidationError
from sqlmodel import Session, col, select

from app.models.note import NoteFolders, Notes, NoteTags
from app.models.user import User
from app.schemas.note import FolderCreate, NoteCreate, TagCreate
from app.services.note_service import (
    _folder_subtree_ids,  # pyright: ignore[reportPrivateUsage]
    _lock_folder_tree,  # pyright: ignore[reportPrivateUsage]
    create_note,
    get_note_by_id,
    rebuild_wiki_links,
)

MAX_IMPORT_FILES = 2000
MAX_IMPORT_FILE_SIZE = 2 * 1024 * 1024
MAX_IMPORT_TOTAL_SIZE = 50 * 1024 * 1024
MAX_FRONT_MATTER_SIZE = 16 * 1024
MAX_REPORTED_SKIPS = 100
MARKDOWN_SUFFIXES = {".md", ".markdown"}

_UNSAFE_NAME = re.compile(r'[\x00-\x1f\x7f/\\:*?"<>|]+')
_FRONT_MATTER = re.compile(r"\A---\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.DOTALL)


# ---------------------------------------------------------------- export


def _file_name(title: str) -> str:
    """A name every common file system accepts."""
    cleaned = _UNSAFE_NAME.sub("-", unicodedata.normalize("NFC", title)).strip(" .")
    return cleaned[:120].strip(" .") or "Untitled"


def _front_matter(note: Notes) -> str:
    data: dict[str, Any] = {"title": note.title}
    if note.tags:
        data["tags"] = sorted(tag.name for tag in note.tags)
    data["created"] = note.created_at.isoformat()
    data["updated"] = note.updated_at.isoformat()
    return "---\n" + yaml.safe_dump(data, allow_unicode=True, sort_keys=False) + "---\n\n"


def export_markdown(
    *, session: Session, current_user: User, folder_id: int | None = None, note_id: int | None = None
) -> bytes:
    """
    A zip of the user's notes as Markdown with front-matter, in their folder
    structure: one note, one folder and everything below it, or every note.
    """
    folders = {
        folder.id: folder
        for folder in session.exec(
            select(NoteFolders).where(col(NoteFolders.user_id) == current_user.id)
        ).all()
    }
    if note_id is not None:
        notes = [get_note_by_id(session=session, current_user=current_user, note_id=note_id)]
        root_id = None
    else:
        statement = select(Notes).where(
            col(Notes.user_id) == current_user.id, col(Notes.is_deleted).is_not(True)
        )
        if folder_id is not None:
            if folder_id not in folders:
                raise HTTPException(status_code=404, detail="Folder not found")
            subtree = _folder_subtree_ids(
                session=session, user_id=current_user.id or 0, root_id=folder_id
            )
            statement = statement.where(col(Notes.folder_id).in_(subtree))
        notes = list(session.exec(statement.order_by(col(Notes.id))).all())
        root_id = folder_id

    # Distinct folders can clean to one name ("A:B", "A*B") or differ only in case;
    # each gets its own directory, as clashing note names get their own file
    dir_names: dict[int, str] = {}
    sibling_names: dict[int | None, set[str]] = {}
    for folder_id_, folder_ in sorted(folders.items(), key=lambda item: item[0] or 0):
        if folder_id_ is None:
            continue
        taken_names = sibling_names.setdefault(folder_.parent_folder_id, set())
        base = name = _file_name(folder_.name)
        counter = 2
        while name.casefold() in taken_names:
            name = f"{base} ({counter})"
            counter += 1
        taken_names.add(name.casefold())
        dir_names[folder_id_] = name

    def directory(folder: int | None) -> tuple[str, ...]:
        # The exported folder itself is the zip's top level
        parts: list[str] = []
        while folder is not None and folder in folders:
            parts.append(dir_names[folder])
            if folder == root_id:
                break
            folder = folders[folder].parent_folder_id
        return tuple(reversed(parts))

    buffer = io.BytesIO()  # shortcut: whole vault in memory, stream to a temp file if vaults grow large
    taken: set[str] = set()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for note in notes:
            parts = directory(note.folder_id if note_id is None else None)
            stem = _file_name(note.title)
            path = "/".join((*parts, f"{stem}.md"))
            counter = 2
            # Case-insensitive, as on Windows and macOS
            while path.casefold() in taken:
                path = "/".join((*parts, f"{stem} ({counter}).md"))
                counter += 1
            taken.add(path.casefold())
            archive.writestr(path, _front_matter(note) + note.content)
    return buffer.getvalue()


# ---------------------------------------------------------------- import


@dataclass
class _ParsedNote:
    path: str
    folders: tuple[str, ...]
    title: str
    content: str
    tags: list[str]


@dataclass
class ImportReport:
    notes_created: int = 0
    folders_created: int = 0
    tags_created: int = 0
    skipped: list[tuple[str, str]] = field(default_factory=list)
    skipped_count: int = 0

    def skip(self, path: str, reason: str) -> None:
        self.skipped_count += 1
        if len(self.skipped) < MAX_REPORTED_SKIPS:
            self.skipped.append((path, reason))


def _bad_archive(detail: str) -> HTTPException:
    return HTTPException(status_code=400, detail=detail)


def _is_hidden(part: str) -> bool:
    # ".." is left in, so _parse reports it as unsafe rather than dropping it silently
    return part == "__MACOSX" or (part.startswith(".") and part not in {".", ".."})


def _read_entries(data: bytes, filename: str) -> list[tuple[str, bytes]]:
    """The Markdown files in an upload: a zip of them, or one .md file."""
    if PurePosixPath(filename.replace("\\", "/")).suffix.lower() in MARKDOWN_SUFFIXES:
        if len(data) > MAX_IMPORT_FILE_SIZE:
            raise _bad_archive("That file is too large to import.")
        return [(PurePosixPath(filename.replace("\\", "/")).name, data)]
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise _bad_archive("Upload a .zip of Markdown files or a single .md file.") from exc
    with archive:
        infos = [
            info
            for info in archive.infolist()
            if not info.is_dir()
            and PurePosixPath(info.filename).suffix.lower() in MARKDOWN_SUFFIXES
            # macOS resource forks and hidden folders such as .obsidian or .trash
            and not any(_is_hidden(part) for part in PurePosixPath(info.filename).parts)
        ]
        if len(infos) > MAX_IMPORT_FILES:
            raise _bad_archive(f"The archive has more than {MAX_IMPORT_FILES} Markdown files.")
        entries: list[tuple[str, bytes]] = []
        total = 0
        for info in infos:
            # The sizes in the zip header can lie, so the read itself is bounded
            with archive.open(info) as handle:
                content = handle.read(MAX_IMPORT_FILE_SIZE + 1)
            if len(content) > MAX_IMPORT_FILE_SIZE:
                raise _bad_archive(f"{info.filename} is larger than {MAX_IMPORT_FILE_SIZE // (1024 * 1024)} MB.")
            total += len(content)
            if total > MAX_IMPORT_TOTAL_SIZE:
                raise _bad_archive("The archive unpacks to more than 50 MB of Markdown.")
            entries.append((info.filename, content))
    return entries


class _FrontMatterLoader(yaml.SafeLoader):
    """Plain metadata only: an alias can feed merge keys that take exponential time to expand."""

    def compose_node(self, parent: Any, index: Any) -> Any:
        if self.check_event(yaml.AliasEvent):
            raise yaml.YAMLError("Front matter may not use aliases")
        return super().compose_node(parent, index)


def _split_front_matter(text: str) -> tuple[dict[str, Any], str]:
    match = _FRONT_MATTER.match(text)
    if not match or len(match.group(1)) > MAX_FRONT_MATTER_SIZE:
        return {}, text
    try:
        data = yaml.load(match.group(1), Loader=_FrontMatterLoader)  # noqa: S506 - a SafeLoader
    except yaml.YAMLError:
        return {}, text
    return (data if isinstance(data, dict) else {}), text[match.end() :]


def _tag_names(value: object) -> list[str]:
    raw = value.replace(",", " ").split() if isinstance(value, str) else value
    if not isinstance(raw, list):
        return []
    names = {str(item).strip().lstrip("#") for item in raw if isinstance(item, str | int | float)}
    return sorted(name for name in names if name)


def _parse(path: str, raw: bytes, report: ImportReport) -> _ParsedNote | None:
    pure = PurePosixPath(path.replace("\\", "/"))
    if pure.is_absolute() or ".." in pure.parts:
        report.skip(path, "unsafe path")
        return None
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        report.skip(path, "not UTF-8 text")
        return None
    meta, body = _split_front_matter(text)
    title = meta.get("title")
    title = title.strip() if isinstance(title, str) and title.strip() else pure.stem
    if not body.strip():
        report.skip(path, "empty note")
        return None
    return _ParsedNote(
        path=path,
        folders=tuple(part for part in pure.parts[:-1] if part not in {"", "."}),
        title=title,
        content=body,
        tags=_tag_names(meta.get("tags")),
    )


def _valid(parsed: _ParsedNote, report: ImportReport) -> bool:
    """Check everything the app would refuse, before anything is written."""
    try:
        NoteCreate(title=parsed.title, content=parsed.content)
        for name in parsed.folders:
            FolderCreate(name=name)
        for name in parsed.tags:
            TagCreate(name=name)
    except ValidationError as exc:
        report.skip(parsed.path, exc.errors()[0].get("msg", "invalid"))
        return False
    return True


def import_markdown(
    *,
    session: Session,
    current_user: User,
    data: bytes,
    filename: str,
    folder_id: int | None = None,
) -> ImportReport:
    """
    Create notes from Markdown files under `folder_id` (or the top level). Folders
    and tags are reused by name, and [[wiki links]] are resolved once every note
    exists. Files are all checked first, so a refused file is reported, not half
    imported.
    """
    user_id = current_user.id or 0
    report = ImportReport()
    parsed = [note for path, raw in _read_entries(data, filename) if (note := _parse(path, raw, report))]
    parsed = [note for note in parsed if _valid(note, report)]
    if folder_id is not None and session.exec(
        select(NoteFolders.id).where(col(NoteFolders.id) == folder_id, col(NoteFolders.user_id) == user_id)
    ).first() is None:
        raise HTTPException(status_code=404, detail="Folder not found")

    # Folders and tags first, in one transaction; then the notes, each with its own
    folder_ids: dict[tuple[str, ...], int | None] = {(): folder_id}
    _lock_folder_tree(session=session, user_id=user_id)
    for note in parsed:
        for depth in range(1, len(note.folders) + 1):
            key = note.folders[:depth]
            if key in folder_ids:
                continue
            parent = folder_ids[key[:-1]]
            name = FolderCreate(name=key[-1]).name
            existing = session.exec(
                select(NoteFolders).where(
                    col(NoteFolders.user_id) == user_id,
                    col(NoteFolders.name) == name,
                    col(NoteFolders.parent_folder_id).is_(None)
                    if parent is None
                    else col(NoteFolders.parent_folder_id) == parent,
                )
            ).first()
            if existing is None:
                existing = NoteFolders(user_id=user_id, name=name, parent_folder_id=parent)
                session.add(existing)
                session.flush()
                report.folders_created += 1
            folder_ids[key] = existing.id

    tag_ids: dict[str, int] = {
        tag.name: tag.id for tag in session.exec(select(NoteTags).where(col(NoteTags.user_id) == user_id)).all()
    }
    for name in sorted({TagCreate(name=tag).name for note in parsed for tag in note.tags}):
        if name not in tag_ids:
            tag = NoteTags(user_id=user_id, name=name)
            session.add(tag)
            session.flush()
            tag_ids[name] = tag.id
            report.tags_created += 1
    session.commit()

    for note in parsed:
        create_note(
            session=session,
            current_user=current_user,
            payload=NoteCreate(
                title=note.title,
                content=note.content,
                folder_id=folder_ids[note.folders],
                tag_ids=[tag_ids[TagCreate(name=tag).name] for tag in note.tags],
            ),
        )
        report.notes_created += 1
    if parsed:
        rebuild_wiki_links(session=session, current_user=current_user)
    return report


def export_filename(now: datetime) -> str:
    return f"cognolith-notes-{now:%Y%m%d}.zip"
