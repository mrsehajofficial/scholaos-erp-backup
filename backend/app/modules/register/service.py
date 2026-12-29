from __future__ import annotations

import contextlib
import re
import uuid
from datetime import date, datetime
from typing import Any

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    ClassCurriculumSubject,
    ClassSubject,
    Enrollment,
    SchoolClass,
    Section,
    Staff,
    Student,
    StudentParentLink,
    Subject,
    Teacher,
)
from app.modules.academics.scopes import assert_can_access_student, get_teacher_profile
from app.modules.attendance.models import StudentAttendanceRecord
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.examinations.models import Assessment, Examination, Mark
from app.modules.rbac.evaluator import compute_effective_access
from app.modules.register.models import (
    REGISTER_SHEET_PAGE_TYPES,
    ClassRegisterProgressNote,
    ClassRegisterSheet,
)
from app.modules.register.schemas import (
    ProgressNoteCreatePayload,
    ProgressNoteUpdatePayload,
    RegisterSheetUpsertPayload,
)

TOTAL_REGISTER_PAGES = 15  # 14 sheet pages + 1 individual progress report page

ACADEMIC_MONTHS: tuple[tuple[int, str], ...] = (
    (4, "April"),
    (5, "May"),
    (6, "June"),
    (7, "July"),
    (8, "August"),
    (9, "September"),
    (10, "October"),
    (11, "November"),
    (12, "December"),
    (1, "January"),
    (2, "February"),
    (3, "March"),
)

INSPECTOR_ROLES = {"super_admin", "school_admin", "principal", "vice_principal"}

_SHEET_KEY_CLEAN_RE = re.compile(r"[^a-zA-Z0-9_-]+")


def normalize_sheet_key(raw_key: str) -> str:
    cleaned = _SHEET_KEY_CLEAN_RE.sub("-", raw_key.strip()).strip("-")
    if not cleaned:
        return "default"
    return cleaned[:64]


def is_register_inspector(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in INSPECTOR_ROLES)


def require_school_id(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Class Record Register requires an active school context.",
        )
    return principal.school_id


async def resolve_active_session(session: AsyncSession, school_id: uuid.UUID) -> AcademicSession:
    active = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id, AcademicSession.is_active.is_(True))
            .limit(1)
        )
    ).scalar_one_or_none()
    if active is not None:
        return active

    latest = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.start_date.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if latest is not None:
        return latest

    raise AppError(
        status_code=status.HTTP_400_BAD_REQUEST,
        title="No Academic Session Found",
        detail="Please create an academic session in Academic Configuration first.",
    )


async def get_section_access(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
) -> tuple[Section, SchoolClass, str | None, bool]:
    """Verify read permission on a section's Record Register and compute edit permission."""
    school_id = require_school_id(principal)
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

    incharge_name: str | None = None
    if sec.class_teacher_id is not None:
        incharge_name = (
            await session.execute(
                select(Staff.full_name)
                .join(Teacher, Teacher.staff_id == Staff.id)
                .where(Teacher.school_id == school_id, Teacher.id == sec.class_teacher_id)
            )
        ).scalar_one_or_none()

    teacher = await get_teacher_profile(session, school_id, principal.user.id)
    is_school_teacher = bool(
        teacher is not None
        or principal.user.primary_role in {"teacher", "class_teacher"}
    )
    inspector = is_register_inspector(principal)

    if not is_school_teacher and not inspector:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Access Restricted",
            detail=(
                "Only school teachers, Principal, or Admin "
                "can view this Record Register."
            ),
        )

    return sec, cls, incharge_name, bool(is_school_teacher or inspector)


async def assert_can_edit_register(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
) -> tuple[Section, SchoolClass]:
    sec, cls, _, can_edit = await get_section_access(session, principal, section_id)
    if not can_edit:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only Register",
            detail=(
                "Only the assigned Class Section Incharge can fill or modify "
                "this section's Record Register."
            ),
        )
    return sec, cls


async def list_accessible_register_sections(
    session: AsyncSession, principal: AuthPrincipal
) -> dict[str, Any]:
    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)
    inspector = is_register_inspector(principal)
    teacher = await get_teacher_profile(session, school_id, principal.user.id)

    stmt = (
        select(Section, SchoolClass)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .where(Section.school_id == school_id)
        .order_by(SchoolClass.numeric_order.asc(), Section.name.asc())
    )
    if not inspector and teacher is None and principal.user.primary_role not in {
        "teacher",
        "class_teacher",
    }:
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

    section_ids = [sec.id for sec, _ in sec_rows]
    teacher_ids = [sec.class_teacher_id for sec, _ in sec_rows if sec.class_teacher_id is not None]

    incharge_map: dict[uuid.UUID, str] = {}
    if teacher_ids:
        t_rows = (
            await session.execute(
                select(Teacher.id, Staff.full_name)
                .join(Staff, Staff.id == Teacher.staff_id)
                .where(Teacher.school_id == school_id, Teacher.id.in_(teacher_ids))
            )
        ).all()
        incharge_map = {tid: name for tid, name in t_rows}

    enroll_counts = dict(
        (
            await session.execute(
                select(Enrollment.section_id, func.count())
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.academic_session_id == acad_session.id,
                    Enrollment.section_id.in_(section_ids),
                    Enrollment.status == "active",
                )
                .group_by(Enrollment.section_id)
            )
        ).all()
    )

    sheet_stats = (
        await session.execute(
            select(
                ClassRegisterSheet.section_id,
                ClassRegisterSheet.page_type,
                func.max(ClassRegisterSheet.updated_at),
            )
            .where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.section_id.in_(section_ids),
            )
            .group_by(ClassRegisterSheet.section_id, ClassRegisterSheet.page_type)
        )
    ).all()

    notes_stats = (
        await session.execute(
            select(
                ClassRegisterProgressNote.section_id,
                func.count(),
                func.max(ClassRegisterProgressNote.created_at),
            )
            .where(
                ClassRegisterProgressNote.school_id == school_id,
                ClassRegisterProgressNote.academic_session_id == acad_session.id,
                ClassRegisterProgressNote.section_id.in_(section_ids),
            )
            .group_by(ClassRegisterProgressNote.section_id)
        )
    ).all()

    pages_by_sec: dict[uuid.UUID, set[str]] = {}
    last_upd_by_sec: dict[uuid.UUID, datetime] = {}
    for sid, ptype, max_dt in sheet_stats:
        pages_by_sec.setdefault(sid, set()).add(ptype)
        if max_dt and (sid not in last_upd_by_sec or max_dt > last_upd_by_sec[sid]):
            last_upd_by_sec[sid] = max_dt
    for sid, cnt, max_dt in notes_stats:
        if int(cnt) > 0:
            pages_by_sec.setdefault(sid, set()).add("individual_progress")
            if max_dt and (sid not in last_upd_by_sec or max_dt > last_upd_by_sec[sid]):
                last_upd_by_sec[sid] = max_dt

    items: list[dict[str, Any]] = []
    for sec, cls in sec_rows:
        can_edit = bool(
            teacher is not None
            and sec.class_teacher_id is not None
            and sec.class_teacher_id == teacher.id
        )
        items.append(
            {
                "section_id": str(sec.id),
                "class_id": str(cls.id),
                "class_name": cls.name,
                "section_name": sec.name,
                "label": f"{cls.name} - {sec.name}",
                "incharge_teacher_id": str(sec.class_teacher_id) if sec.class_teacher_id else None,
                "incharge_name": incharge_map.get(sec.class_teacher_id)
                if sec.class_teacher_id
                else None,
                "student_count": int(enroll_counts.get(sec.id, 0)),
                "can_edit": can_edit,
                "updated_pages_count": len(pages_by_sec.get(sec.id, set())),
                "total_pages_count": TOTAL_REGISTER_PAGES,
                "last_updated_at": last_upd_by_sec[sec.id].isoformat()
                if sec.id in last_upd_by_sec
                else None,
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
        "sections": items,
    }


async def _load_sibling_records(
    session: AsyncSession,
    school_id: uuid.UUID,
    acad_session_id: uuid.UUID,
    students: list[Student],
) -> dict[uuid.UUID, str]:
    """Auto-resolve sibling names & classes from sibling_group_key and StudentParentLink."""
    if not students:
        return {}

    student_ids = [s.id for s in students]
    group_keys = [s.sibling_group_key for s in students if s.sibling_group_key]

    sibling_map: dict[uuid.UUID, set[uuid.UUID]] = {s.id: set() for s in students}

    # 1. Via sibling_group_key
    if group_keys:
        gk_rows = (
            await session.execute(
                select(Student.id, Student.sibling_group_key).where(
                    Student.school_id == school_id,
                    Student.sibling_group_key.in_(group_keys),
                    Student.status == "active",
                )
            )
        ).all()
        by_gk: dict[str, list[uuid.UUID]] = {}
        for sid, gk in gk_rows:
            if gk:
                by_gk.setdefault(gk, []).append(sid)
        for st in students:
            if st.sibling_group_key and st.sibling_group_key in by_gk:
                for other_id in by_gk[st.sibling_group_key]:
                    if other_id != st.id:
                        sibling_map[st.id].add(other_id)

    # 2. Via shared StudentParentLink
    spl_rows = (
        await session.execute(
            select(StudentParentLink.student_id, StudentParentLink.parent_id).where(
                StudentParentLink.school_id == school_id,
                StudentParentLink.student_id.in_(student_ids),
            )
        )
    ).all()
    if spl_rows:
        parent_ids = list({pid for _, pid in spl_rows})
        all_links = (
            await session.execute(
                select(StudentParentLink.parent_id, StudentParentLink.student_id).where(
                    StudentParentLink.school_id == school_id,
                    StudentParentLink.parent_id.in_(parent_ids),
                )
            )
        ).all()
        by_parent: dict[uuid.UUID, list[uuid.UUID]] = {}
        for pid, sid in all_links:
            by_parent.setdefault(pid, []).append(sid)
        for sid, pid in spl_rows:
            for other_id in by_parent.get(pid, []):
                if other_id != sid:
                    sibling_map.setdefault(sid, set()).add(other_id)

    all_other_ids = list({oid for sset in sibling_map.values() for oid in sset})
    if not all_other_ids:
        return {}

    other_rows = (
        await session.execute(
            select(Student.id, Student.full_name, SchoolClass.name, Section.name)
            .outerjoin(
                Enrollment,
                (Enrollment.student_id == Student.id)
                & (Enrollment.academic_session_id == acad_session_id)
                & (Enrollment.school_id == school_id),
            )
            .outerjoin(Section, Section.id == Enrollment.section_id)
            .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Student.school_id == school_id, Student.id.in_(all_other_ids))
        )
    ).all()

    label_by_id: dict[uuid.UUID, str] = {}
    for oid, fname, cname, sname in other_rows:
        if cname and sname:
            label_by_id[oid] = f"{fname} ({cname}-{sname})"
        elif cname:
            label_by_id[oid] = f"{fname} ({cname})"
        else:
            label_by_id[oid] = fname

    out: dict[uuid.UUID, str] = {}
    for sid, others in sibling_map.items():
        labels = sorted(label_by_id[oid] for oid in others if oid in label_by_id)
        if labels:
            out[sid] = ", ".join(labels)
    return out


