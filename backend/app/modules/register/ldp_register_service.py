"""Backend service for Register #3: LDP Observation Register (Duty Roster & 15-Mark Sheet)."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    Enrollment,
    SchoolClass,
    Section,
    Staff,
    Student,
    StudentBehaviourRecord,
    Subject,
    Teacher,
)
from app.modules.academics.scopes import (
    assert_can_access_student,
    get_teacher_assigned_section_ids,
    get_teacher_profile,
)
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.rbac.evaluator import compute_effective_access
from app.modules.register.models import LDP_REGISTER_PAGE_TYPES, LdpObservationSheet
from app.modules.register.schemas import LdpSheetUpsertPayload
from app.modules.register.service import (
    is_register_inspector,
    normalize_sheet_key,
    require_school_id,
    resolve_active_session,
)
from app.modules.register.subject_diary_service import (
    _clean_person_name,
    _load_sorted_section_students,
)

LDP_RUBRIC_CRITERIA: tuple[tuple[str, str, float], ...] = (
    ("entry_on_stage", "Entry On Stage", 2.0),
    ("intro", "Intro", 2.0),
    ("topical_statement", "Topical Statement", 2.0),
    ("body_of_talk", "Body Of Talk/Speech", 2.0),
    ("stage_presence", "Stage Presence", 2.0),
    ("eloquence", "Eloquence", 2.0),
    ("delivery", "Performance/Delivery", 3.0),
)

LDP_DUTIES_DEFAULT: tuple[str, ...] = (
    "Anchoring",
    "Prayer",
    "Mantras With Meaning",
    "Pledge",
    "School Pledge",
    "Oath For Student",
    "Preamble",
    "Thought",
    "Self Intro.",
    "Conversation",
    "Poem",
    "Story",
    "Manifestation",
    "Summary Of Chp.",
    "Daily Routine",
    "Subject Quiz",
    "Officer Like Qualities",
    "Description",
    "Mastering The Concept",
)


def _serialize_ldp_sheet(row: LdpObservationSheet) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "section_id": str(row.section_id),
        "page_type": row.page_type,
        "sheet_key": row.sheet_key,
        "title": row.title,
        "sheet_date": row.sheet_date.isoformat() if row.sheet_date else None,
        "month_label": row.month_label,
        "columns_json": row.columns_json or [],
        "entries_json": row.entries_json or {},
        "meta_json": row.meta_json or {},
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


async def _resolve_section_ldp_access(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
) -> tuple[Section, SchoolClass, AcademicSession, str, str, bool, bool]:
    """Verify read access to a section's LDP Register and compute can_edit."""
    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)

    row = (
        await session.execute(
            select(Section, SchoolClass)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id, Section.id == section_id)
        )
    ).first()
    if row is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Section Not Found",
            detail="Requested class section was not found.",
        )
    sec, cls = row

    incharge_name = "—"
    if sec.class_teacher_id is not None:
        raw_inc = (
            await session.execute(
                select(Staff.full_name)
                .join(Teacher, Teacher.staff_id == Staff.id)
                .where(Teacher.school_id == school_id, Teacher.id == sec.class_teacher_id)
            )
        ).scalar_one_or_none()
        if raw_inc:
            incharge_name = _clean_person_name(raw_inc) or "—"

    ldp_t_row = (
        await session.execute(
            select(Staff.full_name)
            .select_from(ClassSubject)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .join(Teacher, Teacher.id == ClassSubject.teacher_id)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(
                ClassSubject.school_id == school_id,
                ClassSubject.academic_session_id == acad_session.id,
                ClassSubject.section_id == sec.id,
                (Subject.code.ilike("ldp%")) | (Subject.name.ilike("%ldp%")),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    ldp_teacher_name = _clean_person_name(ldp_t_row) if ldp_t_row else incharge_name

    inspector = is_register_inspector(principal)
    assigned_sec_ids = await get_teacher_assigned_section_ids(session, school_id, principal.user.id)
    is_assigned_teacher = sec.id in assigned_sec_ids

    if not is_assigned_teacher and not inspector:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Access Restricted",
            detail=(
                "Only teachers assigned to this class section, Principal, or Admin "
                "can access its LDP Observation Register."
            ),
        )

    can_edit = bool(
        is_assigned_teacher
        or principal.user.is_platform_admin
        or principal.user.primary_role in {"super_admin", "school_admin", "principal"}
    )
    return sec, cls, acad_session, incharge_name, ldp_teacher_name, can_edit, inspector


async def list_accessible_ldp_sections(
    session: AsyncSession, principal: AuthPrincipal
) -> dict[str, Any]:
    """Return all class sections whose LDP Register is accessible to the current user."""
    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)
    inspector = is_register_inspector(principal)
    my_teacher = await get_teacher_profile(session, school_id, principal.user.id)

    stmt = (
        select(Section, SchoolClass)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .where(Section.school_id == school_id)
        .order_by(SchoolClass.numeric_order.asc(), Section.name.asc())
    )
    if not inspector:
        if my_teacher is None:
            return {
                "active_session": {
                    "id": str(acad_session.id),
                    "name": acad_session.name,
                    "start_date": acad_session.start_date.isoformat(),
                    "end_date": acad_session.end_date.isoformat(),
                },
                "is_inspector": False,
                "sections": [],
            }
        assigned_sec_ids = await get_teacher_assigned_section_ids(
            session, school_id, principal.user.id
        )
        if not assigned_sec_ids:
            return {
                "active_session": {
                    "id": str(acad_session.id),
                    "name": acad_session.name,
                    "start_date": acad_session.start_date.isoformat(),
                    "end_date": acad_session.end_date.isoformat(),
                },
                "is_inspector": False,
                "sections": [],
            }
        stmt = stmt.where(Section.id.in_(assigned_sec_ids))

    sec_rows = (await session.execute(stmt)).all()
    if not sec_rows:
        return {
            "active_session": {
                "id": str(acad_session.id),
                "name": acad_session.name,
                "start_date": acad_session.start_date.isoformat(),
                "end_date": acad_session.end_date.isoformat(),
            },
            "is_inspector": inspector,
            "sections": [],
        }

    sec_ids = [s.id for s, _c in sec_rows]
    incharge_map: dict[uuid.UUID, str] = {}
    t_ids = [s.class_teacher_id for s, _c in sec_rows if s.class_teacher_id is not None]
    if t_ids:
        t_rows = (
            await session.execute(
                select(Teacher.id, Staff.full_name)
                .join(Staff, Staff.id == Teacher.staff_id)
                .where(Teacher.school_id == school_id, Teacher.id.in_(t_ids))
            )
        ).all()
        incharge_map = {tid: _clean_person_name(nm) or "—" for tid, nm in t_rows}

    ldp_t_rows = (
        await session.execute(
            select(ClassSubject.section_id, Staff.full_name)
            .select_from(ClassSubject)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .join(Teacher, Teacher.id == ClassSubject.teacher_id)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(
                ClassSubject.school_id == school_id,
                ClassSubject.academic_session_id == acad_session.id,
                ClassSubject.section_id.in_(sec_ids),
                (Subject.code.ilike("ldp%")) | (Subject.name.ilike("%ldp%")),
            )
        )
    ).all()
    ldp_t_map = {sid: _clean_person_name(nm) for sid, nm in ldp_t_rows if nm}

    enr_counts = dict(
        (
            await session.execute(
                select(Enrollment.section_id, func.count(Enrollment.id))
                .join(Student, Student.id == Enrollment.student_id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.academic_session_id == acad_session.id,
                    Enrollment.section_id.in_(sec_ids),
                    Enrollment.status == "active",
                    Student.status == "active",
                )
                .group_by(Enrollment.section_id)
            )
        ).all()
    )

    sheet_counts_rows = (
        await session.execute(
            select(
                LdpObservationSheet.section_id,
                LdpObservationSheet.page_type,
                func.count(LdpObservationSheet.id),
            )
            .where(
                LdpObservationSheet.school_id == school_id,
                LdpObservationSheet.academic_session_id == acad_session.id,
                LdpObservationSheet.section_id.in_(sec_ids),
            )
            .group_by(LdpObservationSheet.section_id, LdpObservationSheet.page_type)
        )
    ).all()
    counts_map: dict[tuple[uuid.UUID, str], int] = {
        (sid, pt): int(cnt) for sid, pt, cnt in sheet_counts_rows
    }

    sections_out: list[dict[str, Any]] = []
    for sec, cls in sec_rows:
        inc_nm = incharge_map.get(sec.class_teacher_id, "—") if sec.class_teacher_id else "—"
        sections_out.append(
            {
                "section_id": str(sec.id),
                "class_id": str(cls.id),
                "class_name": cls.name,
                "section_name": sec.name,
                "label": f"{cls.name} - {sec.name}",
                "incharge_name": inc_nm,
                "ldp_teacher_name": ldp_t_map.get(sec.id) or inc_nm,
                "student_count": int(enr_counts.get(sec.id, 0)),
                "duty_sheets_count": counts_map.get((sec.id, "duty_roster"), 0),
                "observation_sheets_count": counts_map.get((sec.id, "observation"), 0),
                "can_edit": True,
            }
        )

    return {
        "active_session": {
            "id": str(acad_session.id),
            "name": acad_session.name,
            "start_date": acad_session.start_date.isoformat(),
            "end_date": acad_session.end_date.isoformat(),
        },
        "is_inspector": inspector,
        "sections": sections_out,
    }


async def get_ldp_section_workspace(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
) -> dict[str, Any]:
    """Return section roster, saved monthly Duty Roster sheets, and dated Observation sheets."""
    school_id = require_school_id(principal)
    (
        sec,
        cls,
        acad_session,
        inc_name,
        ldp_t_name,
        can_edit,
        inspector,
    ) = await _resolve_section_ldp_access(session, principal, section_id)

    students = await _load_sorted_section_students(session, school_id, acad_session.id, sec.id)

    rows = (
        (
            await session.execute(
                select(LdpObservationSheet)
                .where(
                    LdpObservationSheet.school_id == school_id,
                    LdpObservationSheet.academic_session_id == acad_session.id,
                    LdpObservationSheet.section_id == sec.id,
                )
                .order_by(
                    LdpObservationSheet.sheet_date.desc().nulls_last(),
                    LdpObservationSheet.updated_at.desc(),
                )
            )
        )
        .scalars()
        .all()
    )

    duty_sheets = [_serialize_ldp_sheet(r) for r in rows if r.page_type == "duty_roster"]
    obs_sheets = [_serialize_ldp_sheet(r) for r in rows if r.page_type == "observation"]

    teacher_rows = (
        await session.execute(
            select(Teacher.id, Staff.full_name, Staff.employee_code, Staff.designation)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(
                Teacher.school_id == school_id,
                Staff.employment_status == "active",
            )
            .order_by(Staff.full_name.asc())
        )
    ).all()
    teachers_list = [
        {
            "teacher_id": str(tid),
            "full_name": _clean_person_name(nm) or nm,
            "employee_code": code,
            "designation": desig,
        }
        for tid, nm, code, desig in teacher_rows
    ]

    return {
        "active_session": {
            "id": str(acad_session.id),
            "name": acad_session.name,
            "start_date": acad_session.start_date.isoformat(),
            "end_date": acad_session.end_date.isoformat(),
        },
        "section": {
            "section_id": str(sec.id),
            "class_id": str(cls.id),
            "class_name": cls.name,
            "section_name": sec.name,
            "label": f"{cls.name} - {sec.name}",
            "incharge_name": inc_name,
            "ldp_teacher_name": ldp_t_name,
            "can_edit": can_edit,
            "is_inspector": inspector,
        },
        "students": students,
        "teachers": teachers_list,
        "duty_sheets": duty_sheets,
        "observation_sheets": obs_sheets,
    }


async def upsert_ldp_sheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    page_type: str,
    sheet_key: str,
    payload: LdpSheetUpsertPayload,
) -> dict[str, Any]:
    if page_type not in LDP_REGISTER_PAGE_TYPES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid LDP Sheet Type",
            detail=f"Unsupported LDP sheet type '{page_type}'.",
        )
    school_id = require_school_id(principal)
    sec, _cls, acad_session, _inc, _ldp_t, can_edit, _insp = await _resolve_section_ldp_access(
        session, principal, section_id
    )
    if not can_edit:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only LDP Register",
            detail="You do not have edit permissions for this section's LDP Register.",
        )

    clean_key = normalize_sheet_key(sheet_key)
    existing = (
        await session.execute(
            select(LdpObservationSheet).where(
                LdpObservationSheet.school_id == school_id,
                LdpObservationSheet.academic_session_id == acad_session.id,
                LdpObservationSheet.section_id == sec.id,
                LdpObservationSheet.page_type == page_type,
                LdpObservationSheet.sheet_key == clean_key,
            )
        )
    ).scalar_one_or_none()

    if existing is None:
        existing = LdpObservationSheet(
            school_id=school_id,
            academic_session_id=acad_session.id,
            section_id=sec.id,
            page_type=page_type,
            sheet_key=clean_key,
        )
        session.add(existing)

    existing.title = payload.title.strip()
    existing.sheet_date = payload.sheet_date
    existing.month_label = payload.month_label.strip()
    existing.columns_json = payload.columns_json
    existing.entries_json = payload.entries_json
    existing.meta_json = payload.meta_json
    existing.updated_by_user_id = principal.user.id

    await session.flush()

    if page_type == "observation":
        obs_rows = (payload.entries_json or {}).get("rows") or []
        present_remarks_count = sum(
            1
            for r in obs_rows
            if isinstance(r, dict)
            and not r.get("is_absent")
            and str(r.get("remark") or "").strip()
        )
        if present_remarks_count < 4:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_type="ldp_remarks_required",
                title="Remarks Required",
                detail=(
                    "Please enter at least 4 remarks for present students before submitting "
                    f"the LDP observation mark sheet (currently {present_remarks_count}/4 filled)."
                ),
            )
        obs_date = payload.sheet_date or date.today()
        section_students = await _load_sorted_section_students(
            session, school_id, acad_session.id, sec.id
        )
        by_id = {str(st["student_id"]): st for st in section_students}
        by_name = {
            _clean_person_name(str(st["display_name"])).lower(): st for st in section_students
        }
        for raw_row in obs_rows:
            if not isinstance(raw_row, dict) or not raw_row.get("is_absent"):
                continue
            sid_val = str(raw_row.get("student_id") or "").strip()
            name_val = _clean_person_name(str(raw_row.get("name") or "")).lower()
            matched_st = by_id.get(sid_val) or (by_name.get(name_val) if name_val else None)
            if matched_st is None:
                continue
            target_sid = uuid.UUID(str(matched_st["student_id"]))
            task_label = str(raw_row.get("task") or "LDP Duty").strip() or "LDP Duty"
            deduct_title = f"LDP Duty Absent — {task_label}"[:160]
            already = (
                await session.execute(
                    select(StudentBehaviourRecord.id).where(
                        StudentBehaviourRecord.school_id == school_id,
                        StudentBehaviourRecord.academic_session_id == acad_session.id,
                        StudentBehaviourRecord.student_id == target_sid,
                        StudentBehaviourRecord.observed_date == obs_date,
                        StudentBehaviourRecord.title == deduct_title,
                    )
                )
            ).scalar_one_or_none()
            if already is None:
                repl_name = str(raw_row.get("replacement_name") or "").strip()
                remarks_txt = (
                    f"Absent for assigned LDP duty ({task_label}) on {obs_date.isoformat()}."
                )
                if repl_name:
                    remarks_txt += f" Replaced by {repl_name}."
                session.add(
                    StudentBehaviourRecord(
                        school_id=school_id,
                        academic_session_id=acad_session.id,
                        student_id=target_sid,
                        section_id=sec.id,
                        observed_date=obs_date,
                        category="discipline",
                        evaluation_type="needs_improvement",
                        rating=2,
                        score_delta=-1,
                        title=deduct_title,
                        remarks=remarks_txt[:500],
                        recorded_by_user_id=principal.user.id,
                        approval_status="approved",
                    )
                )
        await session.flush()

    await session.refresh(existing)
    return _serialize_ldp_sheet(existing)


