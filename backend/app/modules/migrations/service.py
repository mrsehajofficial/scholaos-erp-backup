from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import Enrollment, SchoolClass, Section, Staff, Student
from app.modules.academics.staff_import import normalize_staff_import_row
from app.modules.academics.student_import import (
    ensure_school_section_and_session,
    normalize_student_import_row,
    resolve_or_create_section,
)
from app.modules.audit.service import record_audit_event
from app.modules.auth.models import User
from app.modules.migrations.adapters import parse_legacy_payload
from app.modules.migrations.models import LegacyIdMapping, MigrationJob, MigrationStagingRow


async def stage_migration_job(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    actor: User,
    source_system: str,
    source_format: str,
    entity_type: str,
    content: str,
) -> MigrationJob:
    raw_rows = parse_legacy_payload(source_format, content)
    job = MigrationJob(
        school_id=school_id,
        source_system=source_system,
        source_format=source_format,
        entity_type=entity_type,
        status="preview_ready",
        created_by=actor.id,
    )
    session.add(job)
    await session.flush()

    existing_adm: set[str] = set()
    existing_emp: set[str] = set()
    if entity_type == "students":
        existing_adm = set(
            (
                await session.execute(
                    select(Student.admission_no).where(Student.school_id == school_id)
                )
            )
            .scalars()
            .all()
        )
    elif entity_type == "staff":
        existing_emp = set(
            (await session.execute(select(Staff.employee_code).where(Staff.school_id == school_id)))
            .scalars()
            .all()
        )

    counts = {
        "total": len(raw_rows),
        "ready": 0,
        "duplicate": 0,
        "invalid": 0,
        "missing_rel": 0,
        "manual_review": 0,
        "imported": 0,
    }
    total_amount = Decimal("0.00")
    valid_amount = Decimal("0.00")
    seen_keys: set[str] = set()

    for idx, raw in enumerate(raw_rows, start=1):
        legacy_id = (
            str(raw.get("_id") or raw.get("id") or raw.get("legacy_id") or "").strip() or None
        )
        errors: list[str] = []
        mapped: dict[str, Any] = {}
        status_val = "ready"

        if entity_type == "students":
            try:
                parsed = normalize_student_import_row(raw)
                adm = parsed["admission_no"]
                name = parsed["full_name"]
                adm_dt = parsed["admission_date"] or date.today()
                if not adm or not name:
                    status_val = "invalid"
                    errors.append("admission_no and full_name are required.")
                elif adm in existing_adm or adm in seen_keys:
                    status_val = "duplicate"
                    errors.append(f"Duplicate admission_no '{adm}'.")
                seen_keys.add(adm)
                mapped = {
                    "admission_no": adm,
                    "full_name": name,
                    "class_name": parsed["class_name"],
                    "section_name": parsed["section_name"],
                    "father_name": parsed["father_name"],
                    "mother_name": parsed["mother_name"],
                    "phone": parsed["phone"],
                    "guardian_emergency_phone": parsed["guardian_emergency_phone"],
                    "address": parsed["address"],
                    "category": parsed["category"],
                    "financial_status": parsed["financial_status"],
                    "gender": parsed["gender"],
                    "city": parsed["city"],
                    "state": parsed["state"],
                    "status": parsed["status"],
                    "admission_date": adm_dt.isoformat(),
                }
            except ValueError as exc:
                status_val = "invalid"
                errors.append(str(exc))
                mapped = {"admission_no": "", "full_name": ""}
        elif entity_type == "staff":
            try:
                parsed_stf = normalize_staff_import_row(raw)
                name = parsed_stf["full_name"]
                code = parsed_stf["employee_code"]
                if not code and not parsed_stf["has_employee_code_col"]:
                    code = f"TCH-{idx:03d}"
                join_dt = parsed_stf["joining_date"] or date.today()
                if not code or not name:
                    status_val = "invalid"
                    errors.append("employee_code and full_name are required.")
                elif code in existing_emp or code in seen_keys:
                    status_val = "duplicate"
                    errors.append(f"Duplicate employee_code '{code}'.")
                seen_keys.add(code)
                mapped = {
                    "employee_code": code,
                    "full_name": name,
                    "designation": parsed_stf["designation_raw"],
                    "department": parsed_stf["department"],
                    "phone": parsed_stf["phone"],
                    "gender": parsed_stf["gender"],
                    "category": parsed_stf["category"],
                    "subjects": ", ".join(parsed_stf["subjects"]) or None,
                    "class_incharge": parsed_stf["class_incharge_label"],
                    "joining_date": join_dt.isoformat(),
                }
            except ValueError as exc:
                status_val = "invalid"
                errors.append(str(exc))
                mapped = {"employee_code": "", "full_name": ""}
        elif entity_type == "classes":
            cname = str(raw.get("name") or raw.get("class_name") or "").strip()
            order_raw = str(raw.get("numeric_order") or "1").strip()
            if not cname:
                status_val = "invalid"
                errors.append("Class name is required.")
            mapped = {"name": cname, "numeric_order": int(order_raw) if order_raw.isdigit() else 1}
        elif entity_type == "fee_payments":
            amt_str = str(raw.get("amount") or "0").strip()
            adm = str(raw.get("admission_no") or "").strip().upper()
            try:
                amt = Decimal(amt_str)
                total_amount += amt
                if amt <= 0 or not adm:
                    status_val = "invalid"
                    errors.append("Positive amount and admission_no required.")
                else:
                    valid_amount += amt
            except InvalidOperation:
                status_val = "invalid"
                errors.append(f"Invalid decimal amount '{amt_str}'.")
            mapped = {
                "admission_no": adm,
                "amount": amt_str,
                "receipt_no": raw.get("receipt_number"),
            }
        else:
            status_val = "manual_review"
            mapped = dict(raw)

        counts[status_val] = counts.get(status_val, 0) + 1
        session.add(
            MigrationStagingRow(
                job_id=job.id,
                school_id=school_id,
                entity_type=entity_type,
                row_index=idx,
                legacy_id=legacy_id,
                raw_payload=raw,
                mapped_payload=mapped,
                validation_status=status_val,
                errors_json=errors,
            )
        )

    job.summary_json = counts
    job.reconciliation_json = {
        "total_amount": str(total_amount),
        "valid_amount": str(valid_amount),
    }
    await record_audit_event(
        session,
        actor=actor,
        action="migration.job.staged",
        resource_type="migration_job",
        resource_id=job.id,
        school_id=school_id,
        after_state={"entity_type": entity_type, "summary": counts},
    )
    await session.flush()
    return job