async def _load_class_subject_names(
    session: AsyncSession,
    school_id: uuid.UUID,
    acad_session_id: uuid.UUID,
    class_id: uuid.UUID,
    section_id: uuid.UUID,
) -> list[str]:
    alloc_names = (
        (
            await session.execute(
                select(Subject.name)
                .join(ClassSubject, ClassSubject.subject_id == Subject.id)
                .where(
                    ClassSubject.school_id == school_id,
                    ClassSubject.academic_session_id == acad_session_id,
                    ClassSubject.section_id == section_id,
                )
                .order_by(Subject.name.asc())
            )
        )
        .scalars()
        .all()
    )
    curr_names = (
        (
            await session.execute(
                select(Subject.name)
                .join(ClassCurriculumSubject, ClassCurriculumSubject.subject_id == Subject.id)
                .where(
                    ClassCurriculumSubject.school_id == school_id,
                    ClassCurriculumSubject.class_id == class_id,
                )
                .order_by(Subject.name.asc())
            )
        )
        .scalars()
        .all()
    )
    school_subjects = (
        (
            await session.execute(
                select(Subject.name)
                .where(Subject.school_id == school_id)
                .order_by(Subject.name.asc())
            )
        )
        .scalars()
        .all()
    )

    merged: list[str] = []
    seen_lower: set[str] = set()
    # Combine allocated subjects + curriculum subjects + all school subjects (skip utility-only)
    utility_skip = {"diary", "test"}
    for name in [*alloc_names, *curr_names, *school_subjects]:
        clean = (name or "").strip()
        if not clean:
            continue
        low = clean.lower()
        if low in utility_skip or low in seen_lower:
            continue
        seen_lower.add(low)
        merged.append(clean)

    if merged:
        return merged

    return ["English", "Hindi", "Math", "E.V.S", "Computer"]


async def _load_erp_monthly_attendance(
    session: AsyncSession,
    school_id: uuid.UUID,
    acad_session_id: uuid.UUID,
    section_id: uuid.UUID,
) -> dict[str, Any]:
    rows = (
        await session.execute(
            select(
                StudentAttendanceRecord.student_id,
                StudentAttendanceRecord.attendance_date,
                StudentAttendanceRecord.status,
            ).where(
                StudentAttendanceRecord.school_id == school_id,
                StudentAttendanceRecord.academic_session_id == acad_session_id,
                StudentAttendanceRecord.section_id == section_id,
                StudentAttendanceRecord.class_subject_id.is_(None),
            )
        )
    ).all()

    month_name_by_num = dict(ACADEMIC_MONTHS)
    dates_by_month: dict[str, set[date]] = {m_name: set() for _, m_name in ACADEMIC_MONTHS}
    student_days: dict[str, dict[str, float]] = {}

    for student_id, att_date, att_status in rows:
        m_name = month_name_by_num.get(att_date.month)
        if not m_name:
            continue
        dates_by_month[m_name].add(att_date)
        sid_str = str(student_id)
        if att_status in {"present", "late"}:
            student_days.setdefault(sid_str, {})[m_name] = (
                student_days.get(sid_str, {}).get(m_name, 0.0) + 1.0
            )
        elif att_status == "half_day":
            student_days.setdefault(sid_str, {})[m_name] = (
                student_days.get(sid_str, {}).get(m_name, 0.0) + 0.5
            )

    working_days = {
        m_name: len(dset)
        for _, m_name in ACADEMIC_MONTHS
        if len(dset := dates_by_month[m_name]) > 0
    }
    formatted_students: dict[str, dict[str, int | float]] = {}
    for sid_str, m_dict in student_days.items():
        formatted_students[sid_str] = {
            k: int(v) if float(v).is_integer() else round(v, 1) for k, v in m_dict.items()
        }

    return {
        "months": [m_name for _, m_name in ACADEMIC_MONTHS],
        "working_days": working_days,
        "student_present_days": formatted_students,
    }


async def _load_erp_exam_snapshots(
    session: AsyncSession,
    school_id: uuid.UUID,
    acad_session_id: uuid.UUID,
    section_id: uuid.UUID,
) -> list[dict[str, Any]]:
    assess_rows = (
        await session.execute(
            select(Assessment, Subject.name, Examination.name)
            .join(Subject, Subject.id == Assessment.subject_id)
            .outerjoin(Examination, Examination.id == Assessment.examination_id)
            .where(
                Assessment.school_id == school_id,
                Assessment.academic_session_id == acad_session_id,
                Assessment.section_id == section_id,
            )
            .order_by(Assessment.assessment_date.asc(), Subject.name.asc())
        )
    ).all()
    if not assess_rows:
        return []

    assessment_ids = [a.id for a, _, _ in assess_rows]
    mark_rows = (
        (
            await session.execute(
                select(Mark).where(
                    Mark.school_id == school_id,
                    Mark.assessment_id.in_(assessment_ids),
                )
            )
        )
        .scalars()
        .all()
    )

    marks_by_assess: dict[uuid.UUID, dict[str, str]] = {}
    for mk in mark_rows:
        if mk.status == "absent":
            val = "AB"
        elif mk.status == "exempted":
            val = "EX"
        elif mk.status == "present" and mk.marks_obtained is not None:
            num = float(mk.marks_obtained)
            val = str(int(num)) if num.is_integer() else f"{num:.1f}".rstrip("0").rstrip(".")
        else:
            continue
        marks_by_assess.setdefault(mk.assessment_id, {})[str(mk.student_id)] = val

    grouped: dict[str, dict[str, Any]] = {}
    for assess, subj_name, exam_name in assess_rows:
        group_key = (
            str(assess.examination_id) if assess.examination_id else f"standalone-{assess.name}"
        )
        group_title = exam_name or assess.name
        bucket = grouped.setdefault(
            group_key,
            {
                "snapshot_key": normalize_sheet_key(group_title.lower()),
                "title": group_title,
                "subjects": [],
                "student_marks": {},
            },
        )
        col_id = f"subj_{len(bucket['subjects']) + 1}"
        max_m = float(assess.max_marks)
        bucket["subjects"].append(
            {
                "id": col_id,
                "label": subj_name,
                "max_marks": int(max_m) if max_m.is_integer() else round(max_m, 1),
                "date": assess.assessment_date.strftime("%d-%m"),
            }
        )
        for sid_str, val in marks_by_assess.get(assess.id, {}).items():
            bucket["student_marks"].setdefault(sid_str, {})[col_id] = val

    return list(grouped.values())


async def get_section_register_workspace(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
) -> dict[str, Any]:
    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)
    sec, cls, incharge_name, can_edit = await get_section_access(session, principal, section_id)

    enroll_rows = (
        await session.execute(
            select(Enrollment, Student)
            .join(Student, Student.id == Enrollment.student_id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.academic_session_id == acad_session.id,
                Enrollment.section_id == section_id,
                Enrollment.status == "active",
            )
            .order_by(Enrollment.roll_number.asc().nulls_last(), Student.full_name.asc())
        )
    ).all()

    students = [st for _, st in enroll_rows]
    sibling_labels = await _load_sibling_records(session, school_id, acad_session.id, students)
    class_subjects = await _load_class_subject_names(
        session, school_id, acad_session.id, cls.id, sec.id
    )

    sheet_rows = (
        await session.execute(
            select(ClassRegisterSheet, User.full_name)
            .outerjoin(User, User.id == ClassRegisterSheet.updated_by_user_id)
            .where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.section_id == section_id,
            )
            .order_by(
                ClassRegisterSheet.sheet_date.asc().nulls_last(),
                ClassRegisterSheet.created_at.asc(),
            )
        )
    ).all()

    sheets_by_page: dict[str, list[dict[str, Any]]] = {pt: [] for pt in REGISTER_SHEET_PAGE_TYPES}
    profile_overrides: dict[str, dict[str, Any]] = {}
    for sh, updater_name in sheet_rows:
        if sh.page_type == "student_profile" and isinstance(sh.entries_json, dict):
            profile_overrides.update(sh.entries_json)
        sheets_by_page.setdefault(sh.page_type, []).append(
            {
                "id": str(sh.id),
                "page_type": sh.page_type,
                "sheet_key": sh.sheet_key,
                "title": sh.title,
                "sheet_date": sh.sheet_date.isoformat() if sh.sheet_date else None,
                "month_label": sh.month_label,
                "columns_json": sh.columns_json,
                "entries_json": sh.entries_json,
                "meta_json": sh.meta_json,
                "updated_at": sh.updated_at.isoformat(),
                "updated_by_name": updater_name or incharge_name or "Class Incharge",
            }
        )

    roster: list[dict[str, Any]] = []
    for idx, (enr, st) in enumerate(enroll_rows, start=1):
        sid_str = str(st.id)
        raw_addr = (st.address or "").strip() or (st.city or "").strip()
        erp_prof = {
            "dob": st.date_of_birth.isoformat() if st.date_of_birth else "",
            "father_name": st.father_name or "",
            "father_phone": st.phone or "",
            "mother_name": st.mother_name or "",
            "mother_phone": st.guardian_emergency_phone or "",
            "address": raw_addr,
            "house": "",
            "category": st.category or "",
            "sibling_record": sibling_labels.get(st.id, ""),
        }
        ov = profile_overrides.get(sid_str, {}) if isinstance(profile_overrides, dict) else {}
        merged = {
            k: (str(ov.get(k)).strip() if ov.get(k) not in (None, "") else erp_val)
            for k, erp_val in erp_prof.items()
        }
        roster.append(
            {
                "sr_no": idx,
                "student_id": sid_str,
                "roll_number": enr.roll_number,
                "admission_no": st.admission_no,
                "full_name": st.full_name,
                "erp_profile": erp_prof,
                "profile": merged,
            }
        )

    note_rows = (
        (
            await session.execute(
                select(ClassRegisterProgressNote)
                .where(
                    ClassRegisterProgressNote.school_id == school_id,
                    ClassRegisterProgressNote.academic_session_id == acad_session.id,
                    ClassRegisterProgressNote.section_id == section_id,
                )
                .order_by(
                    ClassRegisterProgressNote.entry_date.desc(),
                    ClassRegisterProgressNote.created_at.desc(),
                )
            )
        )
        .scalars()
        .all()
    )

    notes_summary: dict[str, dict[str, Any]] = {}
    for nt in note_rows:
        sid_str = str(nt.student_id)
        if sid_str not in notes_summary:
            notes_summary[sid_str] = {
                "count": 1,
                "latest_date": nt.entry_date.isoformat(),
                "latest_tone": nt.tone,
            }
        else:
            notes_summary[sid_str]["count"] += 1

    erp_attendance = await _load_erp_monthly_attendance(session, school_id, acad_session.id, sec.id)
    erp_exams = await _load_erp_exam_snapshots(session, school_id, acad_session.id, sec.id)

    page_status: dict[str, dict[str, Any]] = {}
    for pt in REGISTER_SHEET_PAGE_TYPES:
        pt_sheets = sheets_by_page.get(pt, [])
        has_saved = len(pt_sheets) > 0
        auto_ready = (
            (pt == "student_profile" and len(roster) > 0)
            or (pt == "monthly_attendance" and bool(erp_attendance["working_days"]))
            or (pt == "exam_results" and len(erp_exams) > 0)
        )
        page_status[pt] = {
            "has_saved_sheets": has_saved,
            "is_auto_populated": auto_ready,
            "sheets_count": len(pt_sheets),
            "last_updated_at": pt_sheets[-1]["updated_at"] if pt_sheets else None,
        }
    page_status["individual_progress"] = {
        "has_saved_sheets": len(note_rows) > 0,
        "is_auto_populated": False,
        "sheets_count": len(note_rows),
        "last_updated_at": note_rows[0].created_at.isoformat() if note_rows else None,
    }

    return {
        "section": {
            "section_id": str(sec.id),
            "class_id": str(cls.id),
            "class_name": cls.name,
            "section_name": sec.name,
            "label": f"{cls.name} - {sec.name}",
            "incharge_name": incharge_name or "Unassigned",
            "can_edit": can_edit,
            "session_id": str(acad_session.id),
            "session_name": acad_session.name,
        },
        "class_subjects": class_subjects,
        "roster": roster,
        "erp_monthly_attendance": erp_attendance,
        "erp_exam_snapshots": erp_exams,
        "sheets_by_page": sheets_by_page,
        "progress_notes_summary": notes_summary,
        "page_status": page_status,
    }


