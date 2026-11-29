"""record when notes and documents went to the trash

The trash is purged a retention period after deletion, which needs the time.
Rows already deleted get the migration time, so they aren't purged at once.

Revision ID: 0019_trash_deleted_at
Revises: 0018_timezone_aware_timestamps
Create Date: 2026-11-29 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0019_trash_deleted_at"
down_revision: str | Sequence[str] | None = "0018_timezone_aware_timestamps"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("notes", "documents")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
        op.execute(f"UPDATE {table} SET deleted_at = now() WHERE is_deleted")


def downgrade() -> None:
    for table in TABLES:
        op.drop_column(table, "deleted_at")
