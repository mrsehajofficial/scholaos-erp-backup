from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class LibraryBookCreate(BaseModel):
    isbn: str = Field(min_length=3, max_length=32)
    title: str = Field(min_length=2, max_length=200)
    author: str = Field(min_length=2, max_length=160)
    category: str = Field(default="General", max_length=80)
    total_copies: int = Field(default=1, ge=1)


class LibraryIssueCreate(BaseModel):
    book_id: uuid.UUID
    student_id: uuid.UUID
    due_date: date


class TransportBusCreate(BaseModel):
    bus_number: str = Field(min_length=1, max_length=32)
    registration_no: str = Field(default="", max_length=48)
    driver_name: str = Field(default="", max_length=120)
    driver_phone: str = Field(default="", max_length=32)
    conductor_name: str = Field(default="", max_length=120)
    conductor_phone: str = Field(default="", max_length=32)
    capacity: int = Field(default=40, ge=1)
    fuel_type: str = Field(default="Diesel", max_length=24)
    insurance_expiry: date | None = None
    fitness_expiry: date | None = None
    status: Literal["active", "maintenance", "inactive"] = "active"
    notes: str = ""


class TransportBusUpdate(BaseModel):
    bus_number: str | None = Field(default=None, min_length=1, max_length=32)
    registration_no: str | None = Field(default=None, max_length=48)
    driver_name: str | None = Field(default=None, max_length=120)
    driver_phone: str | None = Field(default=None, max_length=32)
    conductor_name: str | None = Field(default=None, max_length=120)
    conductor_phone: str | None = Field(default=None, max_length=32)
    capacity: int | None = Field(default=None, ge=1)
    fuel_type: str | None = Field(default=None, max_length=24)
    insurance_expiry: date | None = None
    fitness_expiry: date | None = None
    status: Literal["active", "maintenance", "inactive"] | None = None
    notes: str | None = None


class TransportRouteCreate(BaseModel):
    route_code: str = Field(min_length=2, max_length=32)
    route_name: str = Field(min_length=2, max_length=160)
    bus_id: uuid.UUID | None = None
    start_point: str = Field(default="", max_length=120)
    end_point: str = Field(default="", max_length=120)
    vehicle_number: str = Field(default="", max_length=48)
    driver_name: str = Field(default="", max_length=120)
    driver_phone: str = Field(default="", max_length=32)
    capacity: int = Field(default=40, ge=1)
    monthly_fee: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0.00"))
    status: Literal["active", "inactive"] = "active"


class TransportRouteUpdate(BaseModel):
    route_code: str | None = Field(default=None, min_length=2, max_length=32)
    route_name: str | None = Field(default=None, min_length=2, max_length=160)
    bus_id: uuid.UUID | None = None
    start_point: str | None = Field(default=None, max_length=120)
    end_point: str | None = Field(default=None, max_length=120)
    vehicle_number: str | None = Field(default=None, max_length=48)
    driver_name: str | None = Field(default=None, max_length=120)
    driver_phone: str | None = Field(default=None, max_length=32)
    capacity: int | None = Field(default=None, ge=1)
    monthly_fee: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    status: Literal["active", "inactive"] | None = None


class TransportStopChargeCreate(BaseModel):
    route_id: uuid.UUID
    location_name: str = Field(min_length=1, max_length=160)
    distance_km: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    monthly_charge: Decimal = Field(ge=Decimal("0.00"))
    pickup_time: str = Field(default="", max_length=24)
    drop_time: str = Field(default="", max_length=24)


class TransportStopChargeUpdate(BaseModel):
    route_id: uuid.UUID | None = None
    location_name: str | None = Field(default=None, min_length=1, max_length=160)
    distance_km: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    monthly_charge: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    pickup_time: str | None = Field(default=None, max_length=24)
    drop_time: str | None = Field(default=None, max_length=24)


class TransportScheduleCreate(BaseModel):
    record_type: Literal["trip_schedule", "maintenance"] = "trip_schedule"
    bus_id: uuid.UUID | None = None
    route_id: uuid.UUID | None = None
    shift_label: str = Field(default="Morning Pickup", max_length=64)
    departure_time: str = Field(default="", max_length=24)
    arrival_time: str = Field(default="", max_length=24)
    maintenance_type: str = Field(default="", max_length=80)
    scheduled_date: date | None = None
    cost: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0.00"))
    status: str = Field(default="active", max_length=24)
    notes: str = ""


class TransportScheduleUpdate(BaseModel):
    shift_label: str | None = Field(default=None, max_length=64)
    departure_time: str | None = Field(default=None, max_length=24)
    arrival_time: str | None = Field(default=None, max_length=24)
    maintenance_type: str | None = Field(default=None, max_length=80)
    scheduled_date: date | None = None
    cost: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    status: str | None = Field(default=None, max_length=24)
    notes: str | None = None


class TransportAllocateCreate(BaseModel):
    route_id: uuid.UUID
    student_id: uuid.UUID
    stop_id: uuid.UUID | None = None
    pickup_stop: str = Field(default="", max_length=120)
    monthly_fee: Decimal | None = Field(default=None, ge=Decimal("0.00"))


class TransportBulkAllocateCreate(BaseModel):
    route_id: uuid.UUID
    student_ids: list[uuid.UUID] = Field(min_length=1)
    stop_id: uuid.UUID | None = None
    pickup_stop: str = Field(default="", max_length=120)
    monthly_fee: Decimal | None = Field(default=None, ge=Decimal("0.00"))


class InventoryItemCreate(BaseModel):
    sku: str = Field(min_length=2, max_length=48)
    name: str = Field(min_length=2, max_length=160)
    category: str = Field(default="Supplies", max_length=80)
    quantity_on_hand: int = Field(default=0, ge=0)
    unit_cost: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0.00"))
