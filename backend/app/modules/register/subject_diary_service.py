"""Backend service for Register #2: Subject Teacher Diary (8 Index Sections)."""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import status
from sqlalchemy import delete, func, select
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
    Subject,
    SyllabusTopic,
    Teacher,
    TimetableSlot,
)
from app.modules.academics.scopes import assert_can_access_student, get_teacher_profile
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.examinations.models import Assessment, Mark
from app.modules.rbac.evaluator import compute_effective_access
from app.modules.register.models import SUBJECT_DIARY_PAGE_TYPES, SubjectTeacherDiarySheet
from app.modules.register.schemas import SubjectDiarySheetUpsertPayload
from app.modules.register.service import (
    is_register_inspector,
    normalize_sheet_key,
    require_school_id,
    resolve_active_session,
)
from app.modules.tenancy.models import SchoolSettings

TOTAL_SUBJECT_DIARY_PAGES = 8
SHARED_TEACHER_PAGES = {"timetable"}


def _clean_person_name(raw: str | None) -> str:
    cleaned = re.sub(r"\bundefined\b", "", (raw or ""), flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+\.$", "", cleaned.strip())
    return re.sub(r"\s+", " ", cleaned).strip()


def _can_admin_edit(principal: AuthPrincipal) -> bool:
    return bool(
        principal.user.is_platform_admin
        or principal.user.primary_role in {"super_admin", "school_admin"}
    )


def _has_non_empty_meetings(sheet: dict[str, Any] | None) -> bool:
    if not sheet:
        return False
    meetings = (sheet.get("entries_json") or {}).get("meetings")
    if not isinstance(meetings, list):
        return False
    return any(
        isinstance(m, dict)
        and (str(m.get("agenda") or "").strip() or str(m.get("minutes") or "").strip())
        for m in meetings
    )


async def _load_general_minutes_sheet(
    session: AsyncSession,
    school_id: uuid.UUID,
    academic_session_id: uuid.UUID,
) -> dict[str, Any] | None:
    """Load the school-wide General Minutes of Meeting for the active academic session."""
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_row is not None and isinstance(settings_row.academic_calendar_json, dict):
        gm_map = settings_row.academic_calendar_json.get("general_minutes_of_meeting")
        if isinstance(gm_map, dict):
            stored = gm_map.get(str(academic_session_id))
            if isinstance(stored, dict):
                return {
                    "id": str(stored.get("id") or f"gm-{academic_session_id}"),
                    "page_type": "minutes_of_meeting",
                    "sheet_key": "default",
                    "title": str(stored.get("title") or "General Staff Minutes of Meeting"),
                    "columns_json": stored.get("columns_json") or [],
                    "entries_json": stored.get("entries_json") or {"meetings": []},
                    "meta_json": stored.get("meta_json") or {"scope": "school_wide"},
                    "updated_at": stored.get("updated_at"),
                }

    # Backwards-compatible fallback: union every legacy per-diary minutes_of_meeting row
    legacy_rows = (
        (
            await session.execute(
                select(SubjectTeacherDiarySheet)
                .where(
                    SubjectTeacherDiarySheet.school_id == school_id,
                    SubjectTeacherDiarySheet.academic_session_id == academic_session_id,
                    SubjectTeacherDiarySheet.page_type == "minutes_of_meeting",
                )
                .order_by(SubjectTeacherDiarySheet.updated_at.asc())
            )
        )
        .scalars()
        .all()
    )
    if not legacy_rows:
        return None
    by_id: dict[str, Any] = {}
    for row in legacy_rows:
        for m in (row.entries_json or {}).get("meetings") or []:
            if isinstance(m, dict) and m.get("id"):
                by_id[str(m["id"])] = m
    sheet = _serialize_diary_sheet(legacy_rows[-1])
    sheet["entries_json"] = {"meetings": list(by_id.values())}
    return sheet


_MEETING_FIELDS = ("date", "agenda", "chaired_by", "minutes")


def _merge_meetings(
    existing: list[Any],
    incoming: list[Any],
    *,
    actor_name: str,
    actor_id: uuid.UUID,
) -> list[dict[str, Any]]:
    """Append-only merge: meetings are never removed; edits keep prior versions as revisions."""
    now_iso = datetime.now(UTC).isoformat()
    merged: dict[str, dict[str, Any]] = {}
    for m in existing:
        if isinstance(m, dict) and m.get("id"):
            merged[str(m["id"])] = dict(m)

    for raw in incoming:
        if not isinstance(raw, dict):
            continue
        mid = str(raw.get("id") or uuid.uuid4())
        new_vals = {k: str(raw.get(k) or "").strip() for k in _MEETING_FIELDS}
        old = merged.get(mid)
        if old is None:
            if not new_vals["agenda"] and not new_vals["minutes"]:
                continue  # ignore blank placeholder rows
            merged[mid] = {
                "id": mid,
                **new_vals,
                "created_at": now_iso,
                "created_by": actor_name,
                "created_by_user_id": str(actor_id),
                "revisions": [],
            }
            continue
        if any(str(old.get(k) or "").strip() != new_vals[k] for k in _MEETING_FIELDS):
            revisions = list(old.get("revisions") or [])
            revisions.append(
                {
                    "saved_at": old.get("last_edited_at") or old.get("created_at"),
                    "saved_by": old.get("last_edited_by") or old.get("created_by") or "",
                    **{k: str(old.get(k) or "") for k in _MEETING_FIELDS},
                }
            )
            old.update(new_vals)
            old["revisions"] = revisions
            old["last_edited_at"] = now_iso
            old["last_edited_by"] = actor_name
            merged[mid] = old

    return sorted(
        merged.values(),
        key=lambda m: (str(m.get("date") or ""), str(m.get("created_at") or "")),
    )


async def _save_general_minutes_sheet(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    academic_session_id: uuid.UUID,
    payload: SubjectDiarySheetUpsertPayload,
    actor_user_id: uuid.UUID,
    actor_name: str = "",
) -> dict[str, Any]:
    """Persist school-wide General Minutes of Meeting (visible to all teachers, Admin-only edit)."""
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_row is None:
        settings_row = SchoolSettings(school_id=school_id, attendance_mode="both")
        session.add(settings_row)
        await session.flush()

    existing_sheet = await _load_general_minutes_sheet(session, school_id, academic_session_id)
    now_iso = datetime.now(UTC).isoformat()
    sheet_obj: dict[str, Any] = {
        "id": f"gm-{academic_session_id}",
        "page_type": "minutes_of_meeting",
        "sheet_key": "default",
        "title": payload.title.strip() or "General Staff Minutes of Meeting",
        "columns_json": payload.columns_json or [],
        "entries_json": {
            "meetings": _merge_meetings(
                list(((existing_sheet or {}).get("entries_json") or {}).get("meetings") or []),
                list((payload.entries_json or {}).get("meetings") or []),
                actor_name=actor_name,
                actor_id=actor_user_id,
            )
        },
        "meta_json": {
            **(payload.meta_json or {}),
            "scope": "school_wide",
            "updated_by_user_id": str(actor_user_id),
        },
        "updated_at": now_iso,
    }
    cur_cal = (
        dict(settings_row.academic_calendar_json)
        if isinstance(settings_row.academic_calendar_json, dict)
        else {}
    )
    cur_gm = (
        dict(cur_cal["general_minutes_of_meeting"])
        if isinstance(cur_cal.get("general_minutes_of_meeting"), dict)
        else {}
    )
    cur_gm[str(academic_session_id)] = sheet_obj
    cur_cal["general_minutes_of_meeting"] = cur_gm
    settings_row.academic_calendar_json = cur_cal

    # Remove legacy per-subject rows so the school-wide store is the single source of truth
    await session.execute(
        delete(SubjectTeacherDiarySheet).where(
            SubjectTeacherDiarySheet.school_id == school_id,
            SubjectTeacherDiarySheet.academic_session_id == academic_session_id,
            SubjectTeacherDiarySheet.page_type == "minutes_of_meeting",
        )
    )
    await session.flush()
    return sheet_obj


async def _general_minutes_archive(
    session: AsyncSession, school_id: uuid.UUID, active_session_id: uuid.UUID
) -> list[dict[str, Any]]:
    """Meetings recorded in earlier academic sessions (read-only history)."""
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    cal = settings_row.academic_calendar_json if settings_row is not None else None
    gm_map = cal.get("general_minutes_of_meeting") if isinstance(cal, dict) else None
    if not isinstance(gm_map, dict):
        return []
    names = {
        str(a.id): a.name
        for a in (
            await session.execute(
                select(AcademicSession).where(AcademicSession.school_id == school_id)
            )
        )
        .scalars()
        .all()
    }
    out: list[dict[str, Any]] = []
    for sid, stored in gm_map.items():
        if sid == str(active_session_id) or not isinstance(stored, dict):
            continue
        meetings = (stored.get("entries_json") or {}).get("meetings") or []
        if meetings:
            out.append(
                {
                    "session_id": sid,
                    "session_name": names.get(sid, "Earlier session"),
                    "meetings": meetings,
                }
            )
    return sorted(out, key=lambda r: r["session_name"], reverse=True)


async def get_general_minutes_of_meeting(
    session: AsyncSession, principal: AuthPrincipal
) -> dict[str, Any]:
    """Read school-wide General Minutes of Meeting (all teachers/staff can view; Admin edits)."""
    if principal.user.primary_role in {"student", "parent"}:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Access Restricted",
            detail="Staff Meeting Minutes are accessible only to teachers, staff, and leadership.",
        )

    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)
    sheet = await _load_general_minutes_sheet(session, school_id, acad_session.id)
    return {
        "active_session": {
            "id": str(acad_session.id),
            "name": acad_session.name,
            "start_date": acad_session.start_date.isoformat(),
            "end_date": acad_session.end_date.isoformat(),
        },
        "can_edit_meetings": _can_admin_edit(principal),
        "sheet": sheet,
        "archive": await _general_minutes_archive(session, school_id, acad_session.id),
    }