async def upsert_register_sheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    page_type: str,
    sheet_key: str,
    payload: RegisterSheetUpsertPayload,
) -> dict[str, Any]:
    if page_type not in REGISTER_SHEET_PAGE_TYPES:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Invalid Register Page",
            detail=f"Unknown register page '{page_type}'.",
        )
    if page_type == "student_profile":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only Student Profile",
            detail=(
                "Student Profile is read-only for teachers and automatically "
                "synced from school admission records."
            ),
        )
    school_id = require_school_id(principal)
    await assert_can_edit_register(session, principal, section_id)
    acad_session = await resolve_active_session(session, school_id)
    norm_key = normalize_sheet_key(sheet_key)

    existing = (
        await session.execute(
            select(ClassRegisterSheet).where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.section_id == section_id,
                ClassRegisterSheet.page_type == page_type,
                ClassRegisterSheet.sheet_key == norm_key,
            )
        )
    ).scalar_one_or_none()

    now_utc = datetime.now().astimezone()
    if existing is None:
        existing = ClassRegisterSheet(
            school_id=school_id,
            academic_session_id=acad_session.id,
            section_id=section_id,
            page_type=page_type,
            sheet_key=norm_key,
            title=payload.title.strip() or norm_key,
            sheet_date=payload.sheet_date,
            month_label=payload.month_label.strip(),
            columns_json=payload.columns_json,
            entries_json=payload.entries_json,
            meta_json=payload.meta_json,
            updated_by_user_id=principal.user.id,
            updated_at=now_utc,
        )
        session.add(existing)
    else:
        existing.title = payload.title.strip() or existing.title or norm_key
        existing.sheet_date = payload.sheet_date
        existing.month_label = payload.month_label.strip()
        existing.columns_json = payload.columns_json
        existing.entries_json = payload.entries_json
        existing.meta_json = payload.meta_json
        existing.updated_by_user_id = principal.user.id
        existing.updated_at = now_utc

    # Enrich empty Student profile fields in ERP when teacher fills Student Profile page
    if page_type == "student_profile" and isinstance(payload.entries_json, dict):
        enrolled_ids = set(
            (
                await session.execute(
                    select(Enrollment.student_id).where(
                        Enrollment.school_id == school_id,
                        Enrollment.academic_session_id == acad_session.id,
                        Enrollment.section_id == section_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        if enrolled_ids:
            st_rows = (
                (
                    await session.execute(
                        select(Student).where(
                            Student.school_id == school_id,
                            Student.id.in_(enrolled_ids),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for st in st_rows:
                ov = payload.entries_json.get(str(st.id))
                if not isinstance(ov, dict):
                    continue
                if not st.father_name and str(ov.get("father_name", "")).strip():
                    st.father_name = str(ov["father_name"]).strip()[:160]
                if not st.phone and str(ov.get("father_phone", "")).strip():
                    st.phone = str(ov["father_phone"]).strip()[:32]
                if not st.mother_name and str(ov.get("mother_name", "")).strip():
                    st.mother_name = str(ov["mother_name"]).strip()[:160]
                if not st.guardian_emergency_phone and str(ov.get("mother_phone", "")).strip():
                    st.guardian_emergency_phone = str(ov["mother_phone"]).strip()[:32]
                if not st.address and str(ov.get("address", "")).strip():
                    st.address = str(ov["address"]).strip()
                if not st.category and str(ov.get("category", "")).strip():
                    st.category = str(ov["category"]).strip()[:48]
                dob_str = str(ov.get("dob", "")).strip()
                if st.date_of_birth is None and dob_str:
                    with contextlib.suppress(ValueError):
                        st.date_of_birth = date.fromisoformat(dob_str)

    await session.flush()
    return {
        "id": str(existing.id),
        "page_type": existing.page_type,
        "sheet_key": existing.sheet_key,
        "title": existing.title,
        "sheet_date": existing.sheet_date.isoformat() if existing.sheet_date else None,
        "month_label": existing.month_label,
        "columns_json": existing.columns_json,
        "entries_json": existing.entries_json,
        "meta_json": existing.meta_json,
        "updated_at": existing.updated_at.isoformat(),
        "updated_by_name": principal.user.full_name,
    }


async def delete_register_sheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    page_type: str,
    sheet_key: str,
) -> dict[str, Any]:
    if page_type == "student_profile":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only Student Profile",
            detail="Student Profile is read-only for teachers.",
        )
    school_id = require_school_id(principal)
    await assert_can_edit_register(session, principal, section_id)
    acad_session = await resolve_active_session(session, school_id)
    norm_key = normalize_sheet_key(sheet_key)

    existing = (
        await session.execute(
            select(ClassRegisterSheet).where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.section_id == section_id,
                ClassRegisterSheet.page_type == page_type,
                ClassRegisterSheet.sheet_key == norm_key,
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Sheet Not Found",
            detail="Requested register sheet does not exist.",
        )
    await session.delete(existing)
    await session.flush()
    return {"deleted": True, "sheet_key": norm_key}


def _prune_expired_sheet_backups(raw_list: list[Any], now_dt: datetime) -> list[dict[str, Any]]:
    from datetime import UTC

    kept: list[dict[str, Any]] = []
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        exp = str(item.get("expires_at") or "").strip()
        if not exp:
            continue
        try:
            exp_dt = datetime.fromisoformat(exp.replace("Z", "+00:00"))
            if exp_dt.tzinfo is None:
                exp_dt = exp_dt.replace(tzinfo=UTC)
            if exp_dt > now_dt:
                kept.append(item)
        except ValueError:
            continue
    return kept


async def reset_register_sheet_with_backup(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    page_type: str,
    sheet_key: str,
) -> dict[str, Any]:
    """Reset a Record Register sheet to blank while keeping a 24-hour restorable backup."""
    from datetime import UTC, timedelta

    from sqlalchemy.orm.attributes import flag_modified

    from app.modules.audit.service import record_audit_event
    from app.modules.tenancy.models import SchoolSettings

    if page_type == "student_profile":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only Student Profile",
            detail="Student Profile is read-only and cannot be reset.",
        )
    school_id = require_school_id(principal)
    await assert_can_edit_register(session, principal, section_id)
    acad_session = await resolve_active_session(session, school_id)
    norm_key = normalize_sheet_key(sheet_key)

    existing = (
        await session.execute(
            select(ClassRegisterSheet).where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.section_id == section_id,
                ClassRegisterSheet.page_type == page_type,
                ClassRegisterSheet.sheet_key == norm_key,
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Sheet Not Found",
            detail="No saved sheet data found to reset.",
        )

    now_dt = datetime.now(UTC)
    expires_dt = now_dt + timedelta(hours=24)
    backup_id = str(uuid.uuid4())
    actor_name = getattr(principal.user, "full_name", None) or getattr(principal.user, "email", "")

    backup_record: dict[str, Any] = {
        "id": backup_id,
        "section_id": str(section_id),
        "academic_session_id": str(acad_session.id),
        "page_type": page_type,
        "sheet_key": norm_key,
        "title": existing.title,
        "sheet_date": existing.sheet_date.isoformat() if existing.sheet_date else None,
        "month_label": existing.month_label,
        "columns_json": existing.columns_json or [],
        "entries_json": existing.entries_json or {},
        "meta_json": existing.meta_json or {},
        "reset_at": now_dt.isoformat(),
        "expires_at": expires_dt.isoformat(),
        "reset_by_name": actor_name,
    }

    settings_obj = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_obj is None:
        settings_obj = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(settings_obj)
        await session.flush()

    notif = dict(settings_obj.notification_defaults or {})
    backups = _prune_expired_sheet_backups(list(notif.get("register_sheet_backups") or []), now_dt)
    backups.insert(0, backup_record)
    notif["register_sheet_backups"] = backups
    settings_obj.notification_defaults = notif
    flag_modified(settings_obj, "notification_defaults")

    await session.delete(existing)
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="register.sheet.reset",
        resource_type="class_register_sheet",
        resource_id=section_id,
        school_id=school_id,
        after_state={
            "page_type": page_type,
            "sheet_key": norm_key,
            "backup_id": backup_id,
            "expires_at": expires_dt.isoformat(),
        },
    )

    return {
        "reset": True,
        "backup": {
            "id": backup_id,
            "section_id": str(section_id),
            "page_type": page_type,
            "sheet_key": norm_key,
            "title": backup_record["title"],
            "reset_at": backup_record["reset_at"],
            "expires_at": backup_record["expires_at"],
            "reset_by_name": actor_name,
        },
    }


async def list_register_sheet_backups(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
) -> list[dict[str, Any]]:
    """Return active (non-expired, within 24h) sheet reset backups for a section."""
    from datetime import UTC

    from app.modules.tenancy.models import SchoolSettings

    school_id = require_school_id(principal)
    await get_section_access(session, principal, section_id)

    settings_obj = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_obj is None or not isinstance(settings_obj.notification_defaults, dict):
        return []

    now_dt = datetime.now(UTC)
    active = _prune_expired_sheet_backups(
        list(settings_obj.notification_defaults.get("register_sheet_backups") or []), now_dt
    )
    sec_str = str(section_id)
    return [
        {
            "id": b.get("id"),
            "section_id": b.get("section_id"),
            "page_type": b.get("page_type"),
            "sheet_key": b.get("sheet_key"),
            "title": b.get("title"),
            "reset_at": b.get("reset_at"),
            "expires_at": b.get("expires_at"),
            "reset_by_name": b.get("reset_by_name"),
        }
        for b in active
        if str(b.get("section_id")) == sec_str
    ]


async def restore_register_sheet_backup(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    backup_id: str,
) -> dict[str, Any]:
    """Restore a reset Record Register sheet from its 24-hour backup snapshot."""
    from datetime import UTC
    from datetime import date as date_cls

    from sqlalchemy.orm.attributes import flag_modified

    from app.modules.tenancy.models import SchoolSettings

    school_id = require_school_id(principal)
    await assert_can_edit_register(session, principal, section_id)
    acad_session = await resolve_active_session(session, school_id)

    settings_obj = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_obj is None or not isinstance(settings_obj.notification_defaults, dict):
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Backup Not Found",
            detail="No active backup found (backups expire after 24 hours).",
        )

    now_dt = datetime.now(UTC)
    notif = dict(settings_obj.notification_defaults)
    active = _prune_expired_sheet_backups(list(notif.get("register_sheet_backups") or []), now_dt)
    sec_str = str(section_id)
    target = next(
        (
            b
            for b in active
            if b.get("id") == backup_id and str(b.get("section_id")) == sec_str
        ),
        None,
    )
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Backup Expired or Not Found",
            detail="This 24-hour backup has expired or was already restored.",
        )

    page_type = str(target["page_type"])
    norm_key = str(target["sheet_key"])
    parsed_date = None
    if target.get("sheet_date"):
        try:
            parsed_date = date_cls.fromisoformat(str(target["sheet_date"]))
        except ValueError:
            parsed_date = None

    existing = (
        await session.execute(
            select(ClassRegisterSheet).where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.section_id == section_id,
                ClassRegisterSheet.page_type == page_type,
                ClassRegisterSheet.sheet_key == norm_key,
            )
        )
    ).scalar_one_or_none()

    if existing is None:
        existing = ClassRegisterSheet(
            school_id=school_id,
            academic_session_id=acad_session.id,
            section_id=section_id,
            page_type=page_type,
            sheet_key=norm_key,
            title=str(target.get("title") or norm_key),
            sheet_date=parsed_date,
            month_label=str(target.get("month_label") or ""),
            columns_json=target.get("columns_json") or [],
            entries_json=target.get("entries_json") or {},
            meta_json=target.get("meta_json") or {},
            updated_by_user_id=principal.user.id,
        )
        session.add(existing)
    else:
        existing.title = str(target.get("title") or existing.title)
        existing.sheet_date = parsed_date
        existing.month_label = str(target.get("month_label") or "")
        existing.columns_json = target.get("columns_json") or []
        existing.entries_json = target.get("entries_json") or {}
        existing.meta_json = target.get("meta_json") or {}
        existing.updated_by_user_id = principal.user.id

    notif["register_sheet_backups"] = [b for b in active if b.get("id") != backup_id]
    settings_obj.notification_defaults = notif
    flag_modified(settings_obj, "notification_defaults")
    await session.flush()

    from app.modules.audit.service import record_audit_event

    await record_audit_event(
        session,
        actor=principal.user,
        action="register.sheet.restore",
        resource_type="class_register_sheet",
        resource_id=section_id,
        school_id=school_id,
        after_state={"page_type": page_type, "sheet_key": norm_key, "backup_id": backup_id},
    )

    return {"restored": True, "page_type": page_type, "sheet_key": norm_key}


def _compute_ldp_skill_avg(entries: dict[str, Any]) -> tuple[float, int, int] | None:
    """Return (sum_scores, students_marked, max_score=19) for an LDP Skills sheet."""
    max_skills = 19
    total_sum = 0.0
    marked_cnt = 0
    for st_obj in entries.values():
        if not isinstance(st_obj, dict):
            continue
        cells = st_obj.get("cells")
        if not isinstance(cells, dict):
            continue
        st_score = 0.0
        any_marked = False
        for v in cells.values():
            if v == "yes":
                st_score += 1.0
                any_marked = True
            elif v == "half":
                st_score += 0.5
                any_marked = True
            elif v == "no":
                any_marked = True
        if any_marked:
            total_sum += st_score
            marked_cnt += 1
    if marked_cnt == 0:
        return None
    return total_sum, marked_cnt, max_skills


def _compute_marks_sheet_avg(
    columns: list[Any], entries: dict[str, Any], meta: dict[str, Any]
) -> tuple[float, int, float] | None:
    """Return (sum_of_student_scores, students_marked, max_possible) for marks/exam sheets."""
    layout = str(meta.get("exam_layout") or "unit_test")
    col_defs = [c for c in columns if isinstance(c, dict) and c.get("id")]
    if not col_defs:
        return None

    if layout == "sa_term":
        max_possible = float(len(col_defs) * 100)
        if max_possible <= 0:
            return None
        total_sum = 0.0
        marked_cnt = 0
        for st_obj in entries.values():
            if not isinstance(st_obj, dict):
                continue
            sa = st_obj.get("sa_marks")
            if not isinstance(sa, dict):
                continue
            st_sum = 0.0
            has_any = False
            for c in col_defs:
                part = sa.get(str(c["id"]))
                if not isinstance(part, dict):
                    continue
                for k in ("written", "oral"):
                    raw = str(part.get(k) or "").strip()
                    if not raw or raw.upper() == "AB":
                        continue
                    try:
                        val = float(raw)
                        st_sum += val
                        has_any = True
                    except ValueError:
                        continue
            if has_any:
                total_sum += st_sum
                marked_cnt += 1
        return (total_sum, marked_cnt, max_possible) if marked_cnt > 0 else None

    max_possible = 0.0
    for c in col_defs:
        try:
            max_possible += float(c.get("max_marks") or 0)
        except (TypeError, ValueError):
            continue
    if max_possible <= 0:
        return None

    total_sum = 0.0
    marked_cnt = 0
    for st_obj in entries.values():
        if not isinstance(st_obj, dict):
            continue
        marks = st_obj.get("marks")
        if not isinstance(marks, dict):
            continue
        st_sum = 0.0
        has_any = False
        for c in col_defs:
            raw = str(marks.get(str(c["id"])) or "").strip()
            if not raw or raw.upper() == "AB":
                continue
            try:
                val = float(raw)
                st_sum += val
                has_any = True
            except ValueError:
                continue
        if has_any:
            total_sum += st_sum
            marked_cnt += 1
    return (total_sum, marked_cnt, max_possible) if marked_cnt > 0 else None


async def get_school_register_averages(
    session: AsyncSession,
    principal: AuthPrincipal,
    happy_calling_sheet_key: str | None = None,
    ptm_sheet_key: str | None = None,
) -> dict[str, Any]:
    """Compute per-class AND whole-school averages for LDP Skills, Reading, Exams, etc."""
    if not is_register_inspector(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Leadership Access Required",
            detail="School-wide averages are visible to Principal and Admin.",
        )

    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)

    category_defs = [
        ("ldp_performance", "LDP Skills (19)"),
        ("reading_assessment", "Reading & Handwriting"),
        ("exam_results", "Result - Term 1"),
        ("exam_results_term2", "Result - Term 2"),
        ("foundation_assessment", "Oral / Foundation"),
        ("lesson_summary", "Lesson Summary"),
        ("work_discipline", "Work & Discipline"),
    ]
    cat_keys = [k for k, _ in category_defs]

    rows = (
        await session.execute(
            select(ClassRegisterSheet, Section.name, SchoolClass.name, SchoolClass.numeric_order)
            .join(Section, Section.id == ClassRegisterSheet.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.page_type.in_(cat_keys),
            )
            .order_by(
                SchoolClass.numeric_order.asc(),
                Section.name.asc(),
                ClassRegisterSheet.updated_at.desc(),
            )
        )
    ).all()

    by_cat: dict[str, list[dict[str, Any]]] = {k: [] for k in cat_keys}
    for sh, sec_name, cls_name, _ord in rows:
        entries = sh.entries_json if isinstance(sh.entries_json, dict) else {}
        columns = sh.columns_json if isinstance(sh.columns_json, list) else []
        meta = sh.meta_json if isinstance(sh.meta_json, dict) else {}

        if sh.page_type == "ldp_performance":
            calc = _compute_ldp_skill_avg(entries)
        elif sh.page_type == "work_discipline":
            # Yes=1, Half=0.5, No=0 across all checked items in each student's cells dict
            wd_sum = 0.0
            wd_cnt = 0
            wd_max = 0.0
            for st_obj in entries.values():
                if not isinstance(st_obj, dict):
                    continue
                cells = st_obj.get("cells")
                if not isinstance(cells, dict):
                    continue
                st_score = 0.0
                st_items = 0
                for v in cells.values():
                    if v == "yes":
                        st_score += 1.0
                        st_items += 1
                    elif v == "half":
                        st_score += 0.5
                        st_items += 1
                    elif v == "no":
                        st_items += 1
                if st_items > 0:
                    wd_sum += st_score
                    wd_cnt += 1
                    wd_max = max(wd_max, float(st_items))
            calc = (wd_sum, wd_cnt, wd_max) if wd_cnt > 0 and wd_max > 0 else None
        else:
            calc = _compute_marks_sheet_avg(columns, entries, meta)

        if calc is None:
            continue
        total_sum, marked_cnt, max_score = calc
        if marked_cnt <= 0 or max_score <= 0:
            continue
        avg_score = total_sum / marked_cnt
        avg_pct = (avg_score / max_score) * 100.0
        by_cat[sh.page_type].append(
            {
                "section_id": str(sh.section_id),
                "section_label": f"{cls_name} - {sec_name}",
                "sheet_title": sh.title or sh.sheet_key,
                "avg_score": round(avg_score, 2),
                "max_score": round(float(max_score), 2),
                "avg_pct": round(avg_pct, 1),
                "students_marked": marked_cnt,
            }
        )

    categories: list[dict[str, Any]] = []
    for key, title in category_defs:
        cls_items = by_cat[key]
        if cls_items:
            # Average of all filled classes AND weighted average across all marked students
            school_avg_pct = sum(c["avg_pct"] for c in cls_items) / len(cls_items)
            total_students = sum(c["students_marked"] for c in cls_items)
            weighted_pct = (
                sum(c["avg_pct"] * c["students_marked"] for c in cls_items) / total_students
                if total_students > 0
                else school_avg_pct
            )
            avg_score_out = (
                sum(c["avg_score"] for c in cls_items) / len(cls_items)
                if key == "ldp_performance"
                else None
            )
        else:
            school_avg_pct = None
            weighted_pct = None
            total_students = 0
            avg_score_out = None

        categories.append(
            {
                "key": key,
                "title": title,
                "classes_filled": len(cls_items),
                "total_students_marked": total_students,
                "whole_school_avg_pct": round(school_avg_pct, 1)
                if school_avg_pct is not None
                else None,
                "weighted_student_avg_pct": round(weighted_pct, 1)
                if weighted_pct is not None
                else None,
                "whole_school_avg_score": round(avg_score_out, 2)
                if avg_score_out is not None
                else None,
                "max_score": 19 if key == "ldp_performance" else None,
                "classes": cls_items,
            }
        )

    # Whole-school LDP Observation (15 Marks) sheets
    from app.modules.register.models import LdpObservationSheet

    ldp_obs_rows = (
        await session.execute(
            select(LdpObservationSheet, Section.name, SchoolClass.name)
            .join(Section, Section.id == LdpObservationSheet.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                LdpObservationSheet.school_id == school_id,
                LdpObservationSheet.academic_session_id == acad_session.id,
                LdpObservationSheet.page_type == "observation",
            )
            .order_by(
                LdpObservationSheet.sheet_date.desc().nulls_last(),
                SchoolClass.numeric_order.asc(),
                Section.name.asc(),
            )
        )
    ).all()

    ldp_rubric_keys = (
        "entry_on_stage",
        "intro",
        "topical_statement",
        "body_of_talk",
        "stage_presence",
        "eloquence",
        "delivery",
    )
    obs_classes: list[dict[str, Any]] = []
    for osh, sec_name, cls_name in ldp_obs_rows:
        entries = osh.entries_json if isinstance(osh.entries_json, dict) else {}
        obs_list = entries.get("rows") if isinstance(entries.get("rows"), list) else []
        meta = osh.meta_json if isinstance(osh.meta_json, dict) else {}
        total_sum = 0.0
        n_scored = 0
        for row_obj in obs_list:
            if not isinstance(row_obj, dict):
                continue
            has_replacement = bool(
                str(row_obj.get("replacement_student_id") or "").strip()
                or str(row_obj.get("replacement_name") or "").strip()
            )
            if row_obj.get("is_absent") and not has_replacement:
                continue
            r_sum = 0.0
            has_num = False
            for rk in ldp_rubric_keys:
                raw = str(row_obj.get(rk) or "").strip()
                if not raw:
                    continue
                try:
                    r_sum += float(raw)
                    has_num = True
                except ValueError:
                    continue
            if has_num:
                total_sum += r_sum
                n_scored += 1
        if n_scored > 0:
            avg_sc = total_sum / n_scored
            obs_classes.append(
                {
                    "section_id": str(osh.section_id),
                    "section_label": f"{cls_name} - {sec_name}",
                    "sheet_title": str(
                        meta.get("date_label")
                        or (osh.sheet_date.isoformat() if osh.sheet_date else osh.title)
                    ),
                    "avg_score": round(avg_sc, 2),
                    "max_score": 15.0,
                    "avg_pct": round((avg_sc / 15.0) * 100.0, 1),
                    "students_marked": n_scored,
                }
            )

    if obs_classes:
        obs_avg_pct = sum(c["avg_pct"] for c in obs_classes) / len(obs_classes)
        obs_total_n = sum(c["students_marked"] for c in obs_classes)
        obs_weighted_pct = (
            sum(c["avg_pct"] * c["students_marked"] for c in obs_classes) / obs_total_n
            if obs_total_n > 0
            else obs_avg_pct
        )
        obs_avg_score = sum(c["avg_score"] for c in obs_classes) / len(obs_classes)
    else:
        obs_avg_pct = None
        obs_weighted_pct = None
        obs_total_n = 0
        obs_avg_score = None

    categories.append(
        {
            "key": "ldp_observation",
            "title": "LDP Observation (15)",
            "classes_filled": len(obs_classes),
            "total_students_marked": obs_total_n,
            "whole_school_avg_pct": round(obs_avg_pct, 1) if obs_avg_pct is not None else None,
            "weighted_student_avg_pct": round(obs_weighted_pct, 1)
            if obs_weighted_pct is not None
            else None,
            "whole_school_avg_score": round(obs_avg_score, 2)
            if obs_avg_score is not None
            else None,
            "max_score": 15,
            "classes": obs_classes,
        }
    )

    # Whole-school Bookset Check summary
    bk_rows = (
        await session.execute(
            select(ClassRegisterSheet, Section.name, SchoolClass.name)
            .join(Section, Section.id == ClassRegisterSheet.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.page_type == "bookset",
            )
            .order_by(SchoolClass.numeric_order.asc(), Section.name.asc())
        )
    ).all()
    bk_classes: list[dict[str, Any]] = []
    for bsh, sec_name, cls_name in bk_rows:
        entries = bsh.entries_json if isinstance(bsh.entries_json, dict) else {}
        b_yes = 0
        b_total = 0
        st_cnt = 0
        for st_obj in entries.values():
            if not isinstance(st_obj, dict):
                continue
            cells = st_obj.get("cells")
            if not isinstance(cells, dict):
                continue
            any_marked = False
            for v in cells.values():
                if v in ("yes", "no", "pending"):
                    b_total += 1
                    any_marked = True
                    if v == "yes":
                        b_yes += 1
            if any_marked:
                st_cnt += 1
        if b_total > 0:
            pct = (b_yes / b_total) * 100.0
            bk_classes.append(
                {
                    "section_id": str(bsh.section_id),
                    "section_label": f"{cls_name} - {sec_name}",
                    "sheet_title": bsh.title or bsh.sheet_key,
                    "avg_score": float(b_yes),
                    "max_score": float(b_total),
                    "avg_pct": round(pct, 1),
                    "students_marked": st_cnt,
                }
            )
    if bk_classes:
        bk_avg_pct = sum(c["avg_pct"] for c in bk_classes) / len(bk_classes)
        bk_st_n = sum(c["students_marked"] for c in bk_classes)
    else:
        bk_avg_pct = None
        bk_st_n = 0
    categories.append(
        {
            "key": "bookset",
            "title": "Bookset Check",
            "classes_filled": len(bk_classes),
            "total_students_marked": bk_st_n,
            "whole_school_avg_pct": round(bk_avg_pct, 1) if bk_avg_pct is not None else None,
            "weighted_student_avg_pct": round(bk_avg_pct, 1) if bk_avg_pct is not None else None,
            "whole_school_avg_score": None,
            "max_score": None,
            "classes": bk_classes,
        }
    )

    # Whole-school Happy Calling breakdown (Satisfied, All OK, Call Not Picked, etc.)
    hc_options = [
        "Satisfied",
        "All OK, No Problem",
        "Call Not Picked",
        "Not Studying at Home",
        "Health Issue — All OK",
        "Pay Attention to Marks",
    ]
    hc_rows = (
        await session.execute(
            select(ClassRegisterSheet, Section.name, SchoolClass.name)
            .join(Section, Section.id == ClassRegisterSheet.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.page_type == "happy_calling",
            )
            .order_by(
                SchoolClass.numeric_order.asc(),
                Section.name.asc(),
                ClassRegisterSheet.updated_at.desc(),
            )
        )
    ).all()

    hc_counts: dict[str, int] = {opt: 0 for opt in hc_options}
    hc_counts["Other / Custom"] = 0
    hc_total = 0
    hc_classes: list[dict[str, Any]] = []

    def _classify_hc_remark(raw_text: str) -> str:
        low = raw_text.strip().lower()
        for opt in hc_options:
            opt_low = opt.lower()
            if opt_low in low:
                return opt
        if "satisfied" in low:
            return "Satisfied"
        if "all ok" in low or "no problem" in low:
            return "All OK, No Problem"
        if "not picked" in low or "no answer" in low or "unanswered" in low:
            return "Call Not Picked"
        if "not studying" in low:
            return "Not Studying at Home"
        if "health" in low:
            return "Health Issue — All OK"
        if "attention" in low or "marks" in low:
            return "Pay Attention to Marks"
        return "Other / Custom"

    hc_available_sheets: list[dict[str, str]] = []
    seen_hc_keys: set[str] = set()
    for sh, _sn, _cn in hc_rows:
        sk = str(sh.sheet_key or "").strip()
        if sk and sk not in seen_hc_keys:
            seen_hc_keys.add(sk)
            hc_available_sheets.append({"key": sk, "label": str(sh.title or sk)})

    hc_filter_key = (happy_calling_sheet_key or "").strip().lower()
    hc_rows_filtered = [
        r
        for r in hc_rows
        if not hc_filter_key or str(r[0].sheet_key or "").strip().lower() == hc_filter_key
    ]

    for sh, sec_name, cls_name in hc_rows_filtered:
        entries = sh.entries_json if isinstance(sh.entries_json, dict) else {}
        c_counts: dict[str, int] = {opt: 0 for opt in hc_options}
        c_counts["Other / Custom"] = 0
        c_total = 0
        for st_obj in entries.values():
            if not isinstance(st_obj, dict):
                continue
            rem = str(st_obj.get("remark") or "").strip()
            if not rem:
                continue
            bucket = _classify_hc_remark(rem)
            c_counts[bucket] += 1
            hc_counts[bucket] += 1
            c_total += 1
            hc_total += 1
        if c_total > 0:
            hc_classes.append(
                {
                    "section_id": str(sh.section_id),
                    "section_label": f"{cls_name} - {sec_name}",
                    "sheet_title": sh.title or sh.sheet_key,
                    "total_called": c_total,
                    "satisfied_pct": round((c_counts["Satisfied"] / c_total) * 100.0, 1),
                    "all_ok_pct": round((c_counts["All OK, No Problem"] / c_total) * 100.0, 1),
                    "not_picked_pct": round((c_counts["Call Not Picked"] / c_total) * 100.0, 1),
                    "other_pct": round(
                        (
                            (
                                c_total
                                - c_counts["Satisfied"]
                                - c_counts["All OK, No Problem"]
                                - c_counts["Call Not Picked"]
                            )
                            / c_total
                        )
                        * 100.0,
                        1,
                    ),
                }
            )

    hc_breakdown = [
        {
            "label": label,
            "count": hc_counts[label],
            "pct": round((hc_counts[label] / hc_total) * 100.0, 1) if hc_total > 0 else 0.0,
        }
        for label in [*hc_options, "Other / Custom"]
        if hc_counts[label] > 0 or label in hc_options[:3]
    ]

    # Whole-school PTM Record breakdown (Present/Absent % + Feedback %)
    ptm_options = [
        "Good / Satisfied",
        "Very Happy (सब बहुत अच्छा)",
        "Needs Study at Home",
        "Change Seat Request",
        "Focus on Handwriting",
    ]
    ptm_rows = (
        await session.execute(
            select(ClassRegisterSheet, Section.name, SchoolClass.name)
            .join(Section, Section.id == ClassRegisterSheet.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.page_type == "ptm_record",
            )
            .order_by(
                SchoolClass.numeric_order.asc(),
                Section.name.asc(),
                ClassRegisterSheet.updated_at.desc(),
            )
        )
    ).all()

    def _classify_ptm_feedback(raw_text: str) -> str:
        low = raw_text.strip().lower()
        for opt in ptm_options:
            if opt.lower() in low:
                return opt
        if "very happy" in low or "बहुत अच्छा" in low:
            return "Very Happy (सब बहुत अच्छा)"
        if "satisfied" in low or "good" in low:
            return "Good / Satisfied"
        if "study at home" in low or "needs study" in low or "need study" in low:
            return "Needs Study at Home"
        if "seat" in low:
            return "Change Seat Request"
        if "handwriting" in low:
            return "Focus on Handwriting"
        return "Other / Custom"

    ptm_fb_counts: dict[str, int] = {opt: 0 for opt in ptm_options}
    ptm_fb_counts["Other / Custom"] = 0
    ptm_total_students = 0
    ptm_present = 0
    ptm_absent = 0
    ptm_fb_total = 0
    ptm_classes: list[dict[str, Any]] = []

    ptm_sec_ids = list({sh.section_id for sh, _sn, _cn in ptm_rows})
    ptm_enr_counts: dict[uuid.UUID, int] = {}
    if ptm_sec_ids:
        ptm_enr_rows = (
            await session.execute(
                select(Enrollment.section_id, func.count(Enrollment.id))
                .join(Student, Student.id == Enrollment.student_id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.academic_session_id == acad_session.id,
                    Enrollment.section_id.in_(ptm_sec_ids),
                    Enrollment.status == "active",
                    Student.status == "active",
                )
                .group_by(Enrollment.section_id)
            )
        ).all()
        ptm_enr_counts = {sid: int(cnt) for sid, cnt in ptm_enr_rows}

    ptm_available_sheets: list[dict[str, str]] = []
    seen_ptm_keys: set[str] = set()
    for sh, _sn, _cn in ptm_rows:
        sk = str(sh.sheet_key or "").strip()
        if sk and sk not in seen_ptm_keys:
            seen_ptm_keys.add(sk)
            lbl = (
                sh.sheet_date.isoformat()
                if getattr(sh, "sheet_date", None)
                else str(sh.title or sk)
            )
            ptm_available_sheets.append({"key": sk, "label": lbl})
    ptm_available_sheets.sort(key=lambda x: x["label"], reverse=True)

    ptm_filter_key = (ptm_sheet_key or "").strip().lower()
    ptm_rows_filtered = [
        r
        for r in ptm_rows
        if not ptm_filter_key or str(r[0].sheet_key or "").strip().lower() == ptm_filter_key
    ]

    for sh, sec_name, cls_name in ptm_rows_filtered:
        entries = sh.entries_json if isinstance(sh.entries_json, dict) else {}
        c_entries_seen = 0
        c_present = 0
        c_fb: dict[str, int] = {opt: 0 for opt in ptm_options}
        c_fb["Other / Custom"] = 0
        c_fb_total = 0
        for st_obj in entries.values():
            if not isinstance(st_obj, dict):
                continue
            attended = st_obj.get("attended")
            fb = str(st_obj.get("feedback") or "").strip()
            rem = str(st_obj.get("remarks") or "").strip()
            if attended is None and not fb and not rem:
                continue
            c_entries_seen += 1
            if attended is True:
                c_present += 1
            if fb:
                bucket = _classify_ptm_feedback(fb)
                c_fb[bucket] += 1
                ptm_fb_counts[bucket] += 1
                c_fb_total += 1
                ptm_fb_total += 1
        # Use full active section strength so untouched students count as Absent
        c_total = max(ptm_enr_counts.get(sh.section_id, 0), c_entries_seen)
        if c_total > 0:
            c_absent = max(0, c_total - c_present)
            ptm_total_students += c_total
            ptm_present += c_present
            ptm_absent += c_absent
            ptm_classes.append(
                {
                    "section_id": str(sh.section_id),
                    "section_label": f"{cls_name} - {sec_name}",
                    "sheet_title": sh.title or sh.sheet_key,
                    "total_students": c_total,
                    "present": c_present,
                    "absent": c_absent,
                    "present_pct": round((c_present / c_total) * 100.0, 1),
                    "absent_pct": round((c_absent / c_total) * 100.0, 1),
                    "satisfied_pct": (
                        round((c_fb["Good / Satisfied"] / c_fb_total) * 100.0, 1)
                        if c_fb_total > 0
                        else 0.0
                    ),
                    "very_happy_pct": (
                        round((c_fb["Very Happy (सब बहुत अच्छा)"] / c_fb_total) * 100.0, 1)
                        if c_fb_total > 0
                        else 0.0
                    ),
                    "needs_study_pct": (
                        round((c_fb["Needs Study at Home"] / c_fb_total) * 100.0, 1)
                        if c_fb_total > 0
                        else 0.0
                    ),
                }
            )

    ptm_fb_breakdown = [
        {
            "label": label,
            "count": ptm_fb_counts[label],
            "pct": (
                round((ptm_fb_counts[label] / ptm_fb_total) * 100.0, 1)
                if ptm_fb_total > 0
                else 0.0
            ),
        }
        for label in [*ptm_options, "Other / Custom"]
        if ptm_fb_counts[label] > 0 or label in ptm_options[:3]
    ]

    # Whole-school Notebook & Book Checking summary (from Subject Teacher Diaries)
    from app.modules.register.models import SubjectTeacherDiarySheet

    nb_rows = (
        await session.execute(
            select(
                SubjectTeacherDiarySheet,
                Section.name,
                SchoolClass.name,
                Subject.name,
            )
            .join(ClassSubject, ClassSubject.id == SubjectTeacherDiarySheet.class_subject_id)
            .join(Section, Section.id == ClassSubject.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .where(
                SubjectTeacherDiarySheet.school_id == school_id,
                SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                SubjectTeacherDiarySheet.page_type.in_(
                    ["notebook_book_term1", "notebook_book_term2"]
                ),
            )
            .order_by(
                SchoolClass.numeric_order.asc(),
                Section.name.asc(),
                Subject.name.asc(),
            )
        )
    ).all()

    nb_checked = 0
    nb_not_checked = 0
    nb_incomplete = 0
    nb_absent = 0
    nb_sheet_rows: list[dict[str, Any]] = []

    for sh, sec_name, cls_name, subj_name in nb_rows:
        entries = sh.entries_json if isinstance(sh.entries_json, dict) else {}
        s_chk = 0
        s_nchk = 0
        s_inc = 0
        s_ab = 0
        for st_obj in entries.values():
            if not isinstance(st_obj, dict):
                continue
            for col_val in st_obj.values():
                if not isinstance(col_val, dict):
                    continue
                for sub_k in ("b", "nb"):
                    sym = str(col_val.get(sub_k) or "").strip()
                    if sym == "✓":
                        s_chk += 1
                    elif sym == "✗":
                        s_nchk += 1
                    elif sym == "—":
                        s_inc += 1
                    elif sym == "Ab":
                        s_ab += 1
        s_denom = s_chk + s_nchk + s_inc
        if s_denom > 0 or s_ab > 0:
            nb_checked += s_chk
            nb_not_checked += s_nchk
            nb_incomplete += s_inc
            nb_absent += s_ab
            nb_sheet_rows.append(
                {
                    "section_label": f"{cls_name} - {sec_name}",
                    "subject_name": subj_name,
                    "term": "Term-I" if sh.page_type == "notebook_book_term1" else "Term-II",
                    "checked": s_chk,
                    "not_checked": s_nchk,
                    "incomplete": s_inc,
                    "absent": s_ab,
                    "checked_pct": round((s_chk / s_denom) * 100.0, 1) if s_denom > 0 else 0.0,
                    "not_checked_pct": (
                        round((s_nchk / s_denom) * 100.0, 1) if s_denom > 0 else 0.0
                    ),
                    "incomplete_pct": (
                        round((s_inc / s_denom) * 100.0, 1) if s_denom > 0 else 0.0
                    ),
                }
            )

    nb_denom = nb_checked + nb_not_checked + nb_incomplete

    return {
        "session_name": acad_session.name,
        "categories": categories,
        "happy_calling": {
            "total_called": hc_total,
            "classes_filled": len(hc_classes),
            "selected_sheet_key": hc_filter_key or "all",
            "available_sheets": hc_available_sheets,
            "breakdown": hc_breakdown,
            "classes": hc_classes,
        },
        "ptm": {
            "total_students": ptm_total_students,
            "present": ptm_present,
            "absent": ptm_absent,
            "present_pct": (
                round((ptm_present / ptm_total_students) * 100.0, 1)
                if ptm_total_students > 0
                else 0.0
            ),
            "absent_pct": (
                round((ptm_absent / ptm_total_students) * 100.0, 1)
                if ptm_total_students > 0
                else 0.0
            ),
            "total_feedback": ptm_fb_total,
            "classes_filled": len(ptm_classes),
            "selected_sheet_key": ptm_filter_key or "all",
            "available_sheets": ptm_available_sheets,
            "feedback_breakdown": ptm_fb_breakdown,
            "classes": ptm_classes,
        },
        "notebook_checking": {
            "sheets_filled": len(nb_sheet_rows),
            "total_checked_items": nb_denom,
            "checked": nb_checked,
            "not_checked": nb_not_checked,
            "incomplete": nb_incomplete,
            "absent": nb_absent,
            "checked_pct": round((nb_checked / nb_denom) * 100.0, 1) if nb_denom > 0 else 0.0,
            "not_checked_pct": (
                round((nb_not_checked / nb_denom) * 100.0, 1) if nb_denom > 0 else 0.0
            ),
            "incomplete_pct": (
                round((nb_incomplete / nb_denom) * 100.0, 1) if nb_denom > 0 else 0.0
            ),
            "rows": nb_sheet_rows,
        },
    }


async def list_progress_notes(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    student_id: uuid.UUID | None = None,
) -> list[dict[str, Any]]:
    school_id = require_school_id(principal)
    await get_section_access(session, principal, section_id)
    acad_session = await resolve_active_session(session, school_id)

    stmt = (
        select(ClassRegisterProgressNote, User.full_name)
        .outerjoin(User, User.id == ClassRegisterProgressNote.recorded_by_user_id)
        .where(
            ClassRegisterProgressNote.school_id == school_id,
            ClassRegisterProgressNote.academic_session_id == acad_session.id,
            ClassRegisterProgressNote.section_id == section_id,
        )
        .order_by(
            ClassRegisterProgressNote.entry_date.desc(),
            ClassRegisterProgressNote.created_at.desc(),
        )
    )
    if student_id is not None:
        stmt = stmt.where(ClassRegisterProgressNote.student_id == student_id)

    rows = (await session.execute(stmt)).all()
    return [
        {
            "id": str(nt.id),
            "student_id": str(nt.student_id),
            "entry_date": nt.entry_date.isoformat(),
            "tone": nt.tone,
            "highlights": nt.highlights_json or [],
            "remarks": nt.remarks or "",
            "recorded_by_name": uname or "Class Incharge",
            "created_at": nt.created_at.isoformat(),
        }
        for nt, uname in rows
    ]


async def create_progress_note(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    payload: ProgressNoteCreatePayload,
) -> dict[str, Any]:
    school_id = require_school_id(principal)
    await assert_can_edit_register(session, principal, section_id)
    acad_session = await resolve_active_session(session, school_id)

    enrolled = (
        await session.execute(
            select(Enrollment.id).where(
                Enrollment.school_id == school_id,
                Enrollment.academic_session_id == acad_session.id,
                Enrollment.section_id == section_id,
                Enrollment.student_id == payload.student_id,
            )
        )
    ).scalar_one_or_none()
    if enrolled is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Student Not in Section",
            detail="Selected student is not enrolled in this class section.",
        )

    clean_highlights = [h.strip() for h in payload.highlights if h and h.strip()]
    clean_remarks = payload.remarks.strip()
    if not clean_highlights and not clean_remarks:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Empty Progress Report",
            detail="Please pick at least one progress point or write a short remark.",
        )

    note = ClassRegisterProgressNote(
        school_id=school_id,
        academic_session_id=acad_session.id,
        section_id=section_id,
        student_id=payload.student_id,
        entry_date=payload.entry_date,
        tone=payload.tone,
        highlights_json=clean_highlights,
        remarks=clean_remarks,
        recorded_by_user_id=principal.user.id,
    )
    session.add(note)
    await session.flush()
    return {
        "id": str(note.id),
        "student_id": str(note.student_id),
        "entry_date": note.entry_date.isoformat(),
        "tone": note.tone,
        "highlights": note.highlights_json,
        "remarks": note.remarks,
        "recorded_by_name": principal.user.full_name,
        "created_at": note.created_at.isoformat(),
    }


async def update_progress_note(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    note_id: uuid.UUID,
    payload: ProgressNoteUpdatePayload,
) -> dict[str, Any]:
    school_id = require_school_id(principal)
    await assert_can_edit_register(session, principal, section_id)

    note = (
        await session.execute(
            select(ClassRegisterProgressNote).where(
                ClassRegisterProgressNote.school_id == school_id,
                ClassRegisterProgressNote.section_id == section_id,
                ClassRegisterProgressNote.id == note_id,
            )
        )
    ).scalar_one_or_none()
    if note is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Note Not Found",
            detail="Requested progress report entry was not found.",
        )

    clean_highlights = [h.strip() for h in payload.highlights if h and h.strip()]
    clean_remarks = payload.remarks.strip()
    if not clean_highlights and not clean_remarks:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Empty Progress Report",
            detail="Please pick at least one progress point or write a short remark.",
        )

    note.entry_date = payload.entry_date
    note.tone = payload.tone
    note.highlights_json = clean_highlights
    note.remarks = clean_remarks
    await session.flush()
    return {
        "id": str(note.id),
        "student_id": str(note.student_id),
        "entry_date": note.entry_date.isoformat(),
        "tone": note.tone,
        "highlights": note.highlights_json,
        "remarks": note.remarks,
        "recorded_by_name": principal.user.full_name,
        "created_at": note.created_at.isoformat(),
    }


