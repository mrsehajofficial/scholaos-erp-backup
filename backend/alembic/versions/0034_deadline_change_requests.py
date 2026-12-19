"""Add admin-approval change request columns to teacher_syllabus_deadlines.

Revision ID: 0034_deadline_change_requests
Revises: 0033_complaint_deadline
Create Date: 2026-12-19
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0034_deadline_change_requests"
down_revision = "0033_complaint_deadline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "teacher_syllabus_deadlines",
        sa.Column(
            "change_request_status",
            sa.String(16),
            nullable=False,
            server_default="none",
        ),
    )
    op.add_column(
        "teacher_syllabus_deadlines",
        sa.Column("requested_action", sa.String(16), nullable=True),
    )
    op.add_column(
        "teacher_syllabus_deadlines",
        sa.Column("requested_title", sa.String(200), nullable=True),
    )
    op.add_column(
        "teacher_syllabus_deadlines",
        sa.Column("requested_deadline_date", sa.Date(), nullable=True),
    )
    op.add_column(
        "teacher_syllabus_deadlines",
        sa.Column(
            "change_request_reason",
            sa.Text(),
            nullable=False,
            server_default="",
        ),
    )


def downgrade() -> None:
    op.drop_column("teacher_syllabus_deadlines", "change_request_reason")
    op.drop_column("teacher_syllabus_deadlines", "requested_deadline_date")
    op.drop_column("teacher_syllabus_deadlines", "requested_title")
    op.drop_column("teacher_syllabus_deadlines", "requested_action")
    op.drop_column("teacher_syllabus_deadlines", "change_request_status")
