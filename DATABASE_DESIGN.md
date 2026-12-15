# Database Design — ScholaOS (PostgreSQL 16+)

## 1. Design Principles

- **Primary Keys**: `UUID` (`gen_random_uuid()` / Python `uuid4`), avoiding enumerable sequential IDs.
- **Multi-Tenant Structural Integrity**: Every tenant-owned table includes `school_id UUID NOT NULL`. Inter-table tenant references use composite foreign keys `(school_id, target_id)` plus PostgreSQL Row-Level Security (`RLS`).
- **Monetary & Numeric Precision**: All currency columns use `NUMERIC(14, 2)` (never `FLOAT`/`DOUBLE PRECISION`). Marks, weights, and percentages use `NUMERIC(7, 2)`.
- **Historical Preservation**: Academic records, enrollments across sessions, published marks, financial ledgers, and audit logs are never overwritten destructively.
- **Naming Convention**: Deterministic SQLAlchemy constraint names (`pk_`, `fk_`, `uq_`, `ix_`, `ck_`) for reliable Alembic downgrades.

## 2. Entity-Relationship Overview

```mermaid
erDiagram
    SCHOOLS ||--o{ USERS : owns
    SCHOOLS ||--o{ ROLES : defines
    SCHOOLS ||--o{ ACADEMIC_SESSIONS : has
    SCHOOLS ||--o{ STUDENTS : enrolls
    SCHOOLS ||--o{ STAFF : employs

    USERS ||--o{ REFRESH_TOKENS : holds
    USERS ||--o{ USER_ROLES : assigned
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : cataloged
    USERS ||--o{ USER_PERMISSION_OVERRIDES : overrides
    USER_ROLES ||--o{ USER_ROLE_SCOPES : scoped_to

    STUDENTS ||--o{ STUDENT_PARENT_LINKS : linked
    PARENTS ||--o{ STUDENT_PARENT_LINKS : linked
    STUDENTS ||--o{ ENROLLMENTS : enrolled_in
    ACADEMIC_SESSIONS ||--o{ ENROLLMENTS : during
    CLASSES ||--o{ SECTIONS : divided_into
    SECTIONS ||--o{ ENROLLMENTS : contains
    SECTIONS ||--o{ CLASS_SUBJECTS : taught
    SUBJECTS ||--o{ CLASS_SUBJECTS : covers
    TEACHERS ||--o{ CLASS_SUBJECTS : teaches

    STUDENTS ||--o{ ATTENDANCE_RECORDS : marks_daily_or_period
    STAFF ||--o{ STAFF_ATTENDANCE_RECORDS : marks_checkin

    ASSESSMENTS ||--o{ MARKS : records
    ASSESSMENTS ||--o{ ASSESSMENT_TOPIC_COVERAGE : tests
    SYLLABUS_TOPICS ||--o{ ASSESSMENT_TOPIC_COVERAGE : mapped_to
    MARKS ||--o{ MARK_AMENDMENTS : audited_by
    ASSESSMENTS ||--o{ ASSESSMENT_WORKFLOW_EVENTS : transitions

    STUDENTS ||--o{ STUDENT_FEE_ACCOUNTS : billed
    STUDENT_FEE_ACCOUNTS ||--o{ INVOICES : receives
    INVOICES ||--o{ PAYMENTS : settled_by
    PAYMENTS ||--o{ REFUNDS : refunded_by
```

## 3. Complete Table Inventory (49 Normalized Tables)

### Domain A — Platform & Multi-Tenancy (5 tables)
1. **`schools`**: `id (PK)`, `name`, `slug (UQ)`, `code (UQ)`, `status (active|suspended|deactivated)`, `currency_code`, `timezone`, `branding_json (JSONB)`, `retention_policy_days`, `created_at`, `updated_at`.
2. **`subscription_plans`**: `id (PK)`, `code (UQ)`, `name`, `max_students`, `max_storage_mb`, `monthly_ai_token_limit`, `features_json (JSONB)`, `price_monthly NUMERIC(14,2)`, `is_active`.
3. **`school_subscriptions`**: `id (PK)`, `school_id (FK schools)`, `plan_id (FK subscription_plans)`, `status`, `starts_at`, `ends_at`, `created_at`.
4. **`school_settings`**: `id (PK)`, `school_id (UQ FK schools)`, `exam_workflow_config (JSONB)`, `attendance_mode (daily|period|both)`, `academic_calendar_json (JSONB)`, `notification_defaults (JSONB)`.
5. **`feature_flags`**: `id (PK)`, `school_id (nullable FK schools)`, `flag_key`, `enabled`, `config_json (JSONB)`, unique `(school_id, flag_key)`.

