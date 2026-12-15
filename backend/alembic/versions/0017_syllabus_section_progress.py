"""Add per-section syllabus chapter milestone progress table.

Revision ID: 0017_syllabus_section_prog
Revises: 0016_syllabus_precision
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0017_syllabus_section_prog"
down_revision: str | None = "0016_syllabus_precision"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "syllabus_topic_section_progress",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("topic_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("section_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "reading_completed",
            sa.Boolean(),
            nullable=False,
            server_default="false",
        ),
        sa.Column(
            "notebook_completed",
            sa.Boolean(),
            nullable=False,
            server_default="false",
        ),
        sa.Column(
            "test_completed",
            sa.Boolean(),
            nullable=False,
            server_default="false",
        ),
        sa.Column(
            "unit_test_completed",
            sa.Boolean(),
            nullable=False,
            server_default="false",
        ),
        sa.Column(
            "completion_status",
            sa.String(length=24),
            nullable=False,
            server_default="not_started",
        ),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "completion_status IN ('not_started', 'in_progress', 'completed')",
            name="ck_stsp_status_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "topic_id"],
            ["syllabus_topics.school_id", "syllabus_topics.id"],
            name="fk_stsp_school_topic",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_stsp_school_section",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_user_id"], ["users.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "school_id", "topic_id", "section_id", name="uq_stsp_topic_section"
        ),
    )
    op.create_index(
        "ix_stsp_school_id", "syllabus_topic_section_progress", ["school_id"]
    )
    op.create_index("ix_stsp_topic_id", "syllabus_topic_section_progress", ["topic_id"])
    op.create_index(
        "ix_stsp_section_id", "syllabus_topic_section_progress", ["section_id"]
    )

    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE "
        "ON syllabus_topic_section_progress TO erp_app;"
    )
    op.execute(
        "ALTER TABLE syllabus_topic_section_progress ENABLE ROW LEVEL SECURITY;"
    )
    op.execute(
        "ALTER TABLE syllabus_topic_section_progress FORCE ROW LEVEL SECURITY;"
    )
    op.execute(
        """
        CREATE POLICY syllabus_topic_section_progress_tenant_isolation
        ON syllabus_topic_section_progress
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

    # Backfill existing topics that already had milestone progress onto their class sections
    op.execute(
        """
        INSERT INTO syllabus_topic_section_progress (
            id,
            school_id,
            topic_id,
            section_id,
            reading_completed,
            notebook_completed,
            test_completed,
            unit_test_completed,
            completion_status,
            completed_at,
            updated_by_user_id,
            updated_at
        )
        SELECT
            gen_random_uuid(),
            t.school_id,
            t.id,
            s.id,
            t.reading_completed,
            t.notebook_completed,
            t.test_completed,
            t.unit_test_completed,
            t.completion_status,
            t.completed_at,
            t.updated_by_user_id,
            t.updated_at
        FROM syllabus_topics t
        JOIN sections s
          ON s.school_id = t.school_id
         AND s.class_id = t.class_id
        WHERE t.reading_completed
           OR t.notebook_completed
           OR t.test_completed
           OR t.unit_test_completed
        ON CONFLICT (school_id, topic_id, section_id) DO NOTHING;
        """
    )


def downgrade() -> None:
    op.execute(
        "DROP POLICY IF EXISTS syllabus_topic_section_progress_tenant_isolation "
        "ON syllabus_topic_section_progress;"
    )
    op.drop_table("syllabus_topic_section_progress")
