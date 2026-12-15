from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import Staff, Teacher
from app.modules.auth.models import User
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.rbac.models import Role, UserRole
from app.modules.tenancy.models import School, SchoolSettings


@pytest.mark.asyncio
async def test_central_admin_approvals_all_workflows(client: AsyncClient) -> None:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        await ensure_rbac_catalog(session)
        school = School(
            name="Central Approval School",
            slug="central-apr",
            code="CAP-01",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))

        roles = {
            r.slug: r for r in (await session.execute(Role.__table__.select())).mappings().all()
        }

        async def mk_user(email: str, name: str, role_slug: str) -> User:
            u = User(
                school_id=school.id,
                email=email,
                password_hash=hash_password("Pass#2026!"),
                full_name=name,
                primary_role=role_slug,
                is_platform_admin=False,
                is_active=True,
            )
            session.add(u)
            await session.flush()
            session.add(UserRole(school_id=school.id, user_id=u.id, role_id=roles[role_slug]["id"]))
            return u

        await mk_user("admin@cap.edu", "School Admin", "school_admin")
        teacher_u = await mk_user("teacher@cap.edu", "Class Teacher", "teacher")
        await mk_user("acc@cap.edu", "School Accountant", "accountant")
        await mk_user("prin@cap.edu", "School Principal", "principal")

        stf = Staff(
            school_id=school.id,
            user_id=teacher_u.id,
            employee_code="T-01",
            full_name="Class Teacher",
            department="Academics",
            designation="TGT",
            joining_date=date(2025, 4, 1),
        )
        session.add(stf)
        await session.flush()
        teacher = Teacher(school_id=school.id, staff_id=stf.id, user_id=teacher_u.id)
        session.add(teacher)
        await session.commit()
        teacher_id = str(teacher.id)

    async def login(email: str) -> dict[str, str]:
        r = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "Pass#2026!", "school_slug": "central-apr"},
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    ah = await login("admin@cap.edu")
    th = await login("teacher@cap.edu")
    acch = await login("acc@cap.edu")
    ph = await login("prin@cap.edu")

    # Seed session, class, section, subject, allocation, student
    sess = (
        await client.post(
            "/api/v1/academics/sessions",
            headers=ah,
            json={
                "name": "2026-27",
                "start_date": "2026-04-01",
                "end_date": "2027-03-31",
                "is_active": True,
            },
        )
    ).json()
    cls = (
        await client.post(
            "/api/v1/academics/classes", headers=ah, json={"name": "5th", "numeric_order": 5}
        )
    ).json()
    sec = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={"class_id": cls["id"], "name": "A", "capacity": 40},
        )
    ).json()
    subj = (
        await client.post(
            "/api/v1/academics/subjects", headers=ah, json={"name": "Math", "code": "MTH"}
        )
    ).json()
    await client.post(
        "/api/v1/academics/allocations",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec["id"],
            "subject_id": subj["id"],
            "teacher_id": teacher_id,
            "weekly_periods": 5,
        },
    )
    student = (
        await client.post(
            "/api/v1/academics/students",
            headers=ah,
            json={"admission_no": "CAP-100", "full_name": "Aarav", "admission_date": "2026-04-01"},
        )
    ).json()
    await client.post(
        f"/api/v1/academics/students/{student['id']}/enroll",
        headers=ah,
        json={"academic_session_id": sess["id"], "section_id": sec["id"], "roll_number": 1},
    )

    # 1. Daily student attendance is NOT gated by approval
    att_res = await client.post(
        "/api/v1/attendance/students/mark",
        headers=th,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec["id"],
            "entries": [{"student_id": student["id"], "status": "present"}],
        },
    )
    assert att_res.status_code == 200, att_res.text
    att_rec_id = att_res.json()[0]["id"]

    # 2. Attendance correction on locked record -> requires Admin approval
    corr = await client.post(
        "/api/v1/attendance/students/correction-request",
        headers=th,
        json={"record_id": att_rec_id, "status": "absent", "reason": "Entered wrong student"},
    )
    assert corr.status_code == 200 and corr.json()["status"] == "pending_approval"

    # 3. Teacher behaviour record -> pending, NOT counted in graph until approved
    beh = await client.post(
        "/api/v1/academics/behaviour",
        headers=th,
        json={
            "student_id": student["id"],
            "section_id": sec["id"],
            "evaluation_type": "exemplary",
            "title": "Helped classmate",
        },
    )
    assert beh.status_code == 201 and beh.json()["approval_status"] == "pending"
    ov_before = (await client.get("/api/v1/academics/behaviour/overview", headers=ah)).json()
    assert ov_before["summary"]["total_entries"] == 0

    # 4. Accountant fee concession & receipt cancellation -> both require Admin approval
    head = (
        await client.post(
            "/api/v1/finance/fee-heads",
            headers=ah,
            json={"name": "Tuition", "code": "TUI", "is_recurring": True},
        )
    ).json()
    inv = (
        await client.post(
            "/api/v1/finance/invoices",
            headers=ah,
            json={
                "student_id": student["id"],
                "academic_session_id": sess["id"],
                "due_date": "2026-05-10",
                "lines": [
                    {"fee_head_id": head["id"], "description": "Term 1", "amount": "2000.00"}
                ],
            },
        )
    ).json()
    conc = await client.post(
        f"/api/v1/finance/invoices/{inv['id']}/concessions",
        headers=acch,
        json={"invoice_id": inv["id"], "amount": "200.00", "reason": "Sibling discount"},
    )
    assert conc.status_code == 201 and conc.json()["status"] == "pending_approval"

    pmt = (
        await client.post(
            "/api/v1/finance/payments",
            headers=acch,
            json={"invoice_id": inv["id"], "amount": "1000.00", "payment_method": "cash"},
        )
    ).json()
    void_req = await client.post(
        f"/api/v1/finance/payments/{pmt['id']}/void",
        headers=acch,
        json={"reason": "Wrong receipt amount"},
    )
    assert void_req.status_code == 200 and void_req.json()["status"] == "pending_approval"

    # 5. Non-admin certificate (Principal) & teacher gatepass -> pending approval
    cert = await client.post(
        "/api/v1/operations/certificates",
        headers=ph,
        json={
            "student_id": student["id"],
            "certificate_type": "tc",
            "certificate_no": "TC-2026-01",
            "issue_date": "2026-04-15",
        },
    )
    assert cert.status_code == 201 and cert.json()["approval_status"] == "pending"

    gp = await client.post(
        "/api/v1/operations/gatepasses",
        headers=th,
        json={
            "student_id": student["id"],
            "issued_to_name": "Parent Name",
            "relation": "Father",
            "reason": "Medical appointment",
        },
    )
    assert gp.status_code == 201 and gp.json()["approval_status"] == "pending"

    # 6. Syllabus approval is ON by default -> teacher mark goes to central Approvals
    ch = (
        await client.post(
            "/api/v1/academics/syllabus/bulk",
            headers=ah,
            json={
                "academic_session_id": sess["id"],
                "class_id": cls["id"],
                "subject_id": subj["id"],
                "semester": 1,
                "chapters": [{"title": "Fractions"}],
            },
        )
    ).json()[0]
    syl = await client.patch(
        f"/api/v1/academics/syllabus/{ch['id']}",
        headers=th,
        json={"section_id": sec["id"], "reading_completed": True},
    )
    assert syl.status_code == 200 and syl.json()["pending_approval_milestones"] == ["reading"]

    # 7. Central Approvals summary + unified list + notifications to Admin
    summary = (await client.get("/api/v1/approvals/summary", headers=ah)).json()
    assert summary["pending_count"] == 7
    assert (await client.get("/api/v1/approvals/summary", headers=th)).json()["pending_count"] == 0
    assert (await client.get("/api/v1/approvals", headers=th)).status_code == 403

    notifs = (await client.get("/api/v1/notifications", headers=ah)).json()
    assert len(notifs) >= 7

    all_pending = (await client.get("/api/v1/approvals?status=pending", headers=ah)).json()
    assert len(all_pending) == 7

    # Reject without remark fails (422)
    first = all_pending[0]
    assert (
        await client.post(
            f"/api/v1/approvals/{first['source']}/{first['id']}/reject",
            headers=ah,
            json={"remark": ""},
        )
    ).status_code == 422

    # Approve all 7 requests -> verify downstream state changes
    for item in all_pending:
        res = await client.post(
            f"/api/v1/approvals/{item['source']}/{item['id']}/approve",
            headers=ah,
            json={"remark": "Verified"},
        )
        assert res.status_code == 200, res.text

    assert (await client.get("/api/v1/approvals/summary", headers=ah)).json()["pending_count"] == 0
    ov_after = (await client.get("/api/v1/academics/behaviour/overview", headers=ah)).json()
    assert ov_after["summary"]["total_entries"] == 1
    att_after = (
        await client.get(f"/api/v1/attendance/students/{student['id']}", headers=ah)
    ).json()
    assert att_after["records"][0]["status"] == "absent"
    invs_after = (await client.get("/api/v1/finance/invoices", headers=ah)).json()
    assert invs_after[0]["net_amount"] == "1800.00"
    assert invs_after[0]["paid_amount"] == "0.00"
