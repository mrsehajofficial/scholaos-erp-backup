"""Syllabus marking approval: school toggle + pending milestone requests.

Revision ID: 0020_syllabus_mark_approval
Revises: 0019_student_behaviour
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0020_syllabus_mark_approval"
down_revision: str | None = "0019_student_behaviour"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "school_settings",
        sa.Column(
            "syllabus_requires_approval",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

    op.create_table(
        "syllabus_mark_requests",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("topic_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("section_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("milestone", sa.String(length=24), nullable=False),
        sa.Column("teacher_note", sa.String(length=300), nullable=False, server_default=""),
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
            "milestone IN ('reading', 'notebook', 'test', 'unit_test')",
            name="ck_smr_milestone_valid",
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')", name="ck_smr_status_valid"
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "topic_id"],
            ["syllabus_topics.school_id", "syllabus_topics.id"],
            name="fk_smr_school_topic",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_smr_school_section",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["requested_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["reviewed_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_smr_school_id", "syllabus_mark_requests", ["school_id"])
    op.create_index("ix_smr_status", "syllabus_mark_requests", ["school_id", "status"])
    # Only one pending request per chapter + section + milestone.
    op.create_index(
        "uq_smr_one_pending",
        "syllabus_mark_requests",
        ["school_id", "topic_id", "section_id", "milestone"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )

    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON syllabus_mark_requests TO erp_app;")
    op.execute("ALTER TABLE syllabus_mark_requests ENABLE ROW LEVEL SECURITY;")
    op.execute("ALTER TABLE syllabus_mark_requests FORCE ROW LEVEL SECURITY;")
    op.execute(
        """
        CREATE POLICY syllabus_mark_requests_tenant_isolation
        ON syllabus_mark_requests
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


def downgrade() -> None:
    op.execute(
        "DROP POLICY IF EXISTS syllabus_mark_requests_tenant_isolation ON syllabus_mark_requests;"
    )
    op.drop_index("uq_smr_one_pending", table_name="syllabus_mark_requests")
    op.drop_index("ix_smr_status", table_name="syllabus_mark_requests")
    op.drop_index("ix_smr_school_id", table_name="syllabus_mark_requests")
    op.drop_table("syllabus_mark_requests")
    op.drop_column("school_settings", "syllabus_requires_approval")
