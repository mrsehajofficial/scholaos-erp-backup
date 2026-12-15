# ScholaOS — Phase 7 Known Issues & Blockers

**Classification:** `Critical` | `High` | `Medium` | `Low`

---

## Critical
- **CRIT-01 — Official Legacy Exports Unavailable (Migration Rehearsal Blocked):**  
  No official CSV/XLSX/JSON/SQL data exports from `https://cis.gurukulerp.in` have been provided yet. Real-data migration rehearsal, count verification (`737` students, `28` staff), and live financial ledger reconciliation cannot be completed until exports are supplied.

## High
- **HIGH-01 — Incomplete Legacy Portal & Sub-Module Discovery:**  
  No live authorized credentials were available for `https://cis.gurukulerp.in`. Eleven areas (`/fee-management`, `/salary-management`, `/transportation-management`, `/report-management`, `/promote-student`, `/hiring`, `/gallery`, `/teacher-management`, and the Teacher/Student/Parent portals) remain `Not Yet Investigated` (see `docs/legacy_erp/DISCOVERY_CHECKLIST.md`).
- **HIGH-02 — Live School Staff UAT Not Yet Executed:**  
  Automated backend (`pytest`), web (`vitest` + `next build`), and mobile (`flutter test`) suites pass, but live browser & Android walkthroughs with school staff (`UAT-01` through `UAT-18`) have not yet been executed.

## Medium
- **MED-01 — Classwise Notification Section Filter:**  
  ScholaOS announcements currently target roles (`all`, `teacher`, `student`, `parent`). If Gurukul 2.0's `/add-classwise-notification` requires per-section targeting, a `section_id` filter should be added to announcements.
- **MED-02 — Printable Certificate PDF Templates:**  
  `StudentCertificate` records (`bonafide`, `tc`, `character`, `merit`) are stored and listed in PostgreSQL, but school-branded printable PDF certificate templates await the school's official letterhead layout.

## Low
- **LOW-01 — Headless VM Browser Screenshot Verification:**  
  This environment runs headless without a browser automation screenshot binary; visual verification of responsive layouts relies on `vitest` DOM tests, `next build`, and manual review during school UAT.
