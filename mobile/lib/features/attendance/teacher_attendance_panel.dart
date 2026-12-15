import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/attendance/offline_attendance_store.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class _DailyCheckState {
  bool homeworkCompleted = true;
  bool bookCompleted = true;
  bool uniformProper = true;
  String uniformRemark = '';
}

class TeacherAttendancePanel extends ConsumerStatefulWidget {
  const TeacherAttendancePanel({super.key});

  @override
  ConsumerState<TeacherAttendancePanel> createState() => _TeacherAttendancePanelState();
}

class _TeacherAttendancePanelState extends ConsumerState<TeacherAttendancePanel> {
  final OfflineAttendanceOutbox _outbox = OfflineAttendanceOutbox();
  bool _loading = true;
  bool _syncing = false;
  bool _saving = false;
  bool _isSubmitted = false;
  String _todayDate = DateTime.now().toIso8601String().substring(0, 10);
  String? _error;
  String? _notice;
  String? _sessionId;
  String? _sectionId;
  String _sectionLabel = '';
  List<Map<String, dynamic>> _roster = const [];
  final Map<String, String> _statuses = {};
  final Map<String, _DailyCheckState> _checks = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final dio = ref.read(authDioClientProvider).client;
      try {
        final todayRes = await dio.get<Map<String, dynamic>>('/attendance/today');
        final serverToday = todayRes.data?['today'] as String?;
        if (serverToday != null && serverToday.isNotEmpty) {
          _todayDate = serverToday;
        }
      } catch (_) {}
      final sessionsRes = await dio.get<List<dynamic>>('/academics/sessions');
      final sectionsRes = await dio.get<List<dynamic>>('/academics/sections');
      final sessions = (sessionsRes.data ?? []).cast<Map<String, dynamic>>();
      final sections = (sectionsRes.data ?? []).cast<Map<String, dynamic>>();
      if (sessions.isNotEmpty) {
        final active = sessions.firstWhere(
          (s) => s['is_active'] == true,
          orElse: () => sessions.first,
        );
        _sessionId = active['id'] as String;
      }
      if (sections.isNotEmpty) {
        final first = sections.first;
        _sectionId = first['id'] as String;
        _sectionLabel = '${first['class_name']} - ${first['name']}';
        final rosterRes =
            await dio.get<List<dynamic>>('/attendance/students/section-roster/$_sectionId');
        _roster = (rosterRes.data ?? []).cast<Map<String, dynamic>>();
        for (final st in _roster) {
          final sid = st['student_id'] as String;
          _statuses[sid] = 'present';
          _checks[sid] = _DailyCheckState();
        }
        try {
          final existingRes = await dio.get<List<dynamic>>(
            '/attendance/students/class/$_sectionId',
            queryParameters: {'attendance_date': _todayDate},
          );
          final existing = (existingRes.data ?? []).cast<Map<String, dynamic>>();
          _isSubmitted = existing.isNotEmpty;
          for (final rec in existing) {
            final sid = rec['student_id'] as String?;
            if (sid == null) continue;
            _statuses[sid] = (rec['status'] as String?) ?? 'present';
            final chk = _checks.putIfAbsent(sid, () => _DailyCheckState());
            chk.homeworkCompleted = (rec['homework_completed'] as bool?) ?? true;
            chk.bookCompleted = (rec['book_completed'] as bool?) ?? true;
            chk.uniformProper = (rec['uniform_proper'] as bool?) ?? true;
            chk.uniformRemark = (rec['uniform_remark'] as String?) ?? '';
          }
        } catch (_) {}
      }
    } catch (err) {
      _error = mapDioError(err).detail;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _saveDirect() async {
    if (_sessionId == null || _sectionId == null || _roster.isEmpty || _isSubmitted) return;
    setState(() {
      _saving = true;
      _error = null;
      _notice = null;
    });
    try {
      final dio = ref.read(authDioClientProvider).client;
      await dio.post<List<dynamic>>(
        '/attendance/students/mark',
        data: {
          'academic_session_id': _sessionId,
          'section_id': _sectionId,
          'attendance_date': _todayDate,
          'entries': _roster.map((st) {
            final sid = st['student_id'] as String;
            final chk = _checks[sid] ?? _DailyCheckState();
            return {
              'student_id': sid,
              'status': _statuses[sid] ?? 'present',
              'homework_completed': chk.homeworkCompleted,
              'book_completed': chk.bookCompleted,
              'uniform_proper': chk.uniformProper,
              'uniform_remark': (!chk.uniformProper && chk.uniformRemark.trim().isNotEmpty)
                  ? chk.uniformRemark.trim()
                  : null,
            };
          }).toList(),
        },
      );
      setState(() {
        _isSubmitted = true;
        _notice =
            'Submitted and locked attendance for ${_roster.length} students on $_todayDate.';
      });
    } catch (err) {
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _queueOffline() {
    if (_sessionId == null || _sectionId == null || _isSubmitted) return;
    for (final st in _roster) {
      final sid = st['student_id'] as String;
      _outbox.enqueue(
        OfflineAttendanceDraft(
          academicSessionId: _sessionId!,
          sectionId: _sectionId!,
          studentId: sid,
          studentName: st['full_name'] as String,
          attendanceDate: _todayDate,
          status: _statuses[sid] ?? 'present',
          expectedSyncVersion: 0,
          clientUpdatedAt: DateTime.now().toUtc(),
          sourceDeviceId: 'flutter-android',
        ),
      );
    }
    setState(() {
      _notice = 'Queued ${_outbox.pending.length} offline attendance records locally.';
    });
  }

  Future<void> _syncNow() async {
    if (_outbox.pending.isEmpty) _queueOffline();
    if (_outbox.pending.isEmpty) return;
    setState(() {
      _syncing = true;
      _error = null;
    });
    try {
      final dio = ref.read(authDioClientProvider).client;
      final res = await dio.post<Map<String, dynamic>>(
        '/attendance/students/sync',
        data: {'items': _outbox.pending.map((e) => e.toSyncJson()).toList()},
      );
      final synced = (res.data?['synced'] as List<dynamic>? ?? []);
      final conflicts = (res.data?['conflicts'] as List<dynamic>? ?? []);
      for (final item in synced.cast<Map<String, dynamic>>()) {
        _outbox.clearSyncedStudent(
          item['student_id'] as String,
          item['attendance_date'] as String,
        );
      }
      setState(() {
        _notice = 'Synced ${synced.length} records (${conflicts.length} conflicts).';
      });
    } catch (err) {
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(
                    _sectionLabel.isEmpty
                        ? 'Daily Classroom Register'
                        : 'Daily Register: $_sectionLabel',
                    style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
                  ),
                ),
                Chip(label: Text('Today: $_todayDate')),
              ],
            ),
            const SizedBox(height: 8),
            if (_isSubmitted)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  'Attendance Submitted & Locked for $_todayDate. Submitted records cannot be modified.',
                  style: TextStyle(
                    color: theme.colorScheme.primary,
                    fontWeight: FontWeight.w600,
                    fontSize: 12,
                  ),
                ),
              ),
            if (_error != null) Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
            if (_notice != null) Text(_notice!, style: TextStyle(color: theme.colorScheme.primary)),
            if (_loading)
              const Padding(
                padding: EdgeInsets.all(16),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_roster.isEmpty)
              const Text('No students enrolled in assigned section yet.')
            else ...[
              ..._roster.map((st) {
                final sid = st['student_id'] as String;
                final chk = _checks.putIfAbsent(sid, () => _DailyCheckState());
                return Container(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  st['full_name'] as String,
                                  style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                                ),
                                Text(
                                  'Adm: ${st['admission_no']}',
                                  style: const TextStyle(fontSize: 11, color: Colors.black54),
                                ),
                              ],
                            ),
                          ),
                          DropdownButton<String>(
                            value: _statuses[sid] ?? 'present',
                            items: const [
                              DropdownMenuItem(value: 'present', child: Text('Present')),
                              DropdownMenuItem(value: 'absent', child: Text('Absent')),
                              DropdownMenuItem(value: 'late', child: Text('Late')),
                              DropdownMenuItem(value: 'excused', child: Text('Excused')),
                              DropdownMenuItem(value: 'half_day', child: Text('Half Day')),
                            ],
                            onChanged: _isSubmitted
                                ? null
                                : (v) {
                                    if (v != null) setState(() => _statuses[sid] = v);
                                  },
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 8,
                        runSpacing: 4,
                        children: [
                          FilterChip(
                            label: Text(chk.homeworkCompleted ? 'HW: Complete' : 'HW: Incomplete'),
                            selected: chk.homeworkCompleted,
                            onSelected: _isSubmitted
                                ? null
                                : (v) => setState(() => chk.homeworkCompleted = v),
                          ),
                          FilterChip(
                            label: Text(chk.bookCompleted ? 'Book: Complete' : 'Book: Incomplete'),
                            selected: chk.bookCompleted,
                            onSelected: _isSubmitted
                                ? null
                                : (v) => setState(() => chk.bookCompleted = v),
                          ),
                          FilterChip(
                            label: Text(chk.uniformProper ? 'Uniform: Proper' : 'Uniform: Improper'),
                            selected: chk.uniformProper,
                            onSelected: _isSubmitted
                                ? null
                                : (v) => setState(() => chk.uniformProper = v),
                          ),
                        ],
                      ),
                      if (!chk.uniformProper) ...[
                        const SizedBox(height: 6),
                        TextFormField(
                          initialValue: chk.uniformRemark,
                          enabled: !_isSubmitted,
                          decoration: const InputDecoration(
                            labelText: 'What is wrong with uniform?',
                            isDense: true,
                          ),
                          onChanged: (val) => chk.uniformRemark = val,
                        ),
                      ],
                    ],
                  ),
                );
              }),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  FilledButton(
                    onPressed: (_saving || _isSubmitted) ? null : _saveDirect,
                    child: Text(
                      _isSubmitted
                          ? 'Submitted & Locked'
                          : _saving
                              ? 'Submitting...'
                              : 'Save Register',
                    ),
                  ),
                  OutlinedButton(
                    onPressed: _isSubmitted ? null : _queueOffline,
                    child: const Text('Queue Offline'),
                  ),
                  OutlinedButton(
                    onPressed: (_syncing || _isSubmitted) ? null : _syncNow,
                    child: Text(_syncing ? 'Syncing...' : 'Sync Now'),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
