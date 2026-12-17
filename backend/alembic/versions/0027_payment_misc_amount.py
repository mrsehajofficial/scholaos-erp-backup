"""Add misc_amount column to payments for per-receipt Miscellaneous fee tracking.

Revision ID: 0027_payment_misc_amount
Revises: 0026_payment_particulars
Create Date: 2026-12-17
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0027_payment_misc_amount"
down_revision = "0026_payment_particulars"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "payments",
        sa.Column("misc_amount", sa.Numeric(14, 2), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("payments", "misc_amount")