async def delete_progress_note(
    session: AsyncSession,
    principal: AuthPrincipal,
    section_id: uuid.UUID,
    note_id: uuid.UUID,
) -> dict[str, Any]:
    school_id = require_school_id(principal)
    await assert_can_edit_register(session, principal, section_id)

    note = (
        await session.execute(
            select(ClassRegisterProgressNote).where(
                ClassRegisterProgressNote.school_id == school_id,
                ClassRegisterProgressNote.section_id == section_id,
                ClassRegisterProgressNote.id == note_id,
            )
        )
    ).scalar_one_or_none()
    if note is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Note Not Found",
            detail="Requested progress report entry was not found.",
        )
    await session.delete(note)
    await session.flush()
    return {"deleted": True, "id": str(note_id)}


def _compute_student_rank_in_ldp(
    entries_json: dict[str, Any], target_sid: str
) -> tuple[float | None, int | None]:
    scores: dict[str, float] = {}
    for sid, row in entries_json.items():
        if not isinstance(row, dict):
            continue
        cells = row.get("cells")
        if not isinstance(cells, dict):
            continue
        tot = 0.0
        marked = False
        for v in cells.values():
            if v == "yes":
                tot += 1.0
                marked = True
            elif v == "half":
                tot += 0.5
                marked = True
            elif v == "no":
                marked = True
        if marked:
            scores[sid] = tot
    if target_sid not in scores:
        return None, None
    my_score = scores[target_sid]
    if my_score <= 0:
        return my_score, None
    uniq = sorted({v for v in scores.values() if v > 0}, reverse=True)
    idx = uniq.index(my_score)
    return my_score, (idx + 1 if idx < 3 else None)


