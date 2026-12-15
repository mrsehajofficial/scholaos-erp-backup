"""Add transport buses, location stop charges, schedules/maintenance, and allocation charges.

Revision ID: 0014_transportation_full_suite
Revises: 0013_student_sibling_group
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0014_transportation_full_suite"
down_revision: str | None = "0013_student_sibling_group"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_TENANT_TABLES = (
    "transport_buses",
    "transport_stop_charges",
    "transport_schedules",
)


def upgrade() -> None:
    op.create_table(
        "transport_buses",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("bus_number", sa.String(length=32), nullable=False),
        sa.Column(
            "registration_no", sa.String(length=48), nullable=False, server_default=""
        ),
        sa.Column(
            "driver_name", sa.String(length=120), nullable=False, server_default=""
        ),
        sa.Column(
            "driver_phone", sa.String(length=32), nullable=False, server_default=""
        ),
        sa.Column(
            "conductor_name", sa.String(length=120), nullable=False, server_default=""
        ),
        sa.Column(
            "conductor_phone", sa.String(length=32), nullable=False, server_default=""
        ),
        sa.Column("capacity", sa.Integer(), nullable=False, server_default="40"),
        sa.Column(
            "fuel_type", sa.String(length=24), nullable=False, server_default="Diesel"
        ),
        sa.Column("insurance_expiry", sa.Date(), nullable=True),
        sa.Column("fitness_expiry", sa.Date(), nullable=True),
        sa.Column(
            "status", sa.String(length=24), nullable=False, server_default="active"
        ),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("capacity >= 0", name="ck_transport_bus_capacity"),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("school_id", "id", name="uq_transport_buses_school_id_id"),
        sa.UniqueConstraint(
            "school_id", "bus_number", name="uq_transport_buses_number"
        ),
    )
    op.create_index(
        "ix_transport_buses_school_id", "transport_buses", ["school_id"]
    )

    op.add_column(
        "transport_routes",
        sa.Column("bus_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "transport_routes",
        sa.Column(
            "start_point", sa.String(length=120), nullable=False, server_default=""
        ),
    )
    op.add_column(
        "transport_routes",
        sa.Column(
            "end_point", sa.String(length=120), nullable=False, server_default=""
        ),
    )
    op.add_column(
        "transport_routes",
        sa.Column(
            "driver_phone", sa.String(length=32), nullable=False, server_default=""
        ),
    )
    op.add_column(
        "transport_routes",
        sa.Column(
            "status", sa.String(length=24), nullable=False, server_default="active"
        ),
    )
    op.create_foreign_key(
        "fk_transport_routes_bus_id",
        "transport_routes",
        "transport_buses",
        ["bus_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.create_table(
        "transport_stop_charges",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("route_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("location_name", sa.String(length=160), nullable=False),
        sa.Column("distance_km", sa.Numeric(precision=6, scale=2), nullable=True),
        sa.Column(
            "monthly_charge",
            sa.Numeric(precision=14, scale=2),
            nullable=False,
            server_default="0.00",
        ),
        sa.Column(
            "pickup_time", sa.String(length=24), nullable=False, server_default=""
        ),
        sa.Column(
            "drop_time", sa.String(length=24), nullable=False, server_default=""
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "monthly_charge >= 0", name="ck_trans_stop_charge_non_neg"
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["school_id", "route_id"],
            ["transport_routes.school_id", "transport_routes.id"],
            name="fk_trans_stop_route",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_transport_stop_charges_school_id",
        "transport_stop_charges",
        ["school_id"],
    )
    op.create_index(
        "ix_transport_stop_charges_route_id",
        "transport_stop_charges",
        ["route_id"],
    )

    op.create_table(
        "transport_schedules",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "record_type",
            sa.String(length=24),
            nullable=False,
            server_default="trip_schedule",
        ),
        sa.Column("bus_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("route_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "shift_label",
            sa.String(length=64),
            nullable=False,
            server_default="Morning Pickup",
        ),
        sa.Column(
            "departure_time", sa.String(length=24), nullable=False, server_default=""
        ),
        sa.Column(
            "arrival_time", sa.String(length=24), nullable=False, server_default=""
        ),
        sa.Column(
            "maintenance_type",
            sa.String(length=80),
            nullable=False,
            server_default="",
        ),
        sa.Column("scheduled_date", sa.Date(), nullable=True),
        sa.Column(
            "cost",
            sa.Numeric(precision=14, scale=2),
            nullable=False,
            server_default="0.00",
        ),
        sa.Column(
            "status", sa.String(length=24), nullable=False, server_default="active"
        ),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["bus_id"], ["transport_buses.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["route_id"], ["transport_routes.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["school_id"], ["schools.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_transport_schedules_school_id", "transport_schedules", ["school_id"]
    )

    op.add_column(
        "student_transport_allocations",
        sa.Column("stop_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "student_transport_allocations",
        sa.Column(
            "monthly_fee",
            sa.Numeric(precision=14, scale=2),
            nullable=False,
            server_default="0.00",
        ),
    )
    op.create_foreign_key(
        "fk_student_transport_allocations_stop_id",
        "student_transport_allocations",
        "transport_stop_charges",
        ["stop_id"],
        ["id"],
        ondelete="SET NULL",
    )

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
    op.drop_constraint(
        "fk_student_transport_allocations_stop_id",
        "student_transport_allocations",
        type_="foreignkey",
    )
    op.drop_column("student_transport_allocations", "monthly_fee")
    op.drop_column("student_transport_allocations", "stop_id")

    for tbl in ("transport_schedules", "transport_stop_charges"):
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_isolation ON {tbl};")
        op.drop_table(tbl)

    op.drop_constraint(
        "fk_transport_routes_bus_id", "transport_routes", type_="foreignkey"
    )
    op.drop_column("transport_routes", "status")
    op.drop_column("transport_routes", "driver_phone")
    op.drop_column("transport_routes", "end_point")
    op.drop_column("transport_routes", "start_point")
    op.drop_column("transport_routes", "bus_id")

    op.execute(
        "DROP POLICY IF EXISTS transport_buses_tenant_isolation ON transport_buses;"
    )
    op.drop_table("transport_buses")
