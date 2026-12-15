"""Import extracted legacy transportation data (2026-27) into ScholaOS PostgreSQL."""

from __future__ import annotations

import asyncio
import json
import sys
import uuid
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.modules.auth.models  # noqa: F401
import app.modules.tenancy.models  # noqa: F401
from app.core.database import set_tenant_context
from app.modules.academics.models import Student
from app.modules.operations.models import (
    StudentTransportAllocation,
    TransportBus,
    TransportRoute,
    TransportStopCharge,
)
from app.modules.tenancy.models import School

DEFAULT_DB_URL = "postgresql+asyncpg://erp_owner:erp_owner_dev_pass@127.0.0.1:5432/erp_prod"
DEFAULT_JSON = (
    "/storage/emulated/10/Documents/Projects/.gemini/antigravity/brain/"
    "0ba6fd5c-dd6f-4033-a132-f6220713679b/scratch/cis_transport_2026_27.json"
)

ROUTE_ALIASES = {
    "NIRWAN DHANI": "NIRWAAN DHANI",
}


def _q2(val: object) -> Decimal:
    return Decimal(str(val or 0)).quantize(Decimal("0.01"))


def _norm_route_key(name: str | None) -> str:
    key = " ".join((name or "").strip().upper().split())
    return ROUTE_ALIASES.get(key, key)


def _extract_monthly_charge(charge_entry: dict) -> Decimal:
    for mf in charge_entry.get("monthlyFees") or []:
        amt = _q2(mf.get("amount"))
        if amt > 0:
            return amt
    return Decimal("0.00")