def _compute_student_rank_in_exam(
    columns_json: list[Any],
    entries_json: dict[str, Any],
    meta_json: dict[str, Any],
    target_sid: str,
) -> tuple[float | None, float, int | None]:
    layout = (
        meta_json.get("exam_layout", "unit_test") if isinstance(meta_json, dict) else "unit_test"
    )
    max_possible = (
        sum(float(c.get("max_marks", 0) or 0) for c in columns_json if isinstance(c, dict))
        if layout == "unit_test"
        else float(len(columns_json) * 100)
    )
    scores: dict[str, float] = {}
    for sid, row in entries_json.items():
        if not isinstance(row, dict):
            continue
        tot = 0.0
        has_any = False
        if layout == "unit_test":
            marks = row.get("marks") if isinstance(row.get("marks"), dict) else {}
            for col in columns_json:
                if not isinstance(col, dict):
                    continue
                raw = str(marks.get(col.get("id"), "")).strip()
                if not raw or raw.upper() == "AB":
                    continue
                with contextlib.suppress(ValueError):
                    tot += float(raw)
                    has_any = True
        else:
            sa_marks = row.get("sa_marks") if isinstance(row.get("sa_marks"), dict) else {}
            for col in columns_json:
                if not isinstance(col, dict):
                    continue
                part = sa_marks.get(col.get("id"))
                if not isinstance(part, dict):
                    continue
                for pk in ("written", "oral"):
                    raw = str(part.get(pk, "")).strip()
                    if raw and raw.upper() != "AB":
                        with contextlib.suppress(ValueError):
                            tot += float(raw)
                            has_any = True
        if has_any:
            scores[sid] = round(tot, 2)

    if target_sid not in scores:
        return None, max_possible, None
    my_score = scores[target_sid]
    if my_score <= 0:
        return my_score, max_possible, None
    uniq = sorted({v for v in scores.values() if v > 0}, reverse=True)
    idx = uniq.index(my_score)
    return my_score, max_possible, (idx + 1 if idx < 3 else None)


