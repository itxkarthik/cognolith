"""fingerprint uploaded files to spot duplicates

Documents uploaded before this have no fingerprint until they are reprocessed.

Revision ID: 0022_document_content_hash
Revises: 0021_document_source_url
Create Date: 2026-11-30 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0022_document_content_hash"
down_revision: str | Sequence[str] | None = "0021_document_source_url"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("content_sha256", sa.String(length=64), nullable=True))
    op.create_index("ix_documents_user_sha256", "documents", ["user_id", "content_sha256"])


def downgrade() -> None:
    op.drop_index("ix_documents_user_sha256", table_name="documents")
    op.drop_column("documents", "content_sha256")
