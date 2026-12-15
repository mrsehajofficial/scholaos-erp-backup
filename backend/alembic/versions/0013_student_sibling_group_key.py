"""Add sibling_group_key column to students table for verified sibling families.

Revision ID: 0013_student_sibling_group
Revises: 0012_student_mother_financial
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0013_student_sibling_group"
down_revision: str | None = "0012_student_mother_financial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("students", sa.Column("sibling_group_key", sa.String(length=120), nullable=True))
    op.create_index("ix_students_sibling_group_key", "students", ["sibling_group_key"])


def downgrade() -> None:
    op.drop_index("ix_students_sibling_group_key", table_name="students")
    op.drop_column("students", "sibling_group_key")
