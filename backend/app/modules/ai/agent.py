"""Pure-AI Agentic Read-Only SQL + Hybrid Semantic RAG engine for School OS ERP."""

from __future__ import annotations

import json
import re
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session_factory, set_tenant_context
from app.modules.academics.models import (
    ClassSubject,
    Enrollment,
    Homework,
    SchoolClass,
    Section,
    Student,
    StudentBehaviourRecord,
    Subject,
    SyllabusTopic,
)
from app.modules.academics.scopes import (
    get_parent_linked_student_ids,
    get_student_self_id,
    get_teacher_assigned_section_ids,
    get_teacher_profile,
)
from app.modules.ai.provider import AIProvider, AIResponse
from app.modules.attendance.models import StudentAttendanceRecord
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.examinations.models import Assessment, Mark
from app.modules.finance.models import Invoice, Payment
from app.modules.notifications.models import Announcement
from app.modules.operations.models import (
    StudentTransportAllocation,
    TransportRoute,
)

ADMIN_ROLES = frozenset(
    {
        "super_admin",
        "school_admin",
        "principal",
        "vice_principal",
        "accountant",
        "exam_controller",
    }
)

_FORBIDDEN_SQL_PATTERNS = re.compile(
    r"\b("
    r"insert|update|delete|drop|alter|truncate|create|grant|revoke|copy|"
    r"pg_sleep|pg_read_file|pg_ls_dir|lo_import|lo_export|dblink|"
    r"set\s+session|set\s+local|set\s+role|reset\s+role|do\b|call\b|execute\b|"
    r"users|user_sessions|refresh_tokens|user_mfa_configs|login_events|"
    r"password_hash|token_hash|secret_encrypted|backup_codes|"
    r"pg_shadow|pg_authid|pg_roles|pg_stat_activity"
    r")\b",
    re.IGNORECASE,
)

_TEACHER_FORBIDDEN_TABLES = re.compile(
    r"\b(salary_structures|payroll_runs|expenses|financial_ledger_entries|audit_logs)\b",
    re.IGNORECASE,
)

_FINANCE_STUDENT_TABLES = re.compile(
    r"\b(invoices|invoice_lines|payments|concessions)\b",
    re.IGNORECASE,
)

_SCHEMA_REFERENCE = "\n".join(
    [
        "POSTGRESQL ERP SCHEMA (all tables already filtered to current school via RLS):",
        "- academic_sessions(id, name, start_date, end_date, is_active)",
        "- classes(id, name, numeric_order) -- 'Nursery','LKG','UKG','1st'..'10th'",
        "- sections(id, class_id, name, class_teacher_id, capacity) "
        "-- class_teacher_id->teachers.id",
        "- subjects(id, code, name, subject_type)",
        "- class_subjects(id, academic_session_id, section_id, subject_id, "
        "teacher_id, weekly_periods)",
        "- students(id, admission_no, full_name, father_name, mother_name, phone, gender, "
        "date_of_birth, admission_date, status, category, financial_status, address, city, "
        "state, sibling_group_key)",
        "  * Active students: status='active'. Siblings match via same non-null "
        "sibling_group_key OR same LOWER(TRIM(father_name)) + LOWER(TRIM(mother_name)) "
        "(or same father_name + phone when mother_name is empty/N/A).",
        "- enrollments(id, academic_session_id, student_id, section_id, roll_number, status)",
        "  * Current class/sec: students st JOIN enrollments e ON e.student_id=st.id AND "
        "e.status='active' JOIN sections sec ON sec.id=e.section_id "
        "JOIN classes c ON c.id=sec.class_id",
        "- staff(id, employee_code, full_name, department, designation, joining_date, "
        "employment_status, base_salary, phone, gender, category, address)",
        "- teachers(id, staff_id, qualification, specialization)",
        "  * Teaching staff: teachers t JOIN staff s ON s.id=t.staff_id. Non-teaching staff "
        "have NO row in teachers (LEFT JOIN teachers t ON t.staff_id=s.id WHERE t.id IS NULL).",
        "- attendance_records(id, section_id, student_id, attendance_date, status, remarks, "
        "homework_completed, book_completed, uniform_proper, uniform_remark)",
        "  * status in ('present','absent','late','excused')",
        "- staff_attendance_records(id, staff_id, attendance_date, status, leave_type, remarks)",
        "- syllabus_topics(id, academic_session_id, class_id, subject_id, unit_code, title, "
        "semester, chapter_number, description, reading_completed, notebook_completed, "
        "test_completed, unit_test_completed, completion_status)",
        "- syllabus_topic_section_progress(id, topic_id, section_id, reading_completed, "
        "notebook_completed, test_completed, unit_test_completed, completion_status)",
        "- syllabus_mark_requests(id, topic_id, section_id, milestone, teacher_note, status, "
        "review_remark, created_at)",
        "- student_behaviour_records(id, student_id, section_id, observed_date, category, "
        "evaluation_type, rating, score_delta, title, remarks, approval_status)",
        "- homework(id, class_subject_id, title, instructions, due_date)",
        "- examinations(id, academic_session_id, name, start_date, end_date, status)",
        "- assessments(id, examination_id, academic_session_id, section_id, subject_id, "
        "assigned_teacher_id, name, max_marks, passing_marks, assessment_date, status)",
        "- marks(id, assessment_id, student_id, status, marks_obtained, remarks)",
        "- fee_structures(id, academic_session_id, class_id, amount, student_type, medium, "
        "installment_label)",
        "- invoices(id, student_id, academic_session_id, invoice_number, issue_date, due_date, "
        "subtotal, concession_amount, net_amount, paid_amount, status)",
        "  * Total Fee=SUM(invoices.net_amount), Paid=SUM(invoices.paid_amount), "
        "Pending/Balance=SUM(invoices.net_amount - invoices.paid_amount).",
        "- invoice_lines(id, invoice_id, description, amount)",
        "- payments(id, invoice_id, student_id, receipt_number, amount, payment_method, "
        "reference_no, paid_at, status) -- filter status != 'voided'",
        "- concessions(id, invoice_id, student_id, reason, amount)",
        "- transport_buses(id, bus_number, registration_no, driver_name, driver_phone, "
        "conductor_name, conductor_phone, capacity, status)",
        "- transport_routes(id, route_code, route_name, vehicle_number, driver_name, "
        "driver_phone, capacity, monthly_fee, bus_id, start_point, end_point, status)",
        "- transport_stop_charges(id, route_id, location_name, distance_km, monthly_charge, "
        "pickup_time, drop_time)",
        "- student_transport_allocations(id, route_id, student_id, pickup_stop, is_active, "
        "stop_id, monthly_fee)",
        "- announcements(id, title, body, target_role, created_at)",
        "- daily_thoughts(id, thought_date, quote_text, author_name)",
        "- approval_requests(id, request_type, target_table, title, summary, status, "
        "review_remark, created_at)",
    ]
)

