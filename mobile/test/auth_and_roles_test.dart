import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scholaos_mobile/app/theme.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/rbac/permission_guard.dart';
import 'package:scholaos_mobile/features/attendance/offline_attendance_store.dart';
import 'package:scholaos_mobile/features/auth/auth_models.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/auth/auth_repository.dart';
import 'package:scholaos_mobile/features/auth/login_screen.dart';
import 'package:scholaos_mobile/features/workspace/role_workspace_config.dart';

class _FakeAuthRepository implements AuthRepositoryBase {
  _FakeAuthRepository({this.shouldFail = false});

  final bool shouldFail;
  bool loggedOut = false;

  @override
  Future<UserProfile?> restoreSession() async => null;

  @override
  Future<UserProfile> login({
    required String email,
    required String password,
    String? schoolSlug,
  }) async {
    if (shouldFail) {
      throw ApiException(
        statusCode: 401,
        title: 'Authentication Failed',
        detail: 'Invalid email or password.',
      );
    }
    return const UserProfile(
      id: 'u-1',
      schoolId: 's-1',
      email: 'teacher@oakridge.edu',
      fullName: 'Ananya Sharma',
      primaryRole: 'teacher',
      isPlatformAdmin: false,
      isActive: true,
      school: SchoolSummary(
        id: 's-1',
        name: 'Oakridge High',
        slug: 'oakridge',
        code: 'OAK-01',
        status: 'active',
        currencyCode: 'INR',
        timezone: 'Asia/Kolkata',
      ),
      workspace: RoleWorkspaceMeta(
        role: 'teacher',
        displayName: 'Subject Teacher',
        workspaceRoute: '/workspace/teacher',
        accentToken: 'blue',
        headline: 'Daily Classes & Attendance',
        navigationModules: ['my_classes', 'mark_attendance'],
      ),
    );
  }

  @override
  Future<UserProfile> verifyMfa({
    required String challengeToken,
    required String code,
  }) async {
    return login(email: 'teacher@oakridge.edu', password: 'ignored');
  }

  @override
  Future<void> logout() async {
    loggedOut = true;
  }
}

