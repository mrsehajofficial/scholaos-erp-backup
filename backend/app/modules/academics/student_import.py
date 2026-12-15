from __future__ import annotations

import re
import uuid
from datetime import date, datetime
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.academics.models import AcademicSession, Enrollment, SchoolClass, Section, Student

_KEY_CLEAN_RE = re.compile(r"[^a-z0-9]+")
_DIGIT_RE = re.compile(r"(\d+)")
_UNDEFINED_RE = re.compile(r"\s+undefined\b", re.IGNORECASE)
_NULL_TOKENS = {"", "n/a", "na", "none", "null", "-", "--", "undefined"}
_VALID_STATUSES = {"active", "transferred", "withdrawn", "archived"}
_UPPER_CATEGORIES = {"OBC", "SC", "ST", "EWS", "NT", "SBC", "VJNT", "BC"}
_UPPER_FINANCIAL = {"APL", "BPL", "EWS", "AAY"}


def _norm_key(raw_key: str) -> str:
    return _KEY_CLEAN_RE.sub("_", raw_key.strip().lower()).strip("_")


def _clean_optional_str(val: Any, max_len: int | None = None) -> str | None:
    if val is None:
        return None
    text = _UNDEFINED_RE.sub("", " ".join(str(val).strip().split())).strip()
    if text.lower() in _NULL_TOKENS:
        return None
    if max_len is not None and len(text) > max_len:
        text = text[:max_len]
    return text


def _clean_phone(val: Any) -> str | None:
    raw = _clean_optional_str(val)
    if not raw:
        return None
    if raw.endswith(".0") and raw[:-2].isdigit():
        raw = raw[:-2]
    return raw[:32]


def _normalize_gender(val: Any) -> str | None:
    raw = _clean_optional_str(val, max_len=24)
    if not raw:
        return None
    low = raw.lower()
    if low in {"m", "male", "boy"}:
        return "male"
    if low in {"f", "female", "girl"}:
        return "female"
    if low in {"o", "other"}:
        return "other"
    return low


def _normalize_category(val: Any) -> str | None:
    raw = _clean_optional_str(val, max_len=48)
    if not raw:
        return None
    up = raw.upper()
    if up in _UPPER_CATEGORIES:
        return up
    if up in {"GEN", "GENERAL"}:
        return "General"
    return raw


def _normalize_financial(val: Any) -> str | None:
    raw = _clean_optional_str(val, max_len=48)
    if not raw:
        return None
    up = raw.upper()
    if up in _UPPER_FINANCIAL:
        return up
    return raw


def _normalize_status(val: Any) -> str:
    raw = _clean_optional_str(val, max_len=24)
    if not raw:
        return "active"
    low = raw.lower()
    if low in _VALID_STATUSES:
        return low
    if low in {"inactive", "disabled", "alumni", "left"}:
        return "archived"
    if low in {"tc", "transfer"}:
        return "transferred"
    return "active"


