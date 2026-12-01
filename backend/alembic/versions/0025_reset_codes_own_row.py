"""keep password reset codes apart from email codes

Revision ID: 0025_reset_codes_own_row
Revises: 0024_sessions_and_two_factor
Create Date: 2026-12-01 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0025_reset_codes_own_row"
down_revision: str | Sequence[str] | None = "0024_sessions_and_two_factor"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "email_verification_codes"


def upgrade() -> None:
    op.add_column(
        TABLE,
        sa.Column("purpose", sa.String(length=16), nullable=False, server_default="email"),
    )
    # Reset codes were stored in the shared row, bound to this marker in their hash
    op.drop_constraint(f"{TABLE}_pkey", TABLE, type_="primary")
    op.create_primary_key(f"{TABLE}_pkey", TABLE, ["user_id", "purpose"])
    op.alter_column(TABLE, "purpose", server_default=None)


def downgrade() -> None:
    # One row per user again: reset codes (short-lived) are dropped
    op.execute(sa.text(f"DELETE FROM {TABLE} WHERE purpose <> 'email'"))
    op.drop_constraint(f"{TABLE}_pkey", TABLE, type_="primary")
    op.create_primary_key(f"{TABLE}_pkey", TABLE, ["user_id"])
    op.drop_column(TABLE, "purpose")
