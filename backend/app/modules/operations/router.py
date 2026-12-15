from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.operations.models import (
    DailyThought,
    GalleryItem,
    HiringPosting,
    InventoryItem,
    LibraryBook,
    LibraryIssue,
    OldQuestionPaper,
    SchoolAchievement,
    SchoolEvent,
    StudentCertificate,
    StudentGatepass,
    StudentTransportAllocation,
    TransportBus,
    TransportRoute,
    TransportScheduleItem,
    TransportStopCharge,
)
from app.modules.operations.schemas import (
    InventoryItemCreate,
    LibraryBookCreate,
    LibraryIssueCreate,
    TransportAllocateCreate,
    TransportBulkAllocateCreate,
    TransportBusCreate,
    TransportBusUpdate,
    TransportRouteCreate,
    TransportRouteUpdate,
    TransportScheduleCreate,
    TransportScheduleUpdate,
    TransportStopChargeCreate,
    TransportStopChargeUpdate,
)
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/operations", tags=["Operations (Library, Transport, Inventory)"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Operations require a school-scoped user.",
        )
    return principal.school_id


@router.post("/library/books", status_code=status.HTTP_201_CREATED)
async def add_library_book(
    payload: LibraryBookCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("library.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    book = LibraryBook(
        school_id=school_id,
        isbn=payload.isbn,
        title=payload.title,
        author=payload.author,
        category=payload.category,
        total_copies=payload.total_copies,
        available_copies=payload.total_copies,
    )
    session.add(book)
    await session.commit()
    return {"id": str(book.id), "title": book.title, "available_copies": book.available_copies}


@router.get("/library/books")
async def list_library_books(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("library.manage")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(LibraryBook)
                .where(LibraryBook.school_id == school_id)
                .order_by(LibraryBook.title)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(b.id),
            "isbn": b.isbn,
            "title": b.title,
            "author": b.author,
            "available_copies": b.available_copies,
            "total_copies": b.total_copies,
        }
        for b in rows
    ]


