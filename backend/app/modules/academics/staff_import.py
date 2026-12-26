from __future__ import annotations

import re
import uuid
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    Designation,
    SchoolClass,
    Section,
    Staff,
    Subject,
    Teacher,
)
from app.modules.academics.student_import import (
    ensure_school_section_and_session,
    parse_flexible_date,
    resolve_or_create_section,
)
from app.modules.auth.models import User
from app.modules.rbac.models import Role, UserRole
from app.modules.tenancy.models import School

_KEY_CLEAN_RE = re.compile(r"[^a-z0-9]+")
_SLUG_CLEAN_RE = re.compile(r"[^a-z0-9]+")
_CODE_CLEAN_RE = re.compile(r"[^A-Z0-9]+")
_UNDEFINED_RE = re.compile(r"\s+undefined\b", re.IGNORECASE)
_NULL_TOKENS = {"", "n/a", "na", "none", "null", "-", "--", "undefined"}
_UPPER_CATEGORIES = {"OBC", "SC", "ST", "EWS", "NT", "SBC", "VJNT", "BC"}
_UPPER_FINANCIAL = {"APL", "BPL", "EWS", "AAY"}
_UPPER_SUBJECT_WORDS = {"LDP", "SST", "EVS", "GK", "IT", "AI", "PT", "CS"}
_TEACHER_DES_KEYWORDS = {"TEACHER", "TGT", "PGT", "PRT", "NTT", "LECTURER", "FACULTY", "INSTRUCTOR"}
_VALID_EMP_STATUSES = {"active", "inactive", "on_leave", "terminated"}


def _norm_key(raw_key: str) -> str:
    return _KEY_CLEAN_RE.sub("_", raw_key.strip().lower()).strip("_")


def _clean_str(val: Any, max_len: int | None = None) -> str | None:
    if val is None:
        return None
    text = _UNDEFINED_RE.sub("", " ".join(str(val).strip().split())).strip()
    if text.lower() in _NULL_TOKENS:
        return None
    if max_len is not None and len(text) > max_len:
        text = text[:max_len]
    return text


def _clean_phone(val: Any) -> str | None:
    raw = _clean_str(val)
    if not raw:
        return None
    if raw.endswith(".0") and raw[:-2].isdigit():
        raw = raw[:-2]
    return raw[:32]


def _normalize_staff_gender(val: Any) -> str | None:
    raw = _clean_str(val, max_len=24)
    if not raw:
        return None
    low = raw.lower()
    if low in {"f", "female", "woman", "girl"}:
        return "Female"
    if low in {"m", "male", "man", "boy"}:
        return "Male"
    if low in {"o", "other"}:
        return "Other"
    return raw.title()


def _normalize_category(val: Any) -> str | None:
    raw = _clean_str(val, max_len=48)
    if not raw:
        return None
    up = raw.upper()
    if up in _UPPER_CATEGORIES:
        return up
    if up in {"GEN", "GENERAL"}:
        return "General"
    return raw


def _normalize_financial(val: Any) -> str | None:
    raw = _clean_str(val, max_len=48)
    if not raw:
        return None
    up = raw.upper()
    if up in _UPPER_FINANCIAL:
        return up
    return raw


def _canonicalize_subject_name(raw_subj: str) -> str:
    words = raw_subj.strip().split()
    formatted: list[str] = []
    for w in words:
        up = w.upper()
        if up in _UPPER_SUBJECT_WORDS:
            formatted.append(up)
        else:
            formatted.append(w.capitalize())
    return " ".join(formatted)[:120]


def _parse_subjects_cell(val: Any) -> list[str]:
    raw = _clean_str(val)
    if not raw:
        return []
    parts = re.split(r"[,;/]+", raw)
    seen_lower: set[str] = set()
    out: list[str] = []
    for part in parts:
        cleaned = " ".join(part.strip().split())
        if not cleaned or cleaned.lower() in _NULL_TOKENS:
            continue
        canon = _canonicalize_subject_name(cleaned)
        key = canon.lower()
        if key not in seen_lower:
            seen_lower.add(key)
            out.append(canon)
    return out


