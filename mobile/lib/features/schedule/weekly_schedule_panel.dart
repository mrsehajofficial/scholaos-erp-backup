import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class WeeklySchedulePanel extends ConsumerStatefulWidget {
  const WeeklySchedulePanel({
    required this.mode,
    required this.ownerName,
    super.key,
  });

  final String mode; // 'teacher' | 'student'
  final String ownerName;

  @override
  ConsumerState<WeeklySchedulePanel> createState() => _WeeklySchedulePanelState();
}

class _WeeklySchedulePanelState extends ConsumerState<WeeklySchedulePanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _slots = const [];
  int _selectedDay = DateTime.now().weekday.clamp(1, 6);

  static const _days = [
    (1, 'Mon'),
    (2, 'Tue'),
    (3, 'Wed'),
    (4, 'Thu'),
    (5, 'Fri'),
    (6, 'Sat'),
  ];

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
      final res = await dio.get<List<dynamic>>('/academics/timetables');
      setState(() => _slots = (res.data ?? []).cast<Map<String, dynamic>>());
    } catch (err) {
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final title = widget.mode == 'teacher'
        ? 'Teacher Schedule — ${widget.ownerName}'
        : 'Class Schedule — ${widget.ownerName}';
    final daySlots = _slots.where((s) => s['day_of_week'] == _selectedDay).toList()
      ..sort((a, b) => (a['start_time'] as String).compareTo(b['start_time'] as String));

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 6,
          children: _days
              .map(
                (d) => ChoiceChip(
                  label: Text(d.$2),
                  selected: _selectedDay == d.$1,
                  onSelected: (_) => setState(() => _selectedDay = d.$1),
                ),
              )
              .toList(),
        ),
        const SizedBox(height: 12),
        if (_error != null)
          Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        if (_loading)
          const Center(child: CircularProgressIndicator())
        else if (daySlots.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: Text('No classes scheduled for this day.', style: TextStyle(fontSize: 12)),
            ),
          )
        else
          Card(
            child: Column(
              children: daySlots.asMap().entries.map((entry) {
                final idx = entry.key + 1;
                final s = entry.value;
                final start = (s['start_time']?.toString() ?? '').padRight(5).substring(0, 5);
                final end = (s['end_time']?.toString() ?? '').padRight(5).substring(0, 5);
                final room = s['room_label']?.toString() ?? '';
                return ListTile(
                  leading: CircleAvatar(
                    radius: 14,
                    child: Text('$idx', style: const TextStyle(fontSize: 11)),
                  ),
                  title: Text(
                    s['subject_name']?.toString() ?? 'Subject',
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  subtitle: Text(
                    widget.mode == 'teacher'
                        ? '${s['section_label'] ?? ''}${room.isNotEmpty ? ' • $room' : ''}'
                        : (room.isNotEmpty ? room : 'Regular Classroom'),
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: Text(
                    '$start–$end',
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500),
                  ),
                );
              }).toList(),
            ),
          ),
      ],
    );
  }
}
