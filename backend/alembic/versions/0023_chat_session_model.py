"""let a chat choose its own model

Revision ID: 0023_chat_session_model
Revises: 0022_document_content_hash
Create Date: 2026-11-30 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0023_chat_session_model"
down_revision: str | Sequence[str] | None = "0022_document_content_hash"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chat_sessions", sa.Column("llm_model", sa.String(length=100), nullable=True))


def downgrade() -> None:
    op.drop_column("chat_sessions", "llm_model")
