"""Add mother_name and financial_status columns to students table.

Revision ID: 0012_student_mother_financial
Revises: 0011_legacy_migration_gurukul
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0012_student_mother_financial"
down_revision: str | None = "0011_legacy_migration_gurukul"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("students", sa.Column("mother_name", sa.String(length=160), nullable=True))
    op.add_column("students", sa.Column("financial_status", sa.String(length=48), nullable=True))
    op.execute(
        """
        CREATE OR REPLACE FUNCTION prevent_published_mark_mutation()
        RETURNS TRIGGER AS $$
        DECLARE
            parent_status TEXT;
        BEGIN
            SELECT status INTO parent_status FROM assessments WHERE id = OLD.assessment_id;
            IF parent_status = 'published'
               AND current_setting('app.allow_mark_amendment', true) IS DISTINCT FROM 'true' THEN
                RAISE EXCEPTION 'Published marks cannot be modified directly; use mark_amendments.';
            END IF;
            IF TG_OP = 'DELETE' THEN
                RETURN OLD;
            END IF;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        """
    )


def downgrade() -> None:
    op.drop_column("students", "financial_status")
    op.drop_column("students", "mother_name")
