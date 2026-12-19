"""Add designations, dynamic profile fields, extended staff/student details, hiring & gallery.

Revision ID: 0009_designations_profile_fields
Revises: 0008_classroom_checks
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0009_designations_profile_fields"
down_revision: str | None = "0008_classroom_checks"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_TENANT_TABLES = [
    "designations",
    "profile_field_definitions",
    "profile_field_values",
    "hiring_postings",
    "gallery_items",
]


def upgrade() -> None:
    op.create_table(
        "designations",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("category", sa.String(length=24), nullable=False, server_default="teacher"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "category IN ('teacher', 'non_teacher')", name="ck_designation_category"
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("school_id", "id", name="uq_designations_school_id_id"),
        sa.UniqueConstraint(
            "school_id", "name", "category", name="uq_designations_school_name_cat"
        ),
    )
    op.create_index("ix_designations_school_id", "designations", ["school_id"])

    op.add_column(
        "staff", sa.Column("designation_id", postgresql.UUID(as_uuid=True), nullable=True)
    )
    op.add_column("staff", sa.Column("phone", sa.String(length=32), nullable=True))
    op.add_column("staff", sa.Column("gender", sa.String(length=24), nullable=True))
    op.add_column("staff", sa.Column("state", sa.String(length=80), nullable=True))
    op.add_column("staff", sa.Column("city", sa.String(length=80), nullable=True))
    op.add_column("staff", sa.Column("address", sa.Text(), nullable=True))
    op.add_column("staff", sa.Column("category", sa.String(length=48), nullable=True))
    op.add_column("staff", sa.Column("financial_status", sa.String(length=48), nullable=True))
    op.create_index("ix_staff_designation_id", "staff", ["designation_id"])
    op.create_foreign_key(
        "fk_staff_school_designation",
        "staff",
        "designations",
        ["school_id", "designation_id"],
        ["school_id", "id"],
        ondelete="SET NULL",
    )

    op.add_column("students", sa.Column("father_name", sa.String(length=160), nullable=True))
    op.add_column("students", sa.Column("phone", sa.String(length=32), nullable=True))
    op.add_column("students", sa.Column("state", sa.String(length=80), nullable=True))
    op.add_column("students", sa.Column("city", sa.String(length=80), nullable=True))
    op.add_column("students", sa.Column("address", sa.Text(), nullable=True))
    op.add_column("students", sa.Column("category", sa.String(length=48), nullable=True))

    op.create_table(
        "profile_field_definitions",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("entity_type", sa.String(length=24), nullable=False),
        sa.Column("field_key", sa.String(length=64), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=False),
        sa.Column("field_type", sa.String(length=24), nullable=False, server_default="text"),
        sa.Column("options_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("display_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_required", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("is_visible", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("entity_type IN ('teacher', 'student')", name="ck_pfd_entity_type"),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("school_id", "id", name="uq_pfd_school_id_id"),
        sa.UniqueConstraint(
            "school_id", "entity_type", "field_key", name="uq_pfd_school_entity_key"
        ),
    )
    op.create_index(
        "ix_profile_field_definitions_school_id", "profile_field_definitions", ["school_id"]
    )

    op.create_table(
        "profile_field_values",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("field_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("entity_type", sa.String(length=24), nullable=False),
        sa.Column("entity_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("value_text", sa.Text(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["school_id", "field_id"],
            ["profile_field_definitions.school_id", "profile_field_definitions.id"],
            name="fk_pfv_school_field",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "school_id", "field_id", "entity_id", name="uq_pfv_school_field_entity"
        ),
    )
    op.create_index("ix_profile_field_values_school_id", "profile_field_values", ["school_id"])
    op.create_index("ix_profile_field_values_field_id", "profile_field_values", ["field_id"])
    op.create_index("ix_profile_field_values_entity_id", "profile_field_values", ["entity_id"])

    op.create_table(
        "hiring_postings",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("department", sa.String(length=80), nullable=False, server_default="Academics"),
        sa.Column(
            "designation_name", sa.String(length=80), nullable=False, server_default="Teacher"
        ),
        sa.Column("positions_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="open"),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_hiring_postings_school_id", "hiring_postings", ["school_id"])

    op.create_table(
        "gallery_items",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False, server_default="Campus"),
        sa.Column("event_date", sa.Date(), nullable=False),
        sa.Column("image_url", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_gallery_items_school_id", "gallery_items", ["school_id"])

    for tbl in NEW_TENANT_TABLES:
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {tbl} TO erp_app;")
        op.execute(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;")
        op.execute(f"ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY;")
        op.execute(
            f"""
            CREATE POLICY {tbl}_tenant_isolation ON {tbl}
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
    for tbl in NEW_TENANT_TABLES:
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_isolation ON {tbl};")
    op.drop_index("ix_gallery_items_school_id", table_name="gallery_items")
    op.drop_table("gallery_items")
    op.drop_index("ix_hiring_postings_school_id", table_name="hiring_postings")
    op.drop_table("hiring_postings")
    op.drop_index("ix_profile_field_values_entity_id", table_name="profile_field_values")
    op.drop_index("ix_profile_field_values_field_id", table_name="profile_field_values")
    op.drop_index("ix_profile_field_values_school_id", table_name="profile_field_values")
    op.drop_table("profile_field_values")
    op.drop_index("ix_profile_field_definitions_school_id", table_name="profile_field_definitions")
    op.drop_table("profile_field_definitions")
    op.drop_column("students", "category")
    op.drop_column("students", "address")
    op.drop_column("students", "city")
    op.drop_column("students", "state")
    op.drop_column("students", "phone")
    op.drop_column("students", "father_name")
    op.drop_constraint("fk_staff_school_designation", "staff", type_="foreignkey")
    op.drop_index("ix_staff_designation_id", table_name="staff")
    op.drop_column("staff", "financial_status")
    op.drop_column("staff", "category")
    op.drop_column("staff", "address")
    op.drop_column("staff", "city")
    op.drop_column("staff", "state")
    op.drop_column("staff", "gender")
    op.drop_column("staff", "phone")
    op.drop_column("staff", "designation_id")
    op.drop_index("ix_designations_school_id", table_name="designations")
    op.drop_table("designations")
