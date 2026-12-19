"""Plans, subscriptions and billing invoices (SaaS billing foundation).

Revision ID: 0030_billing_plans
Revises: 0029_complaint_received_by
Create Date: 2026-12-19
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0030_billing_plans"
down_revision: str | None = "0029_complaint_received_by"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_POLICY = """
    CREATE POLICY {tbl}_tenant_isolation
    ON {tbl}
    USING (
        COALESCE(current_setting('app.is_platform_admin', true), 'false') = 'true'
        OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
    )
    WITH CHECK (
        COALESCE(current_setting('app.is_platform_admin', true), 'false') = 'true'
        OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
    );
"""

_GROWTH = ["registers", "syllabus", "homework", "excel_sync"]


def upgrade() -> None:
    uuid_t = postgresql.UUID(as_uuid=True)
    ts = sa.DateTime(timezone=True)

    plans = op.create_table(
        "plans",
        sa.Column("id", uuid_t, nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("monthly_price_inr", sa.Numeric(10, 2), nullable=False),
        sa.Column("max_students", sa.Integer(), nullable=False),
        sa.Column(
            "features",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", ts, server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    # Catalogue data only (no school data): the three starting plans, editable in the console.
    op.bulk_insert(
        plans,
        [
            {
                "id": uuid.uuid4(),
                "code": "starter",
                "name": "Starter",
                "monthly_price_inr": 2999,
                "max_students": 300,
                "features": [],
                "sort_order": 1,
            },
            {
                "id": uuid.uuid4(),
                "code": "growth",
                "name": "Growth",
                "monthly_price_inr": 5999,
                "max_students": 800,
                "features": _GROWTH,
                "sort_order": 2,
            },
            {
                "id": uuid.uuid4(),
                "code": "scale",
                "name": "Scale",
                "monthly_price_inr": 9999,
                "max_students": 1500,
                "features": _GROWTH,
                "sort_order": 3,
            },
        ],
    )

    op.create_table(
        "subscriptions",
        sa.Column("id", uuid_t, nullable=False),
        sa.Column("school_id", uuid_t, nullable=False),
        sa.Column("plan_id", uuid_t, nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="trial"),
        sa.Column("trial_ends_at", ts, nullable=True),
        sa.Column("period_start", sa.Date(), nullable=True),
        sa.Column("period_end", sa.Date(), nullable=True),
        sa.Column("grace_days", sa.Integer(), nullable=False, server_default="7"),
        sa.Column(
            "addons",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("billing_email", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("gstin", sa.String(length=20), nullable=False, server_default=""),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", ts, server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", ts, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "status IN ('trial', 'active', 'past_due', 'suspended', 'cancelled')",
            name="ck_subscriptions_status_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["plan_id"], ["plans.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("school_id"),
    )

    op.create_table(
        "billing_invoices",
        sa.Column("id", uuid_t, nullable=False),
        sa.Column("school_id", uuid_t, nullable=False),
        sa.Column("invoice_no", sa.String(length=32), nullable=False),
        sa.Column("description", sa.String(length=300), nullable=False, server_default=""),
        sa.Column("period_start", sa.Date(), nullable=True),
        sa.Column("period_end", sa.Date(), nullable=True),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("gst_rate", sa.Numeric(5, 2), nullable=False, server_default="18"),
        sa.Column("gst_amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("total", sa.Numeric(12, 2), nullable=False),
        sa.Column("status", sa.String(length=12), nullable=False, server_default="pending"),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("paid_at", ts, nullable=True),
        sa.Column("payment_method", sa.String(length=32), nullable=False, server_default=""),
        sa.Column("payment_reference", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("created_at", ts, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending', 'paid', 'void')", name="ck_billing_invoices_status_valid"
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("invoice_no", name="uq_billing_invoices_no"),
    )
    op.create_index("ix_billing_invoices_school_id", "billing_invoices", ["school_id"])

    op.execute("GRANT SELECT, INSERT, UPDATE ON plans TO erp_app;")
    op.execute("GRANT SELECT, INSERT, UPDATE ON subscriptions TO erp_app;")
    op.execute("GRANT SELECT, INSERT, UPDATE ON billing_invoices TO erp_app;")
    for tbl in ("subscriptions", "billing_invoices"):
        op.execute(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;")
        op.execute(f"ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY;")
        op.execute(_POLICY.format(tbl=tbl))


def downgrade() -> None:
    for tbl in ("billing_invoices", "subscriptions"):
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_isolation ON {tbl};")
    op.drop_table("billing_invoices")
    op.drop_table("subscriptions")
    op.drop_table("plans")
