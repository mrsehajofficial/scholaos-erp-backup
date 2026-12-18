"""API tests: school-wide General Minutes of Meeting (Admin write, Teacher read)."""

from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    SchoolClass,
    Section,
    Staff,
    Subject,
    Teacher,
)
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings

MINUTES = (
    "1. All teachers must send daily homework before cutoff.\n"
    "2. Term-II notebook checking due Friday."
)


async def _login(client: AsyncClient, email: str, password: str, slug: str) -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": slug},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


@pytest.mark.asyncio
async def test_general_minutes_of_meeting_school_wide_and_admin_only(
    client: AsyncClient,
) -> None:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut International School",
            slug="cis-minutes",
            code="CIS-MOM",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))

        admin_u = User(
            school_id=school.id,
            email="admin@cis-minutes.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="Sehaj Varma",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        t1_u = User(
            school_id=school.id,
            email="monika@cis-minutes.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="Monika",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        t2_u = User(
            school_id=school.id,
            email="gurpreet@cis-minutes.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="Gurpreet Kaur",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        t3_unassigned_u = User(
            school_id=school.id,
            email="newteacher@cis-minutes.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="New Teacher",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([admin_u, t1_u, t2_u, t3_unassigned_u])
        await session.flush()

        st1 = Staff(
            school_id=school.id,
            user_id=t1_u.id,
            employee_code="TCH-01",
            full_name="Monika",
            joining_date=date(2025, 4, 1),
        )
        st2 = Staff(
            school_id=school.id,
            user_id=t2_u.id,
            employee_code="TCH-02",
            full_name="Gurpreet Kaur",
            joining_date=date(2025, 4, 1),
        )
        session.add_all([st1, st2])
        await session.flush()

        t1 = Teacher(
            school_id=school.id,
            staff_id=st1.id,
            user_id=t1_u.id,
            qualification="B.Ed",
            specialization="EVS",
        )
        t2 = Teacher(
            school_id=school.id,
            staff_id=st2.id,
            user_id=t2_u.id,
            qualification="B.Ed",
            specialization="English",
        )
        session.add_all([t1, t2])
        await session.flush()

        acad = AcademicSession(
            school_id=school.id,
            name="2026-2027",
            start_date=date(2026, 4, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        cls_nur = SchoolClass(school_id=school.id, name="Nursery", numeric_order=1)
        cls_1st = SchoolClass(school_id=school.id, name="1st", numeric_order=4)
        sub_evs = Subject(school_id=school.id, name="EVS", code="EVS")
        sub_eng = Subject(school_id=school.id, name="English", code="ENG")
        session.add_all([acad, cls_nur, cls_1st, sub_evs, sub_eng])
        await session.flush()

        sec_nur = Section(
            school_id=school.id,
            class_id=cls_nur.id,
            name="Neptune",
            class_teacher_id=t1.id,
        )
        sec_1st = Section(
            school_id=school.id,
            class_id=cls_1st.id,
            name="Uranus",
            class_teacher_id=t2.id,
        )
        session.add_all([sec_nur, sec_1st])
        await session.flush()

        cs_evs = ClassSubject(
            school_id=school.id,
            academic_session_id=acad.id,
            section_id=sec_nur.id,
            subject_id=sub_evs.id,
            teacher_id=t1.id,
        )
        cs_eng = ClassSubject(
            school_id=school.id,
            academic_session_id=acad.id,
            section_id=sec_1st.id,
            subject_id=sub_eng.id,
            teacher_id=t2.id,
        )
        session.add_all([cs_evs, cs_eng])
        await session.flush()
        cs_evs_id = str(cs_evs.id)
        cs_eng_id = str(cs_eng.id)
        await session.commit()

    h_admin = await _login(client, "admin@cis-minutes.edu", "Pass#2026!", "cis-minutes")
    h_t1 = await _login(client, "monika@cis-minutes.edu", "Pass#2026!", "cis-minutes")
    h_t2 = await _login(client, "gurpreet@cis-minutes.edu", "Pass#2026!", "cis-minutes")
    h_t3 = await _login(client, "newteacher@cis-minutes.edu", "Pass#2026!", "cis-minutes")

    meeting_payload = {
        "title": "General Staff Minutes of Meeting",
        "columns_json": [],
        "entries_json": {
            "meetings": [
                {
                    "id": "m-dec-17",
                    "date": "2026-12-17",
                    "agenda": "General Monthly Staff Meeting — Exam & Diary Review",
                    "chaired_by": "School Administration",
                    "minutes": MINUTES,
                }
            ]
        },
        "meta_json": {},
    }

    # 1. Teachers CANNOT write or delete Minutes of Meeting (via dedicated OR per-subject endpoint)
    forbid_direct = await client.put(
        "/api/v1/register/subject-diary/minutes-of-meeting",
        headers=h_t1,
        json=meeting_payload,
    )
    assert forbid_direct.status_code == 403, forbid_direct.text

    forbid_sheet = await client.put(
        f"/api/v1/register/subject-diary/allocations/{cs_evs_id}/sheets/minutes_of_meeting/default",
        headers=h_t1,
        json=meeting_payload,
    )
    assert forbid_sheet.status_code == 403, forbid_sheet.text

    forbid_delete = await client.delete(
        f"/api/v1/register/subject-diary/allocations/{cs_evs_id}/sheets/minutes_of_meeting/default",
        headers=h_t1,
    )
    assert forbid_delete.status_code == 403, forbid_delete.text

    # Admin cannot wipe meeting records either
    admin_delete = await client.delete(
        f"/api/v1/register/subject-diary/allocations/{cs_evs_id}/sheets/minutes_of_meeting/default",
        headers=h_admin,
    )
    assert admin_delete.status_code == 409, admin_delete.text

    # 2. Admin saves General Staff Minutes of Meeting once (not subject-wise)
    save_res = await client.put(
        "/api/v1/register/subject-diary/minutes-of-meeting",
        headers=h_admin,
        json=meeting_payload,
    )
    assert save_res.status_code == 200, save_res.text
    saved_sheet = save_res.json()
    assert saved_sheet["page_type"] == "minutes_of_meeting"
    assert saved_sheet["meta_json"]["scope"] == "school_wide"

    # 3. Every teacher sees the same general points read-only
    ws_t1 = (
        await client.get(
            f"/api/v1/register/subject-diary/allocations/{cs_evs_id}/workspace",
            headers=h_t1,
        )
    ).json()
    assert ws_t1["allocation"]["can_edit"] is True  # can edit own subject pages 1-7
    assert ws_t1["allocation"]["can_edit_meetings"] is False  # read-only for general meetings
    assert (
        ws_t1["sheets_by_page"]["minutes_of_meeting"]["entries_json"]["meetings"][0]["agenda"]
        == "General Monthly Staff Meeting — Exam & Diary Review"
    )

    ws_t2 = (
        await client.get(
            f"/api/v1/register/subject-diary/allocations/{cs_eng_id}/workspace",
            headers=h_t2,
        )
    ).json()
    assert ws_t2["allocation"]["can_edit_meetings"] is False
    assert (
        ws_t2["sheets_by_page"]["minutes_of_meeting"]["entries_json"]["meetings"][0]["minutes"]
        == MINUTES
    )

    # Unassigned teacher still sees general minutes
    alloc_t3 = (await client.get("/api/v1/register/subject-diary/allocations", headers=h_t3)).json()
    assert alloc_t3["can_edit_meetings"] is False
    assert alloc_t3["allocations"] == []
    assert (
        alloc_t3["general_minutes_sheet"]["entries_json"]["meetings"][0]["agenda"]
        == "General Monthly Staff Meeting — Exam & Diary Review"
    )

    gm_t3 = (
        await client.get("/api/v1/register/subject-diary/minutes-of-meeting", headers=h_t3)
    ).json()
    assert gm_t3["can_edit_meetings"] is False
    assert (
        gm_t3["sheet"]["entries_json"]["meetings"][0]["agenda"]
        == "General Monthly Staff Meeting — Exam & Diary Review"
    )


def test_merge_meetings_is_append_only_and_keeps_revisions() -> None:
    import uuid

    from app.modules.register.subject_diary_service import _merge_meetings

    actor = uuid.uuid4()
    first = _merge_meetings(
        [],
        [
            {"id": "a", "date": "2026-04-10", "agenda": "April staff meeting", "minutes": "Plan"},
            {"id": "blank", "date": "2026-04-11", "agenda": "", "minutes": ""},
        ],
        actor_name="Admin",
        actor_id=actor,
    )
    assert [m["id"] for m in first] == ["a"]  # blank placeholder ignored

    # Saving a payload that only contains a NEW meeting must keep the old one
    second = _merge_meetings(
        first,
        [{"id": "b", "date": "2026-05-02", "agenda": "May meeting", "minutes": "Exams"}],
        actor_name="Admin",
        actor_id=actor,
    )
    assert [m["id"] for m in second] == ["a", "b"]

    # Editing keeps the previous version as a revision
    third = _merge_meetings(
        second,
        [{"id": "a", "date": "2026-04-10", "agenda": "April staff meeting", "minutes": "Plan v2"}],
        actor_name="Admin",
        actor_id=actor,
    )
    a = next(m for m in third if m["id"] == "a")
    assert a["minutes"] == "Plan v2"
    assert len(a["revisions"]) == 1
    assert a["revisions"][0]["minutes"] == "Plan"
    assert len(third) == 2