_TOOL_PROTOCOL_INSTRUCTIONS = "\n".join(
    [
        "HOW TO QUERY LIVE ERP DATA (MANDATORY):",
        "You have live read-only access to the school's ERP database. NEVER say you lack "
        "database access and NEVER invent names, counts, or amounts.",
        "Whenever you need data to answer the user's question, output ONLY one or more "
        "`<tool_call>` blocks (and no other prose yet):",
        "",
        '<tool_call>{"tool": "execute_readonly_sql", "sql": "SELECT ..."}</tool_call>',
        "or",
        '<tool_call>{"tool": "semantic_search_erp", '
        '"query": "keywords or fuzzy name/notice/topic", "limit": 8}</tool_call>',
        "",
        "RULES FOR TOOL CALLS:",
        "1. You may emit up to 3 `<tool_call>` blocks in a single turn if needed.",
        "2. SQL must be a single PostgreSQL `SELECT` or `WITH ... SELECT` statement.",
        "3. Prefer SQL `COUNT`, `SUM`, `AVG`, `GROUP BY`, `ORDER BY`, and `ILIKE '%...%'` "
        "so PostgreSQL does exact math. Results return up to 50 rows per query.",
        "4. Use `semantic_search_erp` when searching unstructured text (notices, homework, "
        "syllabus topics, behaviour/uniform remarks) or resolving fuzzy names/villages/routes.",
        "5. If a SQL query returns an error or 0 rows due to naming (e.g. '1st' vs 'Grade 1'), "
        "inspect values with a quick lookup query in the next turn.",
        "6. Once `<tool_result>` arrives with sufficient data, DO NOT output `<tool_call>` — "
        "write a clear Markdown answer using Indian Rupees (`₹`), clean Markdown tables for "
        "multi-row results, and exact figures from the database.",
        "7. NEVER mention Google Accounts, signing in to save chat history, or external AI tips.",
        "8. STRICT FORMAT RULE: Emit tool calls ONLY as single-line JSON inside "
        "`<tool_call>...</tool_call>`. NEVER emit `<function=...>` or `<parameter=...>` XML "
        "tags, and NEVER show raw `<tool_call>` or SQL tags in your final answer.",
    ]
)

_STUDENT_TOOL_PROTOCOL = "\n".join(
    [
        "HOW TO QUERY YOUR PERSONAL ERP DATA (MANDATORY):",
        "You are assisting a Student/Parent. You only have access to their own authorized records.",
        "Whenever you need their live ERP records, output ONLY:",
        "",
        '<tool_call>{"tool": "get_my_personal_erp_data", '
        '"sections": ["profile", "fees", "attendance", "marks", "homework", '
        '"syllabus", "transport", "notices"]}</tool_call>',
        "",
        "Once `<tool_result>` arrives, answer clearly in Markdown using exact `₹` amounts "
        "and dates. Never invent data, and NEVER mention Google Accounts or sign-in tips.",
    ]
)


def _serialize_val(v: Any) -> Any:
    if isinstance(v, uuid.UUID):
        return str(v)
    if isinstance(v, Decimal):
        return float(v) if v == v.to_integral_value() else round(float(v), 2)
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, str) and v.endswith(" undefined"):
        return v[: -len(" undefined")].strip()
    return v


