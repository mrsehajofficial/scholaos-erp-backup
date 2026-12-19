from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.modules.academics.models import Staff
from app.modules.attendance.models import StaffAttendanceRecord


async def _login(
    client: AsyncClient, email: str, password: str, school_slug: str | None = None
) -> str:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": school_slug},
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["access_token"])


def _hdrs(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_phase6_decimal_finance_ledger_refund_payroll_and_operations(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_tok = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")

    for slug, name, code, email in [
        ("fin-alpha", "Finance Alpha", "FA01", "admin@finalpha.edu"),
        ("fin-beta", "Finance Beta", "FB01", "admin@finbeta.edu"),
    ]:
        r = await client.post(
            "/api/v1/platform/schools",
            headers=_hdrs(sa_tok),
            json={
                "name": name,
                "slug": slug,
                "code": code,
                "initial_admin": {
                    "full_name": f"{name} Admin",
                    "email": email,
                    "password": "Pass!12345",
                },
            },
        )
        assert r.status_code == 201, r.text

    a_admin = await _login(client, "admin@finalpha.edu", "Pass!12345", "fin-alpha")
    b_admin = await _login(client, "admin@finbeta.edu", "Pass!12345", "fin-beta")

    # Create Accountant & Student in School Alpha
    acc_u = await client.post(
        "/api/v1/users",
        headers=_hdrs(a_admin),
        json={
            "full_name": "Alpha Accountant",
            "email": "acc@finalpha.edu",
            "password": "Pass!12345",
            "role_slug": "accountant",
        },
    )
    assert acc_u.status_code == 201
    acc_tok = await _login(client, "acc@finalpha.edu", "Pass!12345", "fin-alpha")

    st_u = await client.post(
        "/api/v1/users",
        headers=_hdrs(a_admin),
        json={
            "full_name": "Alpha Student",
            "email": "st@finalpha.edu",
            "password": "Pass!12345",
            "role_slug": "student",
        },
    )
    assert st_u.status_code == 201

    sess = (
        await client.post(
            "/api/v1/academics/sessions",
            headers=_hdrs(a_admin),
            json={
                "name": "2026-27",
                "start_date": "2026-04-01",
                "end_date": "2027-03-31",
                "is_active": True,
            },
        )
    ).json()

    st_prof = (
        await client.post(
            "/api/v1/academics/students",
            headers=_hdrs(a_admin),
            json={
                "user_id": st_u.json()["id"],
                "admission_no": "FA-ST-01",
                "full_name": "Alpha Student",
                "admission_date": "2026-04-01",
            },
        )
    ).json()

    # Staff with base_salary 2000.00 + 1 absent day in 2026-05
    staff_rec = (
        await client.post(
            "/api/v1/academics/staff",
            headers=_hdrs(a_admin),
            json={
                "employee_code": "EMP-100",
                "full_name": "Payroll Staff",
                "joining_date": "2026-04-01",
                "is_teacher": False,
            },
        )
    ).json()
    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        st_row = await db.get(Staff, staff_rec["id"])
        assert st_row is not None
        st_row.base_salary = 2000
        db.add(
            StaffAttendanceRecord(
                school_id=st_row.school_id,
                staff_id=st_row.id,
                attendance_date=date(2026, 5, 12),
                status="absent",
            )
        )
        await db.commit()

    # 1. Fee Head & Decimal Invoice (333.33 + 666.67 = 1000.00)
    head = (
        await client.post(
            "/api/v1/finance/fee-heads",
            headers=_hdrs(acc_tok),
            json={"name": "Tuition Fee", "code": "TUI", "is_recurring": True},
        )
    ).json()
    inv = (
        await client.post(
            "/api/v1/finance/invoices",
            headers=_hdrs(acc_tok),
            json={
                "student_id": st_prof["id"],
                "academic_session_id": sess["id"],
                "due_date": "2026-05-15",
                "lines": [
                    {"fee_head_id": head["id"], "description": "Part A", "amount": "333.33"},
                    {"fee_head_id": head["id"], "description": "Part B", "amount": "666.67"},
                ],
            },
        )
    ).json()
    assert inv["subtotal"] == "1000.00"
    assert inv["balance"] == "1000.00"

    # 2a. An accountant's concession request goes to the Admin for approval (not applied yet)
    pending = (
        await client.post(
            f"/api/v1/finance/invoices/{inv['id']}/concessions",
            headers=_hdrs(acc_tok),
            json={"invoice_id": inv["id"], "amount": "100.00", "reason": "Merit scholarship"},
        )
    ).json()
    assert pending["status"] == "pending_approval"

    # 2b. Admin applies a concession directly: 100.00 => net 900.00
    conc = (
        await client.post(
            f"/api/v1/finance/invoices/{inv['id']}/concessions",
            headers=_hdrs(a_admin),
            json={"invoice_id": inv["id"], "amount": "100.00", "reason": "Merit scholarship"},
        )
    ).json()
    assert conc["net_amount"] == "900.00"

    # 3. Idempotent Payment 450.00 (replay returns same receipt without double-charging)
    p1 = await client.post(
        "/api/v1/finance/payments",
        headers=_hdrs(acc_tok),
        json={
            "invoice_id": inv["id"],
            "amount": "450.00",
            "payment_method": "upi",
            "idempotency_key": "idem-key-001",
        },
    )
    assert p1.status_code == 201
    assert p1.json()["remaining_balance"] == "450.00"

    p2 = await client.post(
        "/api/v1/finance/payments",
        headers=_hdrs(acc_tok),
        json={
            "invoice_id": inv["id"],
            "amount": "450.00",
            "payment_method": "upi",
            "idempotency_key": "idem-key-001",
        },
    )
    assert p2.status_code == 201
    assert p2.json()["idempotent_replay"] is True
    assert p2.json()["receipt_number"] == p1.json()["receipt_number"]

    # Overpayment rejected
    p_over = await client.post(
        "/api/v1/finance/payments",
        headers=_hdrs(acc_tok),
        json={
            "invoice_id": inv["id"],
            "amount": "500.00",
            "idempotency_key": "idem-over",
        },
    )
    assert p_over.status_code == 400

    # 4. Refund requested by Accountant, denied approval for Accountant, approved by School Admin
    ref = (
        await client.post(
            "/api/v1/finance/refunds",
            headers=_hdrs(acc_tok),
            json={"payment_id": p1.json()["id"], "amount": "50.00", "reason": "Adjustment"},
        )
    ).json()
    ref_deny = await client.post(
        f"/api/v1/finance/refunds/{ref['id']}/approve",
        headers=_hdrs(acc_tok),
    )
    assert ref_deny.status_code == 403

    ref_ok = await client.post(
        f"/api/v1/finance/refunds/{ref['id']}/approve",
        headers=_hdrs(a_admin),
    )
    assert ref_ok.status_code == 200
    assert ref_ok.json()["status"] == "processed"

    # 5. Double-entry Ledger Reconciliation (student must be rejected with 403)
    st_tok = await _login(client, "st@finalpha.edu", "Pass!12345", "fin-alpha")
    recon_deny = await client.get("/api/v1/finance/reconciliation", headers=_hdrs(st_tok))
    assert recon_deny.status_code == 403

    recon = (await client.get("/api/v1/finance/reconciliation", headers=_hdrs(acc_tok))).json()
    assert recon["ledger_balanced"] is True
    assert recon["total_debits"] == recon["total_credits"]
    assert recon["total_collected"] == "400.00"
    assert recon["total_outstanding"] == "500.00"

    # 6. Payroll run (2000.00 - 1/20 = 1900.00)
    pay_res = await client.post(
        "/api/v1/finance/payroll/generate",
        headers=_hdrs(acc_tok),
        json={"month_year": "2026-05", "working_days": 20},
    )
    assert pay_res.status_code == 201
    assert pay_res.json()[0]["deductions"] == "100.00"
    assert pay_res.json()[0]["net_pay"] == "1900.00"

    # 7. Operations: Library, Transport, Inventory
    bk = (
        await client.post(
            "/api/v1/operations/library/books",
            headers=_hdrs(a_admin),
            json={
                "isbn": "978-0-1",
                "title": "Linear Algebra",
                "author": "Strang",
                "total_copies": 2,
            },
        )
    ).json()
    iss = (
        await client.post(
            "/api/v1/operations/library/issues",
            headers=_hdrs(a_admin),
            json={"book_id": bk["id"], "student_id": st_prof["id"], "due_date": "2026-06-01"},
        )
    ).json()
    assert iss["available_copies"] == 1

    rt = (
        await client.post(
            "/api/v1/operations/transport/routes",
            headers=_hdrs(a_admin),
            json={"route_code": "R-01", "route_name": "North Loop", "monthly_fee": "75.00"},
        )
    ).json()
    alloc = await client.post(
        "/api/v1/operations/transport/allocations",
        headers=_hdrs(a_admin),
        json={"route_id": rt["id"], "student_id": st_prof["id"], "pickup_stop": "Oak St"},
    )
    assert alloc.status_code == 201

    inv_item = await client.post(
        "/api/v1/operations/inventory/items",
        headers=_hdrs(acc_tok),
        json={"sku": "CHALK-10", "name": "Whiteboard Markers", "quantity_on_hand": 50},
    )
    assert inv_item.status_code == 201

    # 8. Cross-tenant isolation: School Beta admin cannot access Alpha student's invoices
    cross = await client.get(
        f"/api/v1/finance/students/{st_prof['id']}/invoices",
        headers=_hdrs(b_admin),
    )
    assert cross.status_code in (403, 404)

    # 9. Class Fee Structure CRUD (Class, Student Type, Medium, Total Fees, Edit & Delete)
    cls_10 = (
        await client.post(
            "/api/v1/academics/classes",
            headers=_hdrs(a_admin),
            json={"name": "10th", "numeric_order": 10},
        )
    ).json()

    fs_new = await client.post(
        "/api/v1/finance/fee-structures",
        headers=_hdrs(a_admin),
        json={
            "class_id": cls_10["id"],
            "student_type": "New Student",
            "medium": "English",
            "amount": "34000",
            "legacy_structure_id": "6aa3e3e918880c2d2187c561",
        },
    )
    assert fs_new.status_code == 201, fs_new.text
    assert fs_new.json()["class_name"] == "10th"
    assert fs_new.json()["student_type"] == "New Student"
    assert fs_new.json()["medium"] == "English"
    assert fs_new.json()["total_fees_display"] == "34000"
    assert fs_new.json()["structure_id"] == "6aa3e3e918880c2d2187c561"

    fs_old = await client.post(
        "/api/v1/finance/fee-structures",
        headers=_hdrs(a_admin),
        json={
            "class_id": cls_10["id"],
            "student_type": "Old Student",
            "medium": "English",
            "amount": "31000",
        },
    )
    assert fs_old.status_code == 201

    # Duplicate (10th + New Student + English) rejected with 409
    fs_dup = await client.post(
        "/api/v1/finance/fee-structures",
        headers=_hdrs(a_admin),
        json={
            "class_id": cls_10["id"],
            "student_type": "New Student",
            "medium": "English",
            "amount": "35000",
        },
    )
    assert fs_dup.status_code == 409

    # List & filter Class Fee Structures
    fs_list = await client.get(
        "/api/v1/finance/fee-structures?student_type=New+Student",
        headers=_hdrs(a_admin),
    )
    assert fs_list.status_code == 200
    assert len(fs_list.json()) == 1
    assert fs_list.json()[0]["total_fees_display"] == "34000"

    # Edit Total Fees via PATCH
    fs_upd = await client.patch(
        f"/api/v1/finance/fee-structures/{fs_new.json()['id']}",
        headers=_hdrs(a_admin),
        json={"amount": "34500"},
    )
    assert fs_upd.status_code == 200
    assert fs_upd.json()["total_fees_display"] == "34500"

    # Delete Old Student structure
    fs_del = await client.delete(
        f"/api/v1/finance/fee-structures/{fs_old.json()['id']}",
        headers=_hdrs(a_admin),
    )
    assert fs_del.status_code == 200

    # Verify school-wide invoices & payments endpoints serialize cleanly
    invs_all = await client.get("/api/v1/finance/invoices", headers=_hdrs(a_admin))
    assert invs_all.status_code == 200
    assert len(invs_all.json()) == 1
    pmts_all = await client.get("/api/v1/finance/payments", headers=_hdrs(a_admin))
    assert pmts_all.status_code == 200
    assert len(pmts_all.json()) == 1
