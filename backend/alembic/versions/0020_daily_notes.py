"""remember which folder and template daily notes use

Revision ID: 0020_daily_notes
Revises: 0019_trash_deleted_at
Create Date: 2026-11-30 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0020_daily_notes"
down_revision: str | Sequence[str] | None = "0019_trash_deleted_at"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = (("daily_note_folder_id", "note_folders"), ("daily_note_template_id", "note_templates"))


def upgrade() -> None:
    for column, referenced in COLUMNS:
        op.add_column("user_settings", sa.Column(column, sa.Integer(), nullable=True))
        op.create_foreign_key(
            f"user_settings_{column}_fkey",
            "user_settings",
            referenced,
            [column],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    for column, _ in COLUMNS:
        op.drop_constraint(f"user_settings_{column}_fkey", "user_settings", type_="foreignkey")
        op.drop_column("user_settings", column)
