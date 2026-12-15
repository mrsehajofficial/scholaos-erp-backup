# API Documentation — ScholaOS (`/api/v1`)

## 1. API Conventions

- **Base Prefix**: `/api/v1`
- **Content-Type**: `application/json; charset=utf-8` (errors return `application/problem+json` per RFC 7807)
- **Authentication**: `Authorization: Bearer <access_jwt>`
- **Tracing**: Every response includes `X-Request-ID`
- **Idempotency**: Financial payments, refunds, and offline attendance sync accept `Idempotency-Key`
- **Pagination**: `?page=1&page_size=25` returning `{ "items": [...], "total": int, "page": int, "page_size": int }`
- **OpenAPI**: Live interactive schema at `/api/docs` and `/api/openapi.json` (disabled or auth-gated in hardened prod if desired)

### Standard RFC 7807 Error Format

```json
{
  "type": "https://scholaos.dev/errors/invalid-credentials",
  "title": "Authentication Failed",
  "status": 401,
  "detail": "Invalid email or password.",
  "instance": "/api/v1/auth/login",
  "request_id": "8e8a4f2c-..."
}
```

---

## 2. Phase 1 Implemented Endpoints

### Health (`/api/v1/health`)
- `GET /api/v1/health/live` — Process liveness (`200 OK`, `{ "status": "ok", "service": "scholaos-api", "version": "0.1.0" }`).
- `GET /api/v1/health/ready` — Verifies live PostgreSQL (`SELECT 1`) and Redis (`PING`) connections (`200 OK` or `503 Service Unavailable`).

### Authentication (`/api/v1/auth`)
- `POST /api/v1/auth/login`
  - **Body**: `{ "email": string, "password": string, "school_slug": string | null, "device_info": string | null }`
  - **Behavior**: Verifies Argon2id hash, enforces Redis rate limit (`429`) and 5-attempt lockout (`423`), checks active school (`403`), issues short-lived JWT access token + opaque rotating refresh token + distinct `workspace` profile.
- `POST /api/v1/auth/refresh`
  - **Body**: `{ "refresh_token": string }`
  - **Behavior**: Rotates refresh token. If an already-rotated or revoked token is presented (**reuse detection**), immediately revokes the entire token `family_id` and returns `401`.
- `POST /api/v1/auth/logout`
  - **Body**: `{ "refresh_token": string | null }`
  - **Behavior**: Revokes the supplied refresh token and adds the active access token `jti` to the Redis blocklist until expiry.
- `POST /api/v1/auth/logout-all`
  - **Behavior**: Revokes all refresh tokens belonging to the authenticated user and blocklists current access token `jti`.
- `GET /api/v1/auth/me`
  - **Response**: User profile, bound school summary/branding (or `null` for Platform Super Admin), `primary_role`, and distinct `workspace` configuration (`route`, `display_name`, `accent_token`, `navigation`).
- `POST /api/v1/auth/password/change`
  - **Body**: `{ "current_password": string, "new_password": string }`
  - **Behavior**: Enforces password policy, re-hashes with Argon2id, revokes all active refresh token families.

---

## 2B. Phase 2 Implemented Endpoints (Multi-Tenancy, RBAC, Users & Audit)

### Platform Tenancy (`/api/v1/platform/schools`) — Super Admin Only
- `GET /api/v1/platform/schools` — Paginated tenant list with user counts & status filter.
- `POST /api/v1/platform/schools` — Create school tenant, default `school_settings`, optional initial `school_admin` + `UserRole`, and audit record.
- `PATCH /api/v1/platform/schools/{school_id}` — Update school name, currency, timezone, or branding (audited).
- `POST /api/v1/platform/schools/{school_id}/status` — Transition status (`active`, `suspended`, `deactivated`) (audited).

### School Configuration (`/api/v1/school/settings`)
- `GET /api/v1/school/settings` — Read active tenant configuration (`attendance_mode`: `daily | period | both`, locale, exam config).
- `PATCH /api/v1/school/settings` — Requires `settings.manage`; updates `attendance_mode`, currency, timezone, branding (audited).

