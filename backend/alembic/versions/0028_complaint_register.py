"""Add Complaint Register (complaints + append-only complaint_events) with RLS.

Complaints are permanent school records: erp_app may SELECT/INSERT/UPDATE complaints but never
DELETE them, and may only SELECT/INSERT complaint_events (immutable history).

Revision ID: 0028_complaint_register
Revises: 0027_payment_misc_amount
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0028_complaint_register"
down_revision: str | None = "0027_payment_misc_amount"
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


def upgrade() -> None:
    uuid_t = postgresql.UUID(as_uuid=True)
    ts = sa.DateTime(timezone=True)

    op.create_table(
        "complaints",
        sa.Column("id", uuid_t, nullable=False),
        sa.Column("school_id", uuid_t, nullable=False),
        sa.Column("academic_session_id", uuid_t, nullable=True),
        sa.Column("complaint_no", sa.Integer(), nullable=False),
        sa.Column("complaint_date", sa.Date(), nullable=False),
        sa.Column("student_id", uuid_t, nullable=True),
        sa.Column("student_name", sa.String(length=160), nullable=False),
        sa.Column("class_label", sa.String(length=80), nullable=False, server_default=""),
        sa.Column("admission_no", sa.String(length=48), nullable=False, server_default=""),
        sa.Column("guardian_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("complaint_details", sa.Text(), nullable=False),
        sa.Column("raised_by_user_id", uuid_t, nullable=True),
        sa.Column("raised_by_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("assigned_to_user_id", uuid_t, nullable=True),
        sa.Column("assigned_to_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="pending"),
        sa.Column("resolution", sa.Text(), nullable=False, server_default=""),
        sa.Column("resolution_date", sa.Date(), nullable=True),
        sa.Column("remarks", sa.Text(), nullable=False, server_default=""),
        sa.Column("parent_consent_given", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("parent_consent_by", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("parent_consent_mode", sa.String(length=32), nullable=False, server_default=""),
        sa.Column("parent_consent_note", sa.Text(), nullable=False, server_default=""),
        sa.Column("closed_by_user_id", uuid_t, nullable=True),
        sa.Column("closed_by_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("closed_at", ts, nullable=True),
        sa.Column("reopen_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", ts, server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", ts, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("status IN ('pending', 'closed')", name="ck_complaints_status_valid"),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["student_id"], ["students.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["raised_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["assigned_to_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["closed_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("school_id", "complaint_no", name="uq_complaints_school_no"),
        sa.UniqueConstraint("school_id", "id", name="uq_complaints_school_id_id"),
    )
    op.create_index("ix_complaints_school_id", "complaints", ["school_id"])
    op.create_index("ix_complaints_status", "complaints", ["status"])
    op.create_index("ix_complaints_student_id", "complaints", ["student_id"])
    op.create_index("ix_complaints_raised_by", "complaints", ["raised_by_user_id"])
    op.create_index("ix_complaints_assigned_to", "complaints", ["assigned_to_user_id"])

    op.create_table(
        "complaint_events",
        sa.Column("id", uuid_t, nullable=False),
        sa.Column("school_id", uuid_t, nullable=False),
        sa.Column("complaint_id", uuid_t, nullable=False),
        sa.Column("event_type", sa.String(length=24), nullable=False),
        sa.Column("actor_user_id", uuid_t, nullable=True),
        sa.Column("actor_name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("actor_role", sa.String(length=32), nullable=False, server_default=""),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "data_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("created_at", ts, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "event_type IN ('registered', 'assigned', 'updated', 'note', 'closed', 'reopened')",
            name="ck_complaint_events_type_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "complaint_id"],
            ["complaints.school_id", "complaints.id"],
            name="fk_complaint_events_school_complaint",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_complaint_events_school_id", "complaint_events", ["school_id"])
    op.create_index("ix_complaint_events_complaint_id", "complaint_events", ["complaint_id"])

    # Permanent records: no DELETE for the app role; events are insert-only (immutable history).
    op.execute("GRANT SELECT, INSERT, UPDATE ON complaints TO erp_app;")
    op.execute("GRANT SELECT, INSERT ON complaint_events TO erp_app;")
    for tbl in ("complaints", "complaint_events"):
        op.execute(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;")
        op.execute(f"ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY;")
        op.execute(_POLICY.format(tbl=tbl))


def downgrade() -> None:
    for tbl in ("complaint_events", "complaints"):
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_isolation ON {tbl};")
    op.drop_table("complaint_events")
    op.drop_table("complaints")
