from __future__ import annotations

from datetime import date, timedelta

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import Staff, Student, Teacher
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings


@pytest.mark.asyncio
async def test_two_semester_syllabus_duration_division_milestones_and_rbac(
    client: AsyncClient,
) -> None:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut Syllabus School",
            slug="cis-syllabus",
            code="CIS-SYL",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))

        admin_u = User(
            school_id=school.id,
            email="admin@cis-syllabus.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="Syllabus Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        teacher_u = User(
            school_id=school.id,
            email="math.teacher@cis-syllabus.edu",
            password_hash=hash_password("TeacherPass#2026!"),
            full_name="Math Teacher",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        student_u = User(
            school_id=school.id,
            email="student10@cis-syllabus.edu",
            password_hash=hash_password("StudentPass#2026!"),
            full_name="Grade 10 Student",
            primary_role="student",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([admin_u, teacher_u, student_u])
        await session.flush()

        staff_rec = Staff(
            school_id=school.id,
            user_id=teacher_u.id,
            employee_code="TCH-MATH-01",
            full_name="Math Teacher",
            department="Academics",
            designation="PGT Mathematics",
            joining_date=date(2025, 4, 1),
        )
        session.add(staff_rec)
        await session.flush()

        teacher_rec = Teacher(
            school_id=school.id,
            staff_id=staff_rec.id,
            user_id=teacher_u.id,
            qualification="M.Sc. Mathematics",
            specialization="Mathematics",
        )
        student_rec = Student(
            school_id=school.id,
            user_id=student_u.id,
            admission_no="SYL-1001",
            full_name="Grade 10 Student",
            admission_date=date(2026, 4, 1),
            status="active",
        )
        session.add_all([teacher_rec, student_rec])
        await session.commit()
        teacher_id_str = str(teacher_rec.id)
        student_id_str = str(student_rec.id)

    async def login(email: str, password: str) -> dict[str, str]:
        res = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": password, "school_slug": "cis-syllabus"},
        )
        assert res.status_code == 200, res.text
        return {"Authorization": f"Bearer {res.json()['access_token']}"}

    ah = await login("admin@cis-syllabus.edu", "AdminPass#2026!")
    th = await login("math.teacher@cis-syllabus.edu", "TeacherPass#2026!")
    # This test covers duration division, milestones and RBAC. Admin-approval of teacher marks is
    # covered by test_syllabus_mark_approval.py, so run this scenario with approval switched off.
    off = await client.put(
        "/api/v1/academics/syllabus/mark-settings", headers=ah, json={"requires_approval": False}
    )
    assert off.status_code == 200, off.text
    sh = await login("student10@cis-syllabus.edu", "StudentPass#2026!")

    # Create Academic Session, 2 Classes (10th & 9th), Sections, 2 Subjects (Math & Science)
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
    cls_10 = (
        await client.post(
            "/api/v1/academics/classes",
            headers=ah,
            json={"name": "10th", "numeric_order": 10},
        )
    ).json()
    cls_9 = (
        await client.post(
            "/api/v1/academics/classes",
            headers=ah,
            json={"name": "9th", "numeric_order": 9},
        )
    ).json()
    sec_10a = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={"class_id": cls_10["id"], "name": "Neptune", "capacity": 40},
        )
    ).json()
    subj_math = (
        await client.post(
            "/api/v1/academics/subjects",
            headers=ah,
            json={"name": "Mathematics", "code": "MATH"},
        )
    ).json()
    subj_sci = (
        await client.post(
            "/api/v1/academics/subjects",
            headers=ah,
            json={"name": "Science", "code": "SCI"},
        )
    ).json()

    # Allocate Math Teacher ONLY to 10th - Neptune Mathematics, and enroll student in 10th - Neptune
    alloc_res = await client.post(
        "/api/v1/academics/allocations",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_10a["id"],
            "subject_id": subj_math["id"],
            "teacher_id": teacher_id_str,
            "weekly_periods": 6,
        },
    )
    assert alloc_res.status_code == 201, alloc_res.text

    enr_res = await client.post(
        f"/api/v1/academics/students/{student_id_str}/enroll",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_10a["id"],
            "roll_number": 1,
        },
    )
    assert enr_res.status_code == 200, enr_res.text

    # 1. Configure Two-Semester Syllabus Cutoff Dates:
    # Semester 1 (First Half): 2026-04-01 -> 2026-09-29 (182 days)
    # Semester 2 (Second Half): 2026-09-30 -> 2027-03-31 (183 days)
    # Teacher cannot modify semester cutoff dates (403)
    t_sched = await client.put(
        "/api/v1/academics/syllabus/semester-schedule",
        headers=th,
        json={
            "academic_session_id": sess["id"],
            "sem1_start_date": "2026-04-01",
            "sem1_end_date": "2026-09-29",
            "sem2_start_date": "2026-09-30",
            "sem2_end_date": "2027-03-31",
        },
    )
    assert t_sched.status_code == 403

    sched_res = await client.put(
        "/api/v1/academics/syllabus/semester-schedule",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "sem1_start_date": "2026-04-01",
            "sem1_end_date": "2026-09-29",
            "sem2_start_date": "2026-09-30",
            "sem2_end_date": "2027-03-31",
        },
    )
    assert sched_res.status_code == 200, sched_res.text
    assert sched_res.json()["sem1_total_days"] == 182
    assert sched_res.json()["sem2_total_days"] == 183
    assert sched_res.json()["is_customized"] is True

    # 2. Bulk add 4 chapters to Semester 1 and 2 chapters to Semester 2 for 10th Mathematics
    sem1_bulk = await client.post(
        "/api/v1/academics/syllabus/bulk",
        headers=th,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_10["id"],
            "subject_id": subj_math["id"],
            "semester": 1,
            "chapters": [
                {"title": "Real Numbers"},
                {"title": "Polynomials"},
                {"title": "Linear Equations"},
                {"title": "Quadratic Equations"},
            ],
        },
    )
    assert sem1_bulk.status_code == 201, sem1_bulk.text
    assert len(sem1_bulk.json()) == 4

    sem2_bulk = await client.post(
        "/api/v1/academics/syllabus/bulk",
        headers=th,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_10["id"],
            "subject_id": subj_math["id"],
            "semester": 2,
            "chapters": [
                {"title": "Triangles & Similarity"},
                {"title": "Trigonometry & Statistics"},
            ],
        },
    )
    assert sem2_bulk.status_code == 201, sem2_bulk.text

    # Admin also adds chapters for 10th Science & 9th Science
    await client.post(
        "/api/v1/academics/syllabus",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_10["id"],
            "subject_id": subj_sci["id"],
            "semester": 1,
            "title": "Chemical Reactions and Equations",
        },
    )
    await client.post(
        "/api/v1/academics/syllabus",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_9["id"],
            "subject_id": subj_sci["id"],
            "semester": 1,
            "title": "Matter in Our Surroundings",
        },
    )

    # Teacher CANNOT add or modify unassigned 10th Science -> 403
    unassigned_create = await client.post(
        "/api/v1/academics/syllabus",
        headers=th,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_10["id"],
            "subject_id": subj_sci["id"],
            "semester": 1,
            "title": "Unauthorized Chapter",
        },
    )
    assert unassigned_create.status_code == 403

    # 3. Verify Semester Duration Division across every chapter of Semester 1 & Semester 2
    ov = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_10['id']}&subject_id={subj_math['id']}",
            headers=ah,
        )
    ).json()
    sem1_chapters = [c for c in ov["chapters"] if c["semester"] == 1]
    sem2_chapters = [c for c in ov["chapters"] if c["semester"] == 2]
    assert len(sem1_chapters) == 4
    assert len(sem2_chapters) == 2

    # Semester 1: 182 days cleanly divided into 4 contiguous windows
    assert sem1_chapters[0]["allocated_start_date"] == "2026-04-01"
    assert sem1_chapters[-1]["allocated_end_date"] == "2026-09-29"
    assert sum(c["allocated_days"] for c in sem1_chapters) == 182
    for idx in range(len(sem1_chapters) - 1):
        cur_end = date.fromisoformat(sem1_chapters[idx]["allocated_end_date"])
        nxt_start = date.fromisoformat(sem1_chapters[idx + 1]["allocated_start_date"])
        assert nxt_start == cur_end + timedelta(days=1)

    # Semester 2: 183 days cleanly divided into 2 contiguous windows
    assert sem2_chapters[0]["allocated_start_date"] == "2026-09-30"
    assert sem2_chapters[-1]["allocated_end_date"] == "2027-03-31"
    assert sum(c["allocated_days"] for c in sem2_chapters) == 183

    # 4. Strict Milestone Completion Rule:
    # Missing even ONE milestone (e.g., Unit Test missing) MUST remain PENDING!
    ch1_id = sem1_chapters[0]["id"]
    p_partial = await client.patch(
        f"/api/v1/academics/syllabus/{ch1_id}",
        headers=ah,
        json={
            "reading_completed": True,
            "notebook_completed": True,
            "test_completed": True,
            "unit_test_completed": False,
        },
    )
    assert p_partial.status_code == 200, p_partial.text
    part_body = p_partial.json()
    assert part_body["status_label"] == "pending"
    assert part_body["is_completed"] is False
    assert part_body["completed_milestones_count"] == 3
    assert part_body["missing_milestones"] == ["Unit Test"]
    assert part_body["completed_at"] is None

    # Completing the final 4th milestone (Unit Test) marks the chapter COMPLETED!
    p_done = await client.patch(
        f"/api/v1/academics/syllabus/{ch1_id}",
        headers=ah,
        json={"unit_test_completed": True},
    )
    assert p_done.status_code == 200, p_done.text
    done_body = p_done.json()
    assert done_body["status_label"] == "completed"
    assert done_body["is_completed"] is True
    assert done_body["completed_milestones_count"] == 4
    assert done_body["missing_milestones"] == []
    assert done_body["completion_status"] == "completed"
    assert done_body["completed_at"] is not None

    # Unchecking any milestone immediately reverts status back to PENDING!
    p_reopen = await client.patch(
        f"/api/v1/academics/syllabus/{ch1_id}",
        headers=ah,
        json={"test_completed": False},
    )
    assert p_reopen.status_code == 200
    assert p_reopen.json()["status_label"] == "pending"
    assert p_reopen.json()["is_completed"] is False
    assert p_reopen.json()["missing_milestones"] == ["Chapter Test"]
    assert p_reopen.json()["completed_at"] is None

    # Re-complete Ch 1 so 1 of 4 Sem 1 Math chapters is completed (25.0%)
    await client.patch(
        f"/api/v1/academics/syllabus/{ch1_id}",
        headers=ah,
        json={"test_completed": True},
    )

    # 5. Student in 10th sees ONLY 10th syllabus (both Math & Science), read-only, NOT 9th!
    st_ov = (await client.get("/api/v1/academics/syllabus/overview", headers=sh)).json()
    assert st_ov["can_edit_chapters"] is False
    assert st_ov["can_manage_schedule"] is False
    assert cls_10["id"] in st_ov["class_subjects_map"]
    assert subj_math["id"] in st_ov["class_subjects_map"][cls_10["id"]]
    st_class_names = {c["class_name"] for c in st_ov["chapters"]}
    assert st_class_names == {"10th"}
    math_prog = next(p for p in st_ov["subject_progress"] if p["subject_code"] == "MATH")
    assert math_prog["teacher_display"] == "Math Teacher"
    assert math_prog["sem1_total"] == 4
    assert math_prog["sem1_completed"] == 1
    assert math_prog["sem1_pending"] == 3
    assert math_prog["sem1_completion_pct"] == 25.0

    sci_prog = next(p for p in st_ov["subject_progress"] if p["subject_code"] == "SCI")
    assert sci_prog["teacher_display"] == "Not Assigned"

    # Admin assigns a teacher to 10th Science via /syllabus/assign-teacher
    assign_res = await client.put(
        "/api/v1/academics/syllabus/assign-teacher",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_10["id"],
            "subject_id": subj_sci["id"],
            "teacher_id": teacher_id_str,
        },
    )
    assert assign_res.status_code == 200, assign_res.text
    assert assign_res.json()["teacher_name"] == "Math Teacher"

    ov_after_assign = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_10['id']}&subject_id={subj_sci['id']}",
            headers=ah,
        )
    ).json()
    assert ov_after_assign["subject_progress"][0]["teacher_display"] == "Math Teacher"

    # Student cannot modify chapters (403)
    st_patch = await client.patch(
        f"/api/v1/academics/syllabus/{ch1_id}",
        headers=sh,
        json={"reading_completed": False},
    )
    assert st_patch.status_code == 403

    # 6. Admin configures exact subject count for Class 10th (pinning only MATH -> 1 subject)
    pin_one = await client.put(
        "/api/v1/academics/syllabus/class-subjects",
        headers=ah,
        json={
            "class_id": cls_10["id"],
            "subject_ids": [subj_math["id"]],
        },
    )
    assert pin_one.status_code == 200, pin_one.text
    assert pin_one.json()["subject_count"] == 1
    assert pin_one.json()["has_custom_curriculum"] is True

    ov_pinned = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_10['id']}",
            headers=ah,
        )
    ).json()
    assert ov_pinned["class_custom_curriculum_map"][cls_10["id"]] is True
    assert ov_pinned["class_subjects_map"][cls_10["id"]] == [subj_math["id"]]
    assert [p["subject_code"] for p in ov_pinned["subject_progress"]] == ["MATH"]

    # Teacher cannot modify class subject counts (403)
    t_pin_forbid = await client.put(
        "/api/v1/academics/syllabus/class-subjects",
        headers=th,
        json={"class_id": cls_10["id"], "subject_ids": [subj_math["id"], subj_sci["id"]]},
    )
    assert t_pin_forbid.status_code == 403

    # Admin updates Class 10th subject count to 2 subjects (MATH + SCI)
    pin_two = await client.put(
        "/api/v1/academics/syllabus/class-subjects",
        headers=ah,
        json={
            "class_id": cls_10["id"],
            "subject_ids": [subj_math["id"], subj_sci["id"]],
        },
    )
    assert pin_two.status_code == 200
    assert pin_two.json()["subject_count"] == 2

    # 7. Admin overrides Syllabus Duration for Class 10th (Board class finishes earlier)
    cls_sched = await client.put(
        "/api/v1/academics/syllabus/semester-schedule",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_10["id"],
            "sem1_start_date": "2026-04-01",
            "sem1_end_date": "2026-07-31",  # 122 days for 10th Sem 1
            "sem2_start_date": "2026-08-01",
            "sem2_end_date": "2026-12-31",  # 153 days for 10th Sem 2
        },
    )
    assert cls_sched.status_code == 200, cls_sched.text
    assert cls_sched.json()["scope_level"] == "class"
    assert cls_sched.json()["sem1_total_days"] == 122
    assert cls_sched.json()["sem2_total_days"] == 153

    # Verify Class 10th gets 122-day Sem 1 division while Class 9th keeps 182-day school schedule
    ov_10_sched = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_10['id']}&subject_id={subj_math['id']}",
            headers=ah,
        )
    ).json()
    assert ov_10_sched["schedule"]["scope_level"] == "class"
    assert ov_10_sched["schedule"]["sem1_total_days"] == 122
    sem1_10_days = [c["allocated_days"] for c in ov_10_sched["chapters"] if c["semester"] == 1]
    assert sum(sem1_10_days) == 122

    ov_9_sched = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_9['id']}&subject_id={subj_math['id']}",
            headers=ah,
        )
    ).json()
    assert ov_9_sched["schedule"]["scope_level"] == "school"
    assert ov_9_sched["schedule"]["sem1_total_days"] == 182

    # Reset Class 10th override back to school default (182 days)
    del_cls_sched = await client.delete(
        f"/api/v1/academics/syllabus/semester-schedule?academic_session_id={sess['id']}&class_id={cls_10['id']}",
        headers=ah,
    )
    assert del_cls_sched.status_code == 200

    # 8. Weighted chapter division + exact custom start/end date override on a chapter
    # Give Ch 1 higher weight (planned_hours=13 vs 3*1=3 for others, or exact custom dates)
    p_custom = await client.patch(
        f"/api/v1/academics/syllabus/{ch1_id}",
        headers=ah,
        json={
            "planned_hours": 12,
            "custom_start_date": "2026-04-01",
            "custom_end_date": "2026-04-15",
        },
    )
    assert p_custom.status_code == 200, p_custom.text
    assert p_custom.json()["custom_start_date"] == "2026-04-01"
    assert p_custom.json()["custom_end_date"] == "2026-04-15"

    ov_custom = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_10['id']}&subject_id={subj_math['id']}",
            headers=ah,
        )
    ).json()
    ch1_view = next(c for c in ov_custom["chapters"] if c["id"] == ch1_id)
    assert ch1_view["is_custom_timing"] is True
    assert ch1_view["allocated_start_date"] == "2026-04-01"
    assert ch1_view["allocated_end_date"] == "2026-04-15"
    assert ch1_view["allocated_days"] == 15

    # Clear custom dates -> reverts to weighted proportional auto-division
    # (12 vs 4, 4, 4 -> 50% of 182 = 91 days!)
    p_clear = await client.patch(
        f"/api/v1/academics/syllabus/{ch1_id}",
        headers=ah,
        json={"clear_custom_dates": True},
    )
    assert p_clear.status_code == 200
    assert p_clear.json()["custom_start_date"] is None
    assert p_clear.json()["custom_end_date"] is None

    ov_weighted = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_10['id']}&subject_id={subj_math['id']}",
            headers=ah,
        )
    ).json()
    ch1_weighted = next(c for c in ov_weighted["chapters"] if c["id"] == ch1_id)
    assert ch1_weighted["is_custom_timing"] is False
    assert ch1_weighted["allocated_days"] == 91
    assert sum(c["allocated_days"] for c in ov_weighted["chapters"] if c["semester"] == 1) == 182

    # 9. Section-wise separate progress & section-scoped teacher RBAC (9th Neptune vs Uranus)
    sec_9_nep = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={"class_id": cls_9["id"], "name": "Neptune", "capacity": 40},
        )
    ).json()
    sec_9_ura = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={"class_id": cls_9["id"], "name": "Uranus", "capacity": 40},
        )
    ).json()

    # Allocate Math Teacher ONLY to 9th - Neptune Mathematics (NOT 9th - Uranus)
    alloc_9_nep = await client.post(
        "/api/v1/academics/allocations",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_9_nep["id"],
            "subject_id": subj_math["id"],
            "teacher_id": teacher_id_str,
            "weekly_periods": 5,
        },
    )
    assert alloc_9_nep.status_code == 201, alloc_9_nep.text

    ch_9_res = await client.post(
        "/api/v1/academics/syllabus",
        headers=th,
        json={
            "academic_session_id": sess["id"],
            "class_id": cls_9["id"],
            "subject_id": subj_math["id"],
            "semester": 1,
            "title": "Number Systems",
        },
    )
    assert ch_9_res.status_code == 201, ch_9_res.text
    ch_9_id = ch_9_res.json()["id"]

    # Teacher completes all 4 milestones for 9th - Neptune ONLY
    p_9_nep = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={
            "section_id": sec_9_nep["id"],
            "reading_completed": True,
            "notebook_completed": True,
            "test_completed": True,
            "unit_test_completed": True,
        },
    )
    assert p_9_nep.status_code == 200, p_9_nep.text
    assert p_9_nep.json()["section_id"] == sec_9_nep["id"]
    assert p_9_nep.json()["is_completed"] is True

    # Teacher CANNOT update 9th - Uranus because they are only assigned to 9th - Neptune (403)
    p_9_ura_forbid = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"section_id": sec_9_ura["id"], "reading_completed": True},
    )
    assert p_9_ura_forbid.status_code == 403

    # Admin overview shows Neptune at 100% (Math Teacher) and Uranus still at 0% (Not Assigned)
    ov_9_sec = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_9['id']}&subject_id={subj_math['id']}",
            headers=ah,
        )
    ).json()
    sec_rows_9 = {r["section_name"]: r for r in ov_9_sec["section_subject_progress"]}
    assert set(sec_rows_9.keys()) == {"Neptune", "Uranus"}
    assert sec_rows_9["Neptune"]["teacher_display"] == "Math Teacher"
    assert sec_rows_9["Neptune"]["sem1_completed"] == 1
    assert sec_rows_9["Neptune"]["sem1_completion_pct"] == 100.0
    assert sec_rows_9["Uranus"]["teacher_display"] == "Not Assigned"
    assert sec_rows_9["Uranus"]["sem1_completed"] == 0
    assert sec_rows_9["Uranus"]["sem1_completion_pct"] == 0.0

    # Per-chapter section_progress map also separates Neptune (True) vs Uranus (False)
    ch_9_detail = ov_9_sec["chapters"][0]
    assert ch_9_detail["section_progress"][sec_9_nep["id"]]["is_completed"] is True
    assert ch_9_detail["section_progress"][sec_9_ura["id"]]["is_completed"] is False
    assert ov_9_sec["subject_progress"][0]["sem1_completion_pct"] == 50.0

    # Direct section_id query filter returns Uranus's 0% pending state directly
    ov_9_ura_only = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_9['id']}&section_id={sec_9_ura['id']}&subject_id={subj_math['id']}",
            headers=ah,
        )
    ).json()
    assert ov_9_ura_only["chapters"][0]["is_completed"] is False
    assert ov_9_ura_only["summary"]["overall_completion_pct"] == 0.0

    # 10. Teacher marks chapter completion incrementally (25% -> 50% -> 75% -> 100%)
    # and CANNOT edit chapter title/timing or delete chapters (403)
    # Strict: teacher cannot un-mark a completed milestone (admin only)
    t_unmark = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"section_id": sec_9_nep["id"], "notebook_completed": False},
    )
    assert t_unmark.status_code == 403
    # Strict: teacher cannot re-mark an already-completed milestone
    t_dupe = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"section_id": sec_9_nep["id"], "reading_completed": True},
    )
    assert t_dupe.status_code == 409
    # Admin resets Neptune progress
    reset = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=ah,
        json={"section_id": sec_9_nep["id"], "completion_status": "not_started"},
    )
    assert reset.status_code == 200, reset.text
    assert reset.json()["chapter_completion_pct"] == 0.0
    # Strict: milestones must follow order (Chapter Test before Reading rejected)
    t_order = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"section_id": sec_9_nep["id"], "test_completed": True},
    )
    assert t_order.status_code == 400
    assert "Reading" in t_order.json()["detail"]
    # Strict: teacher must specify a section
    t_nosec = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"reading_completed": True},
    )
    assert t_nosec.status_code == 400

    p_step1 = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"section_id": sec_9_nep["id"], "reading_completed": True},
    )
    assert p_step1.status_code == 200
    assert p_step1.json()["chapter_completion_pct"] == 25.0
    assert p_step1.json()["is_completed"] is False
    assert p_step1.json()["updated_by_name"] == "Math Teacher"

    p_step2 = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"section_id": sec_9_nep["id"], "notebook_completed": True},
    )
    assert p_step2.status_code == 200
    assert p_step2.json()["chapter_completion_pct"] == 50.0

    p_step3 = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"section_id": sec_9_nep["id"], "test_completed": True},
    )
    assert p_step3.status_code == 200
    assert p_step3.json()["chapter_completion_pct"] == 75.0
    assert p_step3.json()["is_completed"] is False

    ov_t_prog = (
        await client.get(
            f"/api/v1/academics/syllabus/overview?class_id={cls_9['id']}&section_id={sec_9_nep['id']}&subject_id={subj_math['id']}",
            headers=th,
        )
    ).json()
    assert ov_t_prog["summary"]["milestone_progress_pct"] == 75.0
    assert ov_t_prog["summary"]["overall_completion_pct"] == 0.0

    # Teacher cannot rename chapter content, edit timing, or delete chapter (403)
    t_edit_title = await client.patch(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
        json={"title": "Teacher Unauthorized Rename"},
    )
    assert t_edit_title.status_code == 403

    t_del_ch = await client.delete(
        f"/api/v1/academics/syllabus/{ch_9_id}",
        headers=th,
    )
    assert t_del_ch.status_code == 403