def parse_flexible_date(val: Any) -> date | None:
    raw = _clean_optional_str(val)
    if not raw:
        return None
    token = raw[:10].strip()
    try:
        return date.fromisoformat(token)
    except ValueError:
        pass
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(raw.strip(), fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Invalid date format: '{raw}'")


def infer_class_numeric_order(class_name: str) -> int:
    """Infer sensible ordering for pre-primary through higher-secondary class labels."""
    low = class_name.strip().lower()
    if "play" in low or "pre" in low:
        return -3
    if "nursery" in low:
        return -2
    if low in {"lkg", "l.k.g", "jr kg", "junior kg", "kg 1", "kg-1"} or "lkg" in low:
        return -1
    if low in {"ukg", "u.k.g", "sr kg", "senior kg", "kg 2", "kg-2", "prep"} or "ukg" in low:
        return 0
    m = _DIGIT_RE.search(low)
    if m:
        return int(m.group(1))
    roman_map = {
        "i": 1,
        "ii": 2,
        "iii": 3,
        "iv": 4,
        "v": 5,
        "vi": 6,
        "vii": 7,
        "viii": 8,
        "ix": 9,
        "x": 10,
        "xi": 11,
        "xii": 12,
    }
    if low in roman_map:
        return roman_map[low]
    return 99


def normalize_student_import_row(raw_row: dict[str, Any]) -> dict[str, Any]:
    """Map Gurukul / Excel / ScholaOS CSV columns into canonical student import fields."""
    norm: dict[str, Any] = {_norm_key(str(k)): v for k, v in raw_row.items() if k is not None}

    def pick(*keys: str) -> tuple[Any, bool]:
        for k in keys:
            if k in norm:
                return norm[k], True
        return None, False

    adm_val, _ = pick("admission_no", "adm_no", "admission_number", "scholar_no", "reg_no")
    name_val, _ = pick("full_name", "name", "student_name", "student")
    cls_val, has_cls = pick("class", "class_name", "grade", "standard")
    sec_val, has_sec = pick("section", "section_name", "sec", "division")
    gender_val, has_gender = pick("gender", "sex")
    phone_val, has_phone = pick(
        "contact_no",
        "contact_number",
        "contact",
        "phone",
        "mobile",
        "mobile_no",
        "phone_no",
    )
    emerg_val, has_emerg = pick("guardian_emergency_phone", "emergency_phone", "guardian_phone")
    addr_val, has_addr = pick("address", "residential_address", "permanent_address")
    father_val, has_father = pick(
        "father_name", "fathers_name", "father_s_name", "father", "guardian_name"
    )
    mother_val, has_mother = pick(
        "mother_name", "mothers_name", "mother_s_name", "mother"
    )
    cat_val, has_cat = pick("category", "caste_category", "social_category")
    fin_val, has_fin = pick("financial", "financial_status", "economic_status", "bpl_apl")
    status_val, has_status = pick("status", "student_status")
    city_val, has_city = pick("city", "district")
    state_val, has_state = pick("state")
    dob_val, has_dob = pick("date_of_birth", "dob", "birth_date")
    adm_date_val, has_adm_date = pick("admission_date", "date_of_admission", "enrolled_on")
    roll_val, has_roll = pick("roll_number", "roll_no", "roll")

    adm_clean = _clean_optional_str(adm_val, max_len=48)
    if adm_clean and adm_clean.endswith(".0") and adm_clean[:-2].isdigit():
        adm_clean = adm_clean[:-2]
    admission_no = adm_clean.upper() if adm_clean else ""
    full_name = _clean_optional_str(name_val, max_len=160) or ""

    adm_date_parsed: date | None = None
    if has_adm_date and _clean_optional_str(adm_date_val):
        adm_date_parsed = parse_flexible_date(adm_date_val)

    dob_parsed: date | None = None
    if has_dob and _clean_optional_str(dob_val):
        dob_parsed = parse_flexible_date(dob_val)

    roll_parsed: int | None = None
    if has_roll and _clean_optional_str(roll_val):
        roll_str = str(roll_val).strip()
        if roll_str.endswith(".0"):
            roll_str = roll_str[:-2]
        if roll_str.isdigit() and int(roll_str) >= 1:
            roll_parsed = int(roll_str)

    contact_phone = _clean_phone(phone_val)
    emergency_phone = _clean_phone(emerg_val) or contact_phone

    return {
        "admission_no": admission_no,
        "full_name": full_name,
        "class_name": _clean_optional_str(cls_val, max_len=64),
        "section_name": _clean_optional_str(sec_val, max_len=32),
        "gender": _normalize_gender(gender_val),
        "phone": contact_phone,
        "guardian_emergency_phone": emergency_phone,
        "address": _clean_optional_str(addr_val),
        "father_name": _clean_optional_str(father_val, max_len=160),
        "mother_name": _clean_optional_str(mother_val, max_len=160),
        "category": _normalize_category(cat_val),
        "financial_status": _normalize_financial(fin_val),
        "status": _normalize_status(status_val),
        "city": _clean_optional_str(city_val, max_len=80),
        "state": _clean_optional_str(state_val, max_len=80),
        "date_of_birth": dob_parsed,
        "admission_date": adm_date_parsed,
        "roll_number": roll_parsed,
        "present_columns": {
            "class_name": has_cls,
            "section_name": has_sec,
            "gender": has_gender,
            "phone": has_phone,
            "guardian_emergency_phone": has_emerg or has_phone,
            "address": has_addr,
            "father_name": has_father,
            "mother_name": has_mother,
            "category": has_cat,
            "financial_status": has_fin,
            "status": has_status,
            "city": has_city,
            "state": has_state,
            "date_of_birth": has_dob,
            "admission_date": has_adm_date,
            "roll_number": has_roll,
        },
    }


async def ensure_school_section_and_session(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    explicit_session_id: uuid.UUID | None = None,
) -> tuple[
    AcademicSession,
    dict[str, SchoolClass],
    dict[tuple[uuid.UUID, str], Section],
]:
    """Load or create an active AcademicSession and preload SchoolClass/Section caches."""
    target_sess: AcademicSession | None = None
    if explicit_session_id is not None:
        target_sess = (
            await session.execute(
                select(AcademicSession).where(
                    AcademicSession.school_id == school_id,
                    AcademicSession.id == explicit_session_id,
                )
            )
        ).scalar_one_or_none()

    if target_sess is None:
        sess_rows = (
            (
                await session.execute(
                    select(AcademicSession)
                    .where(AcademicSession.school_id == school_id)
                    .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
                )
            )
            .scalars()
            .all()
        )
        target_sess = sess_rows[0] if sess_rows else None

    if target_sess is None:
        target_sess = AcademicSession(
            school_id=school_id,
            name="2026-27",
            start_date=date(2026, 4, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        session.add(target_sess)
        await session.flush()

    cls_rows = (
        (await session.execute(select(SchoolClass).where(SchoolClass.school_id == school_id)))
        .scalars()
        .all()
    )
    classes_by_lower: dict[str, SchoolClass] = {c.name.strip().lower(): c for c in cls_rows}

    sec_rows = (
        (await session.execute(select(Section).where(Section.school_id == school_id)))
        .scalars()
        .all()
    )
    sections_by_key: dict[tuple[uuid.UUID, str], Section] = {
        (s.class_id, s.name.strip().lower()): s for s in sec_rows
    }
    return target_sess, classes_by_lower, sections_by_key


async def resolve_or_create_section(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    class_name: str | None,
    section_name: str | None,
    classes_by_lower: dict[str, SchoolClass],
    sections_by_key: dict[tuple[uuid.UUID, str], Section],
    counters: dict[str, int] | None = None,
) -> Section | None:
    if not class_name:
        return None
    cls_key = class_name.strip().lower()
    cls_obj = classes_by_lower.get(cls_key)
    if cls_obj is None:
        cls_obj = SchoolClass(
            school_id=school_id,
            name=class_name.strip(),
            numeric_order=infer_class_numeric_order(class_name),
        )
        session.add(cls_obj)
        await session.flush()
        classes_by_lower[cls_key] = cls_obj
        if counters is not None:
            counters["classes_created"] = counters.get("classes_created", 0) + 1

    eff_sec_name = (section_name or "A").strip()
    sec_key = (cls_obj.id, eff_sec_name.lower())
    sec_obj = sections_by_key.get(sec_key)
    if sec_obj is None:
        sec_obj = Section(
            school_id=school_id,
            class_id=cls_obj.id,
            name=eff_sec_name,
            capacity=60,
        )
        session.add(sec_obj)
        await session.flush()
        sections_by_key[sec_key] = sec_obj
        if counters is not None:
            counters["sections_created"] = counters.get("sections_created", 0) + 1
    return sec_obj


def compute_family_sibling_key(
    father_name: str | None,
    mother_name: str | None,
    phone: str | None = None,
) -> str | None:
    fn = " ".join((father_name or "").strip().lower().split())
    mn = " ".join((mother_name or "").strip().lower().split())
    if fn:
        return f"fam:{fn}|{mn}"[:120]
    ph = (phone or "").strip()
    if ph:
        return f"fam:phone:{ph}"[:120]
    return None


async def bulk_import_or_update_students(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    raw_rows: list[dict[str, Any]],
    mode: Literal["upsert", "create_only"] = "upsert",
    overwrite_blanks: bool = False,
    mark_as_siblings: bool = False,
    academic_session_id: uuid.UUID | None = None,
    fallback_section_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """High-throughput bulk student create & update (upsert) with auto Class/Section enrollment."""
    target_sess, classes_by_lower, sections_by_key = await ensure_school_section_and_session(
        session,
        school_id=school_id,
        explicit_session_id=academic_session_id,
    )

    existing_students = (
        (await session.execute(select(Student).where(Student.school_id == school_id)))
        .scalars()
        .all()
    )
    students_by_adm: dict[str, Student] = {
        st.admission_no.strip().upper(): st for st in existing_students
    }

    existing_enrollments = (
        (await session.execute(select(Enrollment).where(Enrollment.school_id == school_id)))
        .scalars()
        .all()
    )
    enrollments_by_student: dict[uuid.UUID, list[Enrollment]] = {}
    for enr in existing_enrollments:
        enrollments_by_student.setdefault(enr.student_id, []).append(enr)

    created_count = 0
    updated_count = 0
    created_in_batch: set[str] = set()
    counters = {"classes_created": 0, "sections_created": 0}
    errors: list[dict[str, Any]] = []

    optional_fields = (
        "gender",
        "phone",
        "guardian_emergency_phone",
        "address",
        "father_name",
        "mother_name",
        "category",
        "financial_status",
        "city",
        "state",
        "date_of_birth",
    )

    for idx, raw_row in enumerate(raw_rows, start=2):
        try:
            parsed = normalize_student_import_row(raw_row)
        except ValueError as exc:
            errors.append({"row": idx, "error": str(exc)})
            continue

        adm = parsed["admission_no"]
        name = parsed["full_name"]
        if not adm and name.lower().startswith("total "):
            # Cleanly skip summary footer rows such as "Total Students with Siblings: 186"
            continue
        if not adm or not name:
            errors.append({"row": idx, "error": "admission_no and full_name (Name) are required."})
            continue

        target_sec_id: uuid.UUID | None = None
        if parsed["class_name"]:
            sec_obj = await resolve_or_create_section(
                session,
                school_id=school_id,
                class_name=parsed["class_name"],
                section_name=parsed["section_name"],
                classes_by_lower=classes_by_lower,
                sections_by_key=sections_by_key,
                counters=counters,
            )
            if sec_obj is not None:
                target_sec_id = sec_obj.id
        elif fallback_section_id is not None:
            target_sec_id = fallback_section_id

        existing_st = students_by_adm.get(adm)
        if existing_st is not None:
            if mode == "create_only":
                errors.append({"row": idx, "error": f"Duplicate admission_no: {adm}"})
                continue

            existing_st.full_name = name
            present_cols = parsed["present_columns"]
            for field_name in optional_fields:
                val = parsed[field_name]
                if val is not None:
                    setattr(existing_st, field_name, val)
                elif overwrite_blanks and present_cols.get(field_name):
                    setattr(existing_st, field_name, None)

            if present_cols.get("status") and parsed["status"]:
                existing_st.status = parsed["status"]
            if parsed["admission_date"] is not None:
                existing_st.admission_date = parsed["admission_date"]

            st_obj = existing_st
            if adm not in created_in_batch:
                updated_count += 1
        else:
            st_obj = Student(
                school_id=school_id,
                admission_no=adm,
                full_name=name,
                father_name=parsed["father_name"],
                mother_name=parsed["mother_name"],
                phone=parsed["phone"],
                state=parsed["state"],
                city=parsed["city"],
                address=parsed["address"],
                category=parsed["category"],
                financial_status=parsed["financial_status"],
                date_of_birth=parsed["date_of_birth"],
                gender=parsed["gender"],
                guardian_emergency_phone=parsed["guardian_emergency_phone"],
                admission_date=parsed["admission_date"] or date.today(),
                status=parsed["status"] or "active",
            )
            session.add(st_obj)
            await session.flush()
            students_by_adm[adm] = st_obj
            created_in_batch.add(adm)
            created_count += 1

        if mark_as_siblings:
            sib_key = compute_family_sibling_key(
                st_obj.father_name,
                st_obj.mother_name,
                st_obj.phone or st_obj.guardian_emergency_phone,
            )
            if sib_key:
                st_obj.sibling_group_key = sib_key

        if target_sec_id is not None:
            sess_id = academic_session_id or target_sess.id
            st_enrolls = enrollments_by_student.setdefault(st_obj.id, [])
            same_sess_enr = next(
                (e for e in st_enrolls if e.academic_session_id == sess_id),
                None,
            )
            for other_enr in st_enrolls:
                if other_enr.academic_session_id != sess_id and other_enr.status == "active":
                    other_enr.status = "completed"

            if same_sess_enr is not None:
                same_sess_enr.section_id = target_sec_id
                same_sess_enr.status = "active"
                if parsed["roll_number"] is not None:
                    same_sess_enr.roll_number = parsed["roll_number"]
            else:
                new_enr = Enrollment(
                    school_id=school_id,
                    academic_session_id=sess_id,
                    student_id=st_obj.id,
                    section_id=target_sec_id,
                    roll_number=parsed["roll_number"],
                    status="active",
                )
                session.add(new_enr)
                st_enrolls.append(new_enr)

    await session.flush()
    return {
        "created_count": created_count,
        "updated_count": updated_count,
        "total_processed": created_count + updated_count,
        "classes_created": counters["classes_created"],
        "sections_created": counters["sections_created"],
        "error_count": len(errors),
        "errors": errors,
    }
