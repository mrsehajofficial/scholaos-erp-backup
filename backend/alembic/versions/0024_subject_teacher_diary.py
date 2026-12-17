"""Add Subject Teacher Diary (Register #2) sheets table with RLS and erp_app grants.

Revision ID: 0024_subject_teacher_diary
Revises: 0023_register_result_term2
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0024_subject_teacher_diary"
down_revision: str | None = "0023_register_result_term2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "subject_teacher_diary_sheets",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("academic_session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("class_subject_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("page_type", sa.String(length=40), nullable=False),
        sa.Column("sheet_key", sa.String(length=64), nullable=False, server_default="default"),
        sa.Column("title", sa.String(length=160), nullable=False, server_default=""),
        sa.Column(
            "columns_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "entries_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "meta_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "page_type IN ("
            "'timetable', 'class_wise_syllabus', 'notebook_book_term1', "
            "'notebook_book_term2', 'class_test_term1', 'class_test_term2', "
            "'result', 'minutes_of_meeting'"
            ")",
            name="ck_stds_page_type_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_stds_school_session",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "class_subject_id"],
            ["class_subjects.school_id", "class_subjects.id"],
            name="fk_stds_school_class_subject",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["updated_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "school_id",
            "academic_session_id",
            "class_subject_id",
            "page_type",
            "sheet_key",
            name="uq_stds_cs_page_sheet",
        ),
    )
    op.create_index("ix_stds_school_id", "subject_teacher_diary_sheets", ["school_id"])
    op.create_index("ix_stds_cs_id", "subject_teacher_diary_sheets", ["class_subject_id"])
    op.create_index("ix_stds_page_type", "subject_teacher_diary_sheets", ["page_type"])

    tbl = "subject_teacher_diary_sheets"
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {tbl} TO erp_app;")
    op.execute(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;")
    op.execute(f"ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY;")
    op.execute(
        f"""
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
    )


def downgrade() -> None:
    tbl = "subject_teacher_diary_sheets"
    op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_isolation ON {tbl};")
    op.drop_index("ix_stds_page_type", table_name=tbl)
    op.drop_index("ix_stds_cs_id", table_name=tbl)
    op.drop_index("ix_stds_school_id", table_name=tbl)
    op.drop_table(tbl)
