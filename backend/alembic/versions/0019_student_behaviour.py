"""Add student_behaviour_records table with RLS and erp_app grants.

Revision ID: 0019_student_behaviour
Revises: 0018_class_fee_struct
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0019_student_behaviour"
down_revision: str | None = "0018_class_fee_struct"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "student_behaviour_records",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("academic_session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("student_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("section_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("observed_date", sa.Date(), nullable=False),
        sa.Column(
            "category",
            sa.String(length=48),
            nullable=False,
            server_default="classroom_conduct",
        ),
        sa.Column(
            "evaluation_type",
            sa.String(length=24),
            nullable=False,
            server_default="improving",
        ),
        sa.Column("rating", sa.Integer(), nullable=False, server_default="4"),
        sa.Column("score_delta", sa.Integer(), nullable=False, server_default="3"),
        sa.Column("title", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("remarks", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("recorded_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "evaluation_type IN ('exemplary', 'improving', 'satisfactory', "
            "'needs_improvement', 'concern')",
            name="ck_sbr_evaluation_type_valid",
        ),
        sa.CheckConstraint("rating BETWEEN 1 AND 5", name="ck_sbr_rating_valid"),
        sa.CheckConstraint("score_delta BETWEEN -15 AND 15", name="ck_sbr_score_delta_valid"),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_sbr_school_session",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_sbr_school_student",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_sbr_school_section",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["recorded_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sbr_school_id", "student_behaviour_records", ["school_id"])
    op.create_index("ix_sbr_student_id", "student_behaviour_records", ["student_id"])
    op.create_index("ix_sbr_section_id", "student_behaviour_records", ["section_id"])
    op.create_index("ix_sbr_observed_date", "student_behaviour_records", ["observed_date"])

    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON student_behaviour_records TO erp_app;"
    )
    op.execute("ALTER TABLE student_behaviour_records ENABLE ROW LEVEL SECURITY;")
    op.execute("ALTER TABLE student_behaviour_records FORCE ROW LEVEL SECURITY;")
    op.execute(
        """
        CREATE POLICY student_behaviour_records_tenant_isolation
        ON student_behaviour_records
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
        "DROP POLICY IF EXISTS student_behaviour_records_tenant_isolation "
        "ON student_behaviour_records;"
    )
    op.drop_index("ix_sbr_observed_date", table_name="student_behaviour_records")
    op.drop_index("ix_sbr_section_id", table_name="student_behaviour_records")
    op.drop_index("ix_sbr_student_id", table_name="student_behaviour_records")
    op.drop_index("ix_sbr_school_id", table_name="student_behaviour_records")
    op.drop_table("student_behaviour_records")