def _strip_sql_comments(sql: str) -> str:
    no_block = re.sub(r"/\*.*?\*/", " ", sql, flags=re.DOTALL)
    no_line = re.sub(r"--[^\n]*", " ", no_block)
    return no_line.strip().rstrip(";").strip()


def validate_and_clean_readonly_sql(
    raw_sql: str,
    *,
    is_teacher_only: bool = False,
    teacher_incharge_section_ids: set[uuid.UUID] | None = None,
) -> str:
    cleaned = _strip_sql_comments(raw_sql)
    if not cleaned:
        raise ValueError("Empty SQL query.")
    if ";" in cleaned:
        raise ValueError("Only a single SELECT statement is allowed (no semicolons).")
    first_word = cleaned.split(None, 1)[0].upper()
    if first_word not in {"SELECT", "WITH"}:
        raise ValueError("Only SELECT or WITH ... SELECT queries are allowed.")
    m = _FORBIDDEN_SQL_PATTERNS.search(cleaned)
    if m:
        raise ValueError(f"Forbidden SQL identifier or keyword: '{m.group(0)}'.")

    if is_teacher_only:
        tm = _TEACHER_FORBIDDEN_TABLES.search(cleaned)
        if tm:
            raise ValueError(f"Role restriction: teachers cannot query '{tm.group(0)}'.")
        if _FINANCE_STUDENT_TABLES.search(cleaned):
            inc = teacher_incharge_section_ids or set()
            if not inc:
                raise ValueError(
                    "Permission denied: you are not Class Incharge of any section, "
                    "so student fee tables are restricted."
                )
            inc_strs = {str(sid).lower() for sid in inc}
            sql_low = cleaned.lower()
            if not any(sid_str in sql_low for sid_str in inc_strs):
                allowed_list = ", ".join(f"'{s}'" for s in sorted(inc_strs))
                raise ValueError(
                    "Teacher fee scope rule: when querying invoices/payments, you MUST join "
                    "`enrollments` (status='active') and filter `section_id` to your Class "
                    f"Incharge section UUID(s): ({allowed_list})."
                )
    return cleaned


async def execute_safe_readonly_sql(
    *,
    school_id: uuid.UUID,
    raw_sql: str,
    is_teacher_only: bool = False,
    teacher_incharge_section_ids: set[uuid.UUID] | None = None,
    max_rows: int = 50,
) -> dict[str, Any]:
    cleaned_sql = validate_and_clean_readonly_sql(
        raw_sql,
        is_teacher_only=is_teacher_only,
        teacher_incharge_section_ids=teacher_incharge_section_ids,
    )
    sf = get_session_factory()
    async with sf() as ro_sess:
        await set_tenant_context(ro_sess, school_id=school_id, is_platform_admin=False)
        await ro_sess.execute(text("SET LOCAL TRANSACTION READ ONLY"))
        await ro_sess.execute(text("SET LOCAL statement_timeout = '4000'"))
        conn = await ro_sess.connection()
        res = await conn.exec_driver_sql(cleaned_sql)
        keys = list(res.keys())
        fetched = res.fetchmany(max_rows + 1)
        truncated = len(fetched) > max_rows
        rows_slice = fetched[:max_rows]
        rows_out = [
            {
                k: _serialize_val(val)
                for k, val in zip(keys, row, strict=False)
                if val is not None and val != ""
            }
            for row in rows_slice
        ]
        await ro_sess.rollback()
    return {
        "row_count_returned": len(rows_out),
        "truncated_at_50": truncated,
        "rows": rows_out,
    }


