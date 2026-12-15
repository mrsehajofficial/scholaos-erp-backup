"""Two-semester syllabus schedules and chapter milestone checklist tracking.

Revision ID: 0015_syllabus_tracking_system
Revises: 0014_transportation_full_suite
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0015_syllabus_tracking_system"
down_revision: str | None = "0014_transportation_full_suite"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "syllabus_semester_schedules",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("academic_session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("sem1_start_date", sa.Date(), nullable=False),
        sa.Column("sem1_end_date", sa.Date(), nullable=False),
        sa.Column("sem2_start_date", sa.Date(), nullable=False),
        sa.Column("sem2_end_date", sa.Date(), nullable=False),
        sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "sem1_end_date >= sem1_start_date AND sem2_end_date >= sem2_start_date "
            "AND sem2_start_date >= sem1_end_date",
            name="ck_syllabus_sem_dates_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_syl_sem_school_session",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["updated_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "school_id",
            "academic_session_id",
            name="uq_syllabus_sem_sched_session",
        ),
    )
    op.create_index(
        "ix_syllabus_semester_schedules_school_id",
        "syllabus_semester_schedules",
        ["school_id"],
    )

    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON syllabus_semester_schedules TO erp_app;"
    )
    op.execute("ALTER TABLE syllabus_semester_schedules ENABLE ROW LEVEL SECURITY;")
    op.execute("ALTER TABLE syllabus_semester_schedules FORCE ROW LEVEL SECURITY;")
    op.execute(
        """
        CREATE POLICY syllabus_semester_schedules_tenant_isolation
        ON syllabus_semester_schedules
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

    op.add_column(
        "syllabus_topics",
        sa.Column("semester", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column("chapter_number", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column(
            "reading_completed", sa.Boolean(), nullable=False, server_default="false"
        ),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column(
            "notebook_completed", sa.Boolean(), nullable=False, server_default="false"
        ),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column(
            "test_completed", sa.Boolean(), nullable=False, server_default="false"
        ),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column(
            "unit_test_completed", sa.Boolean(), nullable=False, server_default="false"
        ),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.create_check_constraint(
        "ck_syllabus_semester_valid", "syllabus_topics", "semester IN (1, 2)"
    )
    op.create_foreign_key(
        "fk_syllabus_topics_updated_by",
        "syllabus_topics",
        "users",
        ["updated_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_syllabus_topics_class_id "
        "ON syllabus_topics (class_id);"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_syllabus_topics_subject_id "
        "ON syllabus_topics (subject_id);"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_syllabus_topics_subject_id;")
    op.execute("DROP INDEX IF EXISTS ix_syllabus_topics_class_id;")
    op.drop_constraint(
        "fk_syllabus_topics_updated_by", "syllabus_topics", type_="foreignkey"
    )
    op.drop_constraint("ck_syllabus_semester_valid", "syllabus_topics", type_="check")
    for col in (
        "updated_at",
        "created_at",
        "updated_by_user_id",
        "unit_test_completed",
        "test_completed",
        "notebook_completed",
        "reading_completed",
        "description",
        "chapter_number",
        "semester",
    ):
        op.drop_column("syllabus_topics", col)

    op.execute(
        "DROP POLICY IF EXISTS syllabus_semester_schedules_tenant_isolation "
        "ON syllabus_semester_schedules;"
    )
    op.drop_table("syllabus_semester_schedules")