def _parse_class_incharge(val: Any) -> tuple[str | None, str | None]:
    raw = _clean_str(val, max_len=96)
    if not raw:
        return None, None
    if " - " in raw:
        cls_part, sec_part = raw.split(" - ", 1)
        return _clean_str(cls_part, 64), _clean_str(sec_part, 32) or "A"
    if "-" in raw:
        cls_part, sec_part = raw.split("-", 1)
        return _clean_str(cls_part, 64), _clean_str(sec_part, 32) or "A"
    return _clean_str(raw, 64), "A"


def _make_subject_code(subject_name: str, existing_codes_upper: set[str]) -> str:
    up = subject_name.strip().upper()
    alias_map = {
        "ENGLISH": "ENG",
        "HINDI": "HIN",
        "MATH": "MATH",
        "MATHEMATICS": "MATH",
        "SCIENCE": "SCI",
        "SST": "SST",
        "SOCIAL SCIENCE": "SST",
        "EVS": "EVS",
        "LDP": "LDP",
        "ENGLISH ORAL": "ENG_ORAL",
        "HINDI ORAL": "HIN_ORAL",
        "MATH ORAL": "MATH_ORAL",
        "EVS ORAL": "EVS_ORAL",
    }
    base = alias_map.get(up) or _CODE_CLEAN_RE.sub("_", up).strip("_")[:24] or "SUBJ"
    candidate = base[:32]
    suffix = 2
    while candidate in existing_codes_upper:
        tag = f"_{suffix}"
        candidate = f"{base[: 32 - len(tag)]}{tag}"
        suffix += 1
    return candidate


