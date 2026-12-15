from __future__ import annotations

import base64
import csv
import io
import zipfile

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings

SIBLING_REPORT_CSV = "\n".join(
    [
        (
            "Sr No.,Admission No,Name,Father's Name,Mother's Name,Class,Section,"
            "Gender,Category,Financial,Status,Phone"
        ),
        "1,5083,Chetnay ,Rajbir,Manisha Rani,1st,Neptune,male,general,APL,active,8221983397",
        "2,548,Riya ,Rajbir,Manisha Rani,4th,Neptune,female,general,APL,active,9671979014",
        "3,5036,Seerat ,Gursewak Singh,Amandeep Kaur,LKG,Uranus,female,OBC,APL,active,9050516604",
        "4,5037,Samar,Gursewak Singh,Amandeep Kaur,UKG,Uranus,male,OBC,APL,active,9050516604",
        "5,5038,Simrat,Gursewak Singh,Amandeep Kaur,2nd,Uranus,female,OBC,APL,active,9050516604",
        "185,6,SUNNY undefined,Sandeep Kumar,,2nd,Uranus,male,General,apl,active,9306110081",
        "186,148,RUDRA undefined,SANDEEP KUMAR,,UKG,Uranus,male,General,apl,active,9991918178",
        ",,Total Students with Siblings: 7,,,,,,,,,",
    ]
)

NON_TEACHING_REPORT_CSV = "\n".join(
    [
        "Sr No,Name,Designation,Gender,Contact,Session",
        "1,Pawan Kumar,Clerk,Male,9306222237,",
        "2,Naveen,Clerk,Male,9017777037,",
    ]
)


