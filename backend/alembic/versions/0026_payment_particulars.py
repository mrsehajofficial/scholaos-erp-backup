"""Add custom particulars column to payments for per-entry ledger editing.

Revision ID: 0026_payment_particulars
Revises: 0025_ldp_observation_register
Create Date: 2026-12-17
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0026_payment_particulars"
down_revision = "0025_ldp_observation_register"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "payments",
        sa.Column("particulars", sa.String(length=200), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("payments", "particulars")
