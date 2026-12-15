import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/attendance/attendance_calendar_widget.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class ParentStudentAttendancePanel extends ConsumerStatefulWidget {
  const ParentStudentAttendancePanel({required this.isParent, super.key});

  final bool isParent;

  @override
  ConsumerState<ParentStudentAttendancePanel> createState() =>
      _ParentStudentAttendancePanelState();
}

class _ParentStudentAttendancePanelState extends ConsumerState<ParentStudentAttendancePanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _students = const [];
  String? _selectedStudentId;
  Map<String, dynamic>? _summary;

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
      final endpoint =
          widget.isParent ? '/academics/parents/me/children' : '/academics/students';
      final res = await dio.get<List<dynamic>>(endpoint);
      _students = (res.data ?? []).cast<Map<String, dynamic>>();
      if (_students.isNotEmpty) {
        _selectedStudentId = _students.first['id'] as String;
        await _loadSummary(_selectedStudentId!);
      }
    } catch (err) {
      _error = mapDioError(err).detail;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadSummary(String studentId) async {
    final dio = ref.read(authDioClientProvider).client;
    final res = await dio.get<Map<String, dynamic>>('/attendance/students/$studentId');
    if (mounted) {
      setState(() => _summary = res.data);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final rawRecords = (_summary?['records'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
    final calendarEntries = rawRecords
        .map(
          (r) => CalendarAttendanceEntry(
            date: r['attendance_date']?.toString() ?? '',
            status: r['status']?.toString() ?? 'present',
            remarks: r['remarks']?.toString(),
            homeworkCompleted: r['homework_completed'] as bool?,
            bookCompleted: r['book_completed'] as bool?,
            uniformProper: r['uniform_proper'] as bool?,
            uniformRemark: r['uniform_remark']?.toString(),
          ),
        )
        .toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_error != null)
          Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
        if (_loading)
          const Center(child: CircularProgressIndicator())
        else if (_students.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: Text('No student records linked yet.'),
            ),
          )
        else ...[
          if (widget.isParent && _students.length > 1) ...[
            Wrap(
              spacing: 8,
              children: _students
                  .map(
                    (c) => ChoiceChip(
                      label: Text(c['full_name']?.toString() ?? ''),
                      selected: c['id'] == _selectedStudentId,
                      onSelected: (_) async {
                        setState(() => _selectedStudentId = c['id'] as String);
                        await _loadSummary(_selectedStudentId!);
                      },
                    ),
                  )
                  .toList(),
            ),
            const SizedBox(height: 12),
          ],
          AttendanceCalendarWidget(
            title: widget.isParent ? 'Child Attendance Calendar' : 'My Attendance Calendar',
            records: calendarEntries,
          ),
        ],
      ],
    );
  }
}