async def commit_migration_job(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    actor: User,
    job_id: uuid.UUID,
) -> MigrationJob:
    job = (
        await session.execute(
            select(MigrationJob).where(
                MigrationJob.school_id == school_id, MigrationJob.id == job_id
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise AppError(status_code=404, title="Not Found", detail="Migration job not found.")
    if job.status == "rolled_back":
        raise AppError(
            status_code=409, title="Rolled Back", detail="Cannot commit a rolled-back job."
        )

    rows = (
        (
            await session.execute(
                select(MigrationStagingRow)
                .where(
                    MigrationStagingRow.job_id == job.id,
                    MigrationStagingRow.validation_status == "ready",
                )
                .order_by(MigrationStagingRow.row_index)
            )
        )
        .scalars()
        .all()
    )

    target_sess = None
    classes_by_lower: dict[str, SchoolClass] = {}
    sections_by_key: dict[tuple[uuid.UUID, str], Section] = {}
    if job.entity_type == "students" and rows:
        target_sess, classes_by_lower, sections_by_key = await ensure_school_section_and_session(
            session, school_id=school_id
        )

    imported_cnt = int(job.summary_json.get("imported", 0))
    for r in rows:
        m = r.mapped_payload
        target_id: uuid.UUID | None = None
        if job.entity_type == "students":
            st = Student(
                school_id=school_id,
                admission_no=m["admission_no"],
                full_name=m["full_name"],
                father_name=m.get("father_name"),
                mother_name=m.get("mother_name"),
                phone=m.get("phone"),
                guardian_emergency_phone=m.get("guardian_emergency_phone"),
                address=m.get("address"),
                category=m.get("category"),
                financial_status=m.get("financial_status"),
                gender=m.get("gender"),
                city=m.get("city"),
                state=m.get("state"),
                status=m.get("status") or "active",
                admission_date=date.fromisoformat(m["admission_date"]),
            )
            session.add(st)
            await session.flush()
            target_id = st.id

            if m.get("class_name") and target_sess is not None:
                sec_obj = await resolve_or_create_section(
                    session,
                    school_id=school_id,
                    class_name=m.get("class_name"),
                    section_name=m.get("section_name"),
                    classes_by_lower=classes_by_lower,
                    sections_by_key=sections_by_key,
                )
                if sec_obj is not None:
                    session.add(
                        Enrollment(
                            school_id=school_id,
                            academic_session_id=target_sess.id,
                            student_id=st.id,
                            section_id=sec_obj.id,
                            status="active",
                        )
                    )
        elif job.entity_type == "staff":
            stf = Staff(
                school_id=school_id,
                employee_code=m["employee_code"],
                full_name=m["full_name"],
                designation=m["designation"],
                department=m["department"],
                phone=m.get("phone"),
                gender=m.get("gender"),
                category=m.get("category"),
                joining_date=date.fromisoformat(m["joining_date"]),
            )
            session.add(stf)
            await session.flush()
            target_id = stf.id
        elif job.entity_type == "classes":
            cls = SchoolClass(
                school_id=school_id,
                name=m["name"],
                numeric_order=int(m.get("numeric_order", 1)),
            )
            session.add(cls)
            await session.flush()
            target_id = cls.id

        if target_id is not None:
            r.target_record_id = target_id
            r.validation_status = "imported"
            imported_cnt += 1
            if r.legacy_id:
                session.add(
                    LegacyIdMapping(
                        school_id=school_id,
                        source_system=job.source_system,
                        entity_type=job.entity_type,
                        legacy_id=r.legacy_id,
                        target_uuid=target_id,
                        notes=f"Imported by job {job.id}",
                    )
                )

    summary = dict(job.summary_json)
    summary["imported"] = imported_cnt
    summary["ready"] = 0
    job.summary_json = summary
    job.status = "completed"
    job.approved_by = actor.id
    job.approved_at = datetime.now(UTC)

    await record_audit_event(
        session,
        actor=actor,
        action="migration.job.committed",
        resource_type="migration_job",
        resource_id=job.id,
        school_id=school_id,
        after_state={"imported": imported_cnt},
    )
    await session.flush()
    return job


async def rollback_migration_job(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    actor: User,
    job_id: uuid.UUID,
) -> MigrationJob:
    job = (
        await session.execute(
            select(MigrationJob).where(
                MigrationJob.school_id == school_id, MigrationJob.id == job_id
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise AppError(status_code=404, title="Not Found", detail="Migration job not found.")

    rows = (
        (
            await session.execute(
                select(MigrationStagingRow).where(
                    MigrationStagingRow.job_id == job.id,
                    MigrationStagingRow.validation_status == "imported",
                    MigrationStagingRow.target_record_id.is_not(None),
                )
            )
        )
        .scalars()
        .all()
    )
    target_ids = [r.target_record_id for r in rows if r.target_record_id is not None]
    if target_ids:
        if job.entity_type == "students":
            await session.execute(
                delete(Student).where(Student.school_id == school_id, Student.id.in_(target_ids))
            )
        elif job.entity_type == "staff":
            await session.execute(
                delete(Staff).where(Staff.school_id == school_id, Staff.id.in_(target_ids))
            )
        elif job.entity_type == "classes":
            await session.execute(
                delete(SchoolClass).where(
                    SchoolClass.school_id == school_id, SchoolClass.id.in_(target_ids)
                )
            )
        await session.execute(
            delete(LegacyIdMapping).where(
                LegacyIdMapping.school_id == school_id,
                LegacyIdMapping.target_uuid.in_(target_ids),
            )
        )

    for r in rows:
        r.validation_status = "rolled_back"
    job.status = "rolled_back"
    await record_audit_event(
        session,
        actor=actor,
        action="migration.job.rolled_back",
        resource_type="migration_job",
        resource_id=job.id,
        school_id=school_id,
        after_state={"reverted_count": len(target_ids)},
    )
    await session.flush()
    return job
