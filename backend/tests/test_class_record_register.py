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
    Staff,
    Student,
    Teacher,
)
from app.modules.attendance.models import StudentAttendanceRecord
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings


async def _login(client: AsyncClient, email: str, password: str, slug: str) -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": slug},
    )
    assert res.status_code == 200, res.text
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_class_record_register_end_to_end_autofill_and_rbac(
    client: AsyncClient,
) -> None:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut International School",
            slug="cis-register",
            code="CIS-REG",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        other_school = School(
            name="Other School",
            slug="other-reg",
            code="OTH-REG",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add_all([school, other_school])
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        session.add(SchoolSettings(school_id=other_school.id, attendance_mode="both"))

        principal_u = User(
            school_id=school.id,
            email="principal@cis-reg.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="Principal Sharma",
            primary_role="principal",
            is_platform_admin=False,
            is_active=True,
        )
        incharge_u = User(
            school_id=school.id,
            email="chanchal@cis-reg.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="Chanchal Incharge",
            primary_role="class_teacher",
            is_platform_admin=False,
            is_active=True,
        )
        other_teacher_u = User(
            school_id=school.id,
            email="subject@cis-reg.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="Subject Teacher",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        foreign_admin_u = User(
            school_id=other_school.id,
            email="admin@other-reg.edu",
            password_hash=hash_password("Pass#2026!"),
            full_name="Other Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([principal_u, incharge_u, other_teacher_u, foreign_admin_u])
        await session.flush()

        st_incharge = Staff(
            school_id=school.id,
            user_id=incharge_u.id,
            employee_code="EMP-01",
            full_name="Chanchal",
            joining_date=date(2025, 4, 1),
        )
        st_other = Staff(
            school_id=school.id,
            user_id=other_teacher_u.id,
            employee_code="EMP-02",
            full_name="Rajesh",
            joining_date=date(2025, 4, 1),
        )
        session.add_all([st_incharge, st_other])
        await session.flush()

        t_incharge = Teacher(
            school_id=school.id,
            staff_id=st_incharge.id,
            user_id=incharge_u.id,
            qualification="B.Ed",
            specialization="English",
        )
        t_other = Teacher(
            school_id=school.id,
            staff_id=st_other.id,
            user_id=other_teacher_u.id,
            qualification="B.Ed",
            specialization="Math",
        )
        session.add_all([t_incharge, t_other])
        await session.flush()

        acad = AcademicSession(
            school_id=school.id,
            name="2026-2027",
            start_date=date(2026, 4, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        other_acad = AcademicSession(
            school_id=other_school.id,
            name="2026-2027",
            start_date=date(2026, 4, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        session.add_all([acad, other_acad])
        await session.flush()

        cls2 = SchoolClass(school_id=school.id, name="Class 2", numeric_order=2)
        cls3 = SchoolClass(school_id=school.id, name="Class 3", numeric_order=3)
        session.add_all([cls2, cls3])
        await session.flush()

        sec_neptune = Section(
            school_id=school.id,
            class_id=cls2.id,
            name="Neptune",
            class_teacher_id=t_incharge.id,
        )
        sec_3a = Section(
            school_id=school.id,
            class_id=cls3.id,
            name="A",
            class_teacher_id=None,
        )
        session.add_all([sec_neptune, sec_3a])
        await session.flush()

        divyansh = Student(
            school_id=school.id,
            admission_no="ADM-201",
            full_name="Divyansh",
            father_name="Surjeet",
            phone="98132-23754",
            address="Dhukra",
            category="Gen",
            sibling_group_key="FAM-SURJEET",
            date_of_birth=date(2018, 7, 9),
            admission_date=date(2026, 4, 1),
        )
        sibling = Student(
            school_id=school.id,
            admission_no="ADM-301",
            full_name="Prince",
            father_name="Surjeet",
            phone="98132-23754",
            sibling_group_key="FAM-SURJEET",
            admission_date=date(2026, 4, 1),
        )
        session.add_all([divyansh, sibling])
        await session.flush()

        session.add_all(
            [
                Enrollment(
                    school_id=school.id,
                    academic_session_id=acad.id,
                    section_id=sec_neptune.id,
                    student_id=divyansh.id,
                    roll_number=1,
                ),
                Enrollment(
                    school_id=school.id,
                    academic_session_id=acad.id,
                    section_id=sec_3a.id,
                    student_id=sibling.id,
                    roll_number=5,
                ),
            ]
        )

        # Add 2 April working days in ERP attendance (Divyansh present on 1, absent on 1)
        session.add_all(
            [
                StudentAttendanceRecord(
                    school_id=school.id,
                    academic_session_id=acad.id,
                    section_id=sec_neptune.id,
                    student_id=divyansh.id,
                    attendance_date=date(2026, 4, 10),
                    status="present",
                ),
                StudentAttendanceRecord(
                    school_id=school.id,
                    academic_session_id=acad.id,
                    section_id=sec_neptune.id,
                    student_id=divyansh.id,
                    attendance_date=date(2026, 4, 11),
                    status="absent",
                ),
            ]
        )

        sec_id = str(sec_neptune.id)
        div_id = str(divyansh.id)
        await session.commit()

    incharge_hdr = await _login(client, "chanchal@cis-reg.edu", "Pass#2026!", "cis-register")
    other_hdr = await _login(client, "subject@cis-reg.edu", "Pass#2026!", "cis-register")
    principal_hdr = await _login(client, "principal@cis-reg.edu", "Pass#2026!", "cis-register")
    foreign_hdr = await _login(client, "admin@other-reg.edu", "Pass#2026!", "other-reg")

    # 1. Section Incharge sees ONLY their assigned section with can_edit=True
    sec_res = await client.get("/api/v1/register/sections", headers=incharge_hdr)
    assert sec_res.status_code == 200
    sec_data = sec_res.json()
    assert len(sec_data["sections"]) == 1
    assert sec_data["sections"][0]["section_id"] == sec_id
    assert sec_data["sections"][0]["can_edit"] is True

    # Non-incharge teacher sees 0 incharge sections and gets 403 on Neptune workspace
    other_list = await client.get("/api/v1/register/sections", headers=other_hdr)
    assert other_list.status_code == 200
    assert other_list.json()["sections"] == []

    denied_ws = await client.get(
        f"/api/v1/register/sections/{sec_id}/workspace", headers=other_hdr
    )
    assert denied_ws.status_code == 403

    # Cross-tenant admin gets 404 due to tenant isolation
    foreign_ws = await client.get(
        f"/api/v1/register/sections/{sec_id}/workspace", headers=foreign_hdr
    )
    assert foreign_ws.status_code == 404

    # 2. Workspace auto-fills Student Profile, Sibling link, and Monthly Attendance from ERP
    ws_res = await client.get(
        f"/api/v1/register/sections/{sec_id}/workspace", headers=incharge_hdr
    )
    assert ws_res.status_code == 200
    ws = ws_res.json()
    assert ws["section"]["can_edit"] is True
    assert ws["section"]["incharge_name"] == "Chanchal"
    assert len(ws["roster"]) == 1
    st0 = ws["roster"][0]
    assert st0["full_name"] == "Divyansh"
    assert st0["profile"]["father_name"] == "Surjeet"
    assert st0["profile"]["father_phone"] == "98132-23754"
    assert "Prince (Class 3-A)" in st0["profile"]["sibling_record"]
    assert ws["erp_monthly_attendance"]["working_days"]["April"] == 2
    assert ws["erp_monthly_attendance"]["student_present_days"][div_id]["April"] == 1

    # 3. Student Profile is strictly Read-Only for teachers (403 Forbidden on write),
    #    while Bag Checking, PTM, and Result Term-2 remain editable by Section Incharge
    prof_save = await client.put(
        f"/api/v1/register/sections/{sec_id}/sheets/student_profile/default",
        headers=incharge_hdr,
        json={
            "title": "Student Profile",
            "columns_json": [],
            "entries_json": {
                div_id: {
                    "mother_name": "Priyanka",
                    "mother_phone": "99926-43387",
                    "house": "Neptune",
                }
            },
            "meta_json": {},
        },
    )
    assert prof_save.status_code == 403

    bag_save = await client.put(
        f"/api/v1/register/sections/{sec_id}/sheets/bag_checking/2026-04-29",
        headers=incharge_hdr,
        json={
            "title": "2026-04-29",
            "sheet_date": "2026-04-29",
            "columns_json": [],
            "entries_json": {
                div_id: {"absent": False, "cells": {"diary": "yes", "bag_clean": "yes"}}
            },
            "meta_json": {},
        },
    )
    assert bag_save.status_code == 200

    ptm_save = await client.put(
        f"/api/v1/register/sections/{sec_id}/sheets/ptm_record/2026-08-22",
        headers=incharge_hdr,
        json={
            "title": "2026-08-22",
            "sheet_date": "2026-08-22",
            "columns_json": [],
            "entries_json": {
                div_id: {
                    "attended": True,
                    "relation": "Father",
                    "attendee_name": "Surjeet",
                    "feedback": "सब बहुत अच्छा",
                    "remarks": "Good handwriting progress",
                }
            },
            "meta_json": {},
        },
    )
    assert ptm_save.status_code == 200

    term2_save = await client.put(
        f"/api/v1/register/sections/{sec_id}/sheets/exam_results_term2/sa-2",
        headers=incharge_hdr,
        json={
            "title": "Term-2 (SA-2)",
            "columns_json": [{"id": "eng", "label": "English", "max_marks": 100}],
            "entries_json": {
                div_id: {"sa_marks": {"eng": {"written": "74", "oral": "19"}}}
            },
            "meta_json": {"exam_layout": "sa_term"},
        },
    )
    assert term2_save.status_code == 200

    # 4. Individual Progress Report Note creation
    note_res = await client.post(
        f"/api/v1/register/sections/{sec_id}/progress-notes",
        headers=incharge_hdr,
        json={
            "student_id": div_id,
            "entry_date": "2026-07-28",
            "tone": "good",
            "highlights": [
                "Coming in proper uniform regularly.",
                "Books and notebooks are complete.",
            ],
            "remarks": "Reciting LDP duties at home.",
        },
    )
    assert note_res.status_code == 201
    note_id = note_res.json()["id"]

    # 5. Principal can inspect ALL sections in Read-Only mode, but CANNOT edit
    prin_secs = await client.get("/api/v1/register/sections", headers=principal_hdr)
    assert prin_secs.status_code == 200
    assert prin_secs.json()["is_inspector"] is True
    assert len(prin_secs.json()["sections"]) == 2

    prin_ws = await client.get(
        f"/api/v1/register/sections/{sec_id}/workspace", headers=principal_hdr
    )
    assert prin_ws.status_code == 200
    p_data = prin_ws.json()
    assert p_data["section"]["can_edit"] is False
    assert p_data["roster"][0]["profile"]["father_name"] == "Surjeet"
    assert p_data["progress_notes_summary"][div_id]["count"] == 1

    prin_notes = await client.get(
        f"/api/v1/register/sections/{sec_id}/progress-notes?student_id={div_id}",
        headers=principal_hdr,
    )
    assert prin_notes.status_code == 200
    assert len(prin_notes.json()) == 1

    prin_write_attempt = await client.put(
        f"/api/v1/register/sections/{sec_id}/sheets/happy_calling/july",
        headers=principal_hdr,
        json={
            "title": "July",
            "month_label": "July",
            "columns_json": [],
            "entries_json": {div_id: {"remark": "Satisfied"}},
            "meta_json": {},
        },
    )
    assert prin_write_attempt.status_code == 403

    # 6. Single-Student Register Overview API returns student-scoped entries & summaries
    st_reg_res = await client.get(
        f"/api/v1/register/students/{div_id}",
        headers=principal_hdr,
    )
    assert st_reg_res.status_code == 200
    st_reg = st_reg_res.json()
    assert st_reg["enrolled"] is True
    assert st_reg["student"]["full_name"] == "Divyansh"
    assert st_reg["student"]["profile"]["father_name"] == "Surjeet"
    assert st_reg["register_summaries"]["bag_checking"]["has_data"] is True
    assert "2 ✓ OK" in st_reg["register_summaries"]["bag_checking"]["summary"]
    assert st_reg["register_summaries"]["exam_results_term2"]["has_data"] is True
    assert "93/100" in st_reg["register_summaries"]["exam_results_term2"]["summary"]
    assert st_reg["register_summaries"]["ptm_record"]["has_data"] is True
    assert "सब बहुत अच्छा" in st_reg["register_summaries"]["ptm_record"]["summary"]
    assert st_reg["register_summaries"]["individual_progress"]["entries_count"] == 1
    assert len(st_reg["sheets_by_page"]["ptm_record"]) == 1
    assert st_reg["sheets_by_page"]["ptm_record"][0]["student_entry"]["attendee_name"] == "Surjeet"

    # Incharge can delete their own progress note
    del_note = await client.delete(
        f"/api/v1/register/sections/{sec_id}/progress-notes/{note_id}",
        headers=incharge_hdr,
    )
    assert del_note.status_code == 200
