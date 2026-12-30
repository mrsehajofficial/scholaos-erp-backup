from __future__ import annotations

import contextlib
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import (
    SchoolClass,
    Section,
    Subject,
    SyllabusMarkRequest,
    SyllabusTopic,
)
from app.modules.academics.router import _review_syllabus_mark_request
from app.modules.approvals.models import ApprovalRequest
from app.modules.approvals.service import (
    REQUEST_TYPE_LABELS,
    decide_central_approval,
    is_admin_approver,
)
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import User

router = APIRouter(prefix="/approvals", tags=["Admin Approvals"])

_MILESTONE_LABEL = {
    "reading": "Reading",
    "notebook": "Book/Notes",
    "test": "Chapter Test",
    "unit_test": "Unit Test",
}


class ApprovalReviewPayload(BaseModel):
    remark: str = Field(default="", max_length=300)


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Approvals require a school context.",
        )
    return principal.school_id


@router.get("/summary")
async def get_approvals_summary(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return pending approval counts (admin-only; non-admins get 0)."""
    if principal.school_id is None or not is_admin_approver(principal.user):
        return {"pending_count": 0, "by_type": {}}
    school_id = principal.school_id

    ar_rows = (
        await session.execute(
            select(ApprovalRequest.request_type, func.count())
            .where(ApprovalRequest.school_id == school_id, ApprovalRequest.status == "pending")
            .group_by(ApprovalRequest.request_type)
        )
    ).all()
    by_type: dict[str, int] = {rtype: int(cnt) for rtype, cnt in ar_rows}

    syl_cnt = int(
        (
            await session.execute(
                select(func.count())
                .select_from(SyllabusMarkRequest)
                .where(
                    SyllabusMarkRequest.school_id == school_id,
                    SyllabusMarkRequest.status == "pending",
                )
            )
        ).scalar_one()
    )
    if syl_cnt > 0:
        by_type["syllabus_mark"] = syl_cnt

    # Count pending Class Wise Syllabus approvals (Term 1 / Term 2)
    from app.modules.register.models import SubjectTeacherDiarySheet
    from app.modules.tenancy.models import SchoolSettings

    ds_rows = (
        (
            await session.execute(
                select(SubjectTeacherDiarySheet.meta_json).where(
                    SubjectTeacherDiarySheet.school_id == school_id,
                    SubjectTeacherDiarySheet.page_type == "class_wise_syllabus",
                )
            )
        )
        .scalars()
        .all()
    )
    ds_cnt = 0
    for mj in ds_rows:
        if not isinstance(mj, dict):
            continue
        if mj.get("term1_approval_status") == "pending":
            ds_cnt += 1
        if mj.get("term2_approval_status") == "pending":
            ds_cnt += 1
    if ds_cnt > 0:
        by_type["class_wise_syllabus"] = ds_cnt

    # Count pending Printing Register requests
    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    print_entries = (
        (s_row.notification_defaults or {}).get("printing_register_entries", []) if s_row else []
    )
    print_cnt = sum(
        1 for e in print_entries if isinstance(e, dict) and e.get("status") == "pending"
    )
    if print_cnt > 0:
        by_type["printing_request"] = print_cnt

    return {"pending_count": sum(by_type.values()), "by_type": by_type}


@router.get("")
async def list_all_approvals(
    status_filter: Literal["pending", "approved", "rejected", "all"] = Query(
        default="pending", alias="status"
    ),
    request_type: str = Query(default="all"),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Unified central approval queue (Central ApprovalRequests + SyllabusMarkRequests)."""
    school_id = _require_school(principal)
    if not is_admin_approver(principal.user):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Required",
            detail="Only Administrators can view the approvals queue.",
        )

    items: list[dict[str, Any]] = []
    user_ids: set[uuid.UUID] = set()

    # 1. Central ApprovalRequests
    if request_type in {"all"} or request_type != "syllabus_mark":
        ar_stmt = select(ApprovalRequest).where(ApprovalRequest.school_id == school_id)
        if status_filter != "all":
            ar_stmt = ar_stmt.where(ApprovalRequest.status == status_filter)
        if request_type != "all":
            ar_stmt = ar_stmt.where(ApprovalRequest.request_type == request_type)
        ar_rows = list(
            (await session.execute(ar_stmt.order_by(ApprovalRequest.created_at.desc()).limit(250)))
            .scalars()
            .all()
        )
        for r in ar_rows:
            if r.requested_by_user_id:
                user_ids.add(r.requested_by_user_id)
            if r.reviewed_by_user_id:
                user_ids.add(r.reviewed_by_user_id)
            items.append(
                {
                    "id": str(r.id),
                    "source": "central",
                    "request_type": r.request_type,
                    "type_label": REQUEST_TYPE_LABELS.get(r.request_type, r.request_type),
                    "target_table": r.target_table,
                    "target_id": str(r.target_id) if r.target_id else None,
                    "payload_json": dict(r.payload_json or {}),
                    "title": r.title,
                    "summary": r.summary,
                    "status": r.status,
                    "requested_by_user_id": (
                        str(r.requested_by_user_id) if r.requested_by_user_id else None
                    ),
                    "reviewed_by_user_id": (
                        str(r.reviewed_by_user_id) if r.reviewed_by_user_id else None
                    ),
                    "review_remark": r.review_remark,
                    "created_at": r.created_at.isoformat(),
                    "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
                }
            )

    # 2. SyllabusMarkRequests
    if request_type in {"all", "syllabus_mark"}:
        syl_stmt = (
            select(SyllabusMarkRequest, SyllabusTopic, Section, SchoolClass, Subject)
            .join(SyllabusTopic, SyllabusTopic.id == SyllabusMarkRequest.topic_id)
            .join(Section, Section.id == SyllabusMarkRequest.section_id)
            .join(SchoolClass, SchoolClass.id == SyllabusTopic.class_id)
            .join(Subject, Subject.id == SyllabusTopic.subject_id)
            .where(SyllabusMarkRequest.school_id == school_id)
        )
        if status_filter != "all":
            syl_stmt = syl_stmt.where(SyllabusMarkRequest.status == status_filter)
        syl_rows = (
            await session.execute(
                syl_stmt.order_by(SyllabusMarkRequest.created_at.desc()).limit(200)
            )
        ).all()
        for r, t, s, c, sub in syl_rows:
            if r.requested_by_user_id:
                user_ids.add(r.requested_by_user_id)
            if r.reviewed_by_user_id:
                user_ids.add(r.reviewed_by_user_id)
            m_label = _MILESTONE_LABEL.get(r.milestone, r.milestone)
            note_part = f" — Note: {r.teacher_note}" if r.teacher_note else ""
            items.append(
                {
                    "id": str(r.id),
                    "source": "syllabus",
                    "request_type": "syllabus_mark",
                    "type_label": REQUEST_TYPE_LABELS["syllabus_mark"],
                    "target_table": "syllabus_mark_requests",
                    "target_id": str(r.id),
                    "payload_json": {
                        "class_name": c.name,
                        "section_name": s.name,
                        "subject": sub.name,
                        "chapter_number": t.chapter_number,
                        "chapter_title": t.title,
                        "milestone": m_label,
                        "teacher_note": r.teacher_note or "",
                    },
                    "title": f"{c.name} {s.name} • {sub.name}: {m_label}",
                    "summary": f"Ch {t.chapter_number}: {t.title}{note_part}",
                    "status": r.status,
                    "requested_by_user_id": (
                        str(r.requested_by_user_id) if r.requested_by_user_id else None
                    ),
                    "reviewed_by_user_id": (
                        str(r.reviewed_by_user_id) if r.reviewed_by_user_id else None
                    ),
                    "review_remark": r.review_remark,
                    "created_at": r.created_at.isoformat(),
                    "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
                }
            )

    names: dict[str, str] = {}
    if user_ids:
        for uid, nm in (
            await session.execute(select(User.id, User.full_name).where(User.id.in_(user_ids)))
        ).all():
            names[str(uid)] = nm

    for item in items:
        req_uid = item.pop("requested_by_user_id", None)
        rev_uid = item.pop("reviewed_by_user_id", None)
        item["requested_by_name"] = names.get(req_uid) if req_uid else None
        item["reviewed_by_name"] = names.get(rev_uid) if rev_uid else None

    # Enrich student_info & exact reasons for behaviour_record requests (single & batch!)
    beh_rec_ids: set[uuid.UUID] = set()
    for item in items:
        if item.get("target_table") == "student_behaviour_records":
            pj = item.get("payload_json") or {}
            for rid in pj.get("record_ids") or []:
                with contextlib.suppress(ValueError):
                    beh_rec_ids.add(uuid.UUID(str(rid)))
            if item.get("target_id"):
                with contextlib.suppress(ValueError):
                    beh_rec_ids.add(uuid.UUID(str(item["target_id"])))

    if beh_rec_ids:
        from app.modules.academics.models import Enrollment, Student, StudentBehaviourRecord

        beh_rows = (
            await session.execute(
                select(
                    StudentBehaviourRecord,
                    Student.full_name,
                    Student.admission_no,
                    Student.father_name,
                    Student.phone,
                )
                .join(Student, Student.id == StudentBehaviourRecord.student_id)
                .where(
                    StudentBehaviourRecord.school_id == school_id,
                    StudentBehaviourRecord.id.in_(beh_rec_ids),
                )
            )
        ).all()
        beh_sids = {rec.student_id for rec, *_ in beh_rows}
        beh_enr = (
            await session.execute(
                select(Enrollment.student_id, SchoolClass.name, Section.name)
                .join(Section, Section.id == Enrollment.section_id)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.student_id.in_(beh_sids),
                    Enrollment.status == "active",
                )
            )
        ).all() if beh_sids else []
        beh_cls_map = {str(sid): f"{cn} - {sn}" for sid, cn, sn in beh_enr}
        beh_map = {
            str(rec.id): (
                rec,
                full_name,
                adm_no,
                father_name,
                phone,
                beh_cls_map.get(str(rec.student_id)),
            )
            for rec, full_name, adm_no, father_name, phone in beh_rows
        }

        for item in items:
            if item.get("target_table") != "student_behaviour_records":
                continue
            pj = dict(item.get("payload_json") or {})
            rids = [str(x) for x in (pj.get("record_ids") or [])]
            if not rids and item.get("target_id"):
                rids = [str(item["target_id"])]
            matched = [beh_map[rid] for rid in rids if rid in beh_map]
            if len(matched) == 1:
                rec, full_name, adm_no, father_name, phone, cls_lbl = matched[0]
                item["student_info"] = {
                    "full_name": full_name,
                    "admission_no": adm_no,
                    "class_label": cls_lbl,
                    "father_name": father_name,
                    "phone": phone,
                }
                pj["student_id"] = str(rec.student_id)
                pj["observation_title"] = rec.title
                pj["reason_/_remarks"] = rec.remarks or "—"
                pj["category"] = rec.category.replace("_", " ").title()
                pj["evaluation_type"] = rec.evaluation_type.replace("_", " ").title()
                pj["rating"] = f"{rec.rating} / 5"
                pj["score_delta"] = f"{rec.score_delta:+d} pts"
                pj["observed_date"] = rec.observed_date.isoformat()
                item["payload_json"] = pj
                if rec.remarks and rec.remarks not in item.get("summary", ""):
                    item["summary"] = (
                        f"{item.get('summary', '')} — Reason: {rec.remarks}".strip(" —")
                    )
            elif len(matched) > 1:
                lines = []
                for rec, full_name, adm_no, _fn, _ph, cls_lbl in matched:
                    cls_part = f" ({cls_lbl})" if cls_lbl else ""
                    rem_part = f" — {rec.remarks}" if rec.remarks else ""
                    lines.append(f"{full_name} [{adm_no}]{cls_part}: {rec.title}{rem_part}")
                pj["students_&_reasons"] = "\n".join(lines)
                item["payload_json"] = pj
                if not item.get("summary") or "Recorded for" in item["summary"]:
                    item["summary"] = (
                        f"{len(matched)} students — click View to inspect every student & reason"
                    )

    # Enrich student_info for any approval referencing a student_id in payload_json or target_table
    student_ids: set[uuid.UUID] = set()
    for item in items:
        if item.get("student_info"):
            continue
        pj = item.get("payload_json") or {}
        cand = pj.get("student_id") or (
            item.get("target_id") if item.get("target_table") == "students" else None
        )
        if cand:
            with contextlib.suppress(ValueError):
                student_ids.add(uuid.UUID(str(cand)))

    student_map: dict[str, dict[str, Any]] = {}
    if student_ids:
        from app.modules.academics.models import Enrollment, Student

        st_rows = (
            await session.execute(
                select(
                    Student.id,
                    Student.full_name,
                    Student.admission_no,
                    Student.father_name,
                    Student.phone,
                ).where(Student.school_id == school_id, Student.id.in_(student_ids))
            )
        ).all()
        enr_rows = (
            await session.execute(
                select(Enrollment.student_id, SchoolClass.name, Section.name)
                .join(Section, Section.id == Enrollment.section_id)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.student_id.in_(student_ids),
                    Enrollment.status == "active",
                )
            )
        ).all()
        class_by_student = {str(sid): f"{cn} - {sn}" for sid, cn, sn in enr_rows}
        for sid, full_name, adm_no, father_name, phone in st_rows:
            s_key = str(sid)
            student_map[s_key] = {
                "full_name": full_name,
                "admission_no": adm_no,
                "class_label": class_by_student.get(s_key),
                "father_name": father_name,
                "phone": phone,
            }

    for item in items:
        if item.get("student_info"):
            continue
        pj = item.get("payload_json") or {}
        cand = pj.get("student_id") or (
            item.get("target_id") if item.get("target_table") == "students" else None
        )
        item["student_info"] = student_map.get(str(cand)) if cand else None

    # 3. Class Wise Syllabus (Term-I / Term-II) approvals
    if request_type in {"all", "class_wise_syllabus"}:
        from app.modules.academics.models import ClassSubject
        from app.modules.register.models import SubjectTeacherDiarySheet

        ds_q = await session.execute(
            select(SubjectTeacherDiarySheet, SchoolClass.name, Section.name, Subject.name)
            .join(ClassSubject, ClassSubject.id == SubjectTeacherDiarySheet.class_subject_id)
            .join(Section, Section.id == ClassSubject.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .where(
                SubjectTeacherDiarySheet.school_id == school_id,
                SubjectTeacherDiarySheet.page_type == "class_wise_syllabus",
            )
        )
        for dsh, cname, sname, subj_name in ds_q.all():
            mj = dsh.meta_json if isinstance(dsh.meta_json, dict) else {}
            ej = dsh.entries_json if isinstance(dsh.entries_json, dict) else {}
            for tm in (1, 2):
                st_val = str(mj.get(f"term{tm}_approval_status") or "draft")
                if st_val not in {"pending", "approved"}:
                    continue
                if status_filter != "all" and st_val != status_filter:
                    continue
                months = (
                    ("April", "May", "July", "August", "September")
                    if tm == 1
                    else ("October", "November", "December", "January", "February")
                )
                preview_lines = [
                    f"{m}: {str(ej.get(m) or '').strip()}"
                    for m in months
                    if str(ej.get(m) or "").strip()
                ]
                ts_raw = (
                    mj.get(f"term{tm}_submitted_at")
                    or mj.get(f"term{tm}_approved_at")
                    or dsh.updated_at.isoformat()
                )
                items.append(
                    {
                        "id": f"{dsh.id}__term{tm}",
                        "source": "diary_syllabus",
                        "request_type": "class_wise_syllabus",
                        "type_label": "Class Wise Syllabus",
                        "target_table": "subject_teacher_diary_sheets",
                        "target_id": str(dsh.id),
                        "payload_json": {
                            "class": f"{cname} - {sname}",
                            "subject": subj_name,
                            "term": f"Term {tm}",
                            "chapters": " | ".join(preview_lines)[:400] or "—",
                        },
                        "student_info": None,
                        "title": f"{cname} - {sname} • {subj_name} (Term-{tm})",
                        "summary": (
                            " • ".join(preview_lines)[:220] or "Class Wise Syllabus submission"
                        ),
                        "status": st_val,
                        "requested_by_name": "Subject Teacher",
                        "reviewed_by_name": "Admin" if st_val == "approved" else None,
                        "review_remark": "",
                        "created_at": str(ts_raw),
                    }
                )

    # 4. Printing Register requests
    if request_type in {"all", "printing_request"}:
        from app.modules.tenancy.models import SchoolSettings

        s_row = (
            await session.execute(
                select(SchoolSettings).where(SchoolSettings.school_id == school_id)
            )
        ).scalar_one_or_none()
        print_entries = (
            (s_row.notification_defaults or {}).get("printing_register_entries", [])
            if s_row
            else []
        )
        for pe in print_entries:
            if not isinstance(pe, dict):
                continue
            p_status = str(pe.get("status") or "pending")
            mapped_status = (
                "approved" if p_status in {"approved", "printed", "handed_over"} else p_status
            )
            if mapped_status not in {"pending", "approved", "rejected"}:
                continue
            if status_filter != "all" and mapped_status != status_filter:
                continue
            items.append(
                {
                    "id": str(pe.get("id")),
                    "source": "printing",
                    "request_type": "printing_request",
                    "type_label": "Printing Request",
                    "target_table": "printing_register",
                    "target_id": str(pe.get("id")),
                    "payload_json": {
                        "class": pe.get("class_label") or "—",
                        "subject": pe.get("subject_label") or "—",
                        "material": pe.get("material_details") or "—",
                        "copies": pe.get("copies_text") or "—",
                        "phone": pe.get("phone") or "—",
                        "pdf": pe.get("pdf_filename") or "Not attached",
                    },
                    "student_info": None,
                    "title": (
                        f"Print: {pe.get('material_details') or 'Request'} "
                        f"({pe.get('copies_text') or ''})"
                    ),
                    "summary": (
                        f"{pe.get('teacher_name') or 'Teacher'} • "
                        f"{pe.get('class_label') or ''} {pe.get('subject_label') or ''}"
                    ).strip(),
                    "status": mapped_status,
                    "requested_by_name": str(
                        pe.get("teacher_name") or pe.get("created_by_name") or "Staff"
                    ),
                    "reviewed_by_name": pe.get("approved_by") or pe.get("rejected_by"),
                    "review_remark": str(pe.get("rejection_reason") or ""),
                    "created_at": str(pe.get("created_at") or ""),
                }
            )

    items.sort(key=lambda x: x["created_at"], reverse=True)
    return items


@router.post("/{source}/{item_id}/approve")
async def approve_item(
    source: Literal["central", "syllabus", "diary_syllabus", "printing"],
    item_id: str,
    payload: ApprovalReviewPayload,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    if source == "diary_syllabus":
        from datetime import UTC, datetime

        from sqlalchemy.orm.attributes import flag_modified

        from app.modules.register.models import SubjectTeacherDiarySheet

        if not is_admin_approver(principal.user):
            raise AppError(status_code=403, title="Admin Required", detail="Admin only.")
        sheet_id_str, term_tag = item_id.split("__", 1)
        tm = "term1" if term_tag == "term1" else "term2"
        dsh = (
            await session.execute(
                select(SubjectTeacherDiarySheet).where(
                    SubjectTeacherDiarySheet.school_id == school_id,
                    SubjectTeacherDiarySheet.id == uuid.UUID(sheet_id_str),
                )
            )
        ).scalar_one_or_none()
        if not dsh:
            raise AppError(status_code=404, title="Not Found", detail="Syllabus sheet not found.")
        mj = dict(dsh.meta_json or {})
        mj[f"{tm}_approval_status"] = "approved"
        mj[f"{tm}_approved_at"] = datetime.now(UTC).isoformat()
        mj[f"{tm}_approved_by"] = principal.user.full_name
        dsh.meta_json = mj
        flag_modified(dsh, "meta_json")
        await session.commit()
        return {"id": item_id, "status": "approved"}
    if source == "printing":
        from app.modules.register.printing_service import (
            PrintingRequestStatusPayload,
            update_printing_request_status,
        )

        res = await update_printing_request_status(
            session,
            principal,
            item_id,
            PrintingRequestStatusPayload(status="approved", notes=payload.remark),
        )
        await session.commit()
        return res
    uid = uuid.UUID(item_id)
    if source == "syllabus":
        res = await _review_syllabus_mark_request(
            session, principal, uid, True, payload.remark, request
        )
        await session.commit()
        return res
    res = await decide_central_approval(
        session,
        principal=principal,
        school_id=school_id,
        approval_id=uid,
        approve=True,
        remark=payload.remark,
        request=request,
    )
    await session.commit()
    return res


@router.post("/{source}/{item_id}/reject")
async def reject_item(
    source: Literal["central", "syllabus", "diary_syllabus", "printing"],
    item_id: str,
    payload: ApprovalReviewPayload,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    if source == "diary_syllabus":
        from sqlalchemy.orm.attributes import flag_modified

        from app.modules.register.models import SubjectTeacherDiarySheet

        if not is_admin_approver(principal.user):
            raise AppError(status_code=403, title="Admin Required", detail="Admin only.")
        sheet_id_str, term_tag = item_id.split("__", 1)
        tm = "term1" if term_tag == "term1" else "term2"
        dsh = (
            await session.execute(
                select(SubjectTeacherDiarySheet).where(
                    SubjectTeacherDiarySheet.school_id == school_id,
                    SubjectTeacherDiarySheet.id == uuid.UUID(sheet_id_str),
                )
            )
        ).scalar_one_or_none()
        if not dsh:
            raise AppError(status_code=404, title="Not Found", detail="Syllabus sheet not found.")
        mj = dict(dsh.meta_json or {})
        mj[f"{tm}_approval_status"] = "draft"
        dsh.meta_json = mj
        flag_modified(dsh, "meta_json")
        await session.commit()
        return {"id": item_id, "status": "rejected"}
    if source == "printing":
        from app.modules.register.printing_service import (
            PrintingRequestStatusPayload,
            update_printing_request_status,
        )

        res = await update_printing_request_status(
            session,
            principal,
            item_id,
            PrintingRequestStatusPayload(
                status="rejected", rejection_reason=payload.remark.strip() or "Rejected by Admin"
            ),
        )
        await session.commit()
        return res
    uid = uuid.UUID(item_id)
    if source == "syllabus":
        if not payload.remark.strip():
            raise AppError(
                status_code=422,
                title="Remark Required",
                detail="Provide a short reason when rejecting a request.",
            )
        res = await _review_syllabus_mark_request(
            session, principal, uid, False, payload.remark, request
        )
        await session.commit()
        return res
    res = await decide_central_approval(
        session,
        principal=principal,
        school_id=school_id,
        approval_id=uid,
        approve=False,
        remark=payload.remark,
        request=request,
    )
    await session.commit()
    return res
