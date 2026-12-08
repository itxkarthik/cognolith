"""restore < > & in Markdown notes that were HTML-escaped on save

Revision ID: 0026_unescape_markdown_notes
Revises: 0025_reset_codes_own_row
Create Date: 2026-12-07 00:00:00.000000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0026_unescape_markdown_notes"
down_revision: str | Sequence[str] | None = "0025_reset_codes_own_row"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _unescape(column: str) -> str:
    # The reverse of bleach's escaping: &amp; last, so "&amp;lt;" becomes the "&lt;" that was typed.
    # shortcut: an entity typed literally before this fix ("&lt;") also becomes "<"; rare in notes.
    return f"replace(replace(replace({column}, '&lt;', '<'), '&gt;', '>'), '&amp;', '&')"


def upgrade() -> None:
    op.execute(
        f"UPDATE notes SET content = {_unescape('content')}, "
        f"content_preview = {_unescape('content_preview')} "
        "WHERE coalesce(content_type, 'markdown') <> 'html' AND (content LIKE '%&%' OR content_preview LIKE '%&%')"
    )
    op.execute(
        f"UPDATE note_versions AS v SET content = {_unescape('v.content')} "
        "FROM notes AS n WHERE n.id = v.note_id AND coalesce(n.content_type, 'markdown') <> 'html' "
        "AND v.content LIKE '%&%'"
    )


def downgrade() -> None:
    # The escaping was the bug; there is nothing to restore
    pass