### School Users (`/api/v1/users`) — Requires `users.manage`
- `GET /api/v1/users` — List school-scoped users via PostgreSQL RLS.
- `POST /api/v1/users` — Provision user with Argon2id password, role assignment, and optional scopes (audited).
- `PATCH /api/v1/users/{user_id}` — Update user profile or activation state within caller's school (audited).

### RBAC & Delegations (`/api/v1/rbac`)
- `GET /api/v1/rbac/permissions` — Full catalog of 76 atomic permissions.
- `GET /api/v1/rbac/roles` — Requires `roles.manage`; lists system templates + school custom roles.
- `POST /api/v1/rbac/roles` — Requires `roles.manage`; creates custom school role with selected permissions (audited).
- `PUT /api/v1/rbac/roles/{role_id}/permissions` & `DELETE /api/v1/rbac/roles/{role_id}` — Manage custom roles; system templates protected (`403`).
- `POST /api/v1/rbac/users/{user_id}/roles` — Assign role and scopes (`school|class|section|subject|student`) (audited).
- `POST /api/v1/rbac/users/{user_id}/overrides` — Add `allow` or `deny` permission override (audited).
- `POST /api/v1/rbac/delegations` & `POST /api/v1/rbac/delegations/{delegation_id}/revoke` — Time-bounded temporary delegation lifecycle (audited).

### Immutable Audit Logs (`/api/v1/audit`) — Requires `audit.view`
- `GET /api/v1/audit` — Paginated audit log feed filtered by PostgreSQL RLS (`school_id` for school users; optional `school_id` filter for Super Admin).

---

## 3. Full Platform Module Catalog (Phases 2–7)

| Module | Prefix | Key Endpoints |
| --- | --- | --- |
| **Platform Tenancy** | `/api/v1/platform` | `/schools` CRUD & status transitions, `/plans`, `/subscriptions`, `/health-metrics`, `/ai-config`, `/audit-logs`, `/backups` |
| **RBAC** | `/api/v1/rbac` | `/roles`, `/permissions`, `/users/{id}/roles`, `/users/{id}/scopes`, `/users/{id}/overrides`, `/delegations` |
| **Users** | `/api/v1/users` | School user directory, provisioning, activation |
| **Academics & People** | `/api/v1/academics` | `/sessions`, `/classes`, `/sections`, `/subjects`, `/allocations`, `/students`, `/admissions`, `/parents`, `/parents/{id}/children`, `/teachers`, `/staff`, `/timetables`, `/syllabus`, `/homework`, `/assignments`, `/materials` |
| **Attendance (Students + Staff)** | `/api/v1/attendance` | `POST /students/mark`, `POST /students/sync` (offline conflict check), `GET /students/class/{section_id}`, `GET /students/{id}`, `POST /staff/mark`, `GET /staff` |
| **Examinations** | `/api/v1/examinations` | `/grading-systems`, `/assessment-types`, `/exams`, `/assessments`, `PUT /assessments/{id}/marks`, `POST /assessments/{id}/{submit,review,approve,publish}`, `POST /marks/{id}/amendments` |
| **Academic Analytics** | `/api/v1/analytics` | `/students/{id}/{overview,history,subjects,topics,attendance-correlation}`, `/classes/{id}/overview`, `/classes/compare`, `/teachers/{id}/performance`, `/school/overview` |
| **Report Cards** | `/api/v1/report-cards` | `/templates`, `POST /generate`, `GET /jobs/{id}`, `GET /students/{id}`, `GET /{id}/download` |
| **Finance** | `/api/v1/finance` | `/fee-heads`, `/fee-structures`, `/invoices`, `/payments`, `/receipts/{id}`, `/concessions`, `/refunds`, `/expenses`, `/payroll`, `/reports/reconciliation` |
| **Operations** | `/api/v1/operations` | `/library/{books,loans}`, `/transport/{routes,vehicles,assignments}`, `/inventory/{items,transactions}` |
| **Notifications & Comms** | `/api/v1/notifications` | `/inbox`, `/mark-read`, `/preferences`, `/devices`, `/announcements`, `/messages` |
| **AI Assistant** | `/api/v1/ai` | `POST /conversations`, `POST /conversations/{id}/messages`, `GET /conversations`, `GET /usage` |
| **Audit** | `/api/v1/audit` | Searchable school-scoped audit log queries & exports |