def _csv_to_sparse_xlsx_b64(csv_text: str) -> str:
    reader = list(csv.reader(io.StringIO(csv_text.strip())))
    col_letters = [
        "A",
        "B",
        "C",
        "D",
        "E",
        "F",
        "G",
        "H",
        "I",
        "J",
        "K",
        "L",
        "M",
    ]

    def xml_esc(text: str) -> str:
        return (
            text.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace('"', "&quot;")
        )

    rows_xml: list[str] = []
    for r_idx, row in enumerate(reader, start=1):
        cells_xml: list[str] = []
        for c_idx, val in enumerate(row):
            if val == "" and r_idx > 1:
                continue
            ref = f"{col_letters[c_idx]}{r_idx}"
            cells_xml.append(f'<c r="{ref}" t="str"><v>{xml_esc(val)}</v></c>')
        rows_xml.append(f'<row r="{r_idx}">{"".join(cells_xml)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<sheetData>{''.join(rows_xml)}</sheetData>"
        "</worksheet>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return base64.b64encode(buf.getvalue()).decode("ascii")


async def _login_school_admin(client: AsyncClient, slug: str) -> dict[str, str]:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut International School",
            slug=slug,
            code=slug.upper()[:12],
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        admin = User(
            school_id=school.id,
            email=f"admin@{slug}.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="CIS Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        session.add(admin)
        await session.commit()

    resp = await client.post(
        "/api/v1/auth/login",
        json={
            "email": f"admin@{slug}.edu",
            "password": "AdminPass#2026!",
            "school_slug": slug,
        },
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_sibling_report_excel_import_profile_link_unlink(client: AsyncClient) -> None:
    headers = await _login_school_admin(client, "cis-sib-test")
    xlsx_b64 = _csv_to_sparse_xlsx_b64(SIBLING_REPORT_CSV)

    imp = await client.post(
        "/api/v1/academics/students/siblings/import",
        headers=headers,
        json={"xlsx_base64": xlsx_b64, "mode": "upsert"},
    )
    assert imp.status_code == 200, imp.text
    body = imp.json()
    assert body["created_count"] == 7
    assert body["error_count"] == 0

    sib_res = await client.get("/api/v1/academics/students/siblings", headers=headers)
    assert sib_res.status_code == 200, sib_res.text
    sib_data = sib_res.json()
    assert sib_data["total_sibling_students"] == 7
    assert sib_data["total_families"] == 3
    assert sib_data["verified_students_count"] == 7
    assert sib_data["three_plus_families_count"] == 1

    names_by_adm = {s["admission_no"]: s["full_name"] for s in sib_data["students"]}
    assert names_by_adm["6"] == "SUNNY"
    assert names_by_adm["148"] == "RUDRA"

    sunny_id = next(s["id"] for s in sib_data["students"] if s["admission_no"] == "6")
    prof = await client.get(f"/api/v1/academics/students/{sunny_id}/profile", headers=headers)
    assert prof.status_code == 200, prof.text
    prof_sibs = prof.json()["siblings"]
    assert len(prof_sibs) == 1
    assert prof_sibs[0]["admission_no"] == "148"
    assert prof_sibs[0]["full_name"] == "RUDRA"

    # Manually link two newly admitted siblings with distinct parent spellings
    s1 = await client.post(
        "/api/v1/academics/students",
        headers=headers,
        json={
            "admission_no": "9001",
            "full_name": "Aarav Sharma",
            "father_name": "R. K. Sharma",
            "admission_date": "2026-04-01",
        },
    )
    s2 = await client.post(
        "/api/v1/academics/students",
        headers=headers,
        json={
            "admission_no": "9002",
            "full_name": "Anaya Sharma",
            "father_name": "Rajesh Kumar Sharma",
            "admission_date": "2026-04-01",
        },
    )
    assert s1.status_code == 201 and s2.status_code == 201
    s1_id = s1.json()["id"]
    s2_id = s2.json()["id"]

    link_res = await client.post(
        "/api/v1/academics/students/siblings/link",
        headers=headers,
        json={"student_ids": [s1_id, s2_id]},
    )
    assert link_res.status_code == 200, link_res.text
    assert link_res.json()["linked_count"] == 2

    after_link = await client.get("/api/v1/academics/students/siblings", headers=headers)
    assert after_link.json()["total_families"] == 4
    assert after_link.json()["total_sibling_students"] == 9

    unlink_res = await client.post(
        f"/api/v1/academics/students/{s2_id}/siblings/unlink",
        headers=headers,
    )
    assert unlink_res.status_code == 200, unlink_res.text

    after_unlink = await client.get("/api/v1/academics/students/siblings", headers=headers)
    assert after_unlink.json()["total_families"] == 3
    assert after_unlink.json()["total_sibling_students"] == 7


@pytest.mark.asyncio
async def test_non_teaching_staff_excel_and_csv_upsert(client: AsyncClient) -> None:
    headers = await _login_school_admin(client, "cis-nt-test")
    xlsx_b64 = _csv_to_sparse_xlsx_b64(NON_TEACHING_REPORT_CSV)

    imp = await client.post(
        "/api/v1/academics/staff/import-csv",
        headers=headers,
        json={
            "xlsx_base64": xlsx_b64,
            "mode": "upsert",
            "staff_category": "non_teacher",
        },
    )
    assert imp.status_code == 200, imp.text
    assert imp.json()["created_count"] == 2
    assert imp.json()["error_count"] == 0

    staff_res = await client.get("/api/v1/academics/staff", headers=headers)
    assert staff_res.status_code == 200, staff_res.text
    staff_rows = staff_res.json()
    assert len(staff_rows) == 2

    by_name = {r["full_name"]: r for r in staff_rows}
    assert by_name["Pawan Kumar"]["designation"] == "Clerk"
    assert by_name["Pawan Kumar"]["designation_category"] == "non_teacher"
    assert by_name["Pawan Kumar"]["teacher_id"] is None
    assert by_name["Pawan Kumar"]["department"] == "Administration"
    assert by_name["Pawan Kumar"]["phone"] == "9306222237"
    assert by_name["Pawan Kumar"]["gender"] == "Male"

    assert by_name["Naveen"]["designation"] == "Clerk"
    assert by_name["Naveen"]["designation_category"] == "non_teacher"
    assert by_name["Naveen"]["teacher_id"] is None
    assert by_name["Naveen"]["phone"] == "9017777037"

    # Re-importing with an updated contact number updates in-place instead of duplicating
    updated_csv = NON_TEACHING_REPORT_CSV.replace("9017777037", "9998887776")
    imp2 = await client.post(
        "/api/v1/academics/staff/import-csv",
        headers=headers,
        json={
            "csv_text": updated_csv,
            "mode": "upsert",
            "staff_category": "non_teacher",
        },
    )
    assert imp2.status_code == 200, imp2.text
    assert imp2.json()["created_count"] == 0
    assert imp2.json()["updated_count"] == 2

    staff_res2 = await client.get("/api/v1/academics/staff", headers=headers)
    by_name2 = {r["full_name"]: r for r in staff_res2.json()}
    assert len(by_name2) == 2
    assert by_name2["Naveen"]["phone"] == "9998887776"


@pytest.mark.asyncio
async def test_multi_subject_examination_schedule_matrix_and_batch_workflow(
    client: AsyncClient,
) -> None:
    headers = await _login_school_admin(client, "cis-multiexam")

    # Seed subjects and 2 students in 6th - Neptune via bulk student import
    students_csv = "\n".join(
        [
            "Sr No.,Admission No,Name,Class,Section,Gender,Contact No.,Father Name,Mother Name",
            "1,601,Aarav Verma,6th,Neptune,male,9876543210,Rajesh Verma,Sunita",
            "2,602,Diya Verma,6th,Neptune,female,9876543210,Rajesh Verma,Sunita",
        ]
    )
    st_imp = await client.post(
        "/api/v1/academics/students/import-csv",
        headers=headers,
        json={"csv_text": students_csv, "mode": "upsert"},
    )
    assert st_imp.status_code == 200, st_imp.text

    for code, sname in [
        ("ENG", "English"),
        ("HI", "Hindi"),
        ("MATH", "Mathematics"),
        ("SCI", "Science"),
        ("SST", "SST"),
        ("ENG_ORAL", "English Oral"),
    ]:
        sr = await client.post(
            "/api/v1/academics/subjects",
            headers=headers,
            json={"code": code, "name": sname, "subject_type": "core"},
        )
        assert sr.status_code == 201, sr.text

    sessions = (await client.get("/api/v1/academics/sessions", headers=headers)).json()
    sections = (await client.get("/api/v1/academics/sections", headers=headers)).json()
    atypes = (await client.get("/api/v1/examinations/assessment-types", headers=headers)).json()

    sec_id = sections[0]["id"]
    sess_id = sessions[0]["id"]
    ut_type_id = atypes[0]["id"]

    # Grade 6 curriculum should automatically include the 5 core subjects and exclude "English Oral"
    sec_subjs = await client.get(
        f"/api/v1/examinations/sections/{sec_id}/subjects", headers=headers
    )
    assert sec_subjs.status_code == 200, sec_subjs.text
    rec_names = [s["name"] for s in sec_subjs.json()["subjects"]]
    assert set(rec_names) == {"English", "Hindi", "Mathematics", "Science", "SST"}
    assert "English Oral" not in rec_names

    # Schedule "Unit Test 1" across ALL 5 subjects of 6th - Neptune in one request
    sched = await client.post(
        "/api/v1/examinations/assessments/schedule",
        headers=headers,
        json={
            "academic_session_id": sess_id,
            "assessment_type_id": ut_type_id,
            "name": "Unit Test 1",
            "scope": "section",
            "section_id": sec_id,
            "max_marks": "50.00",
            "passing_marks": "20.00",
            "assessment_date": "2026-12-15",
        },
    )
    assert sched.status_code == 201, sched.text
    assert sched.json()["total_assessments_count"] == 5

    # Load full-class multi-subject matrix (2 students x 5 subjects)
    mat = await client.get(
        f"/api/v1/examinations/assessments/matrix?section_id={sec_id}&name=Unit+Test+1",
        headers=headers,
    )
    assert mat.status_code == 200, mat.text
    mat_data = mat.json()
    assert len(mat_data["subjects"]) == 5
    assert len(mat_data["students"]) == 2

    # Enter marks across all 5 subjects for first student
    st0_id = mat_data["students"][0]["student_id"]
    matrix_entries = [
        {
            "assessment_id": sub["assessment_id"],
            "student_id": st0_id,
            "status": "present",
            "marks_obtained": "45.00",
        }
        for sub in mat_data["subjects"]
    ]
    save_mat = await client.put(
        "/api/v1/examinations/assessments/matrix",
        headers=headers,
        json={"entries": matrix_entries},
    )
    assert save_mat.status_code == 200, save_mat.text
    assert save_mat.json()["saved_count"] == 5

    # Batch workflow: Submit -> Review -> Approve -> Publish all 5 subject papers together
    all_aids = [sub["assessment_id"] for sub in mat_data["subjects"]]
    for action, expected_status in [
        ("submit", "submitted"),
        ("review", "reviewed"),
        ("approve", "approved"),
        ("publish", "published"),
    ]:
        wf = await client.post(
            "/api/v1/examinations/assessments/batch-workflow",
            headers=headers,
            json={"assessment_ids": all_aids, "action": action},
        )
        assert wf.status_code == 200, wf.text
        assert len(wf.json()) == 5
        assert all(item["status"] == expected_status for item in wf.json())


@pytest.mark.asyncio
async def test_subject_add_and_delete_by_admin_and_super_admin_only(
    client: AsyncClient,
) -> None:
    admin_headers = await _login_school_admin(client, "cis-subj-rbac")

    # Also provision a Super Admin and a Teacher in the same school
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        from sqlalchemy import select

        school = (
            await session.execute(select(School).where(School.slug == "cis-subj-rbac"))
        ).scalar_one()
        super_u = User(
            school_id=None,
            email="super@cis-subj-rbac.edu",
            password_hash=hash_password("SuperPass#2026!"),
            full_name="Platform Super Admin",
            primary_role="super_admin",
            is_platform_admin=True,
            is_active=True,
        )
        teacher_u = User(
            school_id=school.id,
            email="teacher@cis-subj-rbac.edu",
            password_hash=hash_password("TeacherPass#2026!"),
            full_name="Class Teacher",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([super_u, teacher_u])
        await session.commit()

    sa_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "super@cis-subj-rbac.edu", "password": "SuperPass#2026!"},
    )
    assert sa_login.status_code == 200, sa_login.text
    super_headers = {"Authorization": f"Bearer {sa_login.json()['access_token']}"}

    t_login = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher@cis-subj-rbac.edu",
            "password": "TeacherPass#2026!",
            "school_slug": "cis-subj-rbac",
        },
    )
    assert t_login.status_code == 200, t_login.text
    teacher_headers = {"Authorization": f"Bearer {t_login.json()['access_token']}"}

    # 1. School Admin adds a subject without passing explicit code (auto-code generated)
    c1 = await client.post(
        "/api/v1/academics/subjects",
        headers=admin_headers,
        json={"name": "Computer Science"},
    )
    assert c1.status_code == 201, c1.text
    subj1_id = c1.json()["id"]
    assert c1.json()["code"] == "COMPUTER_SCIENCE"

    # Duplicate subject name rejected with 409
    dup = await client.post(
        "/api/v1/academics/subjects",
        headers=admin_headers,
        json={"name": "computer science"},
    )
    assert dup.status_code == 409

    # 2. Super Admin adds another subject
    c2 = await client.post(
        "/api/v1/academics/subjects",
        headers=super_headers,
        json={"name": "Punjabi", "code": "PUN"},
    )
    assert c2.status_code == 201, c2.text
    subj2_id = c2.json()["id"]

    # 3. Teacher is blocked from adding or deleting subjects (403)
    t_add = await client.post(
        "/api/v1/academics/subjects",
        headers=teacher_headers,
        json={"name": "Unauthorized Subject"},
    )
    assert t_add.status_code == 403

    t_del = await client.delete(
        f"/api/v1/academics/subjects/{subj1_id}",
        headers=teacher_headers,
    )
    assert t_del.status_code == 403

    # 4. School Admin deletes Computer Science, Super Admin deletes Punjabi
    d1 = await client.delete(
        f"/api/v1/academics/subjects/{subj1_id}",
        headers=admin_headers,
    )
    assert d1.status_code == 200, d1.text

    d2 = await client.delete(
        f"/api/v1/academics/subjects/{subj2_id}",
        headers=super_headers,
    )
    assert d2.status_code == 200, d2.text

    remaining = await client.get("/api/v1/academics/subjects", headers=admin_headers)
    rem_ids = {s["id"] for s in remaining.json()}
    assert subj1_id not in rem_ids
    assert subj2_id not in rem_ids