async def execute_semantic_rag_search(
    *,
    school_id: uuid.UUID,
    query: str,
    limit: int = 10,
    allowed_section_ids: set[uuid.UUID] | None = None,
) -> dict[str, Any]:
    """Hybrid keyword + fuzzy trigram/ILIKE RAG search across unstructured & entity text."""
    tokens = [
        t.lower()
        for t in re.findall(r"[a-zA-Z0-9]+", query)
        if len(t) >= 2
        and t.lower()
        not in {"the", "and", "for", "with", "who", "what", "are", "all", "show", "give", "list"}
    ][:6]
    if not tokens:
        return {"matches": [], "note": "Provide specific keywords or names to search."}

    cap = max(3, min(15, int(limit or 10)))
    matches: list[tuple[int, dict[str, Any]]] = []

    def _score_text(*parts: str | None) -> int:
        blob = " ".join((p or "").lower() for p in parts)
        return sum(2 if tok in blob else 0 for tok in tokens)

    sf = get_session_factory()
    async with sf() as ro:
        await set_tenant_context(ro, school_id=school_id, is_platform_admin=False)
        await ro.execute(text("SET LOCAL TRANSACTION READ ONLY"))

        # 1. Announcements & Notices
        ann_conds = [
            or_(Announcement.title.ilike(f"%{t}%"), Announcement.body.ilike(f"%{t}%"))
            for t in tokens
        ]
        for a in (
            await ro.execute(
                select(Announcement)
                .where(Announcement.school_id == school_id, or_(*ann_conds))
                .order_by(Announcement.created_at.desc())
                .limit(6)
            )
        ).scalars():
            matches.append(
                (
                    _score_text(a.title, a.body) + 1,
                    {
                        "type": "announcement",
                        "title": a.title,
                        "text": (a.body or "")[:240],
                        "target_role": a.target_role,
                        "date": a.created_at.date().isoformat(),
                    },
                )
            )

        # 2. Homework & Instructions
        hw_conds = [
            or_(Homework.title.ilike(f"%{t}%"), Homework.instructions.ilike(f"%{t}%"))
            for t in tokens
        ]
        for hw in (
            await ro.execute(
                select(Homework)
                .where(Homework.school_id == school_id, or_(*hw_conds))
                .order_by(Homework.due_date.desc())
                .limit(6)
            )
        ).scalars():
            matches.append(
                (
                    _score_text(hw.title, hw.instructions),
                    {
                        "type": "homework",
                        "title": hw.title,
                        "text": (hw.instructions or "")[:220],
                        "due_date": hw.due_date.isoformat(),
                    },
                )
            )

        # 3. Syllabus Chapters
        syl_conds = [
            or_(SyllabusTopic.title.ilike(f"%{t}%"), SyllabusTopic.description.ilike(f"%{t}%"))
            for t in tokens
        ]
        for top, cname, sname in (
            await ro.execute(
                select(SyllabusTopic, SchoolClass.name, Subject.name)
                .join(SchoolClass, SchoolClass.id == SyllabusTopic.class_id)
                .join(Subject, Subject.id == SyllabusTopic.subject_id)
                .where(SyllabusTopic.school_id == school_id, or_(*syl_conds))
                .limit(8)
            )
        ).all():
            matches.append(
                (
                    _score_text(top.title, top.description, cname, sname),
                    {
                        "type": "syllabus_chapter",
                        "class": cname,
                        "subject": sname,
                        "semester": top.semester,
                        "title": top.title,
                        "status": top.completion_status,
                    },
                )
            )

        # 4. Behaviour & Uniform Remarks (Admin/Teacher only)
        if allowed_section_ids is None or len(allowed_section_ids) > 0:
            beh_conds = [
                or_(
                    StudentBehaviourRecord.title.ilike(f"%{t}%"),
                    StudentBehaviourRecord.remarks.ilike(f"%{t}%"),
                    StudentBehaviourRecord.category.ilike(f"%{t}%"),
                )
                for t in tokens
            ]
            beh_stmt = (
                select(StudentBehaviourRecord, Student.full_name, Student.admission_no)
                .join(Student, Student.id == StudentBehaviourRecord.student_id)
                .where(StudentBehaviourRecord.school_id == school_id, or_(*beh_conds))
            )
            if allowed_section_ids is not None:
                beh_stmt = beh_stmt.where(
                    StudentBehaviourRecord.section_id.in_(allowed_section_ids)
                )
            for br, st_nm, adm in (await ro.execute(beh_stmt.limit(6))).all():
                matches.append(
                    (
                        _score_text(br.title, br.remarks, br.category, st_nm),
                        {
                            "type": "behaviour_record",
                            "student": f"{st_nm} ({adm})",
                            "category": br.category,
                            "score_delta": br.score_delta,
                            "remarks": (br.remarks or "")[:200],
                            "date": br.observed_date.isoformat(),
                        },
                    )
                )

        # 5. Transport Routes & Stops fuzzy match
        rt_conds = [TransportRoute.route_name.ilike(f"%{t}%") for t in tokens]
        for rt in (
            await ro.execute(
                select(TransportRoute)
                .where(TransportRoute.school_id == school_id, or_(*rt_conds))
                .limit(6)
            )
        ).scalars():
            matches.append(
                (
                    _score_text(rt.route_name, rt.route_code) + 1,
                    {
                        "type": "transport_route",
                        "route_code": rt.route_code,
                        "route_name": rt.route_name,
                        "monthly_fee": float(rt.monthly_fee),
                    },
                )
            )

        # 6. Fuzzy Student / Staff Directory resolution (when Admin or Teacher)
        if allowed_section_ids is None or len(allowed_section_ids) > 0:
            st_conds = [
                or_(
                    Student.full_name.ilike(f"%{t}%"),
                    Student.father_name.ilike(f"%{t}%"),
                    Student.admission_no.ilike(f"%{t}%"),
                    Student.address.ilike(f"%{t}%"),
                )
                for t in tokens
            ]
            st_stmt = (
                select(Student, SchoolClass.name, Section.name, Section.id)
                .outerjoin(
                    Enrollment,
                    (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
                )
                .outerjoin(Section, Section.id == Enrollment.section_id)
                .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
                .where(Student.school_id == school_id, or_(*st_conds))
            )
            if allowed_section_ids is not None:
                st_stmt = st_stmt.where(Section.id.in_(allowed_section_ids))
            for st_o, cn, sn, _ in (await ro.execute(st_stmt.limit(8))).all():
                matches.append(
                    (
                        _score_text(
                            st_o.full_name, st_o.father_name, st_o.admission_no, st_o.address
                        ),
                        {
                            "type": "student_match",
                            "student_id": str(st_o.id),
                            "admission_no": st_o.admission_no,
                            "name": (st_o.full_name or "").replace(" undefined", "").strip(),
                            "father_name": st_o.father_name,
                            "class_section": f"{cn or '—'} - {sn or '—'}",
                            "phone": st_o.phone,
                        },
                    )
                )

        await ro.rollback()

    matches.sort(key=lambda item: item[0], reverse=True)
    return {"matches": [m[1] for m in matches[:cap]]}


async def fetch_personal_student_erp_bundle(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    student_ids: list[uuid.UUID],
) -> dict[str, Any]:
    """Strictly self-scoped ERP data bundle for Student / Parent users."""
    if not student_ids:
        return {"students": [], "announcements": []}

    records: list[dict[str, Any]] = []
    for sid in student_ids[:4]:
        st = (
            await session.execute(
                select(Student).where(Student.school_id == school_id, Student.id == sid)
            )
        ).scalar_one_or_none()
        if st is None:
            continue
        enr = (
            await session.execute(
                select(Enrollment, Section, SchoolClass)
                .join(Section, Section.id == Enrollment.section_id)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.student_id == st.id,
                    Enrollment.status == "active",
                )
                .limit(1)
            )
        ).first()
        cls_name = enr[2].name if enr else "—"
        sec_name = enr[1].name if enr else "—"
        sec_id = enr[1].id if enr else None

        invs = (
            (
                await session.execute(
                    select(Invoice).where(
                        Invoice.school_id == school_id, Invoice.student_id == st.id
                    )
                )
            )
            .scalars()
            .all()
        )
        tot_fee = sum((i.net_amount for i in invs), Decimal("0.00"))
        tot_paid = sum((i.paid_amount for i in invs), Decimal("0.00"))
        pmts = (
            (
                await session.execute(
                    select(Payment)
                    .where(
                        Payment.school_id == school_id,
                        Payment.student_id == st.id,
                        Payment.status != "voided",
                    )
                    .order_by(Payment.paid_at.desc())
                    .limit(10)
                )
            )
            .scalars()
            .all()
        )

        att_rows = (
            (
                await session.execute(
                    select(StudentAttendanceRecord)
                    .where(
                        StudentAttendanceRecord.school_id == school_id,
                        StudentAttendanceRecord.student_id == st.id,
                    )
                    .order_by(StudentAttendanceRecord.attendance_date.desc())
                    .limit(60)
                )
            )
            .scalars()
            .all()
        )
        present_cnt = sum(1 for a in att_rows if a.status in {"present", "late"})
        att_pct = round((present_cnt / len(att_rows)) * 100, 1) if att_rows else 0.0

        mark_rows = (
            await session.execute(
                select(Mark, Assessment, Subject.name)
                .join(Assessment, Assessment.id == Mark.assessment_id)
                .join(Subject, Subject.id == Assessment.subject_id)
                .where(
                    Mark.school_id == school_id,
                    Mark.student_id == st.id,
                    Assessment.status == "published",
                )
                .order_by(Assessment.assessment_date.desc())
                .limit(20)
            )
        ).all()

        tr_row = (
            await session.execute(
                select(StudentTransportAllocation, TransportRoute)
                .join(TransportRoute, TransportRoute.id == StudentTransportAllocation.route_id)
                .where(
                    StudentTransportAllocation.school_id == school_id,
                    StudentTransportAllocation.student_id == st.id,
                    StudentTransportAllocation.is_active.is_(True),
                )
            )
        ).first()

        hw_list: list[dict[str, Any]] = []
        if sec_id is not None:
            hw_rows = (
                await session.execute(
                    select(Homework, Subject.name)
                    .join(ClassSubject, ClassSubject.id == Homework.class_subject_id)
                    .join(Subject, Subject.id == ClassSubject.subject_id)
                    .where(
                        Homework.school_id == school_id,
                        ClassSubject.section_id == sec_id,
                    )
                    .order_by(Homework.due_date.desc())
                    .limit(10)
                )
            ).all()
            hw_list = [
                {"subject": sub_n, "title": h.title, "due_date": h.due_date.isoformat()}
                for h, sub_n in hw_rows
            ]

        records.append(
            {
                "admission_no": st.admission_no,
                "full_name": (st.full_name or "").replace(" undefined", "").strip(),
                "father_name": st.father_name,
                "class_section": f"{cls_name} - {sec_name}",
                "fees": {
                    "total_fee": float(tot_fee),
                    "paid_amount": float(tot_paid),
                    "pending_balance": float(max(Decimal("0.00"), tot_fee - tot_paid)),
                    "recent_receipts": [
                        {
                            "receipt_no": p.receipt_number,
                            "amount": float(p.amount),
                            "method": p.payment_method,
                            "date": p.paid_at.date().isoformat(),
                        }
                        for p in pmts
                    ],
                },
                "attendance": {
                    "recorded_days": len(att_rows),
                    "present_days": present_cnt,
                    "percentage": att_pct,
                },
                "published_marks": [
                    {
                        "assessment": a.name,
                        "subject": sub_n,
                        "obtained": float(m.marks_obtained or 0),
                        "max_marks": float(a.max_marks),
                        "date": a.assessment_date.isoformat(),
                    }
                    for m, a, sub_n in mark_rows
                ],
                "transport": (
                    {
                        "route": tr_row[1].route_name,
                        "pickup_stop": tr_row[0].pickup_stop,
                        "monthly_fee": float(tr_row[0].monthly_fee),
                    }
                    if tr_row
                    else None
                ),
                "homework": hw_list,
            }
        )

    anns = (
        (
            await session.execute(
                select(Announcement)
                .where(
                    Announcement.school_id == school_id,
                    Announcement.target_role.in_(["all", "student", "parent"]),
                )
                .order_by(Announcement.created_at.desc())
                .limit(5)
            )
        )
        .scalars()
        .all()
    )
    return {
        "students": records,
        "announcements": [
            {
                "title": a.title,
                "body": (a.body or "")[:200],
                "date": a.created_at.date().isoformat(),
            }
            for a in anns
        ],
    }


