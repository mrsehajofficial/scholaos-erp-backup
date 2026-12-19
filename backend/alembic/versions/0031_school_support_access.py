"""Add school_support_access_grants table for consent-gated Super Admin access.

Revision ID: 0031_school_support_access
Revises: 0030_billing_plans
Create Date: 2026-12-19
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0031_school_support_access"
down_revision = "0030_billing_plans"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "school_support_access_grants",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "school_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("schools.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "requested_by_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "granted_by_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "revoked_by_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "scopes_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("admin_note", sa.Text(), nullable=False, server_default=""),
        sa.Column("duration_hours", sa.Integer(), nullable=False, server_default="24"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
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
            "status IN ('pending', 'active', 'rejected', 'revoked', 'expired')",
            name="support_access_status_valid",
        ),
    )
    op.create_index(
        "ix_school_support_access_grants_school_id",
        "school_support_access_grants",
        ["school_id"],
    )
    op.create_index(
        "ix_school_support_access_grants_status",
        "school_support_access_grants",
        ["status"],
    )


def downgrade() -> None:
    op.drop_index("ix_school_support_access_grants_status", table_name="school_support_access_grants")
    op.drop_index(
        "ix_school_support_access_grants_school_id", table_name="school_support_access_grants"
    )
    op.drop_table("school_support_access_grants")
