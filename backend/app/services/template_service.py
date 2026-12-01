"""Note templates, and the daily note made from one."""

import re
from datetime import date

from fastapi import HTTPException
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.models.note import NoteCategory, NoteFolders, Notes, NoteTemplates
from app.models.user import User, UserSettings
from app.schemas.note import (
    DailyNoteSettings,
    NoteCreate,
    NoteFromTemplate,
    TemplateCreate,
    TemplateUpdate,
)
from app.services.note_service import (
    _lock_folder_tree,  # pyright: ignore[reportPrivateUsage]
    _require_persisted_id,  # pyright: ignore[reportPrivateUsage]
    _validate_folder_access,  # pyright: ignore[reportPrivateUsage]
    create_note,
    get_note_by_id,
)

DAILY_FOLDER_NAME = "Daily"
DEFAULT_DAILY_CONTENT = "# {{date}}\n\n"
_VARIABLE = re.compile(r"\{\{\s*(date|title)\s*\}\}")


def render_template(content: str, *, title: str, day: date) -> str:
    """Fill in {{date}} and {{title}}; anything else in braces is left as written."""
    values = {"date": day.isoformat(), "title": title}
    return _VARIABLE.sub(lambda match: values[match.group(1)], content)


def _owned_template(session: Session, user_id: int, template_id: int) -> NoteTemplates:
    template = session.exec(
        select(NoteTemplates).where(
            col(NoteTemplates.id) == template_id, col(NoteTemplates.user_id) == user_id
        )
    ).first()
    if template is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return template


def list_templates(*, session: Session, current_user: User) -> list[NoteTemplates]:
    user_id = _require_persisted_id(current_user.id, "User")
    return list(
        session.exec(
            select(NoteTemplates)
            .where(col(NoteTemplates.user_id) == user_id)
            .order_by(col(NoteTemplates.name), col(NoteTemplates.id))
        ).all()
    )


def create_template(*, session: Session, current_user: User, payload: TemplateCreate) -> NoteTemplates:
    template = NoteTemplates(
        user_id=_require_persisted_id(current_user.id, "User"),
        name=payload.name,
        description=payload.description,
        content=payload.content,
        category=NoteCategory.other,  # the column is NOT NULL; categories aren't offered yet
    )
    session.add(template)
    session.commit()
    session.refresh(template)
    return template


def update_template(
    *, session: Session, current_user: User, template_id: int, payload: TemplateUpdate
) -> NoteTemplates:
    user_id = _require_persisted_id(current_user.id, "User")
    template = _owned_template(session, user_id, template_id)
    for key, value in payload.model_dump(exclude_unset=True).items():
        if value is None and key != "description":
            continue  # name and content can't be cleared
        setattr(template, key, value)
    session.add(template)
    session.commit()
    session.refresh(template)
    return template


def delete_template(*, session: Session, current_user: User, template_id: int) -> None:
    user_id = _require_persisted_id(current_user.id, "User")
    session.delete(_owned_template(session, user_id, template_id))
    session.commit()


def _note_from(
    session: Session, current_user: User, *, content: str, title: str, day: date, folder_id: int | None
) -> Notes:
    return create_note(
        session=session,
        current_user=current_user,
        payload=NoteCreate(
            title=title, content=render_template(content, title=title, day=day), folder_id=folder_id
        ),
    )


def _count_use(session: Session, template_id: int) -> None:
    session.exec(
        update(NoteTemplates)
        .where(col(NoteTemplates.id) == template_id)
        .values(usage_count=col(NoteTemplates.usage_count) + 1)
    )
    session.commit()


def create_note_from_template(
    *, session: Session, current_user: User, template_id: int, payload: NoteFromTemplate
) -> Notes:
    user_id = _require_persisted_id(current_user.id, "User")
    template = _owned_template(session, user_id, template_id)
    title = payload.title or template.name
    note = _note_from(
        session,
        current_user,
        content=template.content,
        title=title,
        day=payload.date,
        folder_id=payload.folder_id,
    )
    _count_use(session, template_id)
    return note