_TOOL_CALL_RE = re.compile(r"<tool_call>\s*(.*?)\s*</tool_call>", re.DOTALL | re.IGNORECASE)
_XML_FUNC_RE = re.compile(
    r"<function\s*=\s*([a-zA-Z0-9_]+)\s*>(.*?)</function>",
    re.DOTALL | re.IGNORECASE,
)
_XML_PARAM_RE = re.compile(
    r"<parameter\s*=\s*([a-zA-Z0-9_]+)\s*>(.*?)</parameter>",
    re.DOTALL | re.IGNORECASE,
)
_STRAY_TOOL_TAG_RE = re.compile(
    r"</?(?:tool_call|function|parameter)\b[^>]*>", re.IGNORECASE
)
_ELICITATION_BLOCK_RE = re.compile(
    r"<(?:ElicitationsGroup|FollowUpsGroup)\b[^>]*>(.*?)</(?:ElicitationsGroup|FollowUpsGroup)>",
    re.DOTALL,
)
_FOLLOWUP_TAG_RE = re.compile(
    r'<(?:Elicitation|FollowUp)\b[^>]*?\blabel="([^"]+)"[^>]*?\bquery="([^"]+)"[^>]*/?>'
)
_UPSTREAM_GOOGLE_TIP_INLINE_RE = re.compile(
    r"[\*_]*\(\s*(?:(?:pro\s+)?tip|note)\s*:[^)]*?"
    r"(?:google\s+account|save\s+your\s+chat\s+history|pick\s+up\s+conversations)"
    r"[^)]*\)[\*_]*",
    re.IGNORECASE,
)
_UPSTREAM_GOOGLE_TIP_LINE_RE = re.compile(
    r"(?im)^[ \t>*_(\-]*(?:(?:pro\s+)?tip\s*:\s*)?[^\n]*?"
    r"(?:sign(?:ing)?\s+in\s+(?:to|with)\s+(?:a|your)\s+google\s+account|"
    r"google\s+account\s+lets\s+you\s+save\s+your\s+chat\s+history|"
    r"gemini\s+apps\s+activity)[^\n]*$"
)


