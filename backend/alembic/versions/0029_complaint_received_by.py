"""Complaint Register: separate 'received by' (who took the complaint) from 'registered by'.

Revision ID: 0029_complaint_received_by
Revises: 0028_complaint_register
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0029_complaint_received_by"
down_revision: str | None = "0028_complaint_register"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "complaints",
        sa.Column("received_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "complaints",
        sa.Column("received_by_name", sa.String(length=160), nullable=False, server_default=""),
    )
    op.create_foreign_key(
        "fk_complaints_received_by_user",
        "complaints",
        "users",
        ["received_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_complaints_received_by", "complaints", ["received_by_user_id"])
    # Existing complaints: the person who registered it is the one who received it.
    op.execute(
        "UPDATE complaints SET received_by_user_id = raised_by_user_id, "
        "received_by_name = raised_by_name"
    )


def downgrade() -> None:
    op.drop_index("ix_complaints_received_by", table_name="complaints")
    op.drop_constraint("fk_complaints_received_by_user", "complaints", type_="foreignkey")
    op.drop_column("complaints", "received_by_name")
    op.drop_column("complaints", "received_by_user_id")
