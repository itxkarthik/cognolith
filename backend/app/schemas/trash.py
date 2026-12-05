from datetime import datetime

from pydantic import BaseModel


class TrashItem(BaseModel):
    id: int
    title: str
    deleted_at: datetime | None
    # When the maintenance job deletes it for good
    purge_at: datetime | None
    # False for a document whose file is gone: it can only be deleted forever
    restorable: bool = True
    # Notes only: the folder it was in, the start of its text, and the live notes that link to it
    folder: str | None = None
    preview: str | None = None
    word_count: int | None = None
    linked_from: list[str] = []


class TrashResponse(BaseModel):
    retention_days: int
    notes: list[TrashItem]
    documents: list[TrashItem]
