"""Complaint Register: staff register, Admin closes with parent consent, history permanent."""

from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import (
    AcademicSession,
    Enrollment,
    SchoolClass,
    Section,
    Student,
)
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings

PW = "Pass#2026!"


async def _login(client: AsyncClient, email: str) -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PW, "school_slug": "cis-complaints"},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def _seed() -> str:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut International School",
            slug="cis-complaints",
            code="CIS-CMP",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        for email, name, role in [
            ("admin@cis-cmp.edu", "Sehaj Varma", "school_admin"),
            ("t1@cis-cmp.edu", "Gurpreet Kaur", "teacher"),
            ("t2@cis-cmp.edu", "Monika", "teacher"),
            ("parent@cis-cmp.edu", "A Parent", "parent"),
        ]:
            session.add(
                User(
                    school_id=school.id,
                    email=email,
                    password_hash=hash_password(PW),
                    full_name=name,
                    primary_role=role,
                    is_platform_admin=False,
                    is_active=True,
                )
            )
        acad = AcademicSession(
            school_id=school.id,
            name="2026-2027",
            start_date=date(2026, 4, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        cls = SchoolClass(school_id=school.id, name="1st", numeric_order=4)
        session.add_all([acad, cls])
        await session.flush()
        sec = Section(school_id=school.id, class_id=cls.id, name="Uranus")
        stu = Student(
            school_id=school.id,
            admission_no="A26-24",
            full_name="Lakshya",
            father_name="Bhal Singh",
            admission_date=date(2026, 4, 1),
        )
        session.add_all([sec, stu])
        await session.flush()
        session.add(
            Enrollment(
                school_id=school.id,
                academic_session_id=acad.id,
                student_id=stu.id,
                section_id=sec.id,
                status="active",
            )
        )
        await session.commit()
        return str(stu.id)


@pytest.mark.asyncio
async def test_complaint_lifecycle_permissions_and_permanent_history(
    client: AsyncClient,
) -> None:
    student_id = await _seed()
    h_admin = await _login(client, "admin@cis-cmp.edu")
    h_t1 = await _login(client, "t1@cis-cmp.edu")
    h_t2 = await _login(client, "t2@cis-cmp.edu")
    h_parent = await _login(client, "parent@cis-cmp.edu")

    # Parents/students can never touch the register
    assert (await client.get("/api/v1/register/complaints", headers=h_parent)).status_code == 403

    # 1. Any teacher registers a complaint -> always Pending
    r = await client.post(
        "/api/v1/register/complaints",
        headers=h_t1,
        json={
            "student_id": student_id,
            "complaint_details": "Using mobile phone in class and not doing homework.",
        },
    )
    assert r.status_code == 201, r.text
    c = r.json()
    cid = c["id"]
    assert c["status"] == "pending"
    assert c["complaint_no"] == 1
    assert c["class_label"] == "1st - Uranus"
    assert c["guardian_name"] == "Bhal Singh"
    assert c["raised_by_name"] == "Gurpreet Kaur"
    assert c["received_by_name"] == "Gurpreet Kaur"  # defaults to the person registering
    assert c["can_close"] is False
    assert [e["event_type"] for e in c["events"]] == ["registered"]

    # free-text complaint (student not in ERP) also works and numbers continue
    r2 = await client.post(
        "/api/v1/register/complaints",
        headers=h_t2,
        json={
            "student_name": "Ronit",
            "class_label": "3rd N",
            "complaint_details": "Parents say they will not continue in this school.",
        },
    )
    assert r2.status_code == 201, r2.text
    assert r2.json()["complaint_no"] == 2
    assert r2.json()["received_by_name"] == "Monika"

    # Reception logs a complaint it received; typed receiver is kept, entry user stays separate
    r3 = await client.post(
        "/api/v1/register/complaints",
        headers=h_t1,
        json={
            "student_name": "Sameer",
            "class_label": "8th",
            "complaint_details": "Will not continue in school.",
            "received_by_name": "Front desk — Mrs. Rekha",
        },
    )
    assert r3.status_code == 201, r3.text
    assert r3.json()["received_by_name"] == "Front desk — Mrs. Rekha"
    assert r3.json()["raised_by_name"] == "Gurpreet Kaur"

    # 2. Visibility: teachers see only what they raised/are assigned; admin sees all
    t2_list = (await client.get("/api/v1/register/complaints", headers=h_t2)).json()
    assert [x["complaint_no"] for x in t2_list["complaints"]] == [2]
    assert (await client.get(f"/api/v1/register/complaints/{cid}", headers=h_t2)).status_code == 404
    admin_list = (await client.get("/api/v1/register/complaints", headers=h_admin)).json()
    assert admin_list["summary"]["pending"] == 3
    assert admin_list["is_admin"] is True

    # 3. Admin got notified
    notif = await client.get("/api/v1/notifications", headers=h_admin)
    assert notif.status_code == 200
    assert "New complaint #1" in notif.text

    # 4. Teachers cannot close/edit; notes only for raiser/assignee/admin
    close_body = {
        "resolution": "Student counselled; phone now deposited at reception.",
        "parent_consent_given": True,
        "parent_consent_by": "Father — Mr. Bhal Singh",
        "parent_consent_mode": "phone",
    }
    assert (
        await client.post(f"/api/v1/register/complaints/{cid}/close", headers=h_t1, json=close_body)
    ).status_code == 403
    assert (
        await client.patch(
            f"/api/v1/register/complaints/{cid}", headers=h_t1, json={"remarks": "x y"}
        )
    ).status_code == 403
    note = await client.post(
        f"/api/v1/register/complaints/{cid}/notes",
        headers=h_t1,
        json={"note": "Spoke to the student, will call the parent."},
    )
    assert note.status_code == 200, note.text
    assert (
        await client.post(
            f"/api/v1/register/complaints/{cid}/notes", headers=h_t2, json={"note": "hello there"}
        )
    ).status_code == 404

    # 5. Admin assigns to Monika -> she can now see it and is notified
    staff = (await client.get("/api/v1/register/complaints/lookups", headers=h_admin)).json()[
        "staff"
    ]
    monika_id = next(s["user_id"] for s in staff if s["name"] == "Monika")
    asg = await client.patch(
        f"/api/v1/register/complaints/{cid}",
        headers=h_admin,
        json={"assigned_to_user_id": monika_id},
    )
    assert asg.status_code == 200, asg.text
    assert asg.json()["assigned_to_name"] == "Monika"
    assert (await client.get(f"/api/v1/register/complaints/{cid}", headers=h_t2)).status_code == 200

    # 6. Closing needs the parent's permission + who/how
    no_consent = await client.post(
        f"/api/v1/register/complaints/{cid}/close",
        headers=h_admin,
        json={**close_body, "parent_consent_given": False},
    )
    assert no_consent.status_code == 422
    no_details = await client.post(
        f"/api/v1/register/complaints/{cid}/close",
        headers=h_admin,
        json={**close_body, "parent_consent_by": ""},
    )
    assert no_details.status_code == 422
    still = (await client.get(f"/api/v1/register/complaints/{cid}", headers=h_admin)).json()
    assert still["status"] == "pending"

    closed = await client.post(
        f"/api/v1/register/complaints/{cid}/close", headers=h_admin, json=close_body
    )
    assert closed.status_code == 200, closed.text
    cj = closed.json()
    assert cj["status"] == "closed"
    assert cj["parent_consent_by"] == "Father — Mr. Bhal Singh"
    assert cj["parent_consent_mode"] == "phone"
    assert cj["closed_by_name"] == "Sehaj Varma"
    assert cj["resolution_date"] is not None
    assert cj["can_reopen"] is True

    # closed record is locked; closing twice conflicts
    assert (
        await client.post(
            f"/api/v1/register/complaints/{cid}/close", headers=h_admin, json=close_body
        )
    ).status_code == 409
    assert (
        await client.patch(
            f"/api/v1/register/complaints/{cid}", headers=h_admin, json={"remarks": "late edit"}
        )
    ).status_code == 409

    # 7. Reopen keeps the old closure in history; close again works; nothing is lost
    reopened = await client.post(
        f"/api/v1/register/complaints/{cid}/reopen",
        headers=h_admin,
        json={"reason": "Problem repeated next week."},
    )
    assert reopened.status_code == 200, reopened.text
    rj = reopened.json()
    assert rj["status"] == "pending"
    assert rj["reopen_count"] == 1
    assert rj["parent_consent_given"] is False
    again = await client.post(
        f"/api/v1/register/complaints/{cid}/close",
        headers=h_admin,
        json={**close_body, "resolution": "Resolved after parent meeting."},
    )
    assert again.status_code == 200, again.text
    events = again.json()["events"]
    assert [e["event_type"] for e in events] == [
        "registered",
        "note",
        "assigned",
        "closed",
        "reopened",
        "closed",
    ]
    reopened_ev = next(e for e in events if e["event_type"] == "reopened")
    assert (
        reopened_ev["data"]["previous_closure"]["resolution"]
        == "Student counselled; phone now deposited at reception."
    )
    assert events[3]["data"]["parent_consent_by"] == "Father — Mr. Bhal Singh"

    # 8. Closed filter works and nothing can be deleted
    closed_only = (
        await client.get("/api/v1/register/complaints?status=closed", headers=h_admin)
    ).json()
    assert [x["complaint_no"] for x in closed_only["complaints"]] == [1]
    assert (
        await client.delete(f"/api/v1/register/complaints/{cid}", headers=h_admin)
    ).status_code == 405
