from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.rbac.models import Permission, Role, RolePermission


@dataclass(frozen=True)
class PermissionDef:
    code: str
    domain: str
    description: str
    supports_scope: bool = False


PERMISSION_CATALOG: tuple[PermissionDef, ...] = (
    # Platform (Super Admin)
    PermissionDef(
        "platform.schools.manage", "platform", "Create, activate, suspend, and configure schools"
    ),
    PermissionDef(
        "platform.plans.manage", "platform", "Manage subscription plans and billing tiers"
    ),
    PermissionDef(
        "platform.health.view", "platform", "Monitor platform health, storage, and telemetry"
    ),
    PermissionDef(
        "platform.ai.configure", "platform", "Configure platform AI provider settings and quotas"
    ),
    PermissionDef(
        "platform.notifications.configure",
        "platform",
        "Configure global push, email, and SMS providers",
    ),
    PermissionDef(
        "platform.backups.manage", "platform", "Manage automated backups and recovery operations"
    ),
    # School Settings & RBAC
    PermissionDef(
        "settings.manage",
        "administration",
        "Manage school configuration, attendance mode, and branding",
    ),
    PermissionDef("settings.view", "administration", "View school configuration"),
    PermissionDef(
        "roles.manage", "rbac", "Create custom roles, assign scopes, overrides, and delegations"
    ),
    PermissionDef("users.manage", "rbac", "Create, activate, and deactivate school user accounts"),
    PermissionDef("audit.view", "audit", "View immutable audit logs"),
    # People (Students, Parents, Teachers, Staff)
    PermissionDef("students.view", "students", "View student profiles", supports_scope=True),
    PermissionDef("students.create", "students", "Admit and create student records"),
    PermissionDef(
        "students.update",
        "students",
        "Update student profiles and enrollments",
        supports_scope=True,
    ),
    PermissionDef("students.delete", "students", "Archive or withdraw student records"),
    PermissionDef("parents.manage", "parents", "Create parent accounts and link children"),
    PermissionDef("parents.view", "parents", "View parent contact records", supports_scope=True),
    PermissionDef("teachers.manage", "staff", "Manage teacher directory and allocations"),
    PermissionDef("teachers.view", "staff", "View teacher profiles", supports_scope=True),
    PermissionDef("staff.manage", "staff", "Manage non-teaching and administrative staff"),
    PermissionDef("staff.view", "staff", "View staff directory"),
    # Academics
    PermissionDef(
        "academics.sessions.manage", "academics", "Create and activate academic sessions"
    ),
    PermissionDef(
        "academics.classes.manage", "academics", "Manage classes, sections, and class teachers"
    ),
    PermissionDef(
        "academics.subjects.manage", "academics", "Manage subjects and teacher allocations"
    ),
    PermissionDef("academics.timetables.manage", "academics", "Create and edit class timetables"),
    PermissionDef(
        "academics.timetables.view", "academics", "View timetables", supports_scope=True
    ),
    PermissionDef(
        "academics.syllabus.manage",
        "academics",
        "Manage syllabus topics and completion",
        supports_scope=True,
    ),
    PermissionDef(
        "academics.syllabus.view", "academics", "View syllabus progress", supports_scope=True
    ),
    # Comprehensive Attendance (Students + Staff)
    PermissionDef(
        "attendance.student.mark",
        "attendance",
        "Mark daily or period-wise student attendance",
        supports_scope=True,
    ),
    PermissionDef(
        "attendance.student.view",
        "attendance",
        "View student attendance records",
        supports_scope=True,
    ),
    PermissionDef(
        "attendance.student.override",
        "attendance",
        "Override or reconcile locked student attendance",
    ),
    PermissionDef(
        "attendance.staff.mark", "attendance", "Mark teacher and staff check-in/out attendance"
    ),
    PermissionDef(
        "attendance.staff.view",
        "attendance",
        "View teacher and staff attendance records",
        supports_scope=True,
    ),
    PermissionDef(
        "attendance.view",
        "attendance",
        "Legacy alias for attendance viewing",
        supports_scope=True,
    ),
    PermissionDef(
        "attendance.mark",
        "attendance",
        "Legacy alias for attendance marking",
        supports_scope=True,
    ),
    # Homework, Assignments & Materials
    PermissionDef("homework.manage", "learning", "Create and manage homework", supports_scope=True),
    PermissionDef(
        "homework.view", "learning", "View homework and deadlines", supports_scope=True
    ),
    PermissionDef(
        "assignments.manage", "learning", "Create and grade assignments", supports_scope=True
    ),
    PermissionDef(
        "assignments.submit", "learning", "Submit student assignments", supports_scope=True
    ),
    PermissionDef("materials.upload", "learning", "Upload study materials", supports_scope=True),
    PermissionDef("materials.view", "learning", "Access study materials", supports_scope=True),
    # Examinations & Marks
    PermissionDef(
        "exams.create", "examinations", "Create examinations and assessments", supports_scope=True
    ),
    PermissionDef(
        "exams.edit",
        "examinations",
        "Edit draft examinations and schedules",
        supports_scope=True,
    ),
    PermissionDef(
        "exams.view", "examinations", "View examination schedules", supports_scope=True
    ),
    PermissionDef(
        "exams.grading.configure", "examinations", "Configure grading systems and bands"
    ),
    PermissionDef("marks.enter", "examinations", "Enter assessment marks", supports_scope=True),
    PermissionDef(
        "marks.submit",
        "examinations",
        "Submit assessment marks for review",
        supports_scope=True,
    ),
    PermissionDef(
        "marks.review", "examinations", "Review submitted marks and audit missing marks"
    ),
    PermissionDef("marks.approve", "examinations", "Approve verified examination marks"),
    PermissionDef("results.publish", "examinations", "Publish approved examination results"),
    PermissionDef(
        "marks.amend.request",
        "examinations",
        "Request auditable amendment on published marks",
        supports_scope=True,
    ),
    PermissionDef(
        "marks.amend.approve", "examinations", "Approve amendment on published marks"
    ),
    # Report Cards & Academic Analytics
    PermissionDef(
        "report_cards.generate",
        "reports",
        "Generate PDF report cards with historical charts",
        supports_scope=True,
    ),
    PermissionDef(
        "report_cards.view", "reports", "View and download report cards", supports_scope=True
    ),
    PermissionDef(
        "analytics.school.view", "analytics", "View school-wide academic intelligence"
    ),
    PermissionDef(
        "analytics.class.view",
        "analytics",
        "View class and section analytics",
        supports_scope=True,
    ),
    PermissionDef(
        "analytics.student.view",
        "analytics",
        "View individual student intelligence",
        supports_scope=True,
    ),
    PermissionDef(
        "teachers.performance.view",
        "analytics",
        "View contextual teacher performance indicators",
        supports_scope=True,
    ),
    # Finance & Administration
    PermissionDef(
        "fees.structures.manage",
        "finance",
        "Configure fee heads, structures, and installments",
    ),
    PermissionDef(
        "fees.view", "finance", "View student fee accounts and invoices", supports_scope=True
    ),
    PermissionDef("fees.collect", "finance", "Collect fee payments and issue receipts"),
    PermissionDef("fees.concessions.manage", "finance", "Apply fee discounts and concessions"),
    PermissionDef("fees.refund", "finance", "Process or request fee refunds"),
    PermissionDef("fees.refund.approve", "finance", "Approve fee refunds"),
    PermissionDef("expenses.manage", "finance", "Record and categorize school expenses"),
    PermissionDef("payroll.manage", "finance", "Prepare and finalize staff payroll"),
    PermissionDef(
        "finance.reports.view", "finance", "View reconciliation and financial ledger reports"
    ),
    # Operations
    PermissionDef("library.manage", "operations", "Manage library catalog, loans, and returns"),
    PermissionDef(
        "transport.manage", "operations", "Manage transport routes, vehicles, and assignments"
    ),
    PermissionDef("inventory.manage", "operations", "Manage school inventory items and stock"),
    # Communications & Notifications
    PermissionDef(
        "announcements.publish",
        "communications",
        "Publish school-wide or targeted announcements",
    ),
    PermissionDef("announcements.view", "communications", "View announcements"),
    PermissionDef(
        "messages.parent_teacher",
        "communications",
        "Communicate via parent-teacher threads",
        supports_scope=True,
    ),
    PermissionDef(
        "notifications.preferences.manage",
        "communications",
        "Configure notification preferences",
    ),
    # AI Assistant
    PermissionDef(
        "ai.assistant.query",
        "ai",
        "Query the RBAC-scoped AI School Assistant",
        supports_scope=True,
    ),
    PermissionDef("ai.usage.view", "ai", "View AI token usage logs"),
)

