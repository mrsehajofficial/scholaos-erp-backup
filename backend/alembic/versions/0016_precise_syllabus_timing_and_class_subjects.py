"""Add per-class curriculum subjects and class/subject/chapter syllabus timing overrides.

Revision ID: 0016_syllabus_precision
Revises: 0015_syllabus_tracking_system
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0016_syllabus_precision"
down_revision: str | None = "0015_syllabus_tracking_system"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "classes",
        sa.Column(
            "has_custom_curriculum",
            sa.Boolean(),
            nullable=False,
            server_default="false",
        ),
    )

    op.create_table(
        "class_curriculum_subjects",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("class_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("subject_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "class_id"],
            ["classes.school_id", "classes.id"],
            name="fk_ccs_school_class",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "subject_id"],
            ["subjects.school_id", "subjects.id"],
            name="fk_ccs_school_subject",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "school_id", "class_id", "subject_id", name="uq_class_curr_subj"
        ),
    )
    op.create_index(
        "ix_class_curriculum_subjects_school_id",
        "class_curriculum_subjects",
        ["school_id"],
    )
    op.create_index(
        "ix_class_curriculum_subjects_class_id",
        "class_curriculum_subjects",
        ["class_id"],
    )
    op.create_index(
        "ix_class_curriculum_subjects_subject_id",
        "class_curriculum_subjects",
        ["subject_id"],
    )

    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON class_curriculum_subjects TO erp_app;"
    )
    op.execute("ALTER TABLE class_curriculum_subjects ENABLE ROW LEVEL SECURITY;")
    op.execute("ALTER TABLE class_curriculum_subjects FORCE ROW LEVEL SECURITY;")
    op.execute(
        """
        CREATE POLICY class_curriculum_subjects_tenant_isolation
        ON class_curriculum_subjects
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

    # Allow school-wide, class-level, and class+subject-level semester timing overrides
    op.drop_constraint(
        "uq_syllabus_sem_sched_session",
        "syllabus_semester_schedules",
        type_="unique",
    )
    op.add_column(
        "syllabus_semester_schedules",
        sa.Column("class_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "syllabus_semester_schedules",
        sa.Column("subject_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_syl_sem_class",
        "syllabus_semester_schedules",
        "classes",
        ["class_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_syl_sem_subject",
        "syllabus_semester_schedules",
        "subjects",
        ["subject_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_check_constraint(
        "ck_syllabus_sem_scope_valid",
        "syllabus_semester_schedules",
        "subject_id IS NULL OR class_id IS NOT NULL",
    )
    op.execute(
        """
        CREATE UNIQUE INDEX uq_syl_sem_sched_scope
        ON syllabus_semester_schedules (
            school_id,
            academic_session_id,
            COALESCE(class_id, '00000000-0000-0000-0000-000000000000'::uuid),
            COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
        );
        """
    )

    # Custom chapter start & end date overrides
    op.add_column(
        "syllabus_topics",
        sa.Column("custom_start_date", sa.Date(), nullable=True),
    )
    op.add_column(
        "syllabus_topics",
        sa.Column("custom_end_date", sa.Date(), nullable=True),
    )
    op.create_check_constraint(
        "ck_syllabus_custom_dates_valid",
        "syllabus_topics",
        "custom_end_date IS NULL OR custom_start_date IS NULL "
        "OR custom_end_date >= custom_start_date",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_syllabus_custom_dates_valid", "syllabus_topics", type_="check"
    )
    op.drop_column("syllabus_topics", "custom_end_date")
    op.drop_column("syllabus_topics", "custom_start_date")

    op.execute("DROP INDEX IF EXISTS uq_syl_sem_sched_scope;")
    op.drop_constraint(
        "ck_syllabus_sem_scope_valid",
        "syllabus_semester_schedules",
        type_="check",
    )
    op.drop_constraint(
        "fk_syl_sem_subject", "syllabus_semester_schedules", type_="foreignkey"
    )
    op.drop_constraint(
        "fk_syl_sem_class", "syllabus_semester_schedules", type_="foreignkey"
    )
    op.drop_column("syllabus_semester_schedules", "subject_id")
    op.drop_column("syllabus_semester_schedules", "class_id")
    op.create_unique_constraint(
        "uq_syllabus_sem_sched_session",
        "syllabus_semester_schedules",
        ["school_id", "academic_session_id"],
    )

    op.execute(
        "DROP POLICY IF EXISTS class_curriculum_subjects_tenant_isolation "
        "ON class_curriculum_subjects;"
    )
    op.drop_table("class_curriculum_subjects")
    op.drop_column("classes", "has_custom_curriculum")
