import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/storage/secure_storage.dart';
import 'package:scholaos_mobile/features/admin/admin_dashboard_panel.dart';
import 'package:scholaos_mobile/features/auth/auth_models.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/auth/auth_repository.dart';
import 'package:scholaos_mobile/features/examinations/examinations_panel.dart';
import 'package:scholaos_mobile/features/finance/accountant_panel.dart';
import 'package:scholaos_mobile/features/students/students_directory_panel.dart';

class _InMemoryTokenStorage implements TokenStorage {
  AuthTokens? _tokens;

  @override
  Future<void> clearTokens() async => _tokens = null;

  @override
  Future<AuthTokens?> readTokens() async => _tokens;

  @override
  Future<void> saveTokens(AuthTokens tokens) async => _tokens = tokens;
}

class _StubAdapter implements HttpClientAdapter {
  _StubAdapter(this.handler);
  final ResponseBody Function(RequestOptions options) handler;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    return handler(options);
  }
}

ResponseBody _jsonResponse(Object body, {int statusCode = 200}) {
  return ResponseBody.fromString(
    jsonEncode(body),
    statusCode,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    },
  );
}

class _FakeAuthRepo implements AuthRepositoryBase {
  @override
  Future<UserProfile> login({required String email, required String password, String? schoolSlug}) {
    throw UnimplementedError();
  }

  @override
  Future<void> logout() async {}

  @override
  Future<UserProfile?> restoreSession() async => null;

  @override
  Future<UserProfile> verifyMfa({required String challengeToken, required String code}) {
    throw UnimplementedError();
  }
}

