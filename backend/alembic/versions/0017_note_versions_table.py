"""keep note versions in note_versions instead of hidden notes rows

A version was a full notes row flagged deleted and archived, chained to its note
through notes.previous_version_id. Those rows move to note_versions (keyed by the
note they belong to) and are deleted from notes, with the chain column.

Revision ID: 0017_note_versions_table
Revises: 0016_multi_process_coordination
Create Date: 2026-11-28 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017_note_versions_table"
down_revision: str | Sequence[str] | None = "0016_multi_process_coordination"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Each chain starts at a note no row points to and follows previous_version_id while
# the rows are snapshots (deleted and archived). A user-deleted note has the same flags,
# so being in a chain, not the flags, tells a snapshot apart. UNION ends the walk if
# bad data loops.
_SNAPSHOT_CHAINS = """
    CREATE TEMPORARY TABLE note_snapshot_moves ON COMMIT DROP AS
    WITH RECURSIVE chain(note_id, snapshot_id) AS (
        SELECT note.id, snapshot.id
        FROM notes AS note
        JOIN notes AS snapshot ON snapshot.id = note.previous_version_id
        WHERE snapshot.is_deleted AND snapshot.is_archived
          AND NOT EXISTS (
              SELECT 1 FROM notes AS newer WHERE newer.previous_version_id = note.id
          )
        UNION
        SELECT chain.note_id, older.id
        FROM chain
        JOIN notes AS newer ON newer.id = chain.snapshot_id
        JOIN notes AS older ON older.id = newer.previous_version_id
        WHERE older.is_deleted AND older.is_archived
    )
    SELECT note_id, snapshot_id FROM chain
"""


def upgrade() -> None:
    op.create_table(
        "note_versions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "note_id",
            sa.Integer(),
            sa.ForeignKey("notes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=500), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_note_versions_note_version", "note_versions", ["note_id", "version"])

    op.execute(_SNAPSHOT_CHAINS)
    op.execute(
        """
        INSERT INTO note_versions (note_id, version, title, content, created_at)
        SELECT move.note_id, snapshot.version, snapshot.title, snapshot.content,
               snapshot.created_at
        FROM note_snapshot_moves AS move
        JOIN notes AS snapshot ON snapshot.id = move.snapshot_id
        """
    )
    # Dropping the column first frees the snapshots from the chain's foreign key
    op.drop_column("notes", "previous_version_id")
    op.execute("DELETE FROM notes WHERE id IN (SELECT snapshot_id FROM note_snapshot_moves)")


def downgrade() -> None:
    op.add_column(
        "notes",
        sa.Column(
            "previous_version_id",
            sa.Integer(),
            sa.ForeignKey("notes.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    connection = op.get_bind()
    versions = connection.execute(
        sa.text("SELECT id, note_id FROM note_versions ORDER BY note_id, version, id")
    ).all()
    newest_by_note: dict[int, int] = {}
    # Oldest first, so each snapshot row points at the one before it
    for version_id, note_id in versions:
        newest_by_note[note_id] = connection.execute(
            sa.text(
                """
                INSERT INTO notes (
                    created_at, updated_at, portable_id, user_id, folder_id, title,
                    content, content_type, keywords, ai_generated, is_favorite,
                    is_archived, is_pinned, color, emoji, linked_document_id,
                    linked_chat_session_id, parent_note_id, version, revision,
                    previous_version_id, is_public, is_locked, is_deleted,
                    last_accessed_at, last_edited_at
                )
                SELECT version.created_at, version.created_at, gen_random_uuid(),
                       note.user_id, note.folder_id, version.title, version.content,
                       note.content_type, note.keywords, note.ai_generated,
                       note.is_favorite, TRUE, note.is_pinned, note.color, note.emoji,
                       note.linked_document_id, note.linked_chat_session_id,
                       note.parent_note_id, version.version, 1, :previous_id,
                       note.is_public, FALSE, TRUE, version.created_at,
                       version.created_at
                FROM note_versions AS version
                JOIN notes AS note ON note.id = version.note_id
                WHERE version.id = :version_id
                RETURNING id
                """
            ),
            {"version_id": version_id, "previous_id": newest_by_note.get(note_id)},
        ).scalar_one()
    for note_id, snapshot_id in newest_by_note.items():
        connection.execute(
            sa.text("UPDATE notes SET previous_version_id = :snapshot_id WHERE id = :note_id"),
            {"snapshot_id": snapshot_id, "note_id": note_id},
        )
    op.drop_index("ix_note_versions_note_version", table_name="note_versions")
    op.drop_table("note_versions")
