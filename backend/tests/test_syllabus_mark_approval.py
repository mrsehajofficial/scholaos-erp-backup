from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import Staff, Teacher
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings


@pytest.mark.asyncio
async def test_syllabus_mark_admin_approval_toggle(client: AsyncClient) -> None:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Approval School",
            slug="syl-approval",
            code="SYL-APR",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        admin_u = User(
            school_id=school.id,
            email="admin@syl-approval.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="Approval Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        teacher_u = User(
            school_id=school.id,
            email="teacher@syl-approval.edu",
            password_hash=hash_password("TeacherPass#2026!"),
            full_name="Science Teacher",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([admin_u, teacher_u])
        await session.flush()
        staff = Staff(
            school_id=school.id,
            user_id=teacher_u.id,
            employee_code="T-SCI",
            full_name="Science Teacher",
            department="Academics",
            designation="TGT",
            joining_date=date(2025, 4, 1),
        )
        session.add(staff)
        await session.flush()
        teacher = Teacher(school_id=school.id, staff_id=staff.id, user_id=teacher_u.id)
        session.add(teacher)
        await session.commit()
        teacher_id = str(teacher.id)

    async def login(email: str, pw: str) -> dict[str, str]:
        r = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": pw, "school_slug": "syl-approval"},
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    ah = await login("admin@syl-approval.edu", "AdminPass#2026!")
    th = await login("teacher@syl-approval.edu", "TeacherPass#2026!")
    base = "/api/v1/academics"

    sess = (
        await client.post(
            f"{base}/sessions",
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
        await client.post(f"{base}/classes", headers=ah, json={"name": "8th", "numeric_order": 8})
    ).json()
    sec = (
        await client.post(
            f"{base}/sections",
            headers=ah,
            json={"class_id": cls["id"], "name": "A", "capacity": 40},
        )
    ).json()
    subj = (
        await client.post(f"{base}/subjects", headers=ah, json={"name": "Science", "code": "SCI"})
    ).json()
    alloc = await client.post(
        f"{base}/allocations",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec["id"],
            "subject_id": subj["id"],
            "teacher_id": teacher_id,
            "weekly_periods": 5,
        },
    )
    assert alloc.status_code == 201, alloc.text
    ch = await client.post(
        f"{base}/syllabus/bulk",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls["id"],
            "subject_id": subj["id"],
            "semester": 1,
            "chapters": [{"title": "Cells"}],
        },
    )
    assert ch.status_code == 201, ch.text
    ch_id = ch.json()[0]["id"]

    # Default: approval ON
    assert (await client.get(f"{base}/syllabus/mark-settings", headers=th)).json() == {
        "requires_approval": True
    }
    # Teacher cannot change the toggle
    assert (
        await client.put(
            f"{base}/syllabus/mark-settings", headers=th, json={"requires_approval": False}
        )
    ).status_code == 403
    # Admin turns approval OFF
    off = await client.put(
        f"{base}/syllabus/mark-settings", headers=ah, json={"requires_approval": False}
    )
    assert off.status_code == 200 and off.json()["requires_approval"] is False

    # Approval OFF -> mark applies immediately
    r1 = await client.patch(
        f"{base}/syllabus/{ch_id}",
        headers=th,
        json={"section_id": sec["id"], "reading_completed": True},
    )
    assert r1.status_code == 200, r1.text
    assert r1.json()["reading_completed"] is True
    assert r1.json()["pending_approval_milestones"] == []

    # Admin turns approval ON
    on = await client.put(
        f"{base}/syllabus/mark-settings", headers=ah, json={"requires_approval": True}
    )
    assert on.status_code == 200 and on.json()["requires_approval"] is True

    # Teacher marks Book/Notes + Chapter Test -> pending, NOT applied
    r2 = await client.patch(
        f"{base}/syllabus/{ch_id}",
        headers=th,
        json={
            "section_id": sec["id"],
            "notebook_completed": True,
            "test_completed": True,
            "teacher_note": "Done in class",
        },
    )
    assert r2.status_code == 200, r2.text
    body = r2.json()
    assert body["notebook_completed"] is False
    assert body["test_completed"] is False
    assert body["pending_approval_milestones"] == ["notebook", "test"]
    assert "approval" in (body["approval_message"] or "").lower()

    # Duplicate pending request rejected
    dup = await client.patch(
        f"{base}/syllabus/{ch_id}",
        headers=th,
        json={"section_id": sec["id"], "notebook_completed": True},
    )
    assert dup.status_code == 409

    # Teacher sees own requests; teacher cannot approve
    t_list = (await client.get(f"{base}/syllabus/mark-requests", headers=th)).json()
    assert len(t_list) == 2
    assert (
        await client.post(
            f"{base}/syllabus/mark-requests/{t_list[0]['id']}/approve", headers=th, json={}
        )
    ).status_code == 403

    # Admin list sorted in milestone order; approving Chapter Test first is rejected
    pend = (await client.get(f"{base}/syllabus/mark-requests", headers=ah)).json()
    assert [p["milestone"] for p in pend] == ["notebook", "test"]
    assert pend[0]["teacher_note"] == "Done in class"
    assert pend[0]["requested_by_name"] == "Science Teacher"
    notebook_req, test_req = pend
    early = await client.post(
        f"{base}/syllabus/mark-requests/{test_req['id']}/approve", headers=ah, json={}
    )
    assert early.status_code == 409

    ok = await client.post(
        f"{base}/syllabus/mark-requests/{notebook_req['id']}/approve", headers=ah, json={}
    )
    assert ok.status_code == 200 and ok.json()["status"] == "approved"
    rej = await client.post(
        f"{base}/syllabus/mark-requests/{test_req['id']}/reject",
        headers=ah,
        json={"remark": "Test not conducted yet"},
    )
    assert rej.status_code == 200 and rej.json()["status"] == "rejected"
    again = await client.post(
        f"{base}/syllabus/mark-requests/{test_req['id']}/approve", headers=ah, json={}
    )
    assert again.status_code == 409

    # Progress reflects only the approved milestone (2 of 4 done)
    ov = (
        await client.get(
            f"{base}/syllabus/overview?class_id={cls['id']}&section_id={sec['id']}"
            f"&subject_id={subj['id']}",
            headers=ah,
        )
    ).json()
    st = ov["chapters"][0]["section_progress"][sec["id"]]
    assert st["reading_completed"] is True
    assert st["notebook_completed"] is True
    assert st["test_completed"] is False
    assert (await client.get(f"{base}/syllabus/mark-requests", headers=ah)).json() == []
    hist = (await client.get(f"{base}/syllabus/mark-requests?status=all", headers=ah)).json()
    assert {h["status"] for h in hist} == {"approved", "rejected"}
    assert any(h["review_remark"] == "Test not conducted yet" for h in hist)

    # Extra subject not allocated to teacher must NOT appear in teacher's syllabus overview
    subj2 = (
        await client.post(
            f"{base}/subjects", headers=ah, json={"name": "History", "code": "HIS"}
        )
    ).json()
    t_ov = (await client.get(f"{base}/syllabus/overview", headers=th)).json()
    assert t_ov["is_teacher_scoped"] is True
    assert [s["id"] for s in t_ov["available_subjects"]] == [subj["id"]]
    assert subj2["id"] not in [s["id"] for s in t_ov["available_subjects"]]

    # Homeroom teacher without ClassSubject rows sees ONLY specialization subjects, not History
    sf2 = get_session_factory()
    async with sf2() as s2:
        await set_tenant_context(s2, school_id=None, is_platform_admin=True)
        import uuid

        from sqlalchemy import delete, select, update

        from app.modules.academics.models import ClassSubject, Section

        t_obj = (
            await s2.execute(select(Teacher).where(Teacher.id == uuid.UUID(teacher_id)))
        ).scalar_one()
        t_obj.specialization = "Science"
        await s2.execute(
            update(Section)
            .where(Section.id == uuid.UUID(sec["id"]))
            .values(class_teacher_id=t_obj.id)
        )
        await s2.execute(
            delete(ClassSubject).where(ClassSubject.section_id == uuid.UUID(sec["id"]))
        )
        await s2.commit()

    t_ov2 = (await client.get(f"{base}/syllabus/overview", headers=th)).json()
    assert [s["name"] for s in t_ov2["available_subjects"]] == ["Science"]