async def delete_ldp_sheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    page_type: str,
    sheet_key: str,
) -> dict[str, Any]:
    school_id = require_school_id(principal)
    sec, _cls, acad_session, _inc, _ldp_t, can_edit, _insp = await _resolve_section_ldp_access(
        session, principal, section_id
    )
    if not can_edit:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only LDP Register",
            detail="You do not have delete permissions for this section's LDP Register.",
        )
    clean_key = normalize_sheet_key(sheet_key)
    existing = (
        await session.execute(
            select(LdpObservationSheet).where(
                LdpObservationSheet.school_id == school_id,
                LdpObservationSheet.academic_session_id == acad_session.id,
                LdpObservationSheet.section_id == sec.id,
                LdpObservationSheet.page_type == page_type,
                LdpObservationSheet.sheet_key == clean_key,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        await session.delete(existing)
        await session.flush()
    return {"deleted": True, "page_type": page_type, "sheet_key": clean_key}


def _name_matches_student(
    cell_text: str, clean_full_name: str, student_id: str, row_stu_id: str
) -> bool:
    if row_stu_id and row_stu_id == student_id:
        return True
    raw = (cell_text or "").strip().lower()
    target = clean_full_name.strip().lower()
    if not raw or not target or raw == "all":
        return False
    if raw == target:
        return True
    # Match paired entries like 'Divya, Evva' or 'Lakshya (Bhal Singh)'
    tokens = [
        t.strip() for t in raw.replace("+", ",").replace("&", ",").replace("/", ",").split(",")
    ]
    for tok in tokens:
        base = tok.split("(")[0].strip()
        if base == target or tok == target:
            return True
    return False


def _sum_observation_row_marks(row_dict: dict[str, Any]) -> float:
    total = Decimal("0")
    for key, _lbl, max_m in LDP_RUBRIC_CRITERIA:
        raw = str(row_dict.get(key) or "").strip()
        if not raw:
            continue
        try:
            v = Decimal(raw)
            if v >= 0:
                total += min(v, Decimal(str(max_m)))
        except InvalidOperation:
            pass
    return float(round(total, 2))


async def get_student_ldp_records(
    session: AsyncSession,
    principal: AuthPrincipal,
    student_id: uuid.UUID,
) -> dict[str, Any]:
    """Extract an individual student's LDP Duty Allotments and 15-mark Stage Observations."""
    school_id = require_school_id(principal)
    access = await compute_effective_access(session, principal.user)
    await assert_can_access_student(session, principal, access, student_id)
    acad_session = await resolve_active_session(session, school_id)

    enr_row = (
        await session.execute(
            select(Enrollment, Section, SchoolClass, Student)
            .join(Section, Section.id == Enrollment.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Student, Student.id == Enrollment.student_id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.academic_session_id == acad_session.id,
                Enrollment.student_id == student_id,
                Enrollment.status == "active",
            )
            .limit(1)
        )
    ).first()
    if enr_row is None:
        return {"enrolled": False, "observations": [], "duties": []}

    _enr, sec, cls, st_obj = enr_row
    sid_str = str(st_obj.id)
    clean_nm = _clean_person_name(st_obj.full_name)

    sheets = (
        (
            await session.execute(
                select(LdpObservationSheet)
                .where(
                    LdpObservationSheet.school_id == school_id,
                    LdpObservationSheet.academic_session_id == acad_session.id,
                    LdpObservationSheet.section_id == sec.id,
                )
                .order_by(
                    LdpObservationSheet.sheet_date.desc().nulls_last(),
                    LdpObservationSheet.updated_at.desc(),
                )
            )
        )
        .scalars()
        .all()
    )

    observations: list[dict[str, Any]] = []
    duties: list[dict[str, str]] = []

    for sh in sheets:
        if sh.page_type == "observation":
            rows = (sh.entries_json or {}).get("rows") or []
            meta = sh.meta_json or {}
            star_txt = str(meta.get("star_performer") or "")
            imp_txt = str(meta.get("improving_student") or "")
            is_star = _name_matches_student(star_txt, clean_nm, sid_str, "")
            is_imp = _name_matches_student(imp_txt, clean_nm, sid_str, "")

            for r in rows:
                if not isinstance(r, dict):
                    continue
                if _name_matches_student(
                    str(r.get("name") or ""),
                    clean_nm,
                    sid_str,
                    str(r.get("student_id") or ""),
                ):
                    tot = _sum_observation_row_marks(r)
                    observations.append(
                        {
                            "sheet_key": sh.sheet_key,
                            "date": sh.sheet_date.isoformat()
                            if sh.sheet_date
                            else str(meta.get("date_label") or sh.title),
                            "subject": str(meta.get("subject_label") or ""),
                            "task": str(r.get("task") or "LDP Stage Activity"),
                            "entry_on_stage": str(r.get("entry_on_stage") or "—"),
                            "intro": str(r.get("intro") or "—"),
                            "topical_statement": str(r.get("topical_statement") or "—"),
                            "body_of_talk": str(r.get("body_of_talk") or "—"),
                            "stage_presence": str(r.get("stage_presence") or "—"),
                            "eloquence": str(r.get("eloquence") or "—"),
                            "delivery": str(r.get("delivery") or "—"),
                            "total_marks": tot,
                            "max_marks": 15,
                            "is_star_performer": is_star,
                            "is_improving_student": is_imp,
                        }
                    )
        elif sh.page_type == "duty_roster":
            cols = sh.columns_json or []
            cells_by_duty = (sh.entries_json or {}).get("cells") or {}
            if not isinstance(cells_by_duty, dict):
                continue
            for duty_name, col_map in cells_by_duty.items():
                if not isinstance(col_map, dict):
                    continue
                for col in cols:
                    if not isinstance(col, dict):
                        continue
                    cid = str(col.get("id") or "")
                    cell_val = str(col_map.get(cid) or "").strip()
                    if _name_matches_student(cell_val, clean_nm, sid_str, ""):
                        duties.append(
                            {
                                "month": sh.month_label or sh.title,
                                "date": str(col.get("date") or "—"),
                                "subject": str(col.get("subject") or ""),
                                "duty": str(duty_name),
                            }
                        )

    avg_score = (
        round(sum(o["total_marks"] for o in observations) / len(observations), 2)
        if observations
        else None
    )
    star_count = sum(1 for o in observations if o["is_star_performer"])

    return {
        "enrolled": True,
        "section_label": f"{cls.name} - {sec.name}",
        "student_name": clean_nm,
        "average_score_out_of_15": avg_score,
        "star_performer_count": star_count,
        "observations": observations,
        "duties": duties,
    }
