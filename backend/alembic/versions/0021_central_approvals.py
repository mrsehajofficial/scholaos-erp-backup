"""Central approvals table, approval_status columns, and syllabus approval default ON.

Revision ID: 0021_central_approvals
Revises: 0020_syllabus_mark_approval
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0021_central_approvals"
down_revision: str | None = "0020_syllabus_mark_approval"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "approval_requests",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("request_type", sa.String(length=48), nullable=False),
        sa.Column("target_table", sa.String(length=64), nullable=False),
        sa.Column("target_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("summary", sa.String(length=500), nullable=False, server_default=""),
        sa.Column(
            "payload_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="pending"),
        sa.Column("requested_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("reviewed_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("review_remark", sa.String(length=300), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')", name="ck_ar_status_valid"
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["requested_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["reviewed_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_ar_school_id", "approval_requests", ["school_id"])
    op.create_index("ix_ar_school_status", "approval_requests", ["school_id", "status"])
    op.create_index("ix_ar_request_type", "approval_requests", ["request_type"])

    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON approval_requests TO erp_app;")
    op.execute("ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;")
    op.execute("ALTER TABLE approval_requests FORCE ROW LEVEL SECURITY;")
    op.execute(
        """
        CREATE POLICY approval_requests_tenant_isolation
        ON approval_requests
        USING (
            COALESCE(current_setting('app.is_platform_admin', true), 'false') = 'true'
            OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
        )
        WITH CHECK (
            COALESCE(current_setting('app.is_platform_admin', true), 'false') = 'true'
            OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
        );
        """
    )

    for tbl, ck in (
        ("student_behaviour_records", "ck_sbr_approval_status_valid"),
        ("student_gatepasses", "ck_sgp_approval_status_valid"),
        ("student_certificates", "ck_scert_approval_status_valid"),
    ):
        op.add_column(
            tbl,
            sa.Column(
                "approval_status",
                sa.String(length=16),
                nullable=False,
                server_default="approved",
            ),
        )
        op.create_check_constraint(
            ck, tbl, "approval_status IN ('pending', 'approved', 'rejected')"
        )

    # Enable syllabus milestone approval by default for all schools.
    op.alter_column(
        "school_settings",
        "syllabus_requires_approval",
        existing_type=sa.Boolean(),
        server_default=sa.text("true"),
    )
    op.execute("UPDATE school_settings SET syllabus_requires_approval = true;")


def downgrade() -> None:
    op.alter_column(
        "school_settings",
        "syllabus_requires_approval",
        existing_type=sa.Boolean(),
        server_default=sa.text("false"),
    )
    for tbl, ck in (
        ("student_certificates", "ck_scert_approval_status_valid"),
        ("student_gatepasses", "ck_sgp_approval_status_valid"),
        ("student_behaviour_records", "ck_sbr_approval_status_valid"),
    ):
        op.drop_constraint(ck, tbl, type_="check")
        op.drop_column(tbl, "approval_status")

    op.execute("DROP POLICY IF EXISTS approval_requests_tenant_isolation ON approval_requests;")
    op.drop_index("ix_ar_request_type", table_name="approval_requests")
    op.drop_index("ix_ar_school_status", table_name="approval_requests")
    op.drop_index("ix_ar_school_id", table_name="approval_requests")
    op.drop_table("approval_requests")
