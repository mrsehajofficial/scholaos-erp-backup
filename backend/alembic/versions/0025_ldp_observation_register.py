"""Add LDP Observation Register (Register #3) sheets table with RLS and erp_app grants.

Revision ID: 0025_ldp_observation_register
Revises: 0024_subject_teacher_diary
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0025_ldp_observation_register"
down_revision: str | None = "0024_subject_teacher_diary"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ldp_observation_sheets",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("academic_session_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("section_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("page_type", sa.String(length=32), nullable=False),
        sa.Column("sheet_key", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("sheet_date", sa.Date(), nullable=True),
        sa.Column("month_label", sa.String(length=64), nullable=False, server_default=""),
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
            "page_type IN ('duty_roster', 'observation')",
            name="ck_ldp_page_type_valid",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_ldp_school_session",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_ldp_school_section",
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
            name="uq_ldp_section_page_sheet",
        ),
    )
    op.create_index("ix_ldp_school_id", "ldp_observation_sheets", ["school_id"])
    op.create_index("ix_ldp_section_id", "ldp_observation_sheets", ["section_id"])
    op.create_index("ix_ldp_page_type", "ldp_observation_sheets", ["page_type"])
    op.create_index("ix_ldp_sheet_date", "ldp_observation_sheets", ["sheet_date"])

    tbl = "ldp_observation_sheets"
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
    tbl = "ldp_observation_sheets"
    op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_isolation ON {tbl};")
    op.drop_index("ix_ldp_sheet_date", table_name=tbl)
    op.drop_index("ix_ldp_page_type", table_name=tbl)
    op.drop_index("ix_ldp_section_id", table_name=tbl)
    op.drop_index("ix_ldp_school_id", table_name=tbl)
    op.drop_table(tbl)