@router.post("/library/issues", status_code=status.HTTP_201_CREATED)
async def issue_library_book(
    payload: LibraryIssueCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("library.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    book = (
        await session.execute(
            select(LibraryBook).where(
                LibraryBook.school_id == school_id, LibraryBook.id == payload.book_id
            )
        )
    ).scalar_one_or_none()
    if book is None or book.available_copies < 1:
        raise AppError(status_code=400, title="Unavailable", detail="No copies available.")
    book.available_copies -= 1
    issue = LibraryIssue(
        school_id=school_id,
        book_id=book.id,
        student_id=payload.student_id,
        issued_date=date.today(),
        due_date=payload.due_date,
        status="issued",
    )
    session.add(issue)
    await session.commit()
    return {"id": str(issue.id), "status": issue.status, "available_copies": book.available_copies}


# ---------------------------------------------------------------------------
# Transportation Suite (5 Tabs: Bus Routes, Bus Charges, Manage Bus,
# Bus Schedule & Maintenance, Allocate Students to Bus)
# ---------------------------------------------------------------------------


@router.get("/transport/buses")
async def list_transport_buses(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    buses = (
        (
            await session.execute(
                select(TransportBus)
                .where(TransportBus.school_id == school_id)
                .order_by(TransportBus.bus_number)
            )
        )
        .scalars()
        .all()
    )
    routes = (
        (
            await session.execute(
                select(TransportRoute).where(TransportRoute.school_id == school_id)
            )
        )
        .scalars()
        .all()
    )
    alloc_rows = (
        await session.execute(
            select(
                StudentTransportAllocation.route_id,
                func.count(StudentTransportAllocation.id),
                func.coalesce(func.sum(StudentTransportAllocation.monthly_fee), 0),
            )
            .where(
                StudentTransportAllocation.school_id == school_id,
                StudentTransportAllocation.is_active.is_(True),
            )
            .group_by(StudentTransportAllocation.route_id)
        )
    ).all()
    alloc_by_route = {
        r_id: (int(cnt), Decimal(str(rev))) for r_id, cnt, rev in alloc_rows
    }

    routes_by_bus: dict[uuid.UUID, list[TransportRoute]] = {}
    for rt in routes:
        if rt.bus_id is not None:
            routes_by_bus.setdefault(rt.bus_id, []).append(rt)

    result: list[dict[str, Any]] = []
    for b in buses:
        linked_routes = routes_by_bus.get(b.id, [])
        allocated_cnt = sum(
            alloc_by_route.get(rt.id, (0, Decimal("0.00")))[0] for rt in linked_routes
        )
        monthly_rev = sum(
            (alloc_by_route.get(rt.id, (0, Decimal("0.00")))[1] for rt in linked_routes),
            Decimal("0.00"),
        )
        result.append(
            {
                "id": str(b.id),
                "bus_number": b.bus_number,
                "registration_no": b.registration_no,
                "driver_name": b.driver_name,
                "driver_phone": b.driver_phone,
                "conductor_name": b.conductor_name,
                "conductor_phone": b.conductor_phone,
                "capacity": b.capacity,
                "fuel_type": b.fuel_type,
                "insurance_expiry": b.insurance_expiry.isoformat() if b.insurance_expiry else None,
                "fitness_expiry": b.fitness_expiry.isoformat() if b.fitness_expiry else None,
                "status": b.status,
                "notes": b.notes,
                "assigned_routes": [f"{rt.route_code} ({rt.route_name})" for rt in linked_routes],
                "allocated_students_count": allocated_cnt,
                "available_seats": max(0, b.capacity - allocated_cnt),
                "monthly_revenue": str(monthly_rev.quantize(Decimal("0.01"))),
            }
        )
    return result


@router.post("/transport/buses", status_code=status.HTTP_201_CREATED)
async def create_transport_bus(
    payload: TransportBusCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    clean_num = payload.bus_number.strip()
    dup = (
        await session.execute(
            select(TransportBus.id).where(
                TransportBus.school_id == school_id,
                func.lower(TransportBus.bus_number) == clean_num.lower(),
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise AppError(
            status_code=409,
            title="Duplicate Bus Number",
            detail=f"Bus '{clean_num}' already exists.",
        )

    bus = TransportBus(
        school_id=school_id,
        bus_number=clean_num,
        registration_no=payload.registration_no.strip().upper(),
        driver_name=payload.driver_name.strip(),
        driver_phone=payload.driver_phone.strip(),
        conductor_name=payload.conductor_name.strip(),
        conductor_phone=payload.conductor_phone.strip(),
        capacity=payload.capacity,
        fuel_type=payload.fuel_type.strip() or "Diesel",
        insurance_expiry=payload.insurance_expiry,
        fitness_expiry=payload.fitness_expiry,
        status=payload.status,
        notes=payload.notes.strip(),
    )
    session.add(bus)
    await session.commit()
    return {"id": str(bus.id), "bus_number": bus.bus_number, "status": bus.status}


@router.patch("/transport/buses/{bus_id}")
async def update_transport_bus(
    bus_id: uuid.UUID,
    payload: TransportBusUpdate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    bus = (
        await session.execute(
            select(TransportBus).where(
                TransportBus.school_id == school_id,
                TransportBus.id == bus_id,
            )
        )
    ).scalar_one_or_none()
    if bus is None:
        raise AppError(status_code=404, title="Not Found", detail="Bus not found.")

    if payload.bus_number is not None:
        bus.bus_number = payload.bus_number.strip()
    if payload.registration_no is not None:
        bus.registration_no = payload.registration_no.strip().upper()
    if payload.driver_name is not None:
        bus.driver_name = payload.driver_name.strip()
    if payload.driver_phone is not None:
        bus.driver_phone = payload.driver_phone.strip()
    if payload.conductor_name is not None:
        bus.conductor_name = payload.conductor_name.strip()
    if payload.conductor_phone is not None:
        bus.conductor_phone = payload.conductor_phone.strip()
    if payload.capacity is not None:
        bus.capacity = payload.capacity
    if payload.fuel_type is not None:
        bus.fuel_type = payload.fuel_type.strip()
    if payload.insurance_expiry is not None:
        bus.insurance_expiry = payload.insurance_expiry
    if payload.fitness_expiry is not None:
        bus.fitness_expiry = payload.fitness_expiry
    if payload.status is not None:
        bus.status = payload.status
    if payload.notes is not None:
        bus.notes = payload.notes.strip()

    await session.commit()
    return {"id": str(bus.id), "bus_number": bus.bus_number, "status": bus.status}


@router.delete("/transport/buses/{bus_id}")
async def delete_transport_bus(
    bus_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    bus = (
        await session.execute(
            select(TransportBus).where(
                TransportBus.school_id == school_id,
                TransportBus.id == bus_id,
            )
        )
    ).scalar_one_or_none()
    if bus is None:
        raise AppError(status_code=404, title="Not Found", detail="Bus not found.")
    label = bus.bus_number
    await session.delete(bus)
    await session.commit()
    return {"message": f"Deleted bus {label}."}


@router.post("/transport/routes", status_code=status.HTTP_201_CREATED)
async def create_transport_route(
    payload: TransportRouteCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)

    clean_code = payload.route_code.strip().upper()
    dup = (
        await session.execute(
            select(TransportRoute.id).where(
                TransportRoute.school_id == school_id,
                func.lower(TransportRoute.route_code) == clean_code.lower(),
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise AppError(
            status_code=409,
            title="Duplicate Route Code",
            detail=f"Route code '{clean_code}' already exists.",
        )

    veh = payload.vehicle_number.strip()
    drv = payload.driver_name.strip()
    drv_ph = payload.driver_phone.strip()
    cap = payload.capacity
    if payload.bus_id is not None:
        linked_bus = (
            await session.execute(
                select(TransportBus).where(
                    TransportBus.school_id == school_id,
                    TransportBus.id == payload.bus_id,
                )
            )
        ).scalar_one_or_none()
        if linked_bus is not None:
            veh = veh or linked_bus.registration_no or linked_bus.bus_number
            drv = drv or linked_bus.driver_name
            drv_ph = drv_ph or linked_bus.driver_phone
            if payload.capacity == 40 and linked_bus.capacity:
                cap = linked_bus.capacity

    route = TransportRoute(
        school_id=school_id,
        bus_id=payload.bus_id,
        route_code=clean_code,
        route_name=payload.route_name.strip(),
        start_point=payload.start_point.strip(),
        end_point=payload.end_point.strip(),
        vehicle_number=veh,
        driver_name=drv,
        driver_phone=drv_ph,
        capacity=cap,
        monthly_fee=payload.monthly_fee,
        status=payload.status,
    )
    session.add(route)
    await session.commit()
    return {
        "id": str(route.id),
        "route_code": route.route_code,
        "monthly_fee": str(route.monthly_fee),
    }


@router.patch("/transport/routes/{route_id}")
async def update_transport_route(
    route_id: uuid.UUID,
    payload: TransportRouteUpdate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    route = (
        await session.execute(
            select(TransportRoute).where(
                TransportRoute.school_id == school_id,
                TransportRoute.id == route_id,
            )
        )
    ).scalar_one_or_none()
    if route is None:
        raise AppError(status_code=404, title="Not Found", detail="Route not found.")

    if payload.route_code is not None:
        route.route_code = payload.route_code.strip().upper()
    if payload.route_name is not None:
        route.route_name = payload.route_name.strip()
    if payload.bus_id is not None:
        route.bus_id = payload.bus_id
    if payload.start_point is not None:
        route.start_point = payload.start_point.strip()
    if payload.end_point is not None:
        route.end_point = payload.end_point.strip()
    if payload.vehicle_number is not None:
        route.vehicle_number = payload.vehicle_number.strip()
    if payload.driver_name is not None:
        route.driver_name = payload.driver_name.strip()
    if payload.driver_phone is not None:
        route.driver_phone = payload.driver_phone.strip()
    if payload.capacity is not None:
        route.capacity = payload.capacity
    if payload.monthly_fee is not None:
        route.monthly_fee = payload.monthly_fee
    if payload.status is not None:
        route.status = payload.status

    await session.commit()
    return {"id": str(route.id), "route_code": route.route_code}


@router.delete("/transport/routes/{route_id}")
async def delete_transport_route(
    route_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    route = (
        await session.execute(
            select(TransportRoute).where(
                TransportRoute.school_id == school_id,
                TransportRoute.id == route_id,
            )
        )
    ).scalar_one_or_none()
    if route is None:
        raise AppError(status_code=404, title="Not Found", detail="Route not found.")
    code = route.route_code
    await session.delete(route)
    await session.commit()
    return {"message": f"Deleted bus route {code}."}


@router.get("/transport/charges")
async def list_transport_stop_charges(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(TransportStopCharge, TransportRoute.route_code, TransportRoute.route_name)
            .join(TransportRoute, TransportRoute.id == TransportStopCharge.route_id)
            .where(TransportStopCharge.school_id == school_id)
            .order_by(TransportRoute.route_code, TransportStopCharge.location_name)
        )
    ).all()
    alloc_counts_raw = (
        await session.execute(
            select(
                StudentTransportAllocation.stop_id,
                func.count(StudentTransportAllocation.id),
            )
            .where(
                StudentTransportAllocation.school_id == school_id,
                StudentTransportAllocation.stop_id.is_not(None),
                StudentTransportAllocation.is_active.is_(True),
            )
            .group_by(StudentTransportAllocation.stop_id)
        )
    ).all()
    alloc_by_stop = {s_id: int(cnt) for s_id, cnt in alloc_counts_raw}

    return [
        {
            "id": str(stop.id),
            "route_id": str(stop.route_id),
            "route_code": r_code,
            "route_name": r_name,
            "location_name": stop.location_name,
            "distance_km": str(stop.distance_km) if stop.distance_km is not None else None,
            "monthly_charge": str(stop.monthly_charge),
            "pickup_time": stop.pickup_time,
            "drop_time": stop.drop_time,
            "allocated_students_count": alloc_by_stop.get(stop.id, 0),
        }
        for stop, r_code, r_name in rows
    ]


@router.post("/transport/charges", status_code=status.HTTP_201_CREATED)
async def create_transport_stop_charge(
    payload: TransportStopChargeCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    route = (
        await session.execute(
            select(TransportRoute).where(
                TransportRoute.school_id == school_id,
                TransportRoute.id == payload.route_id,
            )
        )
    ).scalar_one_or_none()
    if route is None:
        raise AppError(status_code=404, title="Not Found", detail="Bus route not found.")

    stop = TransportStopCharge(
        school_id=school_id,
        route_id=payload.route_id,
        location_name=payload.location_name.strip(),
        distance_km=payload.distance_km,
        monthly_charge=payload.monthly_charge,
        pickup_time=payload.pickup_time.strip(),
        drop_time=payload.drop_time.strip(),
    )
    session.add(stop)
    await session.commit()
    return {
        "id": str(stop.id),
        "route_id": str(stop.route_id),
        "location_name": stop.location_name,
        "monthly_charge": str(stop.monthly_charge),
    }


@router.patch("/transport/charges/{stop_id}")
async def update_transport_stop_charge(
    stop_id: uuid.UUID,
    payload: TransportStopChargeUpdate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    stop = (
        await session.execute(
            select(TransportStopCharge).where(
                TransportStopCharge.school_id == school_id,
                TransportStopCharge.id == stop_id,
            )
        )
    ).scalar_one_or_none()
    if stop is None:
        raise AppError(status_code=404, title="Not Found", detail="Location charge not found.")

    if payload.route_id is not None:
        stop.route_id = payload.route_id
    if payload.location_name is not None:
        stop.location_name = payload.location_name.strip()
    if payload.distance_km is not None:
        stop.distance_km = payload.distance_km
    if payload.monthly_charge is not None:
        stop.monthly_charge = payload.monthly_charge
    if payload.pickup_time is not None:
        stop.pickup_time = payload.pickup_time.strip()
    if payload.drop_time is not None:
        stop.drop_time = payload.drop_time.strip()

    await session.commit()
    return {"id": str(stop.id), "location_name": stop.location_name}


@router.delete("/transport/charges/{stop_id}")
async def delete_transport_stop_charge(
    stop_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    stop = (
        await session.execute(
            select(TransportStopCharge).where(
                TransportStopCharge.school_id == school_id,
                TransportStopCharge.id == stop_id,
            )
        )
    ).scalar_one_or_none()
    if stop is None:
        raise AppError(status_code=404, title="Not Found", detail="Location charge not found.")
    loc = stop.location_name
    await session.delete(stop)
    await session.commit()
    return {"message": f"Deleted location charge '{loc}'."}


@router.get("/transport/schedules")
async def list_transport_schedules(
    record_type: str | None = None,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    stmt = (
        select(
            TransportScheduleItem,
            TransportBus.bus_number,
            TransportBus.registration_no,
            TransportRoute.route_code,
            TransportRoute.route_name,
        )
        .outerjoin(TransportBus, TransportBus.id == TransportScheduleItem.bus_id)
        .outerjoin(TransportRoute, TransportRoute.id == TransportScheduleItem.route_id)
        .where(TransportScheduleItem.school_id == school_id)
        .order_by(TransportScheduleItem.created_at.desc())
    )
    if record_type:
        stmt = stmt.where(TransportScheduleItem.record_type == record_type)
    rows = (await session.execute(stmt)).all()
    return [
        {
            "id": str(item.id),
            "record_type": item.record_type,
            "bus_id": str(item.bus_id) if item.bus_id else None,
            "bus_label": (
                f"{b_num} ({b_reg})" if b_num and b_reg else (b_num or "")
            ),
            "route_id": str(item.route_id) if item.route_id else None,
            "route_label": f"{r_code} — {r_name}" if r_code and r_name else "",
            "shift_label": item.shift_label,
            "departure_time": item.departure_time,
            "arrival_time": item.arrival_time,
            "maintenance_type": item.maintenance_type,
            "scheduled_date": item.scheduled_date.isoformat() if item.scheduled_date else None,
            "cost": str(item.cost),
            "status": item.status,
            "notes": item.notes,
        }
        for item, b_num, b_reg, r_code, r_name in rows
    ]


@router.post("/transport/schedules", status_code=status.HTTP_201_CREATED)
async def create_transport_schedule(
    payload: TransportScheduleCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    item = TransportScheduleItem(
        school_id=school_id,
        record_type=payload.record_type,
        bus_id=payload.bus_id,
        route_id=payload.route_id,
        shift_label=payload.shift_label.strip() or "Morning Pickup",
        departure_time=payload.departure_time.strip(),
        arrival_time=payload.arrival_time.strip(),
        maintenance_type=payload.maintenance_type.strip(),
        scheduled_date=payload.scheduled_date,
        cost=payload.cost,
        status=payload.status.strip() or "active",
        notes=payload.notes.strip(),
    )
    session.add(item)
    await session.commit()
    return {"id": str(item.id), "record_type": item.record_type, "status": item.status}


@router.patch("/transport/schedules/{schedule_id}")
async def update_transport_schedule(
    schedule_id: uuid.UUID,
    payload: TransportScheduleUpdate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    item = (
        await session.execute(
            select(TransportScheduleItem).where(
                TransportScheduleItem.school_id == school_id,
                TransportScheduleItem.id == schedule_id,
            )
        )
    ).scalar_one_or_none()
    if item is None:
        raise AppError(status_code=404, title="Not Found", detail="Schedule record not found.")

    if payload.shift_label is not None:
        item.shift_label = payload.shift_label.strip()
    if payload.departure_time is not None:
        item.departure_time = payload.departure_time.strip()
    if payload.arrival_time is not None:
        item.arrival_time = payload.arrival_time.strip()
    if payload.maintenance_type is not None:
        item.maintenance_type = payload.maintenance_type.strip()
    if payload.scheduled_date is not None:
        item.scheduled_date = payload.scheduled_date
    if payload.cost is not None:
        item.cost = payload.cost
    if payload.status is not None:
        item.status = payload.status.strip()
    if payload.notes is not None:
        item.notes = payload.notes.strip()

    await session.commit()
    return {"id": str(item.id), "status": item.status}


@router.delete("/transport/schedules/{schedule_id}")
async def delete_transport_schedule(
    schedule_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    item = (
        await session.execute(
            select(TransportScheduleItem).where(
                TransportScheduleItem.school_id == school_id,
                TransportScheduleItem.id == schedule_id,
            )
        )
    ).scalar_one_or_none()
    if item is None:
        raise AppError(status_code=404, title="Not Found", detail="Schedule record not found.")
    await session.delete(item)
    await session.commit()
    return {"message": "Deleted schedule / maintenance record."}


async def _resolve_allocation_stop_and_fee(
    session: AsyncSession,
    school_id: uuid.UUID,
    route_id: uuid.UUID,
    stop_id: uuid.UUID | None,
    pickup_stop: str,
    explicit_fee: Decimal | None,
) -> tuple[TransportRoute, uuid.UUID | None, str, Decimal]:
    route = (
        await session.execute(
            select(TransportRoute).where(
                TransportRoute.school_id == school_id,
                TransportRoute.id == route_id,
            )
        )
    ).scalar_one_or_none()
    if route is None:
        raise AppError(status_code=404, title="Not Found", detail="Bus route not found.")

    resolved_stop_label = pickup_stop.strip()
    resolved_fee = explicit_fee if explicit_fee is not None else route.monthly_fee
    resolved_stop_id = stop_id

    if stop_id is not None:
        stop_obj = (
            await session.execute(
                select(TransportStopCharge).where(
                    TransportStopCharge.school_id == school_id,
                    TransportStopCharge.id == stop_id,
                )
            )
        ).scalar_one_or_none()
        if stop_obj is not None:
            if not resolved_stop_label:
                resolved_stop_label = stop_obj.location_name
            if explicit_fee is None:
                resolved_fee = stop_obj.monthly_charge
        else:
            resolved_stop_id = None

    return route, resolved_stop_id, resolved_stop_label, resolved_fee


@router.get("/transport/allocations")
async def list_transport_allocations(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    from app.modules.academics.models import Enrollment, SchoolClass, Section, Student

    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(
                StudentTransportAllocation,
                Student,
                TransportRoute,
                SchoolClass.name,
                Section.name,
                TransportBus.bus_number,
            )
            .join(Student, Student.id == StudentTransportAllocation.student_id)
            .join(TransportRoute, TransportRoute.id == StudentTransportAllocation.route_id)
            .outerjoin(TransportBus, TransportBus.id == TransportRoute.bus_id)
            .outerjoin(
                Enrollment,
                (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
            )
            .outerjoin(Section, Section.id == Enrollment.section_id)
            .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                StudentTransportAllocation.school_id == school_id,
                StudentTransportAllocation.is_active.is_(True),
            )
            .order_by(TransportRoute.route_code, Student.full_name)
        )
    ).all()

    return [
        {
            "id": str(alloc.id),
            "student_id": str(st.id),
            "admission_no": st.admission_no,
            "student_name": st.full_name,
            "father_name": st.father_name or "",
            "phone": st.phone or st.guardian_emergency_phone or "",
            "class_name": cls_name or "",
            "section_name": sec_name or "",
            "section_label": f"{cls_name} - {sec_name}" if cls_name and sec_name else "",
            "route_id": str(rt.id),
            "route_code": rt.route_code,
            "route_name": rt.route_name,
            "bus_number": bus_no or "",
            "vehicle_number": rt.vehicle_number,
            "driver_name": rt.driver_name,
            "stop_id": str(alloc.stop_id) if alloc.stop_id else None,
            "pickup_stop": alloc.pickup_stop,
            "monthly_fee": str(alloc.monthly_fee),
            "is_active": alloc.is_active,
        }
        for alloc, st, rt, cls_name, sec_name, bus_no in rows
    ]


@router.post("/transport/allocations", status_code=status.HTTP_201_CREATED)
async def allocate_transport(
    payload: TransportAllocateCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    _, resolved_stop_id, resolved_stop_label, resolved_fee = (
        await _resolve_allocation_stop_and_fee(
            session,
            school_id,
            payload.route_id,
            payload.stop_id,
            payload.pickup_stop,
            payload.monthly_fee,
        )
    )

    existing = (
        await session.execute(
            select(StudentTransportAllocation).where(
                StudentTransportAllocation.school_id == school_id,
                StudentTransportAllocation.student_id == payload.student_id,
            )
        )
    ).scalar_one_or_none()

    if existing is not None:
        existing.route_id = payload.route_id
        existing.stop_id = resolved_stop_id
        existing.pickup_stop = resolved_stop_label
        existing.monthly_fee = resolved_fee
        existing.is_active = True
        alloc = existing
    else:
        alloc = StudentTransportAllocation(
            school_id=school_id,
            route_id=payload.route_id,
            student_id=payload.student_id,
            stop_id=resolved_stop_id,
            pickup_stop=resolved_stop_label,
            monthly_fee=resolved_fee,
            is_active=True,
        )
        session.add(alloc)

    await session.commit()
    return {
        "id": str(alloc.id),
        "route_id": str(alloc.route_id),
        "student_id": str(alloc.student_id),
        "pickup_stop": alloc.pickup_stop,
        "monthly_fee": str(alloc.monthly_fee),
    }


@router.post("/transport/allocations/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_allocate_transport(
    payload: TransportBulkAllocateCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    route, resolved_stop_id, resolved_stop_label, resolved_fee = (
        await _resolve_allocation_stop_and_fee(
            session,
            school_id,
            payload.route_id,
            payload.stop_id,
            payload.pickup_stop,
            payload.monthly_fee,
        )
    )

    unique_sids = list(dict.fromkeys(payload.student_ids))
    existing_rows = (
        (
            await session.execute(
                select(StudentTransportAllocation).where(
                    StudentTransportAllocation.school_id == school_id,
                    StudentTransportAllocation.student_id.in_(unique_sids),
                )
            )
        )
        .scalars()
        .all()
    )
    by_student = {row.student_id: row for row in existing_rows}

    created_cnt = 0
    updated_cnt = 0
    for sid in unique_sids:
        cur = by_student.get(sid)
        if cur is not None:
            cur.route_id = route.id
            cur.stop_id = resolved_stop_id
            cur.pickup_stop = resolved_stop_label
            cur.monthly_fee = resolved_fee
            cur.is_active = True
            updated_cnt += 1
        else:
            session.add(
                StudentTransportAllocation(
                    school_id=school_id,
                    route_id=route.id,
                    student_id=sid,
                    stop_id=resolved_stop_id,
                    pickup_stop=resolved_stop_label,
                    monthly_fee=resolved_fee,
                    is_active=True,
                )
            )
            created_cnt += 1

    await session.commit()
    return {
        "allocated_count": created_cnt + updated_cnt,
        "created_count": created_cnt,
        "updated_count": updated_cnt,
        "route_code": route.route_code,
        "monthly_fee": str(resolved_fee),
    }


@router.delete("/transport/allocations/{allocation_id}")
async def remove_transport_allocation(
    allocation_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("transport.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    alloc = (
        await session.execute(
            select(StudentTransportAllocation).where(
                StudentTransportAllocation.school_id == school_id,
                StudentTransportAllocation.id == allocation_id,
            )
        )
    ).scalar_one_or_none()
    if alloc is None:
        raise AppError(status_code=404, title="Not Found", detail="Bus allocation not found.")
    await session.delete(alloc)
    await session.commit()
    return {"message": "Student unallocated from bus route."}


@router.post("/inventory/items", status_code=status.HTTP_201_CREATED)
async def create_inventory_item(
    payload: InventoryItemCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("inventory.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    item = InventoryItem(
        school_id=school_id,
        sku=payload.sku,
        name=payload.name,
        category=payload.category,
        quantity_on_hand=payload.quantity_on_hand,
        unit_cost=payload.unit_cost,
    )
    session.add(item)
    await session.commit()
    return {"id": str(item.id), "sku": item.sku, "quantity_on_hand": item.quantity_on_hand}


@router.get("/inventory/items")
async def list_inventory_items(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("inventory.manage")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(InventoryItem)
                .where(InventoryItem.school_id == school_id)
                .order_by(InventoryItem.name)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(i.id),
            "sku": i.sku,
            "name": i.name,
            "quantity_on_hand": i.quantity_on_hand,
            "unit_cost": str(i.unit_cost),
        }
        for i in rows
    ]


@router.get("/transport/routes")
async def list_transport_routes(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(TransportRoute, TransportBus.bus_number)
            .outerjoin(TransportBus, TransportBus.id == TransportRoute.bus_id)
            .where(TransportRoute.school_id == school_id)
            .order_by(TransportRoute.route_code)
        )
    ).all()
    stops_cnt_raw = (
        await session.execute(
            select(TransportStopCharge.route_id, func.count(TransportStopCharge.id))
            .where(TransportStopCharge.school_id == school_id)
            .group_by(TransportStopCharge.route_id)
        )
    ).all()
    stops_by_route = {r_id: int(cnt) for r_id, cnt in stops_cnt_raw}

    alloc_cnt_raw = (
        await session.execute(
            select(
                StudentTransportAllocation.route_id,
                func.count(StudentTransportAllocation.id),
            )
            .where(
                StudentTransportAllocation.school_id == school_id,
                StudentTransportAllocation.is_active.is_(True),
            )
            .group_by(StudentTransportAllocation.route_id)
        )
    ).all()
    alloc_by_route = {r_id: int(cnt) for r_id, cnt in alloc_cnt_raw}

    return [
        {
            "id": str(r.id),
            "bus_id": str(r.bus_id) if r.bus_id else None,
            "bus_number": b_num or "",
            "route_code": r.route_code,
            "route_name": r.route_name,
            "start_point": r.start_point,
            "end_point": r.end_point,
            "vehicle_number": r.vehicle_number,
            "driver_name": r.driver_name,
            "driver_phone": r.driver_phone,
            "capacity": r.capacity,
            "monthly_fee": str(r.monthly_fee),
            "status": r.status,
            "stops_count": stops_by_route.get(r.id, 0),
            "allocated_students_count": alloc_by_route.get(r.id, 0),
        }
        for r, b_num in rows
    ]


class HiringCreate(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    department: str = Field(default="Academics", max_length=80)
    designation_name: str = Field(default="Teacher", max_length=80)
    positions_count: int = Field(default=1, ge=1)
    notes: str = ""


@router.get("/hiring")
async def list_hiring_postings(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(HiringPosting)
                .where(HiringPosting.school_id == school_id)
                .order_by(HiringPosting.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "title": r.title,
            "department": r.department,
            "designation_name": r.designation_name,
            "positions_count": r.positions_count,
            "status": r.status,
            "notes": r.notes,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.post("/hiring", status_code=status.HTTP_201_CREATED)
async def create_hiring_posting(
    payload: HiringCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = HiringPosting(
        school_id=school_id,
        title=payload.title.strip(),
        department=payload.department.strip(),
        designation_name=payload.designation_name.strip(),
        positions_count=payload.positions_count,
        notes=payload.notes.strip(),
    )
    session.add(row)
    await session.flush()
    return {
        "id": str(row.id),
        "title": row.title,
        "department": row.department,
        "designation_name": row.designation_name,
        "positions_count": row.positions_count,
        "status": row.status,
        "notes": row.notes,
    }


@router.patch("/hiring/{posting_id}")
async def update_hiring_status(
    posting_id: uuid.UUID,
    status_val: str,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(HiringPosting).where(
                HiringPosting.school_id == school_id, HiringPosting.id == posting_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(status_code=404, title="Not Found", detail="Posting not found.")
    row.status = status_val
    await session.flush()
    return {"id": str(row.id), "status": row.status}


class GalleryCreate(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    category: str = Field(default="Campus", max_length=64)
    event_date: date
    image_url: str = Field(default="", max_length=500)
    description: str = ""


@router.get("/gallery")
async def list_gallery_items(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(GalleryItem)
                .where(GalleryItem.school_id == school_id)
                .order_by(GalleryItem.event_date.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "title": r.title,
            "category": r.category,
            "event_date": r.event_date.isoformat(),
            "image_url": r.image_url,
            "description": r.description,
        }
        for r in rows
    ]


@router.post("/gallery", status_code=status.HTTP_201_CREATED)
async def create_gallery_item(
    payload: GalleryCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = GalleryItem(
        school_id=school_id,
        title=payload.title.strip(),
        category=payload.category.strip(),
        event_date=payload.event_date,
        image_url=payload.image_url.strip(),
        description=payload.description.strip(),
    )
    session.add(row)
    await session.flush()
    return {
        "id": str(row.id),
        "title": row.title,
        "category": row.category,
        "event_date": row.event_date.isoformat(),
        "image_url": row.image_url,
        "description": row.description,
    }


@router.delete("/gallery/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_gallery_item(
    item_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> None:
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(GalleryItem).where(GalleryItem.school_id == school_id, GalleryItem.id == item_id)
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(status_code=404, title="Not Found", detail="Gallery item not found.")
    await session.delete(row)
    await session.flush()


class GatepassCreate(BaseModel):
    student_id: uuid.UUID
    issued_to_name: str = Field(min_length=2, max_length=160)
    relation: str = Field(default="Parent", max_length=64)
    reason: str = Field(min_length=2, max_length=255)


@router.get("/gatepasses")
async def list_gatepasses(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    from app.modules.academics.models import Student

    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(StudentGatepass, Student.full_name, Student.admission_no)
            .join(Student, Student.id == StudentGatepass.student_id)
            .where(StudentGatepass.school_id == school_id)
            .order_by(StudentGatepass.created_at.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "id": str(g.id),
            "student_id": str(g.student_id),
            "student_name": s_name,
            "admission_no": adm,
            "issued_to_name": g.issued_to_name,
            "relation": g.relation,
            "reason": g.reason,
            "out_time": g.out_time.isoformat(),
            "status": g.status,
            "approval_status": g.approval_status,
        }
        for g, s_name, adm in rows
    ]


@router.post("/gatepasses", status_code=status.HTTP_201_CREATED)
async def create_gatepass(
    payload: GatepassCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from datetime import UTC, datetime

    from app.modules.academics.models import Student
    from app.modules.academics.scopes import assert_can_access_student
    from app.modules.approvals.service import create_approval_request, is_admin_approver

    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_student(session, principal, access, payload.student_id)
    is_admin = is_admin_approver(principal.user)
    approval_status = "approved" if is_admin else "pending"
    gp = StudentGatepass(
        school_id=school_id,
        student_id=payload.student_id,
        issued_to_name=payload.issued_to_name.strip(),
        relation=payload.relation.strip(),
        reason=payload.reason.strip(),
        out_time=datetime.now(UTC),
        status="issued" if is_admin else "pending_approval",
        approval_status=approval_status,
        issued_by=principal.user.id,
    )
    session.add(gp)
    await session.flush()
    if not is_admin:
        st_name = (
            await session.execute(select(Student.full_name).where(Student.id == payload.student_id))
        ).scalar_one_or_none() or "Student"
        await create_approval_request(
            session,
            school_id=school_id,
            request_type="gatepass_issue",
            target_table="student_gatepasses",
            target_id=gp.id,
            title=f"Gatepass: {st_name}",
            summary=f"Issued to {gp.issued_to_name} ({gp.relation}) — {gp.reason}",
            payload_json={"student_id": str(payload.student_id)},
            actor=principal.user,
        )
    return {
        "id": str(gp.id),
        "status": gp.status,
        "approval_status": gp.approval_status,
        "out_time": gp.out_time.isoformat(),
    }


class CertificateCreate(BaseModel):
    student_id: uuid.UUID
    certificate_type: str = Field(pattern="^(bonafide|tc|character|merit)$")
    certificate_no: str = Field(min_length=2, max_length=64)
    issue_date: date
    remarks: str = ""


@router.get("/certificates")
async def list_certificates(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    from app.modules.academics.models import Student

    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(StudentCertificate, Student.full_name, Student.admission_no)
            .join(Student, Student.id == StudentCertificate.student_id)
            .where(StudentCertificate.school_id == school_id)
            .order_by(StudentCertificate.issue_date.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "id": str(c.id),
            "student_id": str(c.student_id),
            "student_name": s_name,
            "admission_no": adm,
            "certificate_type": c.certificate_type,
            "certificate_no": c.certificate_no,
            "issue_date": c.issue_date.isoformat(),
            "remarks": c.remarks,
            "approval_status": c.approval_status,
        }
        for c, s_name, adm in rows
    ]


@router.post("/certificates", status_code=status.HTTP_201_CREATED)
async def create_certificate(
    payload: CertificateCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.models import Student
    from app.modules.academics.scopes import assert_can_access_student
    from app.modules.approvals.service import create_approval_request, is_admin_approver

    principal, access = auth
    school_id = _require_school(principal)
    if principal.user.primary_role in {"student", "parent"}:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Students and parents cannot issue certificates.",
        )
    await assert_can_access_student(session, principal, access, payload.student_id)
    is_admin = is_admin_approver(principal.user)
    approval_status = "approved" if is_admin else "pending"
    cert = StudentCertificate(
        school_id=school_id,
        student_id=payload.student_id,
        certificate_type=payload.certificate_type,
        certificate_no=payload.certificate_no.strip().upper(),
        issue_date=payload.issue_date,
        remarks=payload.remarks.strip(),
        approval_status=approval_status,
        issued_by=principal.user.id,
    )
    session.add(cert)
    await session.flush()
    if not is_admin:
        st_name = (
            await session.execute(select(Student.full_name).where(Student.id == payload.student_id))
        ).scalar_one_or_none() or "Student"
        await create_approval_request(
            session,
            school_id=school_id,
            request_type="certificate_issue",
            target_table="student_certificates",
            target_id=cert.id,
            title=f"{cert.certificate_type.upper()} ({cert.certificate_no}) — {st_name}",
            summary=f"Issue Date: {cert.issue_date.isoformat()} | {cert.remarks}".strip(" |"),
            payload_json={"student_id": str(payload.student_id)},
            actor=principal.user,
        )
    return {
        "id": str(cert.id),
        "certificate_no": cert.certificate_no,
        "approval_status": cert.approval_status,
    }


class EventCreate(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    category: str = Field(default="General", max_length=64)
    event_date: date
    description: str = ""


@router.get("/events")
async def list_events(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(SchoolEvent)
                .where(SchoolEvent.school_id == school_id)
                .order_by(SchoolEvent.event_date.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(e.id),
            "title": e.title,
            "category": e.category,
            "event_date": e.event_date.isoformat(),
            "description": e.description,
        }
        for e in rows
    ]


@router.post("/events", status_code=status.HTTP_201_CREATED)
async def create_event(
    payload: EventCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    ev = SchoolEvent(
        school_id=school_id,
        title=payload.title.strip(),
        category=payload.category.strip(),
        event_date=payload.event_date,
        description=payload.description.strip(),
        created_by=principal.user.id,
    )
    session.add(ev)
    await session.flush()
    return {"id": str(ev.id), "title": ev.title, "event_date": ev.event_date.isoformat()}


class ThoughtCreate(BaseModel):
    thought_date: date
    quote_text: str = Field(min_length=3)
    author_name: str = ""


@router.get("/thoughts")
async def list_thoughts(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(DailyThought)
                .where(DailyThought.school_id == school_id)
                .order_by(DailyThought.thought_date.desc())
                .limit(20)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(t.id),
            "thought_date": t.thought_date.isoformat(),
            "quote_text": t.quote_text,
            "author_name": t.author_name,
        }
        for t in rows
    ]


@router.post("/thoughts", status_code=status.HTTP_201_CREATED)
async def create_thought(
    payload: ThoughtCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = DailyThought(
        school_id=school_id,
        thought_date=payload.thought_date,
        quote_text=payload.quote_text.strip(),
        author_name=payload.author_name.strip(),
        created_by=principal.user.id,
    )
    session.add(row)
    await session.flush()
    return {"id": str(row.id), "quote_text": row.quote_text}


class AchievementCreate(BaseModel):
    scope: str = Field(default="student", pattern="^(student|school)$")
    student_id: uuid.UUID | None = None
    title: str = Field(min_length=2, max_length=160)
    category: str = Field(default="Academic", max_length=64)
    achieved_date: date
    description: str = ""


@router.get("/achievements")
async def list_achievements(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(SchoolAchievement)
                .where(SchoolAchievement.school_id == school_id)
                .order_by(SchoolAchievement.achieved_date.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(a.id),
            "scope": a.scope,
            "student_id": str(a.student_id) if a.student_id else None,
            "title": a.title,
            "category": a.category,
            "achieved_date": a.achieved_date.isoformat(),
            "description": a.description,
        }
        for a in rows
    ]


@router.post("/achievements", status_code=status.HTTP_201_CREATED)
async def create_achievement(
    payload: AchievementCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = SchoolAchievement(
        school_id=school_id,
        scope=payload.scope,
        student_id=payload.student_id,
        title=payload.title.strip(),
        category=payload.category.strip(),
        achieved_date=payload.achieved_date,
        description=payload.description.strip(),
        created_by=principal.user.id,
    )
    session.add(row)
    await session.flush()
    return {"id": str(row.id), "title": row.title}


class OldPaperCreate(BaseModel):
    class_id: uuid.UUID | None = None
    subject_id: uuid.UUID | None = None
    exam_year: int = Field(ge=2000, le=2100)
    title: str = Field(min_length=2, max_length=160)
    resource_url: str = Field(default="", max_length=500)
    notes: str = ""


@router.get("/old-papers")
async def list_old_papers(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(OldQuestionPaper)
                .where(OldQuestionPaper.school_id == school_id)
                .order_by(OldQuestionPaper.exam_year.desc(), OldQuestionPaper.title)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(p.id),
            "class_id": str(p.class_id) if p.class_id else None,
            "subject_id": str(p.subject_id) if p.subject_id else None,
            "exam_year": p.exam_year,
            "title": p.title,
            "resource_url": p.resource_url,
            "notes": p.notes,
        }
        for p in rows
    ]


@router.post("/old-papers", status_code=status.HTTP_201_CREATED)
async def create_old_paper(
    payload: OldPaperCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.create")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = OldQuestionPaper(
        school_id=school_id,
        class_id=payload.class_id,
        subject_id=payload.subject_id,
        exam_year=payload.exam_year,
        title=payload.title.strip(),
        resource_url=payload.resource_url.strip(),
        notes=payload.notes.strip(),
        created_by=principal.user.id,
    )
    session.add(row)
    await session.flush()
    return {"id": str(row.id), "title": row.title, "exam_year": row.exam_year}
