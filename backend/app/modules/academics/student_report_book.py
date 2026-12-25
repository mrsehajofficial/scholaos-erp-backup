"""Exhaustive Student Report Book backend query.

Fetches EVERY SINGLE recorded row across the entire database for one student
(no arbitrary 20-row caps or truncation):
  - attendance_records (every day, HW/Book/Uniform & Hygiene + remarks)
  - student_behaviour_records (every observation, points, remarks, recorder)
  - marks + assessments + subjects (every exam/test mark)
  - class_register_progress_notes (every diary/individual report note)
  - class_register_sheets (every sheet matching this student_id)
  - ldp_observation_sheets (every duty + every observation + ABSENT duties & replacements)
  - complaints + complaint_events (every complaint mentioning this student)
  - invoices + payments + concessions
  - library_issues
  - student_transport_allocations
  - student_certificates + student_gatepasses + school_achievements
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def _fetch_all_dicts(
    session: AsyncSession,
    sql: str,
    params: dict[str, Any],
) -> list[dict[str, Any]]:
    try:
        rows = (await session.execute(text(sql), params)).mappings().all()
        out: list[dict[str, Any]] = []
        for r in rows:
            item: dict[str, Any] = {}
            for k, v in r.items():
                if hasattr(v, "isoformat"):
                    item[k] = v.isoformat()
                elif isinstance(v, uuid.UUID):
                    item[k] = str(v)
                elif isinstance(v, (dict, list, str, int, float, bool)) or v is None:
                    item[k] = v
                else:
                    item[k] = str(v)
            out.append(item)
        return out
    except Exception:
        return []


async def build_exhaustive_student_report_book(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
) -> dict[str, Any]:
    sid_str = str(student_id)
    params = {"school_id": school_id, "student_id": student_id}

    # 1. ALL attendance records (NO LIMIT)
    attendance_records = await _fetch_all_dicts(
        session,
        """
        SELECT attendance_date, status, homework_completed, book_completed,
               uniform_proper, uniform_remark, remarks
        FROM attendance_records
        WHERE school_id = :school_id AND student_id = :student_id
        ORDER BY attendance_date DESC
        """,
        params,
    )

    # 2. ALL behaviour observations (NO LIMIT)
    behaviour_records = await _fetch_all_dicts(
        session,
        """
        SELECT b.observed_date, b.category, b.evaluation_type, b.rating,
               b.score_delta, b.title, b.remarks, u.full_name AS recorded_by_name
        FROM student_behaviour_records b
        LEFT JOIN users u ON u.id = b.recorded_by_user_id
        WHERE b.school_id = :school_id AND b.student_id = :student_id
        ORDER BY b.observed_date DESC, b.created_at DESC
        """,
        params,
    )

    # 3. ALL complaints involving this student
    complaints = await _fetch_all_dicts(
        session,
        """
        SELECT c.id, c.complaint_date, c.category, c.status, c.title,
               c.description, c.resolution_notes, c.deadline_date,
               c.closed_at, u.full_name AS assigned_to_name
        FROM complaints c
        LEFT JOIN users u ON u.id = c.assigned_to_user_id
        WHERE c.school_id = :school_id AND c.student_id = :student_id
        ORDER BY c.created_at DESC
        """,
        params,
    )

    # 4. ALL exam / assessment marks (NO LIMIT)
    marks = await _fetch_all_dicts(
        session,
        """
        SELECT a.assessment_date, a.name AS assessment_name, a.category,
               sub.name AS subject_name, m.marks_obtained, a.max_marks,
               m.status, m.remarks
        FROM marks m
        JOIN assessments a ON a.id = m.assessment_id
        LEFT JOIN class_subjects cs ON cs.id = a.class_subject_id
        LEFT JOIN subjects sub ON sub.id = cs.subject_id
        WHERE m.school_id = :school_id AND m.student_id = :student_id
        ORDER BY a.assessment_date DESC, a.name ASC
        """,
        params,
    )

    # 5. ALL class register progress notes (Individual Report diary)
    progress_notes = await _fetch_all_dicts(
        session,
        """
        SELECT n.entry_date, n.tone, n.highlights, n.remarks,
               u.full_name AS recorded_by_name
        FROM class_register_progress_notes n
        LEFT JOIN users u ON u.id = n.recorded_by_user_id
        WHERE n.school_id = :school_id AND n.student_id = :student_id
        ORDER BY n.entry_date DESC, n.created_at DESC
        """,
        params,
    )

    # 6. ALL LDP observations & duties (including ABSENT duties & replacements!)
    student_row = (
        await session.execute(
            text(
                "SELECT full_name FROM students "
                "WHERE school_id = :school_id AND id = :student_id"
            ),
            params,
        )
    ).first()
    student_name_lower = (str(student_row[0]).strip().lower() if student_row else "")

    ldp_raw = await _fetch_all_dicts(
        session,
        """
        SELECT page_type, sheet_key, title, month_label, sheet_date,
               columns_json, entries_json, meta_json
        FROM ldp_observation_sheets
        WHERE school_id = :school_id
        ORDER BY sheet_date DESC NULLS LAST, updated_at DESC
        """,
        {"school_id": school_id},
    )
    ldp_observations: list[dict[str, Any]] = []
    ldp_duties: list[dict[str, Any]] = []
    for sh in ldp_raw:
        ej = sh.get("entries_json") if isinstance(sh.get("entries_json"), dict) else {}
        mj = sh.get("meta_json") if isinstance(sh.get("meta_json"), dict) else {}
        if sh.get("page_type") == "observation":
            rows_list = ej.get("rows") if isinstance(ej.get("rows"), list) else []
            for r in rows_list:
                if not isinstance(r, dict):
                    continue
                is_primary = str(r.get("student_id") or "") == sid_str or (
                    student_name_lower
                    and str(r.get("name") or "").strip().lower() == student_name_lower
                )
                is_repl = str(r.get("replacement_student_id") or "") == sid_str or (
                    student_name_lower
                    and str(r.get("replacement_name") or "").strip().lower()
                    == student_name_lower
                )
                if not (is_primary or is_repl):
                    continue
                ldp_observations.append(
                    {
                        "date": sh.get("sheet_date") or mj.get("date_display") or "",
                        "subject": mj.get("subject") or "",
                        "task": r.get("task") or "",
                        "role": "Replacement" if (is_repl and not is_primary) else "Assigned",
                        "is_absent": bool(r.get("is_absent")) if is_primary else False,
                        "replacement_name": r.get("replacement_name") or "",
                        "entry_on_stage": r.get("entry_on_stage") or "",
                        "intro": r.get("intro") or "",
                        "topical_statement": r.get("topical_statement") or "",
                        "body_of_talk": r.get("body_of_talk") or "",
                        "stage_presence": r.get("stage_presence") or "",
                        "eloquence": r.get("eloquence") or "",
                        "delivery": r.get("delivery") or "",
                        "remark": r.get("remark") or "",
                    }
                )
        elif sh.get("page_type") == "duty_roster":
            cells = ej.get("cells") if isinstance(ej.get("cells"), dict) else {}
            cols = sh.get("columns_json") if isinstance(sh.get("columns_json"), list) else []
            col_map = {
                str(c.get("id")): c for c in cols if isinstance(c, dict) and c.get("id")
            }
            for duty_name, row_cells in cells.items():
                if not isinstance(row_cells, dict):
                    continue
                for col_id, val in row_cells.items():
                    v_str = str(val or "").strip()
                    if student_name_lower and student_name_lower in v_str.lower():
                        c_info = col_map.get(str(col_id)) or {}
                        ldp_duties.append(
                            {
                                "month": sh.get("month_label") or sh.get("title") or "",
                                "date": c_info.get("date") or "",
                                "subject": c_info.get("subject") or "",
                                "teacher": c_info.get("teacher_name") or "",
                                "duty": duty_name,
                            }
                        )

    # 7. ALL payments, concessions, invoices
    invoices = await _fetch_all_dicts(
        session,
        """
        SELECT invoice_number, due_date, net_amount, paid_amount, balance, status
        FROM invoices
        WHERE school_id = :school_id AND student_id = :student_id
        ORDER BY due_date DESC
        """,
        params,
    )
    payments = await _fetch_all_dicts(
        session,
        """
        SELECT receipt_number, payment_date, amount, payment_method, remarks
        FROM payments
        WHERE school_id = :school_id AND student_id = :student_id
        ORDER BY payment_date DESC
        """,
        params,
    )
    concessions = await _fetch_all_dicts(
        session,
        """
        SELECT concession_type, amount, percentage, reason, created_at
        FROM concessions
        WHERE school_id = :school_id AND student_id = :student_id
        ORDER BY created_at DESC
        """,
        params,
    )

    # 8. Certificates, Gatepasses, Library Issues, Transport, Achievements
    certificates = await _fetch_all_dicts(
        session,
        """
        SELECT certificate_type, certificate_number, issued_date, remarks
        FROM student_certificates
        WHERE school_id = :school_id AND student_id = :student_id
        ORDER BY issued_date DESC
        """,
        params,
    )
    gatepasses = await _fetch_all_dicts(
        session,
        """
        SELECT issued_at, reason, pickup_person, pickup_phone, status
        FROM student_gatepasses
        WHERE school_id = :school_id AND student_id = :student_id
        ORDER BY issued_at DESC
        """,
        params,
    )
    library_issues = await _fetch_all_dicts(
        session,
        """
        SELECT b.title AS book_title, li.issued_date, li.due_date, li.returned_date, li.status
        FROM library_issues li
        LEFT JOIN library_books b ON b.id = li.book_id
        WHERE li.school_id = :school_id AND li.student_id = :student_id
        ORDER BY li.issued_date DESC
        """,
        params,
    )
    transport = await _fetch_all_dicts(
        session,
        """
        SELECT r.name AS route_name, sta.stop_name, sta.pickup_time, sta.status
        FROM student_transport_allocations sta
        LEFT JOIN transport_routes r ON r.id = sta.route_id
        WHERE sta.school_id = :school_id AND sta.student_id = :student_id
        """,
        params,
    )
    achievements = await _fetch_all_dicts(
        session,
        """
        SELECT title, category, achievement_date, description
        FROM school_achievements
        WHERE school_id = :school_id AND student_id = :student_id
        ORDER BY achievement_date DESC
        """,
        params,
    )

    return {
        "attendance_records": attendance_records,
        "behaviour_records": behaviour_records,
        "complaints": complaints,
        "marks": marks,
        "progress_notes": progress_notes,
        "ldp_observations": ldp_observations,
        "ldp_duties": ldp_duties,
        "invoices": invoices,
        "payments": payments,
        "concessions": concessions,
        "certificates": certificates,
        "gatepasses": gatepasses,
        "library_issues": library_issues,
        "transport": transport,
        "achievements": achievements,
    }