### Domain B — Authentication & Security (3 tables)
6. **`users`**: `id (PK)`, `school_id (nullable FK schools)`, `email`, `password_hash` (Argon2id), `full_name`, `phone`, `primary_role`, `is_active`, `is_platform_admin`, `failed_login_attempts`, `locked_until`, `password_changed_at`, `last_login_at`, `created_at`, `updated_at`.
   - Partial unique index `uq_users_school_email` on `(school_id, lower(email)) WHERE school_id IS NOT NULL`.
   - Partial unique index `uq_users_platform_email` on `(lower(email)) WHERE school_id IS NULL`.
   - Check constraint `ck_users_platform_tenant`: `(is_platform_admin = true AND school_id IS NULL) OR (is_platform_admin = false AND school_id IS NOT NULL)`.
7. **`refresh_tokens`**: `id (PK)`, `user_id (FK users)`, `school_id (nullable FK schools)`, `family_id (UUID, indexed)`, `token_hash (char 64 UQ)`, `device_info`, `ip_address`, `expires_at`, `rotated_at`, `revoked_at`, `revoked_reason`, `created_at`.
8. **`mfa_recovery_codes`**: `id (PK)`, `user_id (FK users)`, `code_hash`, `used_at`, `created_at`.

### Domain C — Advanced RBAC & Delegation (7 tables)
9. **`permissions`**: `id (PK)`, `code (UQ)`, `domain`, `description`, `supports_scope (boolean)`.
10. **`roles`**: `id (PK)`, `school_id (nullable FK schools)`, `slug`, `name`, `description`, `workspace_type`, `is_system`, `is_active`, unique `(school_id, slug)`.
11. **`role_permissions`**: `role_id (FK roles)`, `permission_id (FK permissions)`, composite PK `(role_id, permission_id)`.
12. **`user_roles`**: `id (PK)`, `school_id (FK)`, `user_id`, `role_id`, `assigned_by`, `created_at`.
13. **`user_role_scopes`**: `id (PK)`, `school_id (FK)`, `user_role_id (FK user_roles)`, `scope_type (school|class|section|subject|student)`, `scope_id (nullable UUID)`.
14. **`user_permission_overrides`**: `id (PK)`, `school_id (FK)`, `user_id`, `permission_id`, `effect (allow|deny)`, `scope_type`, `scope_id`, `reason`, `granted_by`, `expires_at`.
15. **`delegated_permissions`**: `id (PK)`, `school_id (FK)`, `grantor_user_id`, `grantee_user_id`, `permission_id`, `scope_type`, `scope_id`, `starts_at`, `expires_at`, `revoked_at`, `reason`, `CHECK (expires_at > starts_at)`.

### Domain D — People: Students, Parents, Teachers & Staff (5 tables)
16. **`students`**: `id (PK)`, `school_id (FK)`, `user_id (nullable FK users)`, `admission_no`, `full_name`, `date_of_birth`, `gender`, `guardian_emergency_phone`, `admission_date`, `status (active|graduated|transferred|withdrawn)`, `anonymized_at`, composite `UQ (school_id, id)`, `UQ (school_id, admission_no)`.
17. **`parents`**: `id (PK)`, `school_id (FK)`, `user_id (FK users)`, `full_name`, `phone`, `email`, `occupation`, composite `UQ (school_id, id)`.
18. **`student_parent_links`**: `id (PK)`, `school_id (FK)`, `student_id`, `parent_id`, `relationship`, `is_primary_contact`, `can_view_finance`, `can_pickup`, `UQ (school_id, student_id, parent_id)`.
19. **`staff`**: `id (PK)`, `school_id (FK)`, `user_id (nullable FK users)`, `employee_code`, `full_name`, `department`, `designation`, `joining_date`, `employment_status`, `base_salary NUMERIC(14,2)`, `UQ (school_id, employee_code)`, composite `UQ (school_id, id)`.
20. **`teachers`**: `id (PK)`, `school_id (FK)`, `staff_id (FK staff)`, `user_id (FK users)`, `qualification`, `specialization`, composite `UQ (school_id, id)`.

