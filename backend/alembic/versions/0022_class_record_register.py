"""Add Class Section Record Register tables with RLS and erp_app grants.

Revision ID: 0022_class_record_register
Revises: 0021_central_approvals
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0022_class_record_register"
down_revision: str | None = "0021_central_approvals"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "class_register_sheets",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("academic_session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("section_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("page_type", sa.String(length=40), nullable=False),
        sa.Column("sheet_key", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("sheet_date", sa.Date(), nullable=True),
        sa.Column("month_label", sa.String(length=48), nullable=False, server_default=""),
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
            "'student_profile', 'bookset', 'notebook_checking', 'bag_checking', "
            "'reading_assessment', 'exam_results', 'ldp_performance', 'lesson_summary', "
            "'happy_calling', 'foundation_assessment', 'work_discipline', "
            "'monthly_attendance', 'ptm_record'"
            ")",
            name="ck_crs_page_type_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_crs_school_session",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_crs_school_section",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["updated_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "school_id",
            "academic_session_id",
            "section_id",
            "page_type",
            "sheet_key",
            name="uq_crs_section_page_sheet",
        ),
    )
    op.create_index("ix_crs_school_id", "class_register_sheets", ["school_id"])
    op.create_index("ix_crs_section_id", "class_register_sheets", ["section_id"])
    op.create_index("ix_crs_page_type", "class_register_sheets", ["page_type"])

    op.create_table(
        "class_register_progress_notes",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("academic_session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("section_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("student_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column(
            "tone",
            sa.String(length=24),
            nullable=False,
            server_default="improving",
        ),
        sa.Column(
            "highlights_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("remarks", sa.Text(), nullable=False, server_default=""),
        sa.Column("recorded_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "tone IN ('good', 'improving', 'attention')",
            name="ck_crpn_tone_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_crpn_school_session",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_crpn_school_section",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_crpn_school_student",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["recorded_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_crpn_school_id", "class_register_progress_notes", ["school_id"])
    op.create_index("ix_crpn_section_id", "class_register_progress_notes", ["section_id"])
    op.create_index("ix_crpn_student_id", "class_register_progress_notes", ["student_id"])
    op.create_index("ix_crpn_entry_date", "class_register_progress_notes", ["entry_date"])

    for tbl in ("class_register_sheets", "class_register_progress_notes"):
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
    for tbl in ("class_register_progress_notes", "class_register_sheets"):
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_isolation ON {tbl};")

    op.drop_index("ix_crpn_entry_date", table_name="class_register_progress_notes")
    op.drop_index("ix_crpn_student_id", table_name="class_register_progress_notes")
    op.drop_index("ix_crpn_section_id", table_name="class_register_progress_notes")
    op.drop_index("ix_crpn_school_id", table_name="class_register_progress_notes")
    op.drop_table("class_register_progress_notes")

    op.drop_index("ix_crs_page_type", table_name="class_register_sheets")
    op.drop_index("ix_crs_section_id", table_name="class_register_sheets")
    op.drop_index("ix_crs_school_id", table_name="class_register_sheets")
    op.drop_table("class_register_sheets")