def _preferences(session: Session, user_id: int) -> UserSettings:
    preferences = session.get(UserSettings, user_id)
    if preferences is not None:
        return preferences
    try:
        with session.begin_nested():
            preferences = UserSettings(user_id=user_id)
            session.add(preferences)
    except IntegrityError:
        # Created at the same moment by another request
        preferences = session.get(UserSettings, user_id)
        if preferences is None:
            raise
    return preferences


def get_daily_settings(*, session: Session, current_user: User) -> DailyNoteSettings:
    preferences = session.get(UserSettings, _require_persisted_id(current_user.id, "User"))
    if preferences is None:
        return DailyNoteSettings()
    return DailyNoteSettings(
        folder_id=preferences.daily_note_folder_id, template_id=preferences.daily_note_template_id
    )


def update_daily_settings(
    *, session: Session, current_user: User, payload: DailyNoteSettings
) -> DailyNoteSettings:
    """Change only the fields sent, so a stale copy of the other one isn't written back."""
    user_id = _require_persisted_id(current_user.id, "User")
    sent = payload.model_fields_set
    _validate_folder_access(session=session, user_id=user_id, folder_id=payload.folder_id)
    if payload.template_id is not None:
        _owned_template(session, user_id, payload.template_id)
    preferences = _preferences(session, user_id)
    if "folder_id" in sent:
        preferences.daily_note_folder_id = payload.folder_id
    if "template_id" in sent:
        preferences.daily_note_template_id = payload.template_id
    session.add(preferences)
    session.commit()
    return get_daily_settings(session=session, current_user=current_user)


def _daily_folder(session: Session, user_id: int, preferences: UserSettings) -> int:
    """The chosen folder, or a top-level "Daily" folder, created and remembered if need be."""
    if preferences.daily_note_folder_id is not None:
        return preferences.daily_note_folder_id
    folder = session.exec(
        select(NoteFolders).where(
            col(NoteFolders.user_id) == user_id,
            col(NoteFolders.parent_folder_id).is_(None),
            col(NoteFolders.name) == DAILY_FOLDER_NAME,
        )
    ).first()
    if folder is None:
        folder = NoteFolders(user_id=user_id, name=DAILY_FOLDER_NAME)
        session.add(folder)
        session.flush()
    preferences.daily_note_folder_id = _require_persisted_id(folder.id, "Folder")
    session.add(preferences)
    return preferences.daily_note_folder_id


def open_daily_note(*, session: Session, current_user: User, day: date) -> tuple[Notes, bool]:
    """
    The note for `day`, titled with its ISO date, in the daily-notes folder; made
    from the daily template when there is none yet. Returns the note and whether it
    was just created.
    """
    user_id = _require_persisted_id(current_user.id, "User")
    # Two tabs pressing "Today" at once must not make two notes
    _lock_folder_tree(session=session, user_id=user_id)
    preferences = _preferences(session, user_id)
    folder_id = _daily_folder(session, user_id, preferences)
    title = day.isoformat()
    existing = session.exec(
        select(Notes.id)
        .where(
            col(Notes.user_id) == user_id,
            col(Notes.folder_id) == folder_id,
            col(Notes.title) == title,
            col(Notes.is_deleted).is_not(True),
        )
        .order_by(col(Notes.id))
    ).first()
    if existing is not None:
        session.commit()
        return get_note_by_id(session=session, current_user=current_user, note_id=existing), False

    template = (
        session.get(NoteTemplates, preferences.daily_note_template_id)
        if preferences.daily_note_template_id is not None
        else None
    )
    note = _note_from(
        session,
        current_user,
        content=template.content if template is not None else DEFAULT_DAILY_CONTENT,
        title=title,
        day=day,
        folder_id=folder_id,
    )
    if template is not None and template.id is not None:
        _count_use(session, template.id)
    return note, True
