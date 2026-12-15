"""Add student_type, medium, and legacy_structure_id to fee_structures.

Revision ID: 0018_class_fee_struct
Revises: 0017_syllabus_section_prog
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0018_class_fee_struct"
down_revision: str | None = "0017_syllabus_section_prog"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "fee_structures",
        sa.Column(
            "student_type",
            sa.String(length=32),
            nullable=False,
            server_default="New Student",
        ),
    )
    op.add_column(
        "fee_structures",
        sa.Column(
            "medium",
            sa.String(length=32),
            nullable=False,
            server_default="English",
        ),
    )
    op.add_column(
        "fee_structures",
        sa.Column(
            "legacy_structure_id",
            sa.String(length=48),
            nullable=False,
            server_default="",
        ),
    )
    op.add_column(
        "fee_structures",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_fee_structures_class_type_medium",
        "fee_structures",
        ["school_id", "class_id", "student_type", "medium"],
    )


def downgrade() -> None:
    op.drop_index("ix_fee_structures_class_type_medium", table_name="fee_structures")
    op.drop_column("fee_structures", "updated_at")
    op.drop_column("fee_structures", "legacy_structure_id")
    op.drop_column("fee_structures", "medium")
    op.drop_column("fee_structures", "student_type")
