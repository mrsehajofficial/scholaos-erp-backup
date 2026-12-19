"""Tests for Student Academic, Behavioural, and Overall combined performance graphs."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.modules.academics.models import Student, StudentBehaviourRecord
from app.modules.examinations.models import Assessment, AssessmentType, Mark


@pytest.mark.asyncio
async def test_student_performance_graphs_combine_academic_and_behaviour(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@scholaos.edu", "password": "SuperPass#2026!"},
    )
    sa_h = {"Authorization": f"Bearer {sa.json()['access_token']}"}
    suffix = uuid.uuid4().hex[:6]
    slug = f"sp-{suffix}"
    admin_email = f"admin@{slug}.edu"
    admin_pwd = "SpPass!2026x"

    created = await client.post(
        "/api/v1/platform/schools",
        headers=sa_h,
        json={
            "name": f"Student Perf School {suffix}",
            "slug": slug,
            "code": f"SP{suffix[:4].upper()}",
            "initial_admin": {
                "full_name": "Perf Admin",
                "email": admin_email,
                "password": admin_pwd,
            },
        },
    )
    assert created.status_code == 201, created.text
    school_id = uuid.UUID(created.json()["id"])

    adm = await client.post(
        "/api/v1/auth/login",
        json={"email": admin_email, "password": admin_pwd, "school_slug": slug},
    )
    adm_h = {"Authorization": f"Bearer {adm.json()['access_token']}"}

    sess = (
        await client.post(
            "/api/v1/academics/sessions",
            headers=adm_h,
            json={
                "name": "2026-27",
                "start_date": "2026-04-01",
                "end_date": "2027-03-31",
                "is_active": True,
            },
        )
    ).json()
    cls = (
        await client.post(
            "/api/v1/academics/classes",
            headers=adm_h,
            json={"name": "Grade 5", "numeric_order": 5},
        )
    ).json()
    sec = (
        await client.post(
            "/api/v1/academics/sections",
            headers=adm_h,
            json={"class_id": cls["id"], "name": "A", "capacity": 40},
        )
    ).json()
    sub = (
        await client.post(
            "/api/v1/academics/subjects",
            headers=adm_h,
            json={"name": "Math", "code": "MTH"},
        )
    ).json()
    today = date.today()
    student_id = uuid.uuid4()
    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=school_id, is_platform_admin=False)
        db.add(
            Student(
                id=student_id,
                school_id=school_id,
                admission_no=f"ADM-{suffix}",
                full_name="Aarav Verma",
                gender="male",
                admission_date=today,
            )
        )
        await db.flush()
        at = AssessmentType(school_id=school_id, code="unit", name="Unit Test")
        db.add(at)
        await db.flush()
        assess = Assessment(
            school_id=school_id,
            academic_session_id=uuid.UUID(sess["id"]),
            assessment_type_id=at.id,
            section_id=uuid.UUID(sec["id"]),
            subject_id=uuid.UUID(sub["id"]),
            name="Unit Test 1",
            max_marks=Decimal("100"),
            passing_marks=Decimal("33"),
            assessment_date=today,
            status="published",
        )
        db.add(assess)
        await db.flush()
        db.add(
            Mark(
                school_id=school_id,
                assessment_id=assess.id,
                student_id=student_id,
                status="present",
                marks_obtained=Decimal("80"),
            )
        )
        db.add(
            StudentBehaviourRecord(
                school_id=school_id,
                academic_session_id=uuid.UUID(sess["id"]),
                student_id=student_id,
                section_id=uuid.UUID(sec["id"]),
                observed_date=today,
                category="classroom_conduct",
                evaluation_type="exemplary",
                rating=5,
                score_delta=3,
                title="Helped classmate",
                approval_status="approved",
            )
        )
        await db.commit()

    res = await client.get(
        f"/api/v1/student-performance/{student_id}?year={today.year}",
        headers=adm_h,
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["summary"]["academic_avg"] == 80.0
    assert data["summary"]["behaviour_raw_total"] == 3
    assert data["summary"]["behaviour_index"] == 90.0  # 75 + 3 * 5
    assert data["summary"]["overall_score"] == 85.0  # (80 + 90) / 2
    assert len(data["months"]) == today.month