### Domain E — Academics & Comprehensive Attendance (15 tables)
21. **`academic_sessions`**: `id (PK)`, `school_id`, `name`, `start_date`, `end_date`, `is_active`, partial `UQ (school_id) WHERE is_active = true`, `CHECK (end_date > start_date)`.
22. **`classes`**: `id (PK)`, `school_id`, `name`, `numeric_order`, `UQ (school_id, name)`.
23. **`sections`**: `id (PK)`, `school_id`, `class_id`, `name`, `class_teacher_id (nullable FK teachers)`, `capacity`, `UQ (school_id, class_id, name)`.
24. **`subjects`**: `id (PK)`, `school_id`, `code`, `name`, `subject_type (core|elective|lab|co_curricular)`, `UQ (school_id, code)`.
25. **`class_subjects`**: `id (PK)`, `school_id`, `academic_session_id`, `section_id`, `subject_id`, `teacher_id`, `weekly_periods`, `UQ (school_id, academic_session_id, section_id, subject_id)`.
26. **`enrollments`**: `id (PK)`, `school_id`, `academic_session_id`, `student_id`, `section_id`, `roll_number`, `status (active|promoted|dropped)`, `UQ (school_id, academic_session_id, student_id)`.
27. **`timetables`** & 28. **`timetable_slots`**: Session/section weekly schedules mapping `day_of_week`, `start_time`, `end_time`, `class_subject_id`, `room_label` with exclusion/overlap validation.
29. **`syllabus_topics`**: `id (PK)`, `school_id`, `subject_id`, `class_id`, `academic_session_id`, `title`, `unit_code`, `planned_hours`, `completion_status (not_started|in_progress|completed)`, `completed_at`.
30. **`attendance_records` (Student Attendance)**: `id (PK)`, `school_id`, `academic_session_id`, `section_id`, `student_id`, `class_subject_id (nullable for daily homeroom)`, `attendance_date`, `status (present|absent|late|excused|half_day)`, `remarks`, `marked_by_user_id`, `sync_version (INT DEFAULT 1)`, `client_updated_at`, `source_device_id`, `created_at`, `updated_at`.
    - Partial unique indexes for daily `(school_id, student_id, attendance_date) WHERE class_subject_id IS NULL` and period `(school_id, student_id, attendance_date, class_subject_id) WHERE class_subject_id IS NOT NULL`.
31. **`staff_attendance_records` (Teacher & Staff Attendance)**: `id (PK)`, `school_id`, `staff_id`, `attendance_date`, `status (present|late|half_day|on_leave|absent)`, `check_in_at`, `check_out_at`, `leave_type`, `remarks`, `recorded_by_user_id`, `UQ (school_id, staff_id, attendance_date)`.
32. **`homework`**: `id (PK)`, `school_id`, `class_subject_id`, `title`, `instructions`, `due_date`, `attachment_key`, `created_by_user_id`.
33. **`assignments`**: `id (PK)`, `school_id`, `class_subject_id`, `title`, `description`, `max_score NUMERIC(7,2)`, `due_at`, `created_by_user_id`.
34. **`assignment_submissions`**: `id (PK)`, `school_id`, `assignment_id`, `student_id`, `submitted_at`, `attachment_key`, `score NUMERIC(7,2)`, `feedback`, `graded_by_user_id`.
35. **`learning_materials`**: `id (PK)`, `school_id`, `class_subject_id`, `syllabus_topic_id (nullable)`, `title`, `material_type`, `storage_key`, `uploaded_by_user_id`.

