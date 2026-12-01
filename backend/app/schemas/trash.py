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


class TrashResponse(BaseModel):
    retention_days: int
    notes: list[TrashItem]
    documents: list[TrashItem]