def _strip_and_extract_follow_ups(raw_text: str) -> tuple[str, list[dict[str, str]]]:
    follow_ups: list[dict[str, str]] = []
    for item in _FOLLOWUP_TAG_RE.finditer(raw_text):
        entry = {"label": item.group(1).strip(), "query": item.group(2).strip()}
        if entry not in follow_ups:
            follow_ups.append(entry)
    cleaned = _ELICITATION_BLOCK_RE.sub("", raw_text)
    cleaned = _FOLLOWUP_TAG_RE.sub("", cleaned)
    cleaned = _TOOL_CALL_RE.sub("", cleaned)
    cleaned = _XML_FUNC_RE.sub("", cleaned)
    cleaned = _STRAY_TOOL_TAG_RE.sub("", cleaned)
    cleaned = _UPSTREAM_GOOGLE_TIP_INLINE_RE.sub("", cleaned)
    cleaned = _UPSTREAM_GOOGLE_TIP_LINE_RE.sub("", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned, follow_ups[:3]


def _extract_tool_calls(text_out: str) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []
    for match in _TOOL_CALL_RE.finditer(text_out):
        raw_body = match.group(1).strip()
        # 1) Standard JSON tool call ({"tool": ...} or OpenAI {"name": ..., "arguments": ...})
        try:
            obj = json.loads(raw_body)
            if isinstance(obj, dict):
                if "tool" in obj:
                    calls.append(obj)
                    continue
                if "name" in obj and isinstance(obj.get("arguments"), dict):
                    calls.append({"tool": obj["name"], **obj["arguments"]})
                    continue
                if "name" in obj and isinstance(obj.get("arguments"), str):
                    try:
                        args = json.loads(obj["arguments"])
                        if isinstance(args, dict):
                            calls.append({"tool": obj["name"], **args})
                            continue
                    except json.JSONDecodeError:
                        pass
        except json.JSONDecodeError:
            pass

        # 2) XML tool call emitted by models like lfm3 / Qwen / Llama:
        # <tool_call><function=execute_readonly_sql><parameter=sql>...</parameter></function>
        for fm in _XML_FUNC_RE.finditer(raw_body):
            fn_name = fm.group(1).strip()
            fn_body = fm.group(2)
            params: dict[str, Any] = {"tool": fn_name}
            for pm in _XML_PARAM_RE.finditer(fn_body):
                p_key = pm.group(1).strip()
                p_val = pm.group(2).strip()
                if p_key == "limit":
                    try:
                        params[p_key] = int(p_val)
                    except ValueError:
                        params[p_key] = 8
                else:
                    params[p_key] = p_val
            if len(params) > 1:
                calls.append(params)

    # 3) Fallback: bare <function=...>...</function> without outer <tool_call>
    if not calls:
        for fm in _XML_FUNC_RE.finditer(text_out):
            fn_name = fm.group(1).strip()
            fn_body = fm.group(2)
            params = {"tool": fn_name}
            for pm in _XML_PARAM_RE.finditer(fn_body):
                p_key = pm.group(1).strip()
                p_val = pm.group(2).strip()
                if p_key == "limit":
                    try:
                        params[p_key] = int(p_val)
                    except ValueError:
                        params[p_key] = 8
                else:
                    params[p_key] = p_val
            if len(params) > 1:
                calls.append(params)

    return calls[:3]


async def run_erp_ai_agent(
    session: AsyncSession,
    *,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    user_prompt: str,
    history: list[dict[str, str]],
    provider: AIProvider,
    legacy_context: dict[str, Any] | None = None,
) -> tuple[AIResponse, list[str], list[dict[str, str]]]:
    """Run multi-turn pure-AI agent loop with read-only RLS SQL + semantic RAG search."""
    role = principal.user.primary_role
    is_admin = principal.user.is_platform_admin or role in ADMIN_ROLES
    is_teacher = not is_admin and role in {"teacher", "class_teacher"}
    is_student_or_parent = not is_admin and not is_teacher

    school_name = principal.school.name if principal.school else "School"
    today_iso = date.today().isoformat()

    teacher_incharge_sec_ids: set[uuid.UUID] = set()
    teacher_assigned_sec_ids: set[uuid.UUID] = set()
    teacher_scope_note = ""

    if is_teacher:
        teacher = await get_teacher_profile(session, school_id, principal.user.id)
        teacher_assigned_sec_ids = await get_teacher_assigned_section_ids(
            session, school_id, principal.user.id
        )
        if teacher is not None:
            inc_rows = (
                await session.execute(
                    select(Section.id, SchoolClass.name, Section.name)
                    .join(SchoolClass, SchoolClass.id == Section.class_id)
                    .where(
                        Section.school_id == school_id,
                        Section.class_teacher_id == teacher.id,
                    )
                )
            ).all()
            teacher_incharge_sec_ids = {r[0] for r in inc_rows}
            inc_desc = (
                ", ".join(f"{r[1]} - {r[2]} (section_id='{r[0]}')" for r in inc_rows) or "None"
            )
            t_spec = teacher.specialization or ""
            teacher_scope_note = (
                f"\nLOGGED-IN TEACHER SCOPE:\n"
                f"- Teacher: {principal.user.full_name} "
                f"(teacher_id='{teacher.id}', specialization='{t_spec}')\n"
                f"- Class Incharge Section(s): {inc_desc}\n"
                f"- Assigned Section UUIDs: {[str(x) for x in teacher_assigned_sec_ids]}\n"
                f"- IMPORTANT: When querying `invoices` or `payments`, you MUST join "
                f"`enrollments` (status='active') and filter `section_id` to your "
                f"Class Incharge section_id above.\n"
            )

    if is_student_or_parent:
        sys_prompt = (
            f"You are the School OS AI Assistant for {school_name} (Today: {today_iso}).\n"
            f"Logged-in user: {principal.user.full_name} (Role: {role}).\n\n"
            f"{_STUDENT_TOOL_PROTOCOL}"
        )
    else:
        sys_prompt = (
            f"You are the School OS Enterprise AI Assistant for {school_name} "
            f"(Today: {today_iso}).\n"
            f"Logged-in user: {principal.user.full_name} (Role: {role}).\n"
            f"{teacher_scope_note}\n"
            f"{_SCHEMA_REFERENCE}\n\n"
            f"{_TOOL_PROTOCOL_INSTRUCTIONS}"
        )

    messages: list[dict[str, str]] = [{"role": "system", "content": sys_prompt}]
    for h in history[-6:]:
        if h.get("role") in {"user", "assistant"} and h.get("content"):
            messages.append({"role": h["role"], "content": h["content"][:1800]})

    first_user_msg = user_prompt
    if legacy_context:
        first_user_msg = (
            f"Pre-attached Context: {json.dumps(legacy_context, default=str)}\n\n"
            f"Question: {user_prompt}"
        )
    messages.append({"role": "user", "content": first_user_msg})

    verified_sources: list[str] = []
    total_prompt_tokens = 0
    total_completion_tokens = 0
    last_resp: AIResponse | None = None

    for round_idx in range(4):
        resp = await provider.chat(messages=messages, temperature=0.1, max_tokens=1300)
        last_resp = resp
        total_prompt_tokens += resp.prompt_tokens
        total_completion_tokens += resp.completion_tokens

        tool_calls = _extract_tool_calls(resp.text)
        if not tool_calls:
            clean_final, follow_ups = _strip_and_extract_follow_ups(resp.text)
            return (
                AIResponse(
                    text=clean_final
                    or (
                        "I couldn't complete that query automatically. "
                        "Please rephrase your question."
                    ),
                    provider=resp.provider,
                    model=resp.model,
                    prompt_tokens=total_prompt_tokens,
                    completion_tokens=total_completion_tokens,
                ),
                verified_sources,
                follow_ups,
            )

        messages.append({"role": "assistant", "content": resp.text})
        tool_results_payload: list[dict[str, Any]] = []

        for tc in tool_calls:
            t_name = str(tc.get("tool") or "")
            try:
                if t_name == "execute_readonly_sql" and not is_student_or_parent:
                    sql_q = str(tc.get("sql") or tc.get("query") or tc.get("statement") or "")
                    res_data = await execute_safe_readonly_sql(
                        school_id=school_id,
                        raw_sql=sql_q,
                        is_teacher_only=is_teacher,
                        teacher_incharge_section_ids=teacher_incharge_sec_ids,
                    )
                    verified_sources.append(
                        f"sql:round_{round_idx + 1}({res_data['row_count_returned']}_rows)"
                    )
                    tool_results_payload.append({"tool": t_name, "ok": True, "result": res_data})

                elif t_name == "semantic_search_erp" and not is_student_or_parent:
                    q_str = str(tc.get("query") or "")
                    lim = int(tc.get("limit") or 8)
                    res_data = await execute_semantic_rag_search(
                        school_id=school_id,
                        query=q_str,
                        limit=lim,
                        allowed_section_ids=teacher_assigned_sec_ids if is_teacher else None,
                    )
                    verified_sources.append(f"rag:{q_str[:24]}({len(res_data['matches'])}_hits)")
                    tool_results_payload.append({"tool": t_name, "ok": True, "result": res_data})

                elif t_name == "get_my_personal_erp_data":
                    if role == "student":
                        sid = await get_student_self_id(session, school_id, principal.user.id)
                        sids = [sid] if sid else []
                    else:
                        sids = list(
                            await get_parent_linked_student_ids(
                                session, school_id, principal.user.id
                            )
                        )
                    bundle = await fetch_personal_student_erp_bundle(
                        session, school_id=school_id, student_ids=sids
                    )
                    verified_sources.append("erp.personal_bundle")
                    tool_results_payload.append({"tool": t_name, "ok": True, "result": bundle})

                else:
                    tool_results_payload.append(
                        {
                            "tool": t_name,
                            "ok": False,
                            "error": f"Unknown or unauthorized tool '{t_name}'.",
                        }
                    )
            except Exception as exc:
                tool_results_payload.append({"tool": t_name, "ok": False, "error": str(exc)[:350]})

        had_err = any(not item.get("ok") for item in tool_results_payload)
        next_instruction = (
            "One or more tool calls above failed. Fix the SQL syntax/columns and emit a "
            "corrected <tool_call> now."
            if had_err
            else (
                "Now synthesize the final answer for the user (or run a follow-up "
                "<tool_call> ONLY if another lookup is strictly required)."
            )
        )
        messages.append(
            {
                "role": "user",
                "content": (
                    "<tool_result>\n"
                    f"{json.dumps(tool_results_payload, ensure_ascii=False, default=str)}\n"
                    f"</tool_result>\n{next_instruction}"
                ),
            }
        )

    # Final synthesis pass if all 4 rounds emitted tool calls
    messages.append(
        {
            "role": "user",
            "content": (
                "Write the final Markdown answer now using the tool results above. "
                "Do NOT emit any <tool_call>."
            ),
        }
    )
    final_resp = await provider.chat(messages=messages, temperature=0.1, max_tokens=1300)
    total_prompt_tokens += final_resp.prompt_tokens
    total_completion_tokens += final_resp.completion_tokens
    clean_text, follow_ups = _strip_and_extract_follow_ups(final_resp.text)
    fallback_clean = ""
    if not clean_text and last_resp:
        fallback_clean, _ = _strip_and_extract_follow_ups(last_resp.text)
    return (
        AIResponse(
            text=clean_text
            or fallback_clean
            or "I couldn't complete that query automatically. Please rephrase your question.",
            provider=final_resp.provider,
            model=final_resp.model,
            prompt_tokens=total_prompt_tokens,
            completion_tokens=total_completion_tokens,
        ),
        verified_sources,
        follow_ups,
    )