void main() {
  group('RoleWorkspaceConfig', () {
    test('provides distinct destinations and attendance policies per role', () {
      final student = workspaceConfigForRole('student');
      final teacher = workspaceConfigForRole('teacher');
      final parent = workspaceConfigForRole('parent');
      final admin = workspaceConfigForRole('school_admin');

      expect(
        student.destinations.map((d) => d.id),
        containsAll(['dashboard', 'my_attendance', 'my_schedule', 'my_performance', 'my_fees', 'profile']),
      );
      expect(student.destinations.map((d) => d.id), isNot(contains('staff')));

      expect(
        teacher.destinations.map((d) => d.id),
        containsAll(['dashboard', 'my_students', 'my_attendance', 'my_schedule', 'my_performance', 'profile']),
      );
      expect(teacher.destinations.map((d) => d.id), isNot(contains('fees')));

      expect(parent.destinations.map((d) => d.id), containsAll(['my_attendance', 'my_fees', 'behaviour', 'syllabus']));
      expect(
        admin.destinations.map((d) => d.id),
        containsAll([
          'dashboard',
          'approvals',
          'students',
          'staff',
          'users',
          'academics',
          'syllabus',
          'behaviour',
          'examination',
          'promote_students',
          'fees',
          'salary',
          'transportation',
          'hiring',
          'gallery',
          'reports',
          'settings',
        ]),
      );
      expect(admin.destinations.map((d) => d.id), isNot(contains('security_forensics')));
      expect(
        workspaceConfigForRole('super_admin').destinations.map((d) => d.id),
        contains('security_forensics'),
      );
      expect(roleThemeFor('teacher').seedColor, isNot(roleThemeFor('parent').seedColor));
    });

    test('parses backend RBAC permissions and evaluates permission guard', () {
      final profile = UserProfile.fromJson({
        'id': 'u-2',
        'school_id': 's-1',
        'email': 'teacher@oakridge.edu',
        'full_name': 'Ananya Sharma',
        'primary_role': 'teacher',
        'is_platform_admin': false,
        'is_active': true,
        'school': null,
        'workspace': {
          'role': 'teacher',
          'display_name': 'Subject Teacher',
          'workspace_route': '/workspace/teacher',
          'accent_token': 'blue',
          'headline': 'Daily Classes',
          'navigation_modules': ['my_classes', 'mark_attendance'],
        },
        'permissions': ['attendance.student.mark', 'marks.enter'],
      });

      expect(hasPermission(profile, 'attendance.student.mark'), isTrue);
      expect(hasPermission(profile, 'platform.schools.manage'), isFalse);
      expect(hasPermission(null, 'attendance.student.mark'), isFalse);
    });
  });

  group('OfflineAttendanceOutbox', () {
    test('deduplicates queued student attendance and clears synced entries', () {
      final outbox = OfflineAttendanceOutbox();
      outbox.enqueue(
        OfflineAttendanceDraft(
          academicSessionId: 'sess-1',
          sectionId: 'sec-1',
          studentId: 'st-1',
          studentName: 'Aarav',
          attendanceDate: '2026-07-10',
          status: 'present',
          expectedSyncVersion: 0,
          clientUpdatedAt: DateTime.utc(2026, 7, 10, 8),
          sourceDeviceId: 'dev-1',
        ),
      );
      outbox.enqueue(
        OfflineAttendanceDraft(
          academicSessionId: 'sess-1',
          sectionId: 'sec-1',
          studentId: 'st-1',
          studentName: 'Aarav',
          attendanceDate: '2026-07-10',
          status: 'late',
          expectedSyncVersion: 0,
          clientUpdatedAt: DateTime.utc(2026, 7, 10, 8, 5),
          sourceDeviceId: 'dev-1',
        ),
      );

      expect(outbox.pending.length, 1);
      expect(outbox.pending.first.status, 'late');

      outbox.clearSyncedStudent('st-1', '2026-07-10');
      expect(outbox.pending, isEmpty);
    });
  });

  group('AuthNotifier', () {
    test('transitions from unauthenticated to authenticated and back on logout', () async {
      final repo = _FakeAuthRepository();
      final notifier = AuthNotifier(repo, autoRestore: false);

      final ok = await notifier.login(
        email: 'teacher@oakridge.edu',
        password: 'TeacherPass#2026!',
        schoolSlug: 'oakridge',
      );
      expect(ok, isTrue);
      expect(notifier.state.isAuthenticated, isTrue);
      expect(notifier.state.user?.primaryRole, 'teacher');

      await notifier.logout();
      expect(repo.loggedOut, isTrue);
      expect(notifier.state.isAuthenticated, isFalse);
    });

    test('surfaces API error message on failed login', () async {
      final repo = _FakeAuthRepository(shouldFail: true);
      final notifier = AuthNotifier(repo, autoRestore: false);

      final ok = await notifier.login(
        email: 'teacher@oakridge.edu',
        password: 'WrongPassword',
        schoolSlug: 'oakridge',
      );
      expect(ok, isFalse);
      expect(notifier.state.isAuthenticated, isFalse);
      expect(notifier.state.errorMessage, 'Invalid email or password.');
    });
  });

  group('LoginScreen widget', () {
    testWidgets('validates fields and hides any Super/Platform Admin login option', (tester) async {
      final repo = _FakeAuthRepository();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authRepositoryProvider.overrideWithValue(repo),
            authNotifierProvider.overrideWith((ref) => AuthNotifier(repo, autoRestore: false)),
          ],
          child: MaterialApp(
            theme: buildAppTheme(),
            home: const LoginScreen(),
          ),
        ),
      );

      expect(find.text('Platform Admin'), findsNothing);
      expect(find.text('Super Admin'), findsNothing);

      await tester.tap(find.byKey(const ValueKey('login_submit_button')));
      await tester.pump();
      expect(find.text('Enter a valid email address.'), findsOneWidget);
      expect(find.text('Password must be at least 6 characters.'), findsOneWidget);
    });
  });
}