### Domain F — Examinations & Immutable Amendments (9 tables)
36. **`grading_systems`** & 37. **`grading_bands`**: Configurable per-school grade scales (`min_pct`, `max_pct`, `grade_label`, `grade_point`, `is_passing`).
38. **`assessment_types`**: Configurable types covering daily practice, weekly, unit, monthly, periodic, midterm, half-yearly, annual, practical, project, subject-specific.
39. **`examinations`**: `id (PK)`, `school_id`, `academic_session_id`, `grading_system_id`, `name`, `start_date`, `end_date`, `status`.
40. **`assessments`**: `id (PK)`, `school_id`, `examination_id (nullable)`, `academic_session_id`, `assessment_type_id`, `section_id`, `subject_id`, `assigned_teacher_id`, `name`, `max_marks NUMERIC(7,2) CHECK (max_marks > 0)`, `passing_marks NUMERIC(7,2) CHECK (passing_marks >= 0 AND passing_marks <= max_marks)`, `assessment_date`, `difficulty_level (easy|moderate|challenging|rigorous)`, `difficulty_weight NUMERIC(4,2)`, `syllabus_coverage_pct NUMERIC(5,2)`, `status (draft|submitted|reviewed|approved|published)`, `published_at`, `published_by`.
41. **`assessment_topic_coverage`**: `(school_id, assessment_id, syllabus_topic_id, max_marks_share NUMERIC(7,2))`.
42. **`marks`**: `id (PK)`, `school_id`, `assessment_id`, `student_id`, `status (present|absent|exempted|missing)`, `marks_obtained NUMERIC(7,2)`, `remarks`, `entered_by`, `updated_at`, `UQ (school_id, assessment_id, student_id)`.
    - **Missing vs. Zero Guard**: `CHECK ((status = 'present' AND marks_obtained IS NOT NULL AND marks_obtained >= 0) OR (status IN ('absent','exempted','missing') AND marks_obtained IS NULL))`.
    - **Immutability Trigger**: PostgreSQL `BEFORE UPDATE OR DELETE` trigger prevents modifying `marks` when parent `assessments.status = 'published'` unless `SET LOCAL app.allow_mark_amendment = 'true'` inside an approved `mark_amendments` service transaction.
43. **`assessment_workflow_events`**: Audit trail of every `submit`, `review`, `reject`, `approve`, `publish` action.
44. **`mark_amendments`**: `id (PK)`, `school_id`, `mark_id`, `previous_status`, `previous_marks`, `new_status`, `new_marks`, `reason`, `requested_by`, `approved_by`, `status (pending|approved|rejected)`, `created_at`, `resolved_at`.

### Domain G — Analytics & PDF Report Cards (6 tables)
45. **`student_analytics_snapshots`**, 46. **`student_topic_mastery`**, 47. **`class_analytics_snapshots`**, 48. **`teacher_analytics_snapshots`**, 49. **`report_card_templates`**, 50. **`report_cards`** (stores `s3_pdf_key`, `s3_chart_key`, `snapshot_json`, `generated_at`, `published_at`).

### Domain H — Finance & School Operations (20 tables)
- `fee_heads`, `fee_structures`, `fee_structure_items`, `student_fee_accounts`, `invoices`, `invoice_lines`, `concessions`, `payments` (unique `(school_id, idempotency_key)`), `refunds` (approval-gated), `financial_ledger_entries` (immutable debit/credit rows), `expenses`, `payroll_runs`, `payroll_slips`, `library_books`, `library_loans`, `transport_routes`, `transport_vehicles`, `student_transport_assignments`, `inventory_items`, `inventory_transactions`.

### Domain I — Notifications, Messaging, AI & Audit (10 tables)
- `notifications`, `notification_deliveries`, `notification_preferences`, `device_tokens`, `announcements`, `parent_teacher_messages`, `ai_conversations`, `ai_messages`, `ai_usage_logs`, `audit_logs` (append-only; `UPDATE` and `DELETE` revoked for `erp_app`).

## 4. Row-Level Security (RLS) Policy Template

Applied to every tenant-owned table from Phase 2 onward:

```sql
ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;
ALTER TABLE <table_name> FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_<table_name> ON <table_name>
USING (
    current_setting('app.is_platform_admin', true) = 'true'
    OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
)
WITH CHECK (
    current_setting('app.is_platform_admin', true) = 'true'
    OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
);
```
