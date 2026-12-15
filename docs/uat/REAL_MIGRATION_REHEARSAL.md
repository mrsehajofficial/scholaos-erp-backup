# Real Data Migration Rehearsal — Status & Runbook

**Current Rehearsal Status:** **BLOCKED — Official School Exports Not Yet Provided**

Per Phase 7 Rule 3:
> *"Do not use synthetic records as evidence of real migration success. If exports are unavailable, document the blocker and prepare the process without pretending the rehearsal happened."*

---

## 1. Blocker Summary
- No official `CSV`, `XLSX`, `JSON`, or `SQL` data exports from `https://cis.gurukulerp.in` (Cosmonaut International School, session `2026-27`) are currently available in the workspace.
- Previous validation in `docs/legacy_erp/MIGRATION_VALIDATION_REPORT.md` used **synthetic test fixtures only** to verify the migration engine code paths and must **not** be treated as a real school data rehearsal.

## 2. Staging Rehearsal Procedure (Ready to Execute Once Exports Arrive)
1. **Export from Gurukul 2.0 (`cis.gurukulerp.in`):**
   - Classes & Sections
   - Teaching & Non-Teaching Staff (`26` teaching, `2` non-teaching expected)
   - Active Students (`737` total: `480` boys, `257` girls expected) + Guardians
   - Fee Structures, Invoices, Payments, and Outstanding Balances
   - Historical Attendance & Examination Marks
2. **Stage in Non-Production Staging DB (`erp_dev` / staging):**
   - Upload each file in **Settings → Legacy Data Migration Engine** (`POST /api/v1/migrations/stage`).
   - Verify `summary.total`, `summary.ready`, `summary.duplicate`, `summary.invalid`, and `summary.missing_rel`.
3. **Reconciliation Sign-Off:**
   - Compare staged student count against `737` (480 boys / 257 girls).
   - Compare staged staff count against `28` (26 teaching / 2 non-teaching).
   - Compare `reconciliation.total_amount` against Gurukul 2.0's official Fee Collection Report.
4. **Rollback Drill:**
   - Commit to staging, verify linked records, execute `POST /api/v1/migrations/jobs/{id}/rollback`, and confirm clean restoration.
5. **Administrator Approval:**
   - Obtain written sign-off from the School Principal / Administrator before running the same sequence on `erp_prod`.