async def run_import(json_path: str, db_url: str) -> None:
    data = json.loads(Path(json_path).read_text())
    engine = create_async_engine(db_url)
    Session = async_sessionmaker(engine, expire_on_commit=False)

    created_buses = 0
    created_routes = 0
    created_stops = 0
    created_allocs = 0
    skipped_allocs = 0
    unmatched_students: list[str] = []

    try:
        async with Session() as session:
            await set_tenant_context(session, school_id=None, is_platform_admin=True)
            school = (await session.execute(select(School).limit(1))).scalar_one()
            school_id = school.id

            # 1. Buses
            existing_buses = {
                b.bus_number.strip().upper(): b
                for b in (
                    await session.execute(
                        select(TransportBus).where(TransportBus.school_id == school_id)
                    )
                ).scalars()
            }
            for b in data.get("buses") or []:
                bus_no = str(b.get("busNumber") or "").strip()[:32]
                if not bus_no or bus_no.upper() in existing_buses:
                    continue
                bus = TransportBus(
                    id=uuid.uuid4(),
                    school_id=school_id,
                    bus_number=bus_no,
                    registration_no="",
                    driver_name=str(b.get("driver") or "").strip()[:120],
                    driver_phone=str(b.get("driverMobNumber") or "").strip()[:32],
                    conductor_name=str(b.get("conductor") or "").strip()[:120],
                    conductor_phone=str(b.get("conductorMobNumber") or "").strip()[:32],
                    capacity=max(0, int(b.get("studentCapacity") or 40)),
                    status="active",
                )
                session.add(bus)
                existing_buses[bus_no.upper()] = bus
                created_buses += 1

            await session.flush()

            # 2. Charges lookup by normalized route name
            charges_by_route: dict[str, list[tuple[str, Decimal]]] = {}
            for c in data.get("charges") or []:
                rkey = _norm_route_key(c.get("routeName"))
                if not rkey:
                    continue
                items: list[tuple[str, Decimal]] = []
                for ch in c.get("charges") or []:
                    loc = str(ch.get("location") or "").strip()
                    if loc:
                        items.append((loc, _extract_monthly_charge(ch)))
                charges_by_route[rkey] = items

            # 3. Routes (legacy routes + any extra routes referenced on students)
            existing_routes_by_name = {
                _norm_route_key(r.route_name): r
                for r in (
                    await session.execute(
                        select(TransportRoute).where(TransportRoute.school_id == school_id)
                    )
                ).scalars()
            }
            used_codes = {r.route_code for r in existing_routes_by_name.values()}

            route_defs: list[tuple[str, list[str]]] = []
            seen_rkeys: set[str] = set()
            for r in data.get("routes") or []:
                rname = str(r.get("routeName") or "").strip()
                rkey = _norm_route_key(rname)
                if not rkey or rkey in seen_rkeys:
                    continue
                seen_rkeys.add(rkey)
                locs = [
                    str(loc.get("location") or "").strip()
                    for loc in (r.get("locations") or [])
                    if str(loc.get("location") or "").strip()
                ]
                route_defs.append((rname, locs))

            for s in data.get("students") or []:
                rname = str(s.get("routeName") or "").strip()
                rkey = _norm_route_key(rname)
                if rkey and rkey not in seen_rkeys:
                    seen_rkeys.add(rkey)
                    loc = str(s.get("location") or rname).strip()
                    route_defs.append((rname.upper(), [loc] if loc else []))

            next_idx = 1
            for rname, locs in route_defs:
                rkey = _norm_route_key(rname)
                if rkey in existing_routes_by_name:
                    continue
                while f"RT-{next_idx:02d}" in used_codes:
                    next_idx += 1
                code = f"RT-{next_idx:02d}"
                used_codes.add(code)
                charge_list = charges_by_route.get(rkey, [])
                default_fee = charge_list[0][1] if charge_list else Decimal("0.00")
                route = TransportRoute(
                    id=uuid.uuid4(),
                    school_id=school_id,
                    route_code=code,
                    route_name=rname[:160],
                    start_point=rname[:120],
                    end_point="School Campus",
                    vehicle_number="",
                    driver_name="",
                    driver_phone="",
                    capacity=40,
                    monthly_fee=default_fee,
                    status="active",
                )
                session.add(route)
                existing_routes_by_name[rkey] = route
                created_routes += 1

            await session.flush()

            # 4. Stop charges
            existing_stops: dict[tuple[uuid.UUID, str], TransportStopCharge] = {
                (st.route_id, st.location_name.strip().upper()): st
                for st in (
                    await session.execute(
                        select(TransportStopCharge).where(
                            TransportStopCharge.school_id == school_id
                        )
                    )
                ).scalars()
            }

            for rname, locs in route_defs:
                rkey = _norm_route_key(rname)
                route = existing_routes_by_name[rkey]
                stop_fees: dict[str, tuple[str, Decimal]] = {}
                for loc in locs:
                    stop_fees[loc.strip().upper()] = (loc.strip(), route.monthly_fee)
                for loc, fee in charges_by_route.get(rkey, []):
                    stop_fees[loc.strip().upper()] = (loc.strip(), fee)
                if not stop_fees:
                    stop_fees[route.route_name.strip().upper()] = (
                        route.route_name.strip(),
                        route.monthly_fee,
                    )

                for skey, (loc_name, fee) in stop_fees.items():
                    if (route.id, skey) in existing_stops:
                        continue
                    stop = TransportStopCharge(
                        id=uuid.uuid4(),
                        school_id=school_id,
                        route_id=route.id,
                        location_name=loc_name[:160],
                        monthly_charge=fee,
                    )
                    session.add(stop)
                    existing_stops[(route.id, skey)] = stop
                    created_stops += 1

            await session.flush()

            # 5. Student transport allocations
            student_by_adm = {
                (st.admission_no or "").strip().upper(): st
                for st in (
                    await session.execute(select(Student).where(Student.school_id == school_id))
                ).scalars()
                if (st.admission_no or "").strip()
            }
            existing_alloc_student_ids = set(
                (
                    await session.execute(
                        select(StudentTransportAllocation.student_id).where(
                            StudentTransportAllocation.school_id == school_id
                        )
                    )
                ).scalars()
            )

            for s in data.get("students") or []:
                rname = str(s.get("routeName") or "").strip()
                mode = str(s.get("transportationMode") or "").strip()
                if not rname and (not mode or mode.lower() == "self"):
                    continue

                adm = str(s.get("admission_id") or "").strip().upper()
                student = student_by_adm.get(adm)
                if not student:
                    unmatched_students.append(adm)
                    continue
                if student.id in existing_alloc_student_ids:
                    skipped_allocs += 1
                    continue

                rkey = _norm_route_key(rname)
                route = existing_routes_by_name.get(rkey)
                if not route:
                    continue

                pickup = str(s.get("location") or rname).strip()
                stop = existing_stops.get((route.id, pickup.upper()))
                stu_charge = _q2(s.get("routeCharges"))
                monthly_fee = (
                    stu_charge
                    if stu_charge > 0
                    else (stop.monthly_charge if stop else route.monthly_fee)
                )

                alloc = StudentTransportAllocation(
                    id=uuid.uuid4(),
                    school_id=school_id,
                    route_id=route.id,
                    student_id=student.id,
                    stop_id=stop.id if stop else None,
                    pickup_stop=pickup[:120],
                    monthly_fee=monthly_fee,
                    is_active=True,
                )
                session.add(alloc)
                existing_alloc_student_ids.add(student.id)
                created_allocs += 1

            await session.commit()

        print(
            f"Import complete: buses={created_buses}, routes={created_routes}, "
            f"stops={created_stops}, allocations={created_allocs}, "
            f"skipped_allocs={skipped_allocs}, unmatched_students={len(unmatched_students)}"
        )
        if unmatched_students:
            print("Unmatched admission_ids:", unmatched_students[:20])
    finally:
        await engine.dispose()


if __name__ == "__main__":
    json_arg = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_JSON
    db_arg = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_DB_URL
    asyncio.run(run_import(json_arg, db_arg))
