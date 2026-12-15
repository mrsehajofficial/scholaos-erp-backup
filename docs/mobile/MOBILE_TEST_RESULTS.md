# ScholaOS — Phase 8 Mobile Test Results

**Date:** 2026-12-11  
**SDK:** Flutter (`flutter analyze` + `flutter test` + `flutter build apk --release`)

---

## 1. Exact Command Results
| Check | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **Static Analysis** | `flutter analyze` | **PASSED** | `No issues found! (ran in 12.2s)` |
| **Unit, Auth & Widget Tests** | `flutter test` | **PASSED (`10/10`)** | 6 tests in `test/auth_and_roles_test.dart` + 4 tests in `test/mobile_rebuild_functional_test.dart` |
| **Release APK Build** | `flutter build apk --release` | **PASSED** | Built `mobile/build/app/outputs/flutter-apk/app-release.apk` (`54.0MB`) in `126.4s` |

## 2. Functional Scenarios Verified in Automated Tests
1. `AuthDioClient` single-flight token refresh on `401`, Bearer header retry, and `onSessionExpired` callback + token wipe when refresh is revoked.
2. `AuthNotifier` login, error surfacing, and logout credential clearing.
3. `LoginScreen` field validation and School Portal vs Platform Admin slug toggle.
4. `RoleWorkspaceConfig` distinct destinations & RBAC permission evaluation (`hasPermission`).
5. `OfflineAttendanceOutbox` deduplication & sync clearing.
6. `AdminDashboardPanel` rendering live `/school/dashboard` metrics (`737` students, `480` boys / `257` girls, `12500.00` fee today, Today's Thought, charts).
7. `StudentsDirectoryPanel` empty-state rendering when backend returns `[]`.
8. `ExaminationsPanel` & `AccountantPanel` rendering real `/examinations/assessments`, `/examinations/toppers`, `/finance/reconciliation`, and `/finance/invoices` payloads.

## 3. Physical Device Installation Status
- **Status:** **Not executed inside VM** (isolated Linux VM has no ADB connection to the Android host). APK is ready at `mobile/build/app/outputs/flutter-apk/app-release.apk` for host installation and UAT.
