"""store every timestamp as timestamptz

The app always wrote UTC, but most columns were timestamp without time zone, so
values came back naive and the API sent them without an offset, which browsers
read as local time. The stored values are UTC, which the conversion states.

Revision ID: 0018_timezone_aware_timestamps
Revises: 0017_note_versions_table
Create Date: 2026-11-29 00:00:00.000000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0018_timezone_aware_timestamps"
down_revision: str | Sequence[str] | None = "0017_note_versions_table"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NAIVE_COLUMNS: dict[str, tuple[str, ...]] = {
    "activitylogs": ("created_at",),
    "backup_schedules": ("created_at", "updated_at"),
    "chat_messages": ("created_at", "generation_completed_at", "generation_started_at", "updated_at"),
    "chat_sessions": ("created_at", "last_message_at", "updated_at"),
    "document_chunks": ("created_at", "updated_at"),
    "documents": ("created_at", "last_accessed_at", "processing_completed_at", "processing_started_at", "updated_at"),
    "google_drive_connections": ("created_at", "updated_at"),
    "note_collaborators": ("accepted_at", "created_at"),
    "note_folders": ("created_at", "updated_at"),
    "note_links": ("created_at",),
    "note_tag_relations": ("created_at",),
    "note_tags": ("created_at",),
    "note_templates": ("created_at", "updated_at"),
    "note_versions": ("created_at",),
    "notes": ("created_at", "last_accessed_at", "last_edited_at", "locked_at", "updated_at"),
    "refresh_tokens": ("created_at", "expires_at", "revoked_at", "updated_at"),
    "token_blacklist": ("blacklisted_at", "expires_at"),
    "user_settings": ("created_at", "updated_at"),
    "users": ("created_at", "last_login_at", "updated_at"),
    "workspace_backups": ("created_at", "updated_at"),
}


def _convert(type_name: str) -> None:
    # One ALTER per table, so each table is rewritten once
    for table, columns in NAIVE_COLUMNS.items():
        changes = ", ".join(
            f"ALTER COLUMN {column} TYPE {type_name} USING {column} AT TIME ZONE 'UTC'"
            for column in columns
        )
        op.execute(f"ALTER TABLE {table} {changes}")


def upgrade() -> None:
    _convert("timestamptz")


def downgrade() -> None:
    _convert("timestamp")
