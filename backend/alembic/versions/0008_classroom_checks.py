"""Add daily classroom checks (homework, book, uniform) to attendance_records.

Revision ID: 0008_classroom_checks
Revises: 0007_production_indexes
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0008_classroom_checks"
down_revision: str | None = "0007_production_indexes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "attendance_records", sa.Column("homework_completed", sa.Boolean(), nullable=True)
    )
    op.add_column("attendance_records", sa.Column("book_completed", sa.Boolean(), nullable=True))
    op.add_column("attendance_records", sa.Column("uniform_proper", sa.Boolean(), nullable=True))
    op.add_column(
        "attendance_records",
        sa.Column("uniform_remark", sa.String(length=255), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("attendance_records", "uniform_remark")
    op.drop_column("attendance_records", "uniform_proper")
    op.drop_column("attendance_records", "book_completed")
    op.drop_column("attendance_records", "homework_completed")
