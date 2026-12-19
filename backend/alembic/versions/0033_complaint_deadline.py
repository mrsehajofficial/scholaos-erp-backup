"""Add deadline_date to complaints for admin custom deadline & teacher +1 bonus.

Revision ID: 0033_complaint_deadline
Revises: 0032_teacher_performance
Create Date: 2026-12-19
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0033_complaint_deadline"
down_revision = "0032_teacher_performance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("complaints", sa.Column("deadline_date", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("complaints", "deadline_date")