def normalize_staff_import_row(raw_row: dict[str, Any]) -> dict[str, Any]:
    """Normalize Gurukul teacher sheet OR standard ScholaOS staff CSV/Excel row."""
    norm: dict[str, Any] = {_norm_key(str(k)): v for k, v in raw_row.items() if k is not None}

    def pick(*keys: str) -> tuple[Any, bool]:
        for k in keys:
            if k in norm:
                return norm[k], True
        return None, False

    code_val, has_code = pick("employee_code", "emp_code", "staff_code", "code", "employee_id")
    name_val, _ = pick("full_name", "name", "teacher_name", "staff_name", "employee_name")
    dept_val, has_dept = pick("department", "dept")
    tt_val, has_tt = pick("teacher_type")
    des_val, has_des = pick("designation", "post", "role")
    gender_val, has_gender = pick("gender", "sex")
    cat_val, has_cat = pick("category", "caste_category", "social_category")
    fin_val, has_fin = pick("financial", "financial_status", "economic_status")
    subj_val, has_subj = pick("subjects", "subject", "specialization", "taught_subjects")
    inch_val, has_inch = pick("class_incharge", "class_teacher", "incharge", "section_incharge")
    sess_val, has_sess = pick("session", "academic_session")
    email_val, has_email = pick("email", "login_email", "work_email")
    phone_val, has_phone = pick("phone", "contact_no", "contact", "mobile", "mobile_no")
    city_val, has_city = pick("city", "district")
    state_val, has_state = pick("state")
    addr_val, has_addr = pick("address")
    qual_val, has_qual = pick("qualification", "degree")
    join_val, has_join = pick("joining_date", "date_of_joining", "joined_on")
    status_val, has_status = pick("employment_status", "status")
    sal_val, has_sal = pick("base_salary", "salary")
    is_t_val, has_is_t = pick("is_teacher")

    emp_code_clean = _clean_str(code_val, max_len=32)
    if emp_code_clean and emp_code_clean.endswith(".0") and emp_code_clean[:-2].isdigit():
        emp_code_clean = emp_code_clean[:-2]
    employee_code = emp_code_clean.upper() if emp_code_clean else ""
    full_name = _clean_str(name_val, max_len=160) or ""

    subjects_list = _parse_subjects_cell(subj_val)
    incharge_cls, incharge_sec = _parse_class_incharge(inch_val)
    is_gurukul_teacher_sheet = has_tt or has_subj or has_inch

    raw_des_text = _clean_str(tt_val if has_tt and _clean_str(tt_val) else des_val, max_len=80)
    if not raw_des_text:
        raw_des_text = "Teacher"

    if has_is_t and _clean_str(is_t_val):
        is_teacher = str(is_t_val).strip().lower() in {"true", "1", "yes", "y", "teacher"}
    elif is_gurukul_teacher_sheet:
        is_teacher = True
    else:
        up_tokens = set(re.split(r"[^A-Z0-9]+", raw_des_text.upper()))
        is_teacher = bool(up_tokens & _TEACHER_DES_KEYWORDS)

    join_dt: date | None = None
    if has_join and _clean_str(join_val):
        join_dt = parse_flexible_date(join_val)

    base_salary: Decimal | None = None
    if has_sal and _clean_str(sal_val):
        try:
            sal_dec = Decimal(str(sal_val).strip().replace(",", ""))
            if sal_dec < 0:
                raise ValueError("base_salary cannot be negative.")
            base_salary = sal_dec
        except InvalidOperation as exc:
            raise ValueError(f"Invalid base_salary '{sal_val}'.") from exc

    emp_status = "active"
    if has_status and _clean_str(status_val):
        low_st = str(status_val).strip().lower()
        emp_status = low_st if low_st in _VALID_EMP_STATUSES else "active"

    email_clean = _clean_str(email_val, max_len=254)
    if email_clean:
        email_clean = email_clean.lower()

    return {
        "employee_code": employee_code,
        "has_employee_code_col": has_code,
        "is_gurukul_teacher_sheet": is_gurukul_teacher_sheet,
        "full_name": full_name,
        "department": _clean_str(dept_val, max_len=80) or "Academics",
        "designation_raw": raw_des_text,
        "is_teacher": is_teacher,
        "gender": _normalize_staff_gender(gender_val),
        "category": _normalize_category(cat_val),
        "financial_status": _normalize_financial(fin_val),
        "subjects": subjects_list,
        "specialization": ", ".join(subjects_list)[:160] if subjects_list else None,
        "incharge_class": incharge_cls,
        "incharge_section": incharge_sec,
        "class_incharge_label": (
            f"{incharge_cls} - {incharge_sec}" if incharge_cls and incharge_sec else None
        ),
        "session_name": _clean_str(sess_val, max_len=64),
        "email": email_clean,
        "phone": _clean_phone(phone_val),
        "city": _clean_str(city_val, max_len=80),
        "state": _clean_str(state_val, max_len=80),
        "address": _clean_str(addr_val),
        "qualification": _clean_str(qual_val, max_len=160),
        "joining_date": join_dt,
        "employment_status": emp_status,
        "base_salary": base_salary,
        "present_columns": {
            "department": has_dept,
            "designation": has_tt or has_des,
            "gender": has_gender,
            "category": has_cat,
            "financial_status": has_fin,
            "subjects": has_subj,
            "class_incharge": has_inch,
            "email": has_email,
            "phone": has_phone,
            "city": has_city,
            "state": has_state,
            "address": has_addr,
            "qualification": has_qual,
            "joining_date": has_join,
            "employment_status": has_status,
            "base_salary": has_sal,
        },
    }


def _generate_unique_teacher_email(
    full_name: str,
    emp_code: str,
    school_slug: str,
    used_emails_lower: set[str],
) -> str:
    slug_base = _SLUG_CLEAN_RE.sub(".", full_name.strip().lower()).strip(".")
    if not slug_base:
        slug_base = emp_code.lower()
    domain = f"{_SLUG_CLEAN_RE.sub('-', school_slug.lower()).strip('-') or 'school'}.edu"
    candidate = f"{slug_base}@{domain}"
    if candidate not in used_emails_lower:
        return candidate
    code_slug = _SLUG_CLEAN_RE.sub("", emp_code.lower()) or "t"
    candidate = f"{slug_base}.{code_slug}@{domain}"
    suffix = 2
    while candidate in used_emails_lower:
        candidate = f"{slug_base}.{code_slug}{suffix}@{domain}"
        suffix += 1
    return candidate


