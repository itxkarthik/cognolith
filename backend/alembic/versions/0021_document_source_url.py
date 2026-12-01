"""remember the web page a clipped document came from

Revision ID: 0021_document_source_url
Revises: 0020_daily_notes
Create Date: 2026-11-30 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0021_document_source_url"
down_revision: str | Sequence[str] | None = "0020_daily_notes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("source_url", sa.String(length=2048), nullable=True))


def downgrade() -> None:
    op.drop_column("documents", "source_url")