async def get_student_register_records(
    session: AsyncSession,
    principal: AuthPrincipal,
    student_id: uuid.UUID,
) -> dict[str, Any]:
    """Return all saved & auto-filled Class Record Register data for a single student."""
    school_id = require_school_id(principal)
    access = await compute_effective_access(session, principal.user)
    await assert_can_access_student(session, principal, access, student_id)

    st = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Student Not Found",
            detail="Requested student was not found.",
        )

    acad_session = await resolve_active_session(session, school_id)

    enroll_row = (
        await session.execute(
            select(Enrollment, Section, SchoolClass)
            .join(Section, Section.id == Enrollment.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.academic_session_id == acad_session.id,
                Enrollment.student_id == student_id,
            )
            .limit(1)
        )
    ).first()

    if enroll_row is None:
        return {
            "enrolled": False,
            "student": {
                "student_id": str(st.id),
                "admission_no": st.admission_no,
                "full_name": st.full_name,
                "roll_number": None,
                "sr_no": 1,
                "erp_profile": {},
                "profile": {},
            },
            "section": None,
            "class_subjects": [],
            "erp_monthly_attendance": {"months": [], "working_days": {}, "student_days": {}},
            "erp_exam_snapshots": [],
            "sheets_by_page": {pt: [] for pt in REGISTER_SHEET_PAGE_TYPES},
            "progress_notes": [],
            "register_summaries": {},
        }

    enr, sec, cls = enroll_row

    incharge_name: str | None = None
    if sec.class_teacher_id is not None:
        incharge_name = (
            await session.execute(
                select(Staff.full_name)
                .join(Teacher, Teacher.staff_id == Staff.id)
                .where(Teacher.school_id == school_id, Teacher.id == sec.class_teacher_id)
            )
        ).scalar_one_or_none()

    teacher = await get_teacher_profile(session, school_id, principal.user.id)
    can_edit = bool(
        teacher is not None
        and sec.class_teacher_id is not None
        and sec.class_teacher_id == teacher.id
    )

    # Determine student's Sr. No. in section roster
    roster_ids = (
        (
            await session.execute(
                select(Student.id)
                .join(Enrollment, Enrollment.student_id == Student.id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.academic_session_id == acad_session.id,
                    Enrollment.section_id == sec.id,
                    Enrollment.status == "active",
                )
                .order_by(Enrollment.roll_number.asc().nulls_last(), Student.full_name.asc())
            )
        )
        .scalars()
        .all()
    )
    sr_no = (list(roster_ids).index(st.id) + 1) if st.id in roster_ids else (enr.roll_number or 1)

    sibling_labels = await _load_sibling_records(session, school_id, acad_session.id, [st])
    class_subjects = await _load_class_subject_names(
        session, school_id, acad_session.id, cls.id, sec.id
    )

    sheet_rows = (
        await session.execute(
            select(ClassRegisterSheet, User.full_name)
            .outerjoin(User, User.id == ClassRegisterSheet.updated_by_user_id)
            .where(
                ClassRegisterSheet.school_id == school_id,
                ClassRegisterSheet.academic_session_id == acad_session.id,
                ClassRegisterSheet.section_id == sec.id,
            )
            .order_by(
                ClassRegisterSheet.sheet_date.asc().nulls_last(),
                ClassRegisterSheet.created_at.asc(),
            )
        )
    ).all()

    sid_str = str(st.id)
    sheets_by_page: dict[str, list[dict[str, Any]]] = {pt: [] for pt in REGISTER_SHEET_PAGE_TYPES}
    profile_override: dict[str, Any] = {}

    for sh, updater_name in sheet_rows:
        entries_dict = sh.entries_json if isinstance(sh.entries_json, dict) else {}
        st_entry = entries_dict.get(sid_str, {})
        if sh.page_type == "student_profile" and isinstance(st_entry, dict):
            profile_override.update(st_entry)

        computed_meta: dict[str, Any] = {}
        if sh.page_type == "ldp_performance":
            sc, rnk = _compute_student_rank_in_ldp(entries_dict, sid_str)
            computed_meta = {"student_score": sc, "student_rank": rnk}
        elif sh.page_type in ("exam_results", "exam_results_term2"):
            sc, mx, rnk = _compute_student_rank_in_exam(
                sh.columns_json if isinstance(sh.columns_json, list) else [],
                entries_dict,
                sh.meta_json if isinstance(sh.meta_json, dict) else {},
                sid_str,
            )
            computed_meta = {"student_score": sc, "max_marks": mx, "student_rank": rnk}

        sheets_by_page.setdefault(sh.page_type, []).append(
            {
                "id": str(sh.id),
                "page_type": sh.page_type,
                "sheet_key": sh.sheet_key,
                "title": sh.title,
                "sheet_date": sh.sheet_date.isoformat() if sh.sheet_date else None,
                "month_label": sh.month_label,
                "columns_json": sh.columns_json,
                "meta_json": sh.meta_json,
                "student_entry": st_entry if isinstance(st_entry, dict) else {},
                "computed": computed_meta,
                "updated_at": sh.updated_at.isoformat(),
                "updated_by_name": updater_name or incharge_name or "Class Incharge",
            }
        )

    raw_addr = (st.address or "").strip() or (st.city or "").strip()
    erp_prof = {
        "dob": st.date_of_birth.isoformat() if st.date_of_birth else "",
        "father_name": st.father_name or "",
        "father_phone": st.phone or "",
        "mother_name": st.mother_name or "",
        "mother_phone": st.guardian_emergency_phone or "",
        "address": raw_addr,
        "house": "",
        "category": st.category or "",
        "sibling_record": sibling_labels.get(st.id, ""),
    }
    merged_prof = {
        k: (
            str(profile_override.get(k)).strip()
            if profile_override.get(k) not in (None, "")
            else erp_val
        )
        for k, erp_val in erp_prof.items()
    }

    note_rows = (
        await session.execute(
            select(ClassRegisterProgressNote, User.full_name)
            .outerjoin(User, User.id == ClassRegisterProgressNote.recorded_by_user_id)
            .where(
                ClassRegisterProgressNote.school_id == school_id,
                ClassRegisterProgressNote.academic_session_id == acad_session.id,
                ClassRegisterProgressNote.section_id == sec.id,
                ClassRegisterProgressNote.student_id == st.id,
            )
            .order_by(
                ClassRegisterProgressNote.entry_date.desc(),
                ClassRegisterProgressNote.created_at.desc(),
            )
        )
    ).all()

    progress_notes = [
        {
            "id": str(nt.id),
            "student_id": str(nt.student_id),
            "entry_date": nt.entry_date.isoformat(),
            "tone": nt.tone,
            "highlights": nt.highlights_json or [],
            "remarks": nt.remarks or "",
            "recorded_by_name": uname or incharge_name or "Class Incharge",
            "created_at": nt.created_at.isoformat(),
        }
        for nt, uname in note_rows
    ]

    full_erp_att = await _load_erp_monthly_attendance(session, school_id, acad_session.id, sec.id)
    student_erp_days = full_erp_att["student_present_days"].get(sid_str, {})

    full_erp_exams = await _load_erp_exam_snapshots(session, school_id, acad_session.id, sec.id)
    student_exam_snaps = [
        {
            "snapshot_key": snap["snapshot_key"],
            "title": snap["title"],
            "subjects": snap["subjects"],
            "marks": snap["student_marks"].get(sid_str, {}),
        }
        for snap in full_erp_exams
        if sid_str in snap["student_marks"]
    ]

    summaries = _build_student_register_summaries(
        merged_prof=merged_prof,
        sheets_by_page=sheets_by_page,
        progress_notes=progress_notes,
        working_days=full_erp_att["working_days"],
        student_erp_days=student_erp_days,
        student_exam_snaps=student_exam_snaps,
    )

    return {
        "enrolled": True,
        "student": {
            "student_id": sid_str,
            "admission_no": st.admission_no,
            "full_name": st.full_name,
            "roll_number": enr.roll_number,
            "sr_no": sr_no,
            "erp_profile": erp_prof,
            "profile": merged_prof,
        },
        "section": {
            "section_id": str(sec.id),
            "class_id": str(cls.id),
            "class_name": cls.name,
            "section_name": sec.name,
            "label": f"{cls.name} - {sec.name}",
            "incharge_name": incharge_name or "Unassigned",
            "can_edit": can_edit,
            "session_id": str(acad_session.id),
            "session_name": acad_session.name,
        },
        "class_subjects": class_subjects,
        "erp_monthly_attendance": {
            "months": full_erp_att["months"],
            "working_days": full_erp_att["working_days"],
            "student_days": student_erp_days,
        },
        "erp_exam_snapshots": student_exam_snaps,
        "sheets_by_page": sheets_by_page,
        "progress_notes": progress_notes,
        "register_summaries": summaries,
    }


