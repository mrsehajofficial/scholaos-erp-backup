"""Add teacher_behaviour_records and teacher_syllabus_deadlines tables.

Revision ID: 0032_teacher_performance
Revises: 0031_school_support_access
Create Date: 2026-12-19
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0032_teacher_performance"
down_revision = "0031_school_support_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "teacher_behaviour_records",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "school_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("schools.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "staff_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("staff.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("record_date", sa.Date(), nullable=False),
        sa.Column("category", sa.String(32), nullable=False),
        sa.Column("score_delta", sa.Numeric(4, 1), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("details", sa.Text(), nullable=False, server_default=""),
        sa.Column("notification_sent", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column(
            "recorded_by_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "category IN ('uniform_incomplete', 'english_speaking', 'misbehaviour', "
            "'exceptional_performance')",
            name="ck_teacher_behaviour_category",
        ),
    )
    op.create_index(
        "ix_teacher_behaviour_records_school_date",
        "teacher_behaviour_records",
        ["school_id", "record_date"],
    )
    op.create_index(
        "ix_teacher_behaviour_records_staff_id",
        "teacher_behaviour_records",
        ["staff_id"],
    )

    op.create_table(
        "teacher_syllabus_deadlines",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "school_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("schools.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "staff_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("staff.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "section_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("sections.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "subject_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("subjects.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("deadline_date", sa.Date(), nullable=False),
        sa.Column("is_completed", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("penalty_alert_sent", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_teacher_syllabus_deadlines_school_date",
        "teacher_syllabus_deadlines",
        ["school_id", "deadline_date"],
    )
    op.create_index(
        "ix_teacher_syllabus_deadlines_staff_id",
        "teacher_syllabus_deadlines",
        ["staff_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_teacher_syllabus_deadlines_staff_id", table_name="teacher_syllabus_deadlines")
    op.drop_index(
        "ix_teacher_syllabus_deadlines_school_date", table_name="teacher_syllabus_deadlines"
    )
    op.drop_table("teacher_syllabus_deadlines")
    op.drop_index("ix_teacher_behaviour_records_staff_id", table_name="teacher_behaviour_records")
    op.drop_index(
        "ix_teacher_behaviour_records_school_date", table_name="teacher_behaviour_records"
    )
    op.drop_table("teacher_behaviour_records")