void main() {
  test('AuthDioClient refreshes token single-flight on 401 and fires onSessionExpired when revoked',
      () async {
    final storage = _InMemoryTokenStorage();
    await storage.saveTokens(
      const AuthTokens(accessToken: 'expired-access', refreshToken: 'valid-refresh'),
    );

    var refreshCalls = 0;
    var expiredFired = false;

    final mainDio = Dio(BaseOptions(baseUrl: 'http://test.local/api/v1'));
    final refreshDio = Dio(BaseOptions(baseUrl: 'http://test.local/api/v1'));

    mainDio.httpClientAdapter = _StubAdapter((opts) {
      if (opts.headers['Authorization'] == 'Bearer new-access') {
        return _jsonResponse({'ok': true});
      }
      return _jsonResponse({'detail': 'Expired'}, statusCode: 401);
    });

    refreshDio.httpClientAdapter = _StubAdapter((opts) {
      refreshCalls += 1;
      if (refreshCalls == 1) {
        return _jsonResponse({
          'access_token': 'new-access',
          'refresh_token': 'rotated-refresh',
        });
      }
      return _jsonResponse({'detail': 'Session revoked'}, statusCode: 401);
    });

    final client = AuthDioClient(
      tokenStorage: storage,
      dio: mainDio,
      refreshDio: refreshDio,
      onSessionExpired: () => expiredFired = true,
    );

    final res = await client.client.get<Map<String, dynamic>>('/protected');
    expect(res.data?['ok'], true);
    expect(refreshCalls, 1);
    expect((await storage.readTokens())?.refreshToken, 'rotated-refresh');

    // Now simulate revoked refresh on subsequent 401
    mainDio.httpClientAdapter = _StubAdapter(
      (_) => _jsonResponse({'detail': 'Revoked'}, statusCode: 401),
    );
    await expectLater(client.client.get<dynamic>('/protected'), throwsA(isA<DioException>()));
    expect(expiredFired, true);
    expect(await storage.readTokens(), isNull);
  });

  testWidgets('AdminDashboardPanel renders live dashboard metrics and Today\'s Thought',
      (tester) async {
    final dio = Dio(BaseOptions(baseUrl: 'http://test.local/api/v1'));
    dio.httpClientAdapter = _StubAdapter((opts) {
      if (opts.path.contains('/school/dashboard')) {
        return _jsonResponse({
          'date': '2026-12-11',
          'counts': {
            'students': 737,
            'students_boys': 480,
            'students_girls': 257,
            'teachers': 26,
            'staff': 28,
            'non_teaching_staff': 2,
            'pending_marks_submissions': 1,
          },
          'today_attendance': {'present': 700, 'absent': 37, 'rate_pct': 95.0},
          'staff_today_attendance': {'present': 27, 'absent': 1},
          'finance': {
            'fee_expected': '500000.00',
            'fee_collected': '350000.00',
            'fee_collected_today': '12500.00',
            'fee_outstanding': '150000.00',
            'monthly_collection': [
              {'month': '2026-11', 'amount': 120000},
            ],
          },
          'todays_thought': {
            'thought_text': 'Knowledge is power.',
            'author': 'Francis Bacon',
          },
          'attendance_trend': [
            {'date': '2026-12-11', 'present': 700, 'absent': 37, 'total': 737},
          ],
          'class_attendance_comparison': [],
          'monthly_admission_trends': [],
          'staff_by_designation': [],
          'grade_distribution': [],
        });
      }
      return _jsonResponse([]);
    });

    final dioClient = AuthDioClient(tokenStorage: _InMemoryTokenStorage(), dio: dio);
    final notifier = AuthNotifier(_FakeAuthRepo(), autoRestore: false)
      ..state = const AuthState(
        user: UserProfile(
          id: 'u1',
          email: 'admin@cis.edu',
          fullName: 'CIS Admin',
          primaryRole: 'school_admin',
          isPlatformAdmin: false,
          isActive: true,
          schoolId: 's1',
          school: null,
          workspace: RoleWorkspaceMeta(
            role: 'school_admin',
            displayName: 'School Admin',
            workspaceRoute: '/workspace/school-admin',
            accentToken: 'blue',
            headline: 'Admin',
            navigationModules: [],
          ),
          permissions: ['analytics.school.view'],
        ),
      );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authDioClientProvider.overrideWithValue(dioClient),
          authNotifierProvider.overrideWith((_) => notifier),
        ],
        child: MaterialApp(
          home: Scaffold(body: AdminDashboardPanel(onNavigate: (_) {})),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('737'), findsOneWidget);
    expect(find.text('Boys: 480 | Girls: 257'), findsOneWidget);
    expect(find.text('12500.00'), findsOneWidget);
    expect(find.textContaining('Knowledge is power.'), findsOneWidget);
  });

  testWidgets('StudentsDirectoryPanel shows empty state when backend returns empty list',
      (tester) async {
    final dio = Dio(BaseOptions(baseUrl: 'http://test.local/api/v1'));
    dio.httpClientAdapter = _StubAdapter((_) => _jsonResponse([]));
    final dioClient = AuthDioClient(tokenStorage: _InMemoryTokenStorage(), dio: dio);
    final notifier = AuthNotifier(_FakeAuthRepo(), autoRestore: false)
      ..state = const AuthState(
        user: UserProfile(
          id: 'u1',
          email: 'admin@cis.edu',
          fullName: 'CIS Admin',
          primaryRole: 'school_admin',
          isPlatformAdmin: false,
          isActive: true,
          schoolId: 's1',
          school: null,
          workspace: RoleWorkspaceMeta(
            role: 'school_admin',
            displayName: 'School Admin',
            workspaceRoute: '/workspace/school-admin',
            accentToken: 'blue',
            headline: 'Admin',
            navigationModules: [],
          ),
          permissions: ['students.view'],
        ),
      );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authDioClientProvider.overrideWithValue(dioClient),
          authNotifierProvider.overrideWith((_) => notifier),
        ],
        child: const MaterialApp(home: Scaffold(body: StudentsDirectoryPanel())),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('No Students Found'), findsOneWidget);
  });

  testWidgets('ExaminationsPanel and AccountantPanel render real API payloads', (tester) async {
    final dio = Dio(BaseOptions(baseUrl: 'http://test.local/api/v1'));
    dio.httpClientAdapter = _StubAdapter((opts) {
      if (opts.path.contains('/examinations/assessments')) {
        return _jsonResponse([
          {
            'name': 'Midterm Math',
            'assessment_date': '2026-10-15',
            'max_marks': '100',
            'status': 'published',
          },
        ]);
      }
      if (opts.path.contains('/examinations/toppers')) {
        return _jsonResponse([
          {
            'rank': 1,
            'full_name': 'Kabir Singh',
            'class_name': 'Grade 10',
            'section_name': 'A',
            'percentage': 96.5,
          },
        ]);
      }
      if (opts.path.contains('/finance/reconciliation')) {
        return _jsonResponse({
          'total_collected': '85000.00',
          'total_outstanding': '15000.00',
        });
      }
      if (opts.path.contains('/finance/invoices')) {
        return _jsonResponse([
          {
            'invoice_number': 'INV-01',
            'net_amount': '5000.00',
            'paid_amount': '5000.00',
            'due_date': '2026-11-01',
            'status': 'paid',
          },
        ]);
      }
      return _jsonResponse([]);
    });

    final dioClient = AuthDioClient(tokenStorage: _InMemoryTokenStorage(), dio: dio);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [authDioClientProvider.overrideWithValue(dioClient)],
        child: const MaterialApp(home: Scaffold(body: ExaminationsPanel())),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Midterm Math'), findsOneWidget);
    expect(find.text('Kabir Singh'), findsOneWidget);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [authDioClientProvider.overrideWithValue(dioClient)],
        child: const MaterialApp(home: Scaffold(body: AccountantPanel())),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('85000.00'), findsOneWidget);
    expect(find.text('INV-01'), findsOneWidget);
  });
}