async def upsert_general_minutes_of_meeting(
    session: AsyncSession,
    principal: AuthPrincipal,
    payload: SubjectDiarySheetUpsertPayload,
) -> dict[str, Any]:
    """Create or update school-wide General Minutes of Meeting (strictly Admin-only)."""
    if not _can_admin_edit(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Access Required",
            detail=(
                "Only the School Administrator can add or edit Minutes of Meeting. "
                "Teachers have read-only access."
            ),
        )

    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)
    saved = await _save_general_minutes_sheet(
        session,
        school_id=school_id,
        academic_session_id=acad_session.id,
        payload=payload,
        actor_user_id=principal.user.id,
        actor_name=principal.user.full_name,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="minutes_of_meeting.saved",
        resource_type="minutes_of_meeting",
        resource_id=acad_session.id,
        school_id=school_id,
        after_state={
            "session": acad_session.name,
            "meetings_count": len((saved.get("entries_json") or {}).get("meetings") or []),
        },
    )
    return saved


async def _get_allocation_and_access(
    session: AsyncSession,
    principal: AuthPrincipal,
    class_subject_id: uuid.UUID,
) -> tuple[
    ClassSubject,
    Section,
    SchoolClass,
    Subject,
    Teacher,
    str,
    AcademicSession,
    bool,
    bool,
]:
    """Verify read access to a Subject Teacher Diary allocation and compute can_edit."""
    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)

    row = (
        await session.execute(
            select(ClassSubject, Section, SchoolClass, Subject, Teacher, Staff.full_name)
            .select_from(ClassSubject)
            .join(Section, Section.id == ClassSubject.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .join(Teacher, Teacher.id == ClassSubject.teacher_id)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(
                ClassSubject.school_id == school_id,
                ClassSubject.id == class_subject_id,
            )
        )
    ).first()
    if row is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Subject Allocation Not Found",
            detail="Requested subject allocation was not found.",
        )

    cs, sec, cls, subj, t_obj, raw_t_name = row
    teacher_name = _clean_person_name(raw_t_name) or "Subject Teacher"

    my_teacher = await get_teacher_profile(session, school_id, principal.user.id)
    is_school_teacher = bool(
        my_teacher is not None
        or principal.user.primary_role in {"teacher", "class_teacher"}
    )
    inspector = is_register_inspector(principal)

    if not is_school_teacher and not inspector:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Access Restricted",
            detail=(
                "Only school teachers, Principal, or Admin "
                "can access this Subject Teacher Diary."
            ),
        )

    can_edit = bool(is_school_teacher or _can_admin_edit(principal) or inspector)
    return cs, sec, cls, subj, t_obj, teacher_name, acad_session, can_edit, inspector