@pytest.mark.asyncio
async def test_transportation_five_tabs_end_to_end(client: AsyncClient) -> None:
    headers = await _login_school_admin(client, "cis-transport-5tabs")

    # Seed 2 students to test bulk bus allocation
    csv_text = "\n".join(
        [
            "Sr No.,Admission No,Name,Class,Section,Gender,Contact No.,Father Name,Mother Name",
            "1,TR-101,Aarav Malik,4th,Uranus,male,9812000101,Rakesh Malik,Sunita Malik",
            "2,TR-102,Siya Malik,2nd,Neptune,female,9812000101,Rakesh Malik,Sunita Malik",
        ]
    )
    imp = await client.post(
        "/api/v1/academics/students/import-csv",
        headers=headers,
        json={"csv_text": csv_text, "mode": "upsert"},
    )
    assert imp.status_code == 200, imp.text
    students_res = await client.get("/api/v1/academics/students", headers=headers)
    student_ids = [s["id"] for s in students_res.json()]
    assert len(student_ids) == 2

    # 1. Manage Bus tab: create bus, list fleet, update status
    bus_res = await client.post(
        "/api/v1/operations/transport/buses",
        headers=headers,
        json={
            "bus_number": "BUS-07",
            "registration_no": "HR-55-AB-7707",
            "driver_name": "Satpal Singh",
            "driver_phone": "9812345678",
            "conductor_name": "Ramesh Kumar",
            "conductor_phone": "9812345679",
            "capacity": 42,
            "fuel_type": "Diesel",
            "insurance_expiry": "2027-06-30",
            "fitness_expiry": "2027-05-15",
            "status": "active",
        },
    )
    assert bus_res.status_code == 201, bus_res.text
    bus_id = bus_res.json()["id"]

    # 2. Bus Routes tab: create route linked to BUS-07 (auto-inherits vehicle/driver/capacity)
    route_res = await client.post(
        "/api/v1/operations/transport/routes",
        headers=headers,
        json={
            "route_code": "RT-NORTH-07",
            "route_name": "North Sector Express",
            "bus_id": bus_id,
            "start_point": "Model Town Gate",
            "end_point": "CIS Main Campus",
            "monthly_fee": "1200.00",
        },
    )
    assert route_res.status_code == 201, route_res.text
    route_id = route_res.json()["id"]
    routes_list = (
        await client.get("/api/v1/operations/transport/routes", headers=headers)
    ).json()
    assert len(routes_list) == 1
    assert routes_list[0]["bus_number"] == "BUS-07"
    assert routes_list[0]["vehicle_number"] == "HR-55-AB-7707"
    assert routes_list[0]["driver_name"] == "Satpal Singh"
    assert routes_list[0]["capacity"] == 42

    # 3. Bus Charges tab: assign location-specific monthly charge
    charge_res = await client.post(
        "/api/v1/operations/transport/charges",
        headers=headers,
        json={
            "route_id": route_id,
            "location_name": "Sector 14 Chowk",
            "distance_km": "6.50",
            "monthly_charge": "1450.00",
            "pickup_time": "07:20 AM",
            "drop_time": "02:35 PM",
        },
    )
    assert charge_res.status_code == 201, charge_res.text
    stop_id = charge_res.json()["id"]

    # 4. Bus Schedule tab: create both a trip schedule and a maintenance log
    trip_res = await client.post(
        "/api/v1/operations/transport/schedules",
        headers=headers,
        json={
            "record_type": "trip_schedule",
            "bus_id": bus_id,
            "route_id": route_id,
            "shift_label": "Morning Pickup",
            "departure_time": "07:05 AM",
            "arrival_time": "07:50 AM",
            "status": "active",
        },
    )
    assert trip_res.status_code == 201, trip_res.text

    maint_res = await client.post(
        "/api/v1/operations/transport/schedules",
        headers=headers,
        json={
            "record_type": "maintenance",
            "bus_id": bus_id,
            "maintenance_type": "Brake Pad & Oil Service",
            "scheduled_date": "2026-12-20",
            "cost": "4500.00",
            "status": "scheduled",
        },
    )
    assert maint_res.status_code == 201, maint_res.text
    maint_id = maint_res.json()["id"]

    done_maint = await client.patch(
        f"/api/v1/operations/transport/schedules/{maint_id}",
        headers=headers,
        json={"status": "completed"},
    )
    assert done_maint.status_code == 200, done_maint.text

    schedules_maint = (
        await client.get(
            "/api/v1/operations/transport/schedules?record_type=maintenance",
            headers=headers,
        )
    ).json()
    assert len(schedules_maint) == 1
    assert schedules_maint[0]["status"] == "completed"

    # 5. Allocate Students to Bus tab: bulk allocate 2 students using stop_id
    alloc_res = await client.post(
        "/api/v1/operations/transport/allocations/bulk",
        headers=headers,
        json={
            "route_id": route_id,
            "student_ids": student_ids,
            "stop_id": stop_id,
        },
    )
    assert alloc_res.status_code == 201, alloc_res.text
    assert alloc_res.json()["allocated_count"] == 2
    assert alloc_res.json()["monthly_fee"] == "1450.00"

    alloc_list = (
        await client.get("/api/v1/operations/transport/allocations", headers=headers)
    ).json()
    assert len(alloc_list) == 2
    assert all(a["pickup_stop"] == "Sector 14 Chowk" for a in alloc_list)
    assert all(a["monthly_fee"] == "1450.00" for a in alloc_list)
    assert all(a["bus_number"] == "BUS-07" for a in alloc_list)

    # Verify fleet report reflects live occupancy & monthly revenue (2 * 1450 = 2900.00)
    fleet = (await client.get("/api/v1/operations/transport/buses", headers=headers)).json()
    assert fleet[0]["allocated_students_count"] == 2
    assert fleet[0]["available_seats"] == 40
    assert fleet[0]["monthly_revenue"] == "2900.00"

    # Unassign one student
    unassign = await client.delete(
        f"/api/v1/operations/transport/allocations/{alloc_list[0]['id']}",
        headers=headers,
    )
    assert unassign.status_code == 200, unassign.text
    remaining_allocs = (
        await client.get("/api/v1/operations/transport/allocations", headers=headers)
    ).json()
    assert len(remaining_allocs) == 1

