# Testing Strategy — ScholaOS

## 1. Automated Test Pyramid

| Layer | Tools | Execution Target |
| --- | --- | --- |
| **Backend Unit & Domain** | Pytest | Argon2id, JWT, Decimal finance math, analytics normalization, insufficient-data rules |
| **Backend Integration & Security** | Pytest + `httpx.AsyncClient` + real PostgreSQL (`erp_test`) + real Redis | Auth rotation/reuse revocation, Alembic migrations, PostgreSQL RLS, RBAC & scopes, attendance sync, exam workflow |
| **Web Component & Client** | Vitest + React Testing Library + `jsdom` | Login form validation, API client auto-refresh, distinct role workspace isolation |
| **Web End-to-End** | Playwright (Phase 8) | Real multi-role user journeys against live backend & Next.js |
| **Mobile Unit & Widget** | `flutter test` (`flutter_test`, Riverpod container overrides) | `AuthNotifier`, Dio interceptor, distinct `RoleWorkspaceConfig`, `LoginScreen`, offline attendance outbox |

## 2. Ten Mandatory Critical Verification Scenarios

Every relevant phase must prove the following scenarios via automated negative and positive tests:

1. **Teacher Scope Isolation**: Teacher A cannot view, mark attendance for, or enter marks in Teacher B's unassigned class.
2. **Student Record Isolation**: Student A cannot access Student B's marks, attendance, fees, or analytics.
3. **Parent Linking Isolation**: Parent A cannot view an unlinked child's records, attendance, or receipts.
4. **Multi-Tenant Isolation**: Any user in School A cannot read or mutate School B's records (tested at both API and PostgreSQL RLS layers).
5. **Exam Approval Gate**: Unapproved assessments (`draft`/`submitted`/`reviewed`) cannot be published (`409`/`403`).
6. **Immutable Published Marks**: Published marks reject direct `PUT`/`PATCH` edits at both API and DB trigger levels; only `mark_amendments` succeeds.
7. **Decimal Financial Precision**: Fee installments, concessions, payments, refunds, and double-entry ledger totals balance to exact `Decimal("0.00")` with zero float drift.
8. **Historical Graph Accuracy**: Performance trends reflect normalized scores (`marks / max_marks * 100`) across chronological dates and respect `insufficient_data`.
9. **Missing Marks != Zero**: Missing or absent students have `marks_obtained = NULL` and do not pull down earned averages as `0`.
10. **Unauthorized Request Rejection**: Missing, expired, revoked, or under-privileged tokens always fail closed (`401`/`403`).

## 3. Verification Policy

- No phase is marked complete until all automated checks (`pytest`, `ruff`, `npm run typecheck`, `npm test`, `npm run build`, `flutter analyze`, `flutter test`) pass against real dependencies with zero skipped or weakened assertions.
- Actual command outputs are recorded in `TEST_REPORT.md` after every phase.