def _build_student_register_summaries(
    *,
    merged_prof: dict[str, str],
    sheets_by_page: dict[str, list[dict[str, Any]]],
    progress_notes: list[dict[str, Any]],
    working_days: dict[str, int],
    student_erp_days: dict[str, int | float],
    student_exam_snaps: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}

    # 1. Student Profile
    prof_parts = []
    if merged_prof.get("father_name"):
        prof_parts.append(f"Father: {merged_prof['father_name']}")
    if merged_prof.get("father_phone") or merged_prof.get("mother_phone"):
        prof_parts.append(
            f"Phone: {merged_prof.get('father_phone') or merged_prof.get('mother_phone')}"
        )
    if merged_prof.get("house"):
        prof_parts.append(f"House: {merged_prof['house']}")
    prof_sheets = sheets_by_page.get("student_profile", [])
    out["student_profile"] = {
        "has_data": bool(prof_parts),
        "badge": "Saved" if prof_sheets else "ERP Synced",
        "summary": " • ".join(prof_parts) if prof_parts else "Profile synced from ERP",
        "entries_count": 1,
    }

    # 2, 4, 11: Checklist pages (bookset, bag_checking, work_discipline)
    for pt, unit in (
        ("bookset", "books"),
        ("bag_checking", "bag items"),
        ("work_discipline", "checks"),
    ):
        s_list = sheets_by_page.get(pt, [])
        matched = [s for s in s_list if s["student_entry"]]
        if not matched:
            out[pt] = {
                "has_data": False,
                "badge": "No Entry Yet",
                "summary": "No record saved for this student yet.",
                "entries_count": 0,
            }
        else:
            latest = matched[-1]
            ent = latest["student_entry"]
            if ent.get("absent"):
                summary = f"{latest['title']}: Marked Absent (AB)"
            else:
                cells = ent.get("cells") if isinstance(ent.get("cells"), dict) else {}
                yes_cnt = sum(1 for v in cells.values() if v == "yes")
                no_cnt = sum(1 for v in cells.values() if v == "no")
                summary = f"{latest['title']}: {yes_cnt} ✓ OK, {no_cnt} ✗ missing ({unit})"
            out[pt] = {
                "has_data": True,
                "badge": f"{len(matched)} sheet(s)",
                "summary": summary,
                "entries_count": len(matched),
            }

    # 3: Notebook Checking
    nb_list = [s for s in sheets_by_page.get("notebook_checking", []) if s["student_entry"]]
    if not nb_list:
        out["notebook_checking"] = {
            "has_data": False,
            "badge": "No Entry Yet",
            "summary": "No book & notebook check saved yet.",
            "entries_count": 0,
        }
    else:
        latest = nb_list[-1]
        ent = latest["student_entry"]
        if ent.get("absent"):
            summary = f"{latest['title']}: Marked Absent (AB)"
        else:
            cells = ent.get("cells") if isinstance(ent.get("cells"), dict) else {}
            yes_cnt = 0
            tot_cnt = 0
            for pair in cells.values():
                if isinstance(pair, dict):
                    for k in ("book", "notebook"):
                        if pair.get(k) in ("yes", "no"):
                            tot_cnt += 1
                            if pair.get(k) == "yes":
                                yes_cnt += 1
            summary = f"{latest['title']}: {yes_cnt} / {tot_cnt} complete ✓"
        out["notebook_checking"] = {
            "has_data": True,
            "badge": f"{len(nb_list)} month(s)",
            "summary": summary,
            "entries_count": len(nb_list),
        }

    # 5, 8, 10: Marks pages
    for pt in ("reading_assessment", "lesson_summary", "foundation_assessment"):
        m_list = [
            s
            for s in sheets_by_page.get(pt, [])
            if isinstance(s["student_entry"].get("marks"), dict)
            and any(str(v).strip() for v in s["student_entry"]["marks"].values())
        ]
        if not m_list:
            out[pt] = {
                "has_data": False,
                "badge": "No Marks Yet",
                "summary": "No marks recorded in this register yet.",
                "entries_count": 0,
            }
        else:
            latest = m_list[-1]
            marks = latest["student_entry"]["marks"]
            cols = latest["columns_json"] if isinstance(latest["columns_json"], list) else []
            got = 0.0
            mx = 0.0
            for c in cols:
                if isinstance(c, dict):
                    raw = str(marks.get(c.get("id"), "")).strip()
                    if raw and raw.upper() != "AB":
                        with contextlib.suppress(ValueError):
                            got += float(raw)
                            mx += float(c.get("max_marks", 0) or 0)
            score_txt = f"{got:g} / {mx:g}" if mx > 0 else f"Total: {got:g}"
            out[pt] = {
                "has_data": True,
                "badge": f"{len(m_list)} sheet(s)",
                "summary": f"{latest['title']}: {score_txt}",
                "entries_count": len(m_list),
            }

    # 6 & 7: Exam Results (Term 1 & Term 2)
    for exam_pt in ("exam_results", "exam_results_term2"):
        ex_list = [
            s
            for s in sheets_by_page.get(exam_pt, [])
            if s["computed"].get("student_score") is not None
        ]
        if ex_list:
            latest = ex_list[-1]
            sc = latest["computed"]["student_score"]
            mx = latest["computed"]["max_marks"]
            rnk = latest["computed"]["student_rank"]
            rnk_str = f" • Rank #{rnk}" if rnk else ""
            pct_str = f" ({(sc / mx * 100):.1f}%)" if mx > 0 else ""
            out[exam_pt] = {
                "has_data": True,
                "badge": f"{len(ex_list)} exam(s)",
                "summary": f"{latest['title']}: {sc:g}/{mx:g}{pct_str}{rnk_str}",
                "entries_count": len(ex_list),
            }
        elif exam_pt == "exam_results" and student_exam_snaps:
            snap = student_exam_snaps[-1]
            out[exam_pt] = {
                "has_data": True,
                "badge": f"{len(student_exam_snaps)} ERP exam(s)",
                "summary": f"ERP Exam Synced: {snap['title']}",
                "entries_count": len(student_exam_snaps),
            }
        else:
            out[exam_pt] = {
                "has_data": False,
                "badge": "No Exam Yet",
                "summary": "No exam results saved yet.",
                "entries_count": 0,
            }

    # 7: LDP Performance
    ldp_list = [
        s
        for s in sheets_by_page.get("ldp_performance", [])
        if s["computed"].get("student_score") is not None
    ]
    if not ldp_list:
        out["ldp_performance"] = {
            "has_data": False,
            "badge": "No Entry Yet",
            "summary": "No LDP skills marked yet.",
            "entries_count": 0,
        }
    else:
        latest = ldp_list[-1]
        sc = latest["computed"]["student_score"]
        rnk = latest["computed"]["student_rank"]
        rnk_txt = f" (Rank #{rnk})" if rnk else ""
        out["ldp_performance"] = {
            "has_data": True,
            "badge": f"{len(ldp_list)} month(s)",
            "summary": f"{latest['title']}: {sc:g} / 19 pts{rnk_txt}",
            "entries_count": len(ldp_list),
        }

    # 9: Happy Calling
    hc_list = [
        s
        for s in sheets_by_page.get("happy_calling", [])
        if str(s["student_entry"].get("remark", "")).strip()
    ]
    if not hc_list:
        out["happy_calling"] = {
            "has_data": False,
            "badge": "No Call Yet",
            "summary": "No parent call remark recorded yet.",
            "entries_count": 0,
        }
    else:
        latest = hc_list[-1]
        out["happy_calling"] = {
            "has_data": True,
            "badge": f"{len(hc_list)} call(s)",
            "summary": f"{latest['title']}: {latest['student_entry']['remark']}",
            "entries_count": len(hc_list),
        }

    # 12: Individual Progress Report
    if not progress_notes:
        out["individual_progress"] = {
            "has_data": False,
            "badge": "0 notes",
            "summary": "No individual diary observations added yet.",
            "entries_count": 0,
        }
    else:
        latest_nt = progress_notes[0]
        first_line = latest_nt["highlights"][0] if latest_nt["highlights"] else latest_nt["remarks"]
        out["individual_progress"] = {
            "has_data": True,
            "badge": f"{len(progress_notes)} note(s)",
            "summary": f"{latest_nt['entry_date']}: {first_line}",
            "entries_count": len(progress_notes),
        }

    # 13: Monthly Attendance
    att_sheets = sheets_by_page.get("monthly_attendance", [])
    ov_wd = (
        att_sheets[-1]["meta_json"].get("working_days", {})
        if att_sheets and isinstance(att_sheets[-1]["meta_json"], dict)
        else {}
    )
    ov_st = att_sheets[-1]["student_entry"] if att_sheets else {}
    tot_wd = 0.0
    tot_st = 0.0
    for _, m_name in ACADEMIC_MONTHS:
        w_raw = (
            ov_wd.get(m_name)
            if isinstance(ov_wd, dict) and m_name in ov_wd
            else working_days.get(m_name)
        )
        s_raw = (
            ov_st.get(m_name)
            if isinstance(ov_st, dict) and m_name in ov_st
            else student_erp_days.get(m_name)
        )
        if w_raw not in (None, ""):
            with contextlib.suppress(ValueError):
                tot_wd += float(w_raw)
        if s_raw not in (None, ""):
            with contextlib.suppress(ValueError):
                tot_st += float(s_raw)
    if tot_wd > 0 or tot_st > 0:
        pct = f" ({(tot_st / tot_wd * 100):.1f}%)" if tot_wd > 0 else ""
        out["monthly_attendance"] = {
            "has_data": True,
            "badge": "Active",
            "summary": f"{tot_st:g} / {tot_wd:g} working days attended{pct}",
            "entries_count": 1,
        }
    else:
        out["monthly_attendance"] = {
            "has_data": False,
            "badge": "0 days",
            "summary": "No monthly working days recorded yet.",
            "entries_count": 0,
        }

    # 14: PTM Record
    ptm_list = [
        s
        for s in sheets_by_page.get("ptm_record", [])
        if s["student_entry"]
        and (
            s["student_entry"].get("attended")
            or s["student_entry"].get("feedback")
            or s["student_entry"].get("remarks")
        )
    ]
    if not ptm_list:
        out["ptm_record"] = {
            "has_data": False,
            "badge": "No PTM Yet",
            "summary": "No PTM attendance/feedback recorded yet.",
            "entries_count": 0,
        }
    else:
        latest = ptm_list[-1]
        ent = latest["student_entry"]
        who = ent.get("relation") or "Parent"
        if ent.get("attendee_name"):
            who = f"{who} ({ent['attendee_name']})"
        fb = ent.get("feedback") or ent.get("remarks") or "Attended"
        out["ptm_record"] = {
            "has_data": True,
            "badge": f"{len(ptm_list)} PTM(s)",
            "summary": f"{latest['title']}: {who} — {fb}",
            "entries_count": len(ptm_list),
        }

    return out
