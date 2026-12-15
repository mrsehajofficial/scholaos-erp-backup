"""production query path indexes

Revision ID: 0007_production_indexes
Revises: 0006_phase7_notifications_ai
Create Date: 2026-12-10 08:00:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0007_production_indexes"
down_revision: str | Sequence[str] | None = "0006_phase7_notifications_ai"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "ix_assessments_academic_session_id",
        "assessments",
        ["academic_session_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_assessments_assigned_teacher_id",
        "assessments",
        ["assigned_teacher_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_attendance_records_class_subject_id",
        "attendance_records",
        ["class_subject_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_syllabus_topics_subject_id",
        "syllabus_topics",
        ["subject_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_invoices_academic_session_id",
        "invoices",
        ["academic_session_id"],
        unique=False,
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_index("ix_invoices_academic_session_id", table_name="invoices", if_exists=True)
    op.drop_index("ix_syllabus_topics_subject_id", table_name="syllabus_topics", if_exists=True)
    op.drop_index(
        "ix_attendance_records_class_subject_id",
        table_name="attendance_records",
        if_exists=True,
    )
    op.drop_index(
        "ix_assessments_assigned_teacher_id", table_name="assessments", if_exists=True
    )
    op.drop_index(
        "ix_assessments_academic_session_id", table_name="assessments", if_exists=True
    )
