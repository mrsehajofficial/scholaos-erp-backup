from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class RoleWorkspaceMeta:
    role: str
    display_name: str
    workspace_route: str
    accent_token: str
    headline: str
    navigation_modules: tuple[str, ...]


ROLE_WORKSPACES: dict[str, RoleWorkspaceMeta] = {
    "super_admin": RoleWorkspaceMeta(
        role="super_admin",
        display_name="Platform Super Admin",
        workspace_route="/workspace/super-admin",
        accent_token="violet",
        headline="Multi-School Infrastructure, Subscriptions & Global Governance",
        navigation_modules=(
            "platform_overview",
            "schools",
            "subscriptions",
            "system_health",
            "ai_configuration",
            "global_audit_logs",
            "backups",
        ),
    ),
    "school_admin": RoleWorkspaceMeta(
        role="school_admin",
        display_name="School Administrator",
        workspace_route="/workspace/school-admin",
        accent_token="indigo",
        headline="School Operations, Admissions, Attendance Administration & RBAC",
        navigation_modules=(
            "school_overview",
            "admissions_students",
            "teachers_staff",
            "classes_sections",
            "student_staff_attendance",
            "examinations_admin",
            "fees_config",
            "roles_permissions",
            "school_settings",
        ),
    ),
    "principal": RoleWorkspaceMeta(
        role="principal",
        display_name="Principal",
        workspace_route="/workspace/principal",
        accent_token="emerald",
        headline="School-Wide Academic Intelligence, Attendance & Executive Approvals",
        navigation_modules=(
            "academic_intelligence",
            "class_comparisons",
            "teacher_analytics",
            "attendance_overview",
            "result_approvals",
            "interventions",
            "announcements",
            "ai_assistant",
        ),
    ),
    "vice_principal": RoleWorkspaceMeta(
        role="vice_principal",
        display_name="Vice Principal",
        workspace_route="/workspace/vice-principal",
        accent_token="teal",
        headline="Academic Supervision, Syllabus Completion & Class Comparisons",
        navigation_modules=(
            "supervision_overview",
            "syllabus_progress",
            "class_comparisons",
            "attendance_analysis",
            "exam_monitoring",
            "teacher_oversight",
        ),
    ),
    "teacher": RoleWorkspaceMeta(
        role="teacher",
        display_name="Subject Teacher",
        workspace_route="/workspace/teacher",
        accent_token="blue",
        headline="Daily Classes, Student Attendance Marking, Homework & Marks Entry",
        navigation_modules=(
            "my_classes",
            "mark_attendance",
            "homework_assignments",
            "assessments_marks",
            "class_analytics",
            "syllabus_materials",
            "parent_messages",
            "my_attendance",
        ),
    ),
    "class_teacher": RoleWorkspaceMeta(
        role="class_teacher",
        display_name="Class Teacher",
        workspace_route="/workspace/class-teacher",
        accent_token="sky",
        headline="Homeroom Student Attendance, Class Trends & Parent Communication",
        navigation_modules=(
            "homeroom_overview",
            "homeroom_attendance",
            "student_performance",
            "assignments_tracking",
            "class_reports",
            "parent_messages",
            "my_attendance",
        ),
    ),
    "exam_controller": RoleWorkspaceMeta(
        role="exam_controller",
        display_name="Examination Controller",
        workspace_route="/workspace/exam-controller",
        accent_token="amber",
        headline="Examination Schedules, Marks Validation, Approvals & Report Cards",
        navigation_modules=(
            "exam_schedules",
            "grading_systems",
            "marks_review_queue",
            "missing_marks_audit",
            "result_publication",
            "report_cards",
        ),
    ),
    "accountant": RoleWorkspaceMeta(
        role="accountant",
        display_name="Accountant",
        workspace_route="/workspace/accountant",
        accent_token="green",
        headline="Fee Structures, Collection, Receipts, Expenses & Financial Ledger",
        navigation_modules=(
            "finance_overview",
            "fee_collection",
            "invoices_balances",
            "receipts_concessions",
            "refunds",
            "expenses_payroll",
            "reconciliation",
        ),
    ),
    "student": RoleWorkspaceMeta(
        role="student",
        display_name="Student",
        workspace_route="/workspace/student",
        accent_token="cyan",
        headline="My Academic Journey, Subject Mastery, Attendance & Homework",
        navigation_modules=(
            "my_progress",
            "my_results",
            "my_attendance",
            "my_timetable",
            "my_homework",
            "learning_resources",
            "ai_study_guide",
        ),
    ),
    "parent": RoleWorkspaceMeta(
        role="parent",
        display_name="Parent / Guardian",
        workspace_route="/workspace/parent",
        accent_token="rose",
        headline="Linked Children Progress, Attendance Alerts, Results & Fee Receipts",
        navigation_modules=(
            "child_switcher_overview",
            "child_attendance",
            "child_results_graphs",
            "child_homework",
            "child_fees_receipts",
            "teacher_messages",
            "announcements",
        ),
    ),
    "librarian": RoleWorkspaceMeta(
        role="librarian",
        display_name="Librarian",
        workspace_route="/workspace/librarian",
        accent_token="orange",
        headline="Library Catalog, Book Circulation & Overdue Management",
        navigation_modules=("catalog", "issue_return", "overdue_fines", "my_attendance"),
    ),
    "hr_manager": RoleWorkspaceMeta(
        role="hr_manager",
        display_name="HR Manager",
        workspace_route="/workspace/hr-manager",
        accent_token="purple",
        headline="Staff Directory, Teacher & Staff Attendance & Payroll Preparation",
        navigation_modules=(
            "staff_directory",
            "staff_attendance",
            "leave_management",
            "payroll_prep",
        ),
    ),
    "transport_manager": RoleWorkspaceMeta(
        role="transport_manager",
        display_name="Transport Manager",
        workspace_route="/workspace/transport-manager",
        accent_token="yellow",
        headline="Bus Routes, Fleet Management & Student Transport Rosters",
        navigation_modules=("routes", "vehicles", "student_assignments", "my_attendance"),
    ),
    "receptionist": RoleWorkspaceMeta(
        role="receptionist",
        display_name="Receptionist",
        workspace_route="/workspace/receptionist",
        accent_token="stone",
        headline="Front Desk Inquiries, Admissions Intake & Daily Attendance Desk",
        navigation_modules=(
            "admissions_inquiries",
            "daily_attendance_desk",
            "announcements",
            "my_attendance",
        ),
    ),
    "printing_staff": RoleWorkspaceMeta(
        role="printing_staff",
        display_name="Printing Staff",
        workspace_route="/workspace/printing-staff",
        accent_token="slate",
        headline="School Printing & Photocopy Queue",
        navigation_modules=("printing_register", "profile"),
    ),
}


def get_role_workspace(role: str) -> RoleWorkspaceMeta:
    """Return distinct workspace metadata for a role, falling back to a safe custom profile."""
    if role in ROLE_WORKSPACES:
        return ROLE_WORKSPACES[role]
    return RoleWorkspaceMeta(
        role=role,
        display_name=role.replace("_", " ").title(),
        workspace_route=f"/workspace/{role.replace('_', '-')}",
        accent_token="slate",
        headline="Custom School Role Workspace",
        navigation_modules=("assigned_modules", "my_attendance"),
    )