async def bulk_import_or_update_staff(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    actor_user_id: uuid.UUID,
    raw_rows: list[dict[str, Any]],
    mode: Literal["upsert", "create_only"] | None = None,
    staff_category: Literal["teacher", "non_teacher"] | None = None,
    dry_run: bool = False,
    overwrite_blanks: bool = False,
    academic_session_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Bulk add & update teachers/staff from Gurukul Excel/CSV or standard Staff CSV."""
    school_row = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_slug = school_row.slug if school_row else "school"

    target_sess, classes_by_lower, sections_by_key = await ensure_school_section_and_session(
        session,
        school_id=school_id,
        explicit_session_id=academic_session_id,
    )
    all_sessions = (
        (
            await session.execute(
                select(AcademicSession).where(AcademicSession.school_id == school_id)
            )
        )
        .scalars()
        .all()
    )
    sessions_by_lower = {s.name.strip().lower(): s for s in all_sessions}

    existing_staff = (
        (await session.execute(select(Staff).where(Staff.school_id == school_id))).scalars().all()
    )
    staff_by_code: dict[str, Staff] = {s.employee_code.strip().upper(): s for s in existing_staff}
    staff_by_name: dict[str, Staff] = {
        " ".join(s.full_name.strip().lower().split()): s for s in existing_staff
    }

    existing_teachers = (
        (await session.execute(select(Teacher).where(Teacher.school_id == school_id)))
        .scalars()
        .all()
    )
    teacher_by_staff_id: dict[uuid.UUID, Teacher] = {t.staff_id: t for t in existing_teachers}
    used_teacher_user_ids: set[uuid.UUID] = {t.user_id for t in existing_teachers}

    existing_users = (
        (await session.execute(select(User).where(User.school_id == school_id))).scalars().all()
    )
    users_by_id: dict[uuid.UUID, User] = {u.id: u for u in existing_users}
    users_by_email: dict[str, User] = {u.email.strip().lower(): u for u in existing_users}
    used_emails_lower: set[str] = set(users_by_email.keys())

    staff_by_email: dict[str, Staff] = {}
    for st in existing_staff:
        if st.user_id and st.user_id in users_by_id:
            staff_by_email[users_by_id[st.user_id].email.strip().lower()] = st

    des_rows = (
        (await session.execute(select(Designation).where(Designation.school_id == school_id)))
        .scalars()
        .all()
    )
    des_by_lower: dict[str, Designation] = {d.name.strip().lower(): d for d in des_rows}

    subj_rows = (
        (await session.execute(select(Subject).where(Subject.school_id == school_id)))
        .scalars()
        .all()
    )
    subjects_by_name_lower: dict[str, Subject] = {s.name.strip().lower(): s for s in subj_rows}
    subjects_by_code_upper: dict[str, Subject] = {s.code.strip().upper(): s for s in subj_rows}
    existing_subj_codes: set[str] = set(subjects_by_code_upper.keys())

    alloc_rows = (
        (await session.execute(select(ClassSubject).where(ClassSubject.school_id == school_id)))
        .scalars()
        .all()
    )
    alloc_by_key: dict[tuple[uuid.UUID, uuid.UUID, uuid.UUID], ClassSubject] = {
        (a.academic_session_id, a.section_id, a.subject_id): a for a in alloc_rows
    }

    role_rows = (
        (
            await session.execute(
                select(Role).where(
                    Role.school_id.is_(None),
                    Role.slug.in_(["teacher", "class_teacher", "receptionist"]),
                )
            )
        )
        .scalars()
        .all()
    )
    roles_by_slug: dict[str, Role] = {r.slug: r for r in role_rows}

    # Determine effective mode when caller omitted `mode`:
    # Legacy CSVs with explicit `employee_code` and no Gurukul teacher columns default
    # to `create_only` for backward compatibility; Gurukul sheets & `upsert` run upsert.
    effective_mode: Literal["upsert", "create_only"] = mode or "upsert"
    if mode is None and raw_rows:
        first_parsed = normalize_staff_import_row(raw_rows[0])
        if first_parsed["has_employee_code_col"] and not first_parsed["is_gurukul_teacher_sheet"]:
            effective_mode = "create_only"

    next_tch_seq = 1
    next_emp_seq = 1
    used_codes: set[str] = set(staff_by_code.keys())

    def alloc_next_code(is_t: bool) -> str:
        nonlocal next_tch_seq, next_emp_seq
        prefix = "TCH" if is_t else "EMP"
        while True:
            seq = next_tch_seq if is_t else next_emp_seq
            if is_t:
                next_tch_seq += 1
            else:
                next_emp_seq += 1
            cand = f"{prefix}-{seq:03d}"
            if cand not in used_codes:
                used_codes.add(cand)
                return cand

    default_pw_hash: str | None = None
    created_count = 0
    updated_count = 0
    subjects_created = 0
    sections_assigned = 0
    allocations_upserted = 0
    created_in_batch: set[str] = set()
    seen_codes_in_batch: set[str] = set()
    preview: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []

    for idx, raw_row in enumerate(raw_rows, start=2):
        try:
            parsed = normalize_staff_import_row(raw_row)
        except ValueError as exc:
            errors.append({"row": idx, "error": str(exc)})
            continue

        present_cols = parsed["present_columns"]
        full_name = parsed["full_name"]
        emp_code = parsed["employee_code"]
        if staff_category == "non_teacher":
            is_teacher = False
        elif staff_category == "teacher":
            is_teacher = True
        else:
            is_teacher = parsed["is_teacher"]

        if not emp_code and full_name.lower().startswith("total "):
            continue

        if not full_name:
            errors.append({"row": idx, "error": "full_name (Name) is required."})
            continue

        if effective_mode == "create_only" and parsed["has_employee_code_col"] and not emp_code:
            errors.append({"row": idx, "error": "employee_code and full_name are required."})
            continue

        # Match existing staff record
        matched_staff: Staff | None = None
        if emp_code:
            matched_staff = staff_by_code.get(emp_code)
        if matched_staff is None and parsed["email"]:
            matched_staff = staff_by_email.get(parsed["email"])
        if matched_staff is None and not emp_code:
            matched_staff = staff_by_name.get(full_name.lower())

        is_dup_in_create_only = (
            emp_code and (emp_code in staff_by_code or emp_code in seen_codes_in_batch)
        ) or (not emp_code and matched_staff is not None)
        if effective_mode == "create_only" and is_dup_in_create_only:
            dup_label = emp_code or full_name
            errors.append({"row": idx, "error": f"Duplicate employee_code '{dup_label}'."})
            continue

        if matched_staff is not None:
            resolved_code = emp_code or matched_staff.employee_code
        else:
            resolved_code = emp_code or alloc_next_code(is_teacher)
            used_codes.add(resolved_code)

        seen_codes_in_batch.add(resolved_code)

        # Resolve or create Designation
        des_raw = parsed["designation_raw"]
        if not is_teacher and des_raw == "Teacher":
            des_raw = "Staff"
        des_obj = des_by_lower.get(des_raw.lower())
        if des_obj is None and is_teacher:
            des_obj = des_by_lower.get(f"{des_raw.lower()} teacher")
        if des_obj is None and not dry_run:
            if is_teacher:
                des_label = (
                    f"{des_raw.upper()} Teacher"
                    if des_raw.upper() in {"TGT", "PGT", "PRT", "NTT"}
                    else des_raw
                )
                target_cat = "teacher"
            else:
                des_label = des_raw
                target_cat = "non_teacher"
            des_obj = des_by_lower.get(des_label.lower())
            if des_obj is None:
                des_obj = Designation(
                    school_id=school_id,
                    name=des_label,
                    category=target_cat,
                )
                session.add(des_obj)
                await session.flush()
                des_by_lower[des_label.lower()] = des_obj

        resolved_des_name = des_obj.name if des_obj else des_raw
        join_dt = parsed["joining_date"] or (
            matched_staff.joining_date if matched_staff is not None else date.today()
        )
        action_kind = "update" if matched_staff is not None else "create"

        default_dept = "Academics" if is_teacher else "Administration"
        eff_dept = parsed["department"] if present_cols["department"] else default_dept
        preview.append(
            {
                "row": idx,
                "action": action_kind,
                "employee_code": resolved_code,
                "full_name": full_name,
                "department": eff_dept,
                "designation": resolved_des_name,
                "gender": parsed["gender"] or "",
                "category": parsed["category"] or "",
                "subjects": ", ".join(parsed["subjects"]),
                "class_incharge": parsed["class_incharge_label"] or "",
                "joining_date": join_dt.isoformat(),
            }
        )

        if dry_run:
            continue
        if matched_staff is not None:
            st_obj = matched_staff
            st_obj.full_name = full_name
            if emp_code and emp_code != st_obj.employee_code and emp_code not in staff_by_code:
                del staff_by_code[st_obj.employee_code]
                st_obj.employee_code = emp_code
                staff_by_code[emp_code] = st_obj
            if present_cols["department"]:
                st_obj.department = parsed["department"]
            if present_cols["designation"] or des_obj is not None:
                st_obj.designation = resolved_des_name
                if des_obj is not None:
                    st_obj.designation_id = des_obj.id
            for opt_field in (
                "gender",
                "category",
                "financial_status",
                "phone",
                "city",
                "state",
                "address",
            ):
                val = parsed[opt_field]
                if val is not None:
                    setattr(st_obj, opt_field, val)
                elif overwrite_blanks and present_cols.get(opt_field):
                    setattr(st_obj, opt_field, None)
            if parsed["joining_date"] is not None:
                st_obj.joining_date = parsed["joining_date"]
            if present_cols["employment_status"]:
                st_obj.employment_status = parsed["employment_status"]
            if parsed["base_salary"] is not None:
                st_obj.base_salary = parsed["base_salary"]

            if resolved_code not in created_in_batch:
                updated_count += 1
        else:
            st_obj = Staff(
                school_id=school_id,
                employee_code=resolved_code,
                full_name=full_name,
                department=eff_dept,
                designation=resolved_des_name,
                designation_id=des_obj.id if des_obj else None,
                phone=parsed["phone"],
                gender=parsed["gender"],
                city=parsed["city"],
                state=parsed["state"],
                address=parsed["address"],
                category=parsed["category"],
                financial_status=parsed["financial_status"],
                joining_date=join_dt,
                employment_status=parsed["employment_status"],
                base_salary=parsed["base_salary"] or Decimal("0.00"),
            )
            session.add(st_obj)
            await session.flush()
            staff_by_code[resolved_code] = st_obj
            staff_by_name[full_name.lower()] = st_obj
            created_in_batch.add(resolved_code)
            created_count += 1

        # Ensure Teacher + User account + Subjects + Class Incharge + ClassSubject allocations
        if is_teacher:
            teacher_obj = teacher_by_staff_id.get(st_obj.id)
            user_id = st_obj.user_id

            if teacher_obj is None and (user_id is None or user_id in used_teacher_user_ids):
                # Reuse matching email user if unattached to any Teacher, else create a fresh User
                candidate_user: User | None = None
                if parsed["email"]:
                    existing_u = users_by_email.get(parsed["email"])
                    if existing_u is not None and existing_u.id not in used_teacher_user_ids:
                        candidate_user = existing_u

                if candidate_user is None:
                    from app.modules.register.teacher_registration_service import (
                        _generate_temp_password,
                    )

                    default_pw_hash = hash_password(_generate_temp_password(full_name))
                    gen_email = (
                        parsed["email"]
                        if parsed["email"] and parsed["email"] not in used_emails_lower
                        else _generate_unique_teacher_email(
                            full_name, resolved_code, school_slug, used_emails_lower
                        )
                    )
                    used_emails_lower.add(gen_email)
                    role_slug = "class_teacher" if parsed["incharge_class"] else "teacher"
                    candidate_user = User(
                        school_id=school_id,
                        email=gen_email,
                        password_hash=default_pw_hash,
                        full_name=full_name,
                        phone=parsed["phone"],
                        primary_role=role_slug,
                        is_platform_admin=False,
                        is_active=True,
                    )
                    session.add(candidate_user)
                    await session.flush()
                    users_by_id[candidate_user.id] = candidate_user
                    users_by_email[gen_email] = candidate_user
                    role_obj = roles_by_slug.get(role_slug) or roles_by_slug.get("teacher")
                    if role_obj is not None:
                        session.add(
                            UserRole(
                                school_id=school_id,
                                user_id=candidate_user.id,
                                role_id=role_obj.id,
                                assigned_by=actor_user_id,
                            )
                        )
                user_id = candidate_user.id
                st_obj.user_id = user_id

            if teacher_obj is None and user_id is not None:
                teacher_obj = Teacher(
                    school_id=school_id,
                    staff_id=st_obj.id,
                    user_id=user_id,
                    qualification=parsed["qualification"] or "",
                    specialization=parsed["specialization"] or "",
                )
                session.add(teacher_obj)
                await session.flush()
                teacher_by_staff_id[st_obj.id] = teacher_obj
                used_teacher_user_ids.add(user_id)
            elif teacher_obj is not None:
                if parsed["qualification"] is not None:
                    teacher_obj.qualification = parsed["qualification"]
                elif overwrite_blanks and present_cols["qualification"]:
                    teacher_obj.qualification = ""
                if parsed["specialization"] is not None:
                    teacher_obj.specialization = parsed["specialization"]
                elif overwrite_blanks and present_cols["subjects"]:
                    teacher_obj.specialization = ""

            # Resolve / create Subjects
            resolved_subjects: list[Subject] = []
            for subj_name in parsed["subjects"]:
                s_low = subj_name.lower()
                s_up = subj_name.upper()
                subj_obj = subjects_by_name_lower.get(s_low) or subjects_by_code_upper.get(s_up)
                if subj_obj is None:
                    new_code = _make_subject_code(subj_name, existing_subj_codes)
                    existing_subj_codes.add(new_code)
                    subj_obj = Subject(
                        school_id=school_id,
                        code=new_code,
                        name=subj_name,
                        subject_type="core",
                    )
                    session.add(subj_obj)
                    await session.flush()
                    subjects_by_name_lower[s_low] = subj_obj
                    subjects_by_code_upper[new_code] = subj_obj
                    subjects_created += 1
                resolved_subjects.append(subj_obj)

            # Resolve Class Incharge section & bind class_teacher_id + ClassSubject allocations
            if parsed["incharge_class"] and teacher_obj is not None:
                sec_obj = await resolve_or_create_section(
                    session,
                    school_id=school_id,
                    class_name=parsed["incharge_class"],
                    section_name=parsed["incharge_section"],
                    classes_by_lower=classes_by_lower,
                    sections_by_key=sections_by_key,
                )
                if sec_obj is not None:
                    sec_obj.class_teacher_id = teacher_obj.id
                    sections_assigned += 1

                    row_sess = target_sess
                    if parsed["session_name"]:
                        matched_sess = sessions_by_lower.get(parsed["session_name"].lower())
                        if matched_sess is not None:
                            row_sess = matched_sess

                    for subj_obj in resolved_subjects:
                        alloc_key = (row_sess.id, sec_obj.id, subj_obj.id)
                        existing_alloc = alloc_by_key.get(alloc_key)
                        if existing_alloc is not None:
                            existing_alloc.teacher_id = teacher_obj.id
                        else:
                            new_alloc = ClassSubject(
                                school_id=school_id,
                                academic_session_id=row_sess.id,
                                section_id=sec_obj.id,
                                subject_id=subj_obj.id,
                                teacher_id=teacher_obj.id,
                                weekly_periods=5,
                            )
                            session.add(new_alloc)
                            alloc_by_key[alloc_key] = new_alloc
                        allocations_upserted += 1

    if not dry_run:
        await session.flush()

    return {
        "dry_run": dry_run,
        "mode": effective_mode,
        "created_count": created_count,
        "updated_count": updated_count,
        "valid_count": len(preview),
        "subjects_created": subjects_created,
        "sections_assigned": sections_assigned,
        "allocations_upserted": allocations_upserted,
        "error_count": len(errors),
        "preview": preview,
        "errors": errors,
    }


async def load_teacher_incharge_labels(
    session: AsyncSession,
    school_id: uuid.UUID,
) -> dict[uuid.UUID, str]:
    """Return {teacher_id: 'Class - Section, ...'} for Class Incharge sections."""
    rows = (
        await session.execute(
            select(Section.class_teacher_id, SchoolClass.name, Section.name)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                Section.school_id == school_id,
                Section.class_teacher_id.is_not(None),
            )
            .order_by(SchoolClass.numeric_order, Section.name)
        )
    ).all()
    grouped: dict[uuid.UUID, list[str]] = {}
    for tid, cls_name, sec_name in rows:
        if tid is not None:
            grouped.setdefault(tid, []).append(f"{cls_name} - {sec_name}")
    return {tid: ", ".join(labels) for tid, labels in grouped.items()}