ALL_PERMISSION_CODES = {p.code for p in PERMISSION_CATALOG}

SYSTEM_ROLE_DEFINITIONS: dict[str, tuple[str, str, set[str]]] = {
    "super_admin": (
        "Platform Super Admin",
        "Global multi-tenant infrastructure, school administration, and full ERP controls",
        set(ALL_PERMISSION_CODES),
    ),
    "school_admin": (
        "School Administrator",
        "School operations, admissions, RBAC, staff & student attendance administration",
        {
            "settings.manage",
            "settings.view",
            "roles.manage",
            "users.manage",
            "audit.view",
            "students.view",
            "students.create",
            "students.update",
            "students.delete",
            "parents.manage",
            "parents.view",
            "teachers.manage",
            "teachers.view",
            "staff.manage",
            "staff.view",
            "academics.sessions.manage",
            "academics.classes.manage",
            "academics.subjects.manage",
            "academics.timetables.manage",
            "academics.timetables.view",
            "academics.syllabus.manage",
            "academics.syllabus.view",
            "attendance.student.mark",
            "attendance.student.view",
            "attendance.student.override",
            "attendance.staff.mark",
            "attendance.staff.view",
            "attendance.view",
            "attendance.mark",
            "homework.view",
            "materials.view",
            "exams.create",
            "exams.edit",
            "exams.view",
            "exams.grading.configure",
            "marks.enter",
            "marks.submit",
            "marks.review",
            "marks.approve",
            "results.publish",
            "marks.amend.request",
            "marks.amend.approve",
            "report_cards.generate",
            "report_cards.view",
            "analytics.school.view",
            "analytics.class.view",
            "analytics.student.view",
            "teachers.performance.view",
            "fees.structures.manage",
            "fees.view",
            "fees.collect",
            "fees.concessions.manage",
            "fees.refund",
            "fees.refund.approve",
            "expenses.manage",
            "payroll.manage",
            "finance.reports.view",
            "library.manage",
            "transport.manage",
            "inventory.manage",
            "announcements.publish",
            "announcements.view",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "principal": (
        "Principal",
        "School-wide academic intelligence, class/teacher analytics, attendance & exam approvals",
        {
            "settings.view",
            "audit.view",
            "students.view",
            "parents.view",
            "teachers.view",
            "staff.view",
            "academics.timetables.manage",
            "academics.timetables.view",
            "academics.syllabus.manage",
            "academics.syllabus.view",
            "attendance.student.view",
            "attendance.student.override",
            "attendance.staff.mark",
            "attendance.staff.view",
            "attendance.view",
            "homework.view",
            "materials.view",
            "exams.create",
            "exams.view",
            "exams.grading.configure",
            "marks.review",
            "marks.approve",
            "results.publish",
            "marks.amend.approve",
            "report_cards.generate",
            "report_cards.view",
            "analytics.school.view",
            "analytics.class.view",
            "analytics.student.view",
            "teachers.performance.view",
            "fees.view",
            "fees.refund.approve",
            "finance.reports.view",
            "announcements.publish",
            "announcements.view",
            "messages.parent_teacher",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "vice_principal": (
        "Vice Principal",
        "Academic supervision, syllabus completion, class comparisons & attendance analysis",
        {
            "settings.view",
            "students.view",
            "teachers.view",
            "staff.view",
            "academics.timetables.manage",
            "academics.timetables.view",
            "academics.syllabus.manage",
            "academics.syllabus.view",
            "attendance.student.view",
            "attendance.staff.view",
            "attendance.view",
            "homework.view",
            "materials.view",
            "exams.create",
            "exams.view",
            "marks.review",
            "report_cards.view",
            "analytics.school.view",
            "analytics.class.view",
            "analytics.student.view",
            "teachers.performance.view",
            "announcements.publish",
            "announcements.view",
            "messages.parent_teacher",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "teacher": (
        "Subject Teacher",
        "Assigned classes, student attendance marking, unit tests, homework & marks entry",
        {
            "students.view",
            "academics.timetables.view",
            "academics.syllabus.manage",
            "academics.syllabus.view",
            "attendance.student.mark",
            "attendance.student.view",
            "attendance.staff.view",
            "attendance.mark",
            "attendance.view",
            "homework.manage",
            "homework.view",
            "assignments.manage",
            "materials.upload",
            "materials.view",
            "exams.create",
            "exams.edit",
            "exams.view",
            "marks.enter",
            "marks.submit",
            "marks.amend.request",
            "report_cards.view",
            "analytics.class.view",
            "analytics.student.view",
            "teachers.performance.view",
            "announcements.view",
            "messages.parent_teacher",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "class_teacher": (
        "Class Teacher",
        "Homeroom student attendance, class trends, parent comms & class report prep",
        {
            "students.view",
            "parents.view",
            "academics.timetables.view",
            "academics.syllabus.manage",
            "academics.syllabus.view",
            "attendance.student.mark",
            "attendance.student.view",
            "attendance.staff.view",
            "attendance.mark",
            "attendance.view",
            "homework.manage",
            "homework.view",
            "assignments.manage",
            "materials.upload",
            "materials.view",
            "exams.create",
            "exams.edit",
            "exams.view",
            "marks.enter",
            "marks.submit",
            "marks.amend.request",
            "report_cards.generate",
            "report_cards.view",
            "analytics.class.view",
            "analytics.student.view",
            "teachers.performance.view",
            "announcements.view",
            "messages.parent_teacher",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "exam_controller": (
        "Examination Controller",
        "Schedules, grading scales, marks review, validation, publication & report cards",
        {
            "audit.view",
            "students.view",
            "academics.timetables.view",
            "academics.syllabus.manage",
            "academics.syllabus.view",
            "exams.create",
            "exams.edit",
            "exams.view",
            "exams.grading.configure",
            "marks.enter",
            "marks.review",
            "marks.approve",
            "results.publish",
            "marks.amend.request",
            "marks.amend.approve",
            "report_cards.generate",
            "report_cards.view",
            "analytics.school.view",
            "analytics.class.view",
            "analytics.student.view",
            "announcements.view",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "accountant": (
        "Accountant",
        "Fee structures, collection, receipts, concessions, refunds, expenses & reconciliation",
        {
            "audit.view",
            "students.view",
            "staff.view",
            "attendance.staff.view",
            "fees.structures.manage",
            "fees.view",
            "fees.collect",
            "fees.concessions.manage",
            "fees.refund",
            "expenses.manage",
            "payroll.manage",
            "finance.reports.view",
            "inventory.manage",
            "announcements.view",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "student": (
        "Student",
        "Personal academic progress, attendance, timetable, homework & published results",
        {
            "students.view",
            "academics.timetables.view",
            "academics.syllabus.view",
            "attendance.student.view",
            "attendance.view",
            "homework.view",
            "assignments.submit",
            "materials.view",
            "exams.view",
            "report_cards.view",
            "analytics.student.view",
            "fees.view",
            "announcements.view",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "parent": (
        "Parent / Guardian",
        "Linked child profiles, attendance alerts, performance graphs, fee receipts & messaging",
        {
            "students.view",
            "academics.timetables.view",
            "academics.syllabus.view",
            "attendance.student.view",
            "attendance.view",
            "homework.view",
            "materials.view",
            "exams.view",
            "report_cards.view",
            "analytics.student.view",
            "fees.view",
            "announcements.view",
            "messages.parent_teacher",
            "notifications.preferences.manage",
            "ai.assistant.query",
        },
    ),
    "librarian": (
        "Librarian",
        "Library catalog, circulation, and overdue fine management",
        {
            "students.view",
            "attendance.staff.view",
            "library.manage",
            "announcements.view",
            "notifications.preferences.manage",
        },
    ),
    "hr_manager": (
        "HR Manager",
        "Staff directory, teacher & staff attendance, and payroll preparation",
        {
            "teachers.manage",
            "teachers.view",
            "staff.manage",
            "staff.view",
            "attendance.staff.mark",
            "attendance.staff.view",
            "payroll.manage",
            "announcements.view",
            "notifications.preferences.manage",
        },
    ),
    "transport_manager": (
        "Transport Manager",
        "Transport routes, fleet, and student transport rosters",
        {
            "students.view",
            "attendance.staff.view",
            "transport.manage",
            "announcements.view",
            "notifications.preferences.manage",
        },
    ),
    "receptionist": (
        "Receptionist",
        "Front-desk inquiries, admissions intake, and daily attendance desk",
        {
            "students.create",
            "students.view",
            "attendance.student.view",
            "attendance.staff.view",
            "announcements.view",
            "notifications.preferences.manage",
        },
    ),
}


async def ensure_rbac_catalog(session: AsyncSession) -> None:
    """Idempotently seed all atomic permissions and system role templates."""
    existing_perms = {
        p.code: p for p in (await session.execute(select(Permission))).scalars().all()
    }
    for perm_def in PERMISSION_CATALOG:
        if perm_def.code not in existing_perms:
            perm = Permission(
                code=perm_def.code,
                domain=perm_def.domain,
                description=perm_def.description,
                supports_scope=perm_def.supports_scope,
            )
            session.add(perm)
            existing_perms[perm_def.code] = perm
    await session.flush()

    existing_sys_roles = {
        r.slug: r
        for r in (
            await session.execute(select(Role).where(Role.school_id.is_(None)))
        )
        .scalars()
        .all()
    }
    for slug, (name, description, perm_codes) in SYSTEM_ROLE_DEFINITIONS.items():
        role = existing_sys_roles.get(slug)
        if role is None:
            role = Role(
                school_id=None,
                slug=slug,
                name=name,
                description=description,
                workspace_type=slug,
                is_system=True,
                is_active=True,
            )
            session.add(role)
            await session.flush()
            existing_sys_roles[slug] = role

        current_perm_ids = set(
            (
                await session.execute(
                    select(RolePermission.permission_id).where(
                        RolePermission.role_id == role.id
                    )
                )
            )
            .scalars()
            .all()
        )
        for code in perm_codes:
            perm_id = existing_perms[code].id
            if perm_id not in current_perm_ids:
                session.add(RolePermission(role_id=role.id, permission_id=perm_id))
    await session.flush()