def _serialize_diary_sheet(row: SubjectTeacherDiarySheet) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "class_subject_id": str(row.class_subject_id),
        "page_type": row.page_type,
        "sheet_key": row.sheet_key,
        "title": row.title,
        "columns_json": row.columns_json or [],
        "entries_json": row.entries_json or {},
        "meta_json": row.meta_json or {},
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


async def list_accessible_subject_diaries(
    session: AsyncSession, principal: AuthPrincipal
) -> dict[str, Any]:
    """Return all ClassSubject diaries accessible to the logged-in Subject Teacher or Admin."""
    school_id = require_school_id(principal)
    acad_session = await resolve_active_session(session, school_id)
    inspector = is_register_inspector(principal)
    my_teacher = await get_teacher_profile(session, school_id, principal.user.id)

    stmt = (
        select(
            ClassSubject,
            Section,
            SchoolClass,
            Subject,
            Staff.full_name,
            Staff.employment_status,
        )
        .select_from(ClassSubject)
        .join(Section, Section.id == ClassSubject.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(Teacher, Teacher.id == ClassSubject.teacher_id)
        .join(Staff, Staff.id == Teacher.staff_id)
        .where(
            ClassSubject.school_id == school_id,
            ClassSubject.academic_session_id == acad_session.id,
        )
        .order_by(SchoolClass.numeric_order.asc(), Section.name.asc(), Subject.name.asc())
    )

    admin_can_edit = _can_admin_edit(principal)
    general_minutes = await _load_general_minutes_sheet(session, school_id, acad_session.id)
    has_general_minutes = _has_non_empty_meetings(general_minutes)

    is_school_teacher = bool(
        my_teacher is not None
        or principal.user.primary_role in {"teacher", "class_teacher"}
    )
    if not inspector and not is_school_teacher:
        return {
            "active_session": {
                "id": str(acad_session.id),
                "name": acad_session.name,
                "start_date": acad_session.start_date.isoformat(),
                "end_date": acad_session.end_date.isoformat(),
            },
            "is_inspector": False,
            "can_edit_meetings": admin_can_edit,
            "general_minutes_sheet": general_minutes,
            "allocations": [],
        }

    rows = (await session.execute(stmt)).all()
    if not rows:
        return {
            "active_session": {
                "id": str(acad_session.id),
                "name": acad_session.name,
                "start_date": acad_session.start_date.isoformat(),
                "end_date": acad_session.end_date.isoformat(),
            },
            "is_inspector": inspector,
            "can_edit_meetings": admin_can_edit,
            "general_minutes_sheet": general_minutes,
            "allocations": [],
        }

    sec_ids = list({sec.id for _cs, sec, _cls, _sub, _tn, _es in rows})
    cs_ids = [cs.id for cs, _sec, _cls, _sub, _tn, _es in rows]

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

    saved_pages_rows = (
        await session.execute(
            select(
                SubjectTeacherDiarySheet.class_subject_id,
                SubjectTeacherDiarySheet.page_type,
            )
            .where(
                SubjectTeacherDiarySheet.school_id == school_id,
                SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                SubjectTeacherDiarySheet.class_subject_id.in_(cs_ids),
            )
            .distinct()
        )
    ).all()
    pages_by_cs: dict[uuid.UUID, set[str]] = {}
    for cid, ptype in saved_pages_rows:
        if ptype != "minutes_of_meeting":
            pages_by_cs.setdefault(cid, set()).add(ptype)

    allocations: list[dict[str, Any]] = []
    for cs, sec, cls, subj, raw_t_name, emp_status in rows:
        if (emp_status or "active").lower() != "active" and not inspector:
            continue
        is_mine = bool(my_teacher is not None and my_teacher.id == cs.teacher_id)
        done_pages = set(pages_by_cs.get(cs.id, set()))
        if has_general_minutes:
            done_pages.add("minutes_of_meeting")
        allocations.append(
            {
                "class_subject_id": str(cs.id),
                "class_id": str(cls.id),
                "class_name": cls.name,
                "section_id": str(sec.id),
                "section_name": sec.name,
                "section_label": f"{cls.name} - {sec.name}",
                "subject_id": str(subj.id),
                "subject_name": subj.name,
                "subject_code": subj.code,
                "teacher_id": str(cs.teacher_id),
                "teacher_name": _clean_person_name(raw_t_name) or "Subject Teacher",
                "is_own_subject": is_mine,
                "can_edit": bool(is_school_teacher or admin_can_edit or inspector),
                "can_edit_meetings": admin_can_edit,
                "student_count": int(enr_counts.get(sec.id, 0)),
                "completed_pages_count": len(done_pages),
                "total_pages_count": TOTAL_SUBJECT_DIARY_PAGES,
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
        "can_edit_meetings": admin_can_edit,
        "general_minutes_sheet": general_minutes,
        "allocations": allocations,
    }


async def _load_sorted_section_students(
    session: AsyncSession,
    school_id: uuid.UUID,
    academic_session_id: uuid.UUID,
    section_id: uuid.UUID,
) -> list[dict[str, Any]]:
    """Load active students sorted alphabetically with duplicate-name father disambiguation."""
    rows = (
        await session.execute(
            select(Student, Enrollment.roll_number)
            .join(Enrollment, Enrollment.student_id == Student.id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.academic_session_id == academic_session_id,
                Enrollment.section_id == section_id,
                Enrollment.status == "active",
                Student.status == "active",
            )
        )
    ).all()

    cleaned_items: list[tuple[Student, int | None, str, str]] = []
    name_freq: dict[str, int] = {}
    for st, roll_no in rows:
        nm = _clean_person_name(st.full_name) or st.admission_no
        fa = _clean_person_name(st.father_name)
        key = nm.lower()
        name_freq[key] = name_freq.get(key, 0) + 1
        cleaned_items.append((st, roll_no, nm, fa))

    # Sort alphabetically by Student Name -> Father Name -> Admission No (matches physical diary)
    cleaned_items.sort(key=lambda item: (item[2].lower(), item[3].lower(), item[0].admission_no))

    out: list[dict[str, Any]] = []
    for idx, (st, roll_no, nm, fa) in enumerate(cleaned_items, start=1):
        display_name = f"{nm} ({fa})" if (name_freq.get(nm.lower(), 0) > 1 and fa) else nm
        out.append(
            {
                "sr_no": idx,
                "student_id": str(st.id),
                "admission_no": st.admission_no,
                "roll_number": roll_no,
                "full_name": nm,
                "display_name": display_name,
                "father_name": fa,
                "phone": (st.phone or "").strip(),
            }
        )
    return out


async def get_subject_diary_workspace(
    session: AsyncSession,
    principal: AuthPrincipal,
    class_subject_id: uuid.UUID,
) -> dict[str, Any]:
    """Fetch complete Subject Teacher Diary workspace, ERP auto-fills, and all 8 saved sheets."""
    school_id = require_school_id(principal)
    (
        cs,
        sec,
        cls,
        subj,
        t_obj,
        teacher_name,
        acad_session,
        can_edit,
        inspector,
    ) = await _get_allocation_and_access(session, principal, class_subject_id)

    students = await _load_sorted_section_students(session, school_id, acad_session.id, sec.id)

    # Load saved sheets for this ClassSubject
    saved_rows = (
        (
            await session.execute(
                select(SubjectTeacherDiarySheet)
                .where(
                    SubjectTeacherDiarySheet.school_id == school_id,
                    SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                    SubjectTeacherDiarySheet.class_subject_id == cs.id,
                )
                .order_by(SubjectTeacherDiarySheet.updated_at.desc())
            )
        )
        .scalars()
        .all()
    )
    sheets_by_page: dict[str, dict[str, Any]] = {}
    for s_row in saved_rows:
        if s_row.page_type != "minutes_of_meeting" and s_row.page_type not in sheets_by_page:
            sheets_by_page[s_row.page_type] = _serialize_diary_sheet(s_row)

    # School-wide General Minutes of Meeting (shared across ALL teachers, Admin-only input)
    general_minutes = await _load_general_minutes_sheet(session, school_id, acad_session.id)
    if general_minutes is not None:
        sheets_by_page["minutes_of_meeting"] = general_minutes

    # Fallback for shared teacher pages (timetable) across same teacher's diary
    missing_shared = SHARED_TEACHER_PAGES - set(sheets_by_page.keys())
    if missing_shared:
        sibling_cs_ids = list(
            (
                await session.execute(
                    select(ClassSubject.id).where(
                        ClassSubject.school_id == school_id,
                        ClassSubject.academic_session_id == acad_session.id,
                        ClassSubject.teacher_id == t_obj.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        if sibling_cs_ids:
            shared_rows = (
                (
                    await session.execute(
                        select(SubjectTeacherDiarySheet)
                        .where(
                            SubjectTeacherDiarySheet.school_id == school_id,
                            SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                            SubjectTeacherDiarySheet.class_subject_id.in_(sibling_cs_ids),
                            SubjectTeacherDiarySheet.page_type.in_(missing_shared),
                        )
                        .order_by(SubjectTeacherDiarySheet.updated_at.desc())
                    )
                )
                .scalars()
                .all()
            )
            for s_row in shared_rows:
                if s_row.page_type not in sheets_by_page:
                    sheets_by_page[s_row.page_type] = _serialize_diary_sheet(s_row)

    # ERP Auto-fill 1: Syllabus Chapters configured for (class_id, subject_id)
    syl_rows = (
        (
            await session.execute(
                select(SyllabusTopic)
                .where(
                    SyllabusTopic.school_id == school_id,
                    SyllabusTopic.academic_session_id == acad_session.id,
                    SyllabusTopic.class_id == cls.id,
                    SyllabusTopic.subject_id == subj.id,
                )
                .order_by(SyllabusTopic.semester.asc(), SyllabusTopic.chapter_number.asc())
            )
        )
        .scalars()
        .all()
    )
    erp_syllabus = [
        {
            "id": str(tp.id),
            "semester": tp.semester,
            "chapter_number": tp.chapter_number,
            "unit_code": tp.unit_code or f"Ch-{tp.chapter_number}",
            "title": tp.title,
            "start_date": tp.custom_start_date.isoformat() if tp.custom_start_date else None,
        }
        for tp in syl_rows
    ]

    # ERP Auto-fill 2: Timetable slots for section & teacher
    tt_rows = (
        await session.execute(
            select(
                TimetableSlot.day_of_week,
                TimetableSlot.start_time,
                Subject.name,
                SchoolClass.name,
                Section.name,
                ClassSubject.section_id,
                ClassSubject.teacher_id,
            )
            .select_from(TimetableSlot)
            .join(ClassSubject, ClassSubject.id == TimetableSlot.class_subject_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .join(Section, Section.id == ClassSubject.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                TimetableSlot.school_id == school_id,
                (ClassSubject.section_id == sec.id) | (ClassSubject.teacher_id == t_obj.id),
            )
            .order_by(TimetableSlot.day_of_week.asc(), TimetableSlot.start_time.asc())
        )
    ).all()

    sec_slots_by_day: dict[int, list[str]] = {}
    tch_slots_by_day: dict[int, list[str]] = {}
    for dow, _st_time, sub_nm, c_nm, s_nm, s_id, t_id in tt_rows:
        if s_id == sec.id:
            sec_slots_by_day.setdefault(dow, []).append(sub_nm)
        if t_id == t_obj.id:
            tch_slots_by_day.setdefault(dow, []).append(f"{c_nm}-{s_nm[0]} {sub_nm}")

    # ERP Auto-fill 3: Recorded Examination Assessments & Marks for this Section + Subject
    assess_rows = (
        await session.execute(
            select(
                Assessment.id,
                Assessment.name,
                Assessment.max_marks,
                Assessment.assessment_date,
            )
            .where(
                Assessment.school_id == school_id,
                Assessment.academic_session_id == acad_session.id,
                Assessment.section_id == sec.id,
                Assessment.subject_id == subj.id,
            )
            .order_by(Assessment.assessment_date.asc())
        )
    ).all()
    erp_assessments: list[dict[str, Any]] = []
    if assess_rows:
        a_ids = [r[0] for r in assess_rows]
        mark_rows = (
            await session.execute(
                select(
                    Mark.assessment_id,
                    Mark.student_id,
                    Mark.marks_obtained,
                    Mark.status,
                ).where(
                    Mark.school_id == school_id,
                    Mark.assessment_id.in_(a_ids),
                )
            )
        ).all()
        marks_by_a: dict[uuid.UUID, dict[str, str]] = {}
        for aid, st_id, m_val, m_status in mark_rows:
            marks_by_a.setdefault(aid, {})[str(st_id)] = (
                "Ab"
                if m_status == "absent"
                else (
                    str(int(m_val))
                    if m_val is not None and m_val == int(m_val)
                    else str(m_val or "")
                )
            )
        for aid, aname, amax, adate in assess_rows:
            erp_assessments.append(
                {
                    "id": str(aid),
                    "name": aname,
                    "max_marks": (str(int(amax)) if amax == int(amax) else str(amax)),
                    "exam_date": adate.isoformat() if adate else "",
                    "scores_by_student": marks_by_a.get(aid, {}),
                }
            )

    # Also pull marks from Record Register (Result - Term 1 / Term 2 sheets) for this section
    from app.modules.register.models import ClassRegisterSheet

    def _subject_matches(col_label: str, target_name: str, target_code: str) -> bool:
        c = re.sub(r"[^a-z0-9]+", " ", (col_label or "").lower()).strip()
        n = re.sub(r"[^a-z0-9]+", " ", (target_name or "").lower()).strip()
        cd = re.sub(r"[^a-z0-9]+", " ", (target_code or "").lower()).strip()
        if not c:
            return False
        if c == n or (cd and c == cd):
            return True
        aliases = [
            ("eng", "english"),
            ("hin", "hindi"),
            ("math", "maths"),
            ("math", "mathematics"),
            ("sci", "science"),
            ("sst", "social science"),
            ("s st", "social science"),
            ("comp", "computer"),
            ("evs", "e v s"),
        ]
        for a, b in aliases:
            if (c in (a, b) and n in (a, b)) or (c.startswith(a) and n.startswith(a)):
                return True
        return n in c or c in n

    reg_exam_rows = (
        (
            await session.execute(
                select(ClassRegisterSheet)
                .where(
                    ClassRegisterSheet.school_id == school_id,
                    ClassRegisterSheet.academic_session_id == acad_session.id,
                    ClassRegisterSheet.section_id == sec.id,
                    ClassRegisterSheet.page_type.in_(["exam_results", "exam_results_term2"]),
                )
                .order_by(ClassRegisterSheet.updated_at.asc())
            )
        )
        .scalars()
        .all()
    )
    for rsh in reg_exam_rows:
        cols = rsh.columns_json if isinstance(rsh.columns_json, list) else []
        matched_col = next(
            (
                col
                for col in cols
                if isinstance(col, dict)
                and _subject_matches(str(col.get("label") or ""), subj.name, subj.code or "")
            ),
            None,
        )
        if matched_col is None:
            continue
        col_id = str(matched_col.get("id") or "")
        if not col_id:
            continue
        entries = rsh.entries_json if isinstance(rsh.entries_json, dict) else {}
        meta = rsh.meta_json if isinstance(rsh.meta_json, dict) else {}
        layout = str(meta.get("exam_layout") or "unit_test")
        scores_map: dict[str, str] = {}
        if layout == "sa_term":
            max_str = "80+20"
            for st_id, st_obj in entries.items():
                if not isinstance(st_obj, dict):
                    continue
                sa_m = (st_obj.get("sa_marks") or {}).get(col_id)
                if not isinstance(sa_m, dict):
                    continue
                w = str(sa_m.get("written") or "").strip()
                o = str(sa_m.get("oral") or "").strip()
                if w and o:
                    scores_map[str(st_id)] = (
                        "Ab" if (w.upper() == "AB" and o.upper() == "AB") else f"{w}+{o}"
                    )
                elif w:
                    scores_map[str(st_id)] = "Ab" if w.upper() == "AB" else w
                elif o:
                    scores_map[str(st_id)] = "Ab" if o.upper() == "AB" else o
        else:
            raw_mx = matched_col.get("max_marks")
            max_str = str(raw_mx) if raw_mx not in (None, "") else "40"
            for st_id, st_obj in entries.items():
                if not isinstance(st_obj, dict):
                    continue
                m_val = (st_obj.get("marks") or {}).get(col_id)
                val_str = str(m_val or "").strip()
                if val_str:
                    scores_map[str(st_id)] = "Ab" if val_str.upper() == "AB" else val_str

        if scores_map:
            erp_assessments.append(
                {
                    "id": f"reg:{rsh.id}:{col_id}",
                    "name": f"{rsh.title or rsh.sheet_key} ({rsh.sheet_key})",
                    "max_marks": max_str,
                    "exam_date": rsh.sheet_date.isoformat() if rsh.sheet_date else "",
                    "scores_by_student": scores_map,
                }
            )

    return {
        "active_session": {
            "id": str(acad_session.id),
            "name": acad_session.name,
            "start_date": acad_session.start_date.isoformat(),
            "end_date": acad_session.end_date.isoformat(),
        },
        "allocation": {
            "class_subject_id": str(cs.id),
            "class_id": str(cls.id),
            "class_name": cls.name,
            "section_id": str(sec.id),
            "section_name": sec.name,
            "section_label": f"{cls.name} - {sec.name}",
            "subject_id": str(subj.id),
            "subject_name": subj.name,
            "subject_code": subj.code,
            "teacher_id": str(t_obj.id),
            "teacher_name": teacher_name,
            "can_edit": can_edit,
            "can_edit_meetings": _can_admin_edit(principal),
            "is_inspector": inspector,
        },
        "students": students,
        "sheets_by_page": sheets_by_page,
        "erp_autofill": {
            "syllabus_chapters": erp_syllabus,
            "section_timetable_by_day": {str(k): v[:7] for k, v in sec_slots_by_day.items()},
            "teacher_timetable_by_day": {str(k): v[:7] for k, v in tch_slots_by_day.items()},
            "assessments": erp_assessments,
        },
    }


async def upsert_subject_diary_sheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    class_subject_id: uuid.UUID,
    page_type: str,
    sheet_key: str,
    payload: SubjectDiarySheetUpsertPayload,
) -> dict[str, Any]:
    """Create or update one of the 8 pages in the Subject Teacher Diary."""
    if page_type not in SUBJECT_DIARY_PAGE_TYPES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Diary Page",
            detail=f"Unsupported Subject Teacher Diary page '{page_type}'.",
        )
    if page_type == "minutes_of_meeting":
        return await upsert_general_minutes_of_meeting(session, principal, payload)

    school_id = require_school_id(principal)
    (
        cs,
        _sec,
        _cls,
        _subj,
        t_obj,
        _t_name,
        acad_session,
        can_edit,
        _insp,
    ) = await _get_allocation_and_access(session, principal, class_subject_id)
    if not can_edit:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only Subject Diary",
            detail="Only the assigned Subject Teacher or School Admin can edit this diary.",
        )

    clean_key = normalize_sheet_key(sheet_key)

    target_cs_ids = [cs.id]
    if page_type in SHARED_TEACHER_PAGES:
        sibling_ids = list(
            (
                await session.execute(
                    select(ClassSubject.id).where(
                        ClassSubject.school_id == school_id,
                        ClassSubject.academic_session_id == acad_session.id,
                        ClassSubject.teacher_id == t_obj.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        if sibling_ids:
            target_cs_ids = list(dict.fromkeys([cs.id, *sibling_ids]))

    primary_row: SubjectTeacherDiarySheet | None = None
    for target_cid in target_cs_ids:
        existing = (
            await session.execute(
                select(SubjectTeacherDiarySheet).where(
                    SubjectTeacherDiarySheet.school_id == school_id,
                    SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                    SubjectTeacherDiarySheet.class_subject_id == target_cid,
                    SubjectTeacherDiarySheet.page_type == page_type,
                    SubjectTeacherDiarySheet.sheet_key == clean_key,
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            existing = SubjectTeacherDiarySheet(
                school_id=school_id,
                academic_session_id=acad_session.id,
                class_subject_id=target_cid,
                page_type=page_type,
                sheet_key=clean_key,
            )
            session.add(existing)

        existing.title = payload.title.strip()
        existing.columns_json = payload.columns_json
        existing.entries_json = payload.entries_json
        existing.meta_json = payload.meta_json
        existing.updated_by_user_id = principal.user.id
        if target_cid == cs.id:
            primary_row = existing

    await session.flush()
    assert primary_row is not None
    await session.refresh(primary_row)
    return _serialize_diary_sheet(primary_row)


async def delete_subject_diary_sheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    class_subject_id: uuid.UUID,
    page_type: str,
    sheet_key: str,
) -> dict[str, Any]:
    school_id = require_school_id(principal)
    if page_type == "minutes_of_meeting":
        if not _can_admin_edit(principal):
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Admin Access Required",
                detail="Only the School Administrator can modify general Minutes of Meeting.",
            )
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Meeting Records Are Permanent",
            detail=(
                "Minutes of Meeting are kept permanently. Add a new meeting record or "
                "edit an existing one — earlier versions are preserved automatically."
            ),
        )

    (
        cs,
        _sec,
        _cls,
        _subj,
        _t_obj,
        _t_name,
        acad_session,
        can_edit,
        _insp,
    ) = await _get_allocation_and_access(session, principal, class_subject_id)
    if not can_edit:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Read-Only Subject Diary",
            detail="Only the assigned Subject Teacher or School Admin can modify this diary.",
        )
    clean_key = normalize_sheet_key(sheet_key)
    existing = (
        await session.execute(
            select(SubjectTeacherDiarySheet).where(
                SubjectTeacherDiarySheet.school_id == school_id,
                SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                SubjectTeacherDiarySheet.class_subject_id == cs.id,
                SubjectTeacherDiarySheet.page_type == page_type,
                SubjectTeacherDiarySheet.sheet_key == clean_key,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        await session.delete(existing)
        await session.flush()
    return {"deleted": True, "page_type": page_type, "sheet_key": clean_key}


async def get_student_subject_diary_records(
    session: AsyncSession,
    principal: AuthPrincipal,
    student_id: uuid.UUID,
) -> dict[str, Any]:
    """Return subject-by-subject Subject Teacher Diary checks, tests, and results for 1 student."""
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
        return {"enrolled": False, "subjects": []}

    _enr, sec, cls, st_obj = enr_row
    sid_str = str(st_obj.id)

    cs_rows = (
        await session.execute(
            select(ClassSubject, Subject, Staff.full_name)
            .select_from(ClassSubject)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .join(Teacher, Teacher.id == ClassSubject.teacher_id)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(
                ClassSubject.school_id == school_id,
                ClassSubject.academic_session_id == acad_session.id,
                ClassSubject.section_id == sec.id,
            )
            .order_by(Subject.name.asc())
        )
    ).all()
    if not cs_rows:
        return {
            "enrolled": True,
            "section_label": f"{cls.name} - {sec.name}",
            "student_name": _clean_person_name(st_obj.full_name),
            "subjects": [],
        }

    cs_ids = [r[0].id for r in cs_rows]
    sheet_rows = (
        (
            await session.execute(
                select(SubjectTeacherDiarySheet).where(
                    SubjectTeacherDiarySheet.school_id == school_id,
                    SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                    SubjectTeacherDiarySheet.class_subject_id.in_(cs_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    by_cs_page: dict[tuple[uuid.UUID, str], SubjectTeacherDiarySheet] = {}
    for sr in sheet_rows:
        by_cs_page[(sr.class_subject_id, sr.page_type)] = sr

    subjects_summary: list[dict[str, Any]] = []
    for cs, subj, raw_t_name in cs_rows:
        nb1 = by_cs_page.get((cs.id, "notebook_book_term1"))
        nb2 = by_cs_page.get((cs.id, "notebook_book_term2"))
        ct1 = by_cs_page.get((cs.id, "class_test_term1"))
        ct2 = by_cs_page.get((cs.id, "class_test_term2"))
        res_sheet = by_cs_page.get((cs.id, "result"))

        def _extract_nb_checks(sh: SubjectTeacherDiarySheet | None) -> list[dict[str, str]]:
            if sh is None:
                return []
            st_entry = (sh.entries_json or {}).get(sid_str) or {}
            out_checks: list[dict[str, str]] = []
            for col in sh.columns_json or []:
                if not isinstance(col, dict):
                    continue
                cid = str(col.get("id") or "")
                c_val = st_entry.get(cid) or {}
                b_v = str(c_val.get("b") or "") if isinstance(c_val, dict) else ""
                nb_v = str(c_val.get("nb") or "") if isinstance(c_val, dict) else ""
                if b_v or nb_v:
                    out_checks.append(
                        {
                            "chapter": str(col.get("chapter") or cid),
                            "month": str(col.get("month") or ""),
                            "book": b_v or "—",
                            "notebook": nb_v or "—",
                        }
                    )
            return out_checks

        def _extract_tests(sh: SubjectTeacherDiarySheet | None) -> list[dict[str, str]]:
            if sh is None:
                return []
            st_entry = (sh.entries_json or {}).get(sid_str) or {}
            out_t: list[dict[str, str]] = []
            for col in sh.columns_json or []:
                if not isinstance(col, dict):
                    continue
                cid = str(col.get("id") or "")
                val = str(st_entry.get(cid) or "").strip()
                if val:
                    out_t.append(
                        {
                            "chapter": str(col.get("chapter") or cid),
                            "date": str(col.get("date") or ""),
                            "max_marks": str(col.get("max_marks") or "20"),
                            "score": val,
                        }
                    )
            return out_t

        res_entry = ((res_sheet.entries_json or {}).get(sid_str) or {}) if res_sheet else {}
        res_max = ((res_sheet.meta_json or {}).get("max_marks") or {}) if res_sheet else {}

        nb1_list = _extract_nb_checks(nb1)
        nb2_list = _extract_nb_checks(nb2)
        ct1_list = _extract_tests(ct1)
        ct2_list = _extract_tests(ct2)
        has_result = any(str(v).strip() for v in res_entry.values())

        subjects_summary.append(
            {
                "class_subject_id": str(cs.id),
                "subject_name": subj.name,
                "subject_code": subj.code,
                "teacher_name": _clean_person_name(raw_t_name) or "Subject Teacher",
                "has_data": bool(nb1_list or nb2_list or ct1_list or ct2_list or has_result),
                "notebook_term1": nb1_list,
                "notebook_term2": nb2_list,
                "class_tests_term1": ct1_list,
                "class_tests_term2": ct2_list,
                "result_scores": res_entry if isinstance(res_entry, dict) else {},
                "result_max_marks": res_max if isinstance(res_max, dict) else {},
            }
        )

    return {
        "enrolled": True,
        "section_label": f"{cls.name} - {sec.name}",
        "student_name": _clean_person_name(st_obj.full_name),
        "subjects": subjects_summary,
    }
