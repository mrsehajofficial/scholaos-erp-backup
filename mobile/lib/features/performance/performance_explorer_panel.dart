import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class PerformanceExplorerPanel extends ConsumerStatefulWidget {
  const PerformanceExplorerPanel({required this.mode, super.key});

  final String mode; // 'student' | 'teacher' | 'admin'

  @override
  ConsumerState<PerformanceExplorerPanel> createState() => _PerformanceExplorerPanelState();
}

class _PerformanceExplorerPanelState extends ConsumerState<PerformanceExplorerPanel> {
  String _category = 'unit_test';
  String _selectedDate = '';
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _data;

  static const _categories = [
    ('unit_test', 'Unit Test'),
    ('weekly_test', 'Weekly Test'),
    ('semester', 'Semester'),
    ('overall', 'Overall'),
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
      final qp = <String, dynamic>{'category': _category};
      if (_selectedDate.isNotEmpty) {
        qp['assessment_date'] = _selectedDate;
      }
      final res = await dio.get<Map<String, dynamic>>(
        '/analytics/performance/explorer',
        queryParameters: qp,
      );
      setState(() => _data = res.data);
    } catch (err) {
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final markedDates = (_data?['marked_dates'] as List<dynamic>? ?? []).cast<String>();
    final rows = (_data?['rows'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
    final summary = (_data?['summary'] as Map<String, dynamic>?) ?? const {};

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: _categories.map((c) {
            final selected = _category == c.$1;
            return ChoiceChip(
              label: Text(c.$2),
              selected: selected,
              onSelected: (_) {
                setState(() {
                  _category = c.$1;
                  _selectedDate = '';
                });
                _load();
              },
            );
          }).toList(),
        ),
        const SizedBox(height: 12),
        if (_error != null)
          Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        if (_loading)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: CircularProgressIndicator()),
          )
        else ...[
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              Chip(label: Text('Overall: ${summary['percentage'] ?? '—'}%')),
              Chip(label: Text('Grade: ${summary['grade'] ?? 'N/A'}')),
              Chip(label: Text('OM/MM: ${summary['total_om'] ?? 0}/${summary['total_mm'] ?? 0}')),
              Chip(label: Text('Records: ${summary['eligible_count'] ?? 0}')),
            ],
          ),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Test Date Selector (${markedDates.length} date(s) in category)',
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 8),
                  if (markedDates.isEmpty)
                    const Text(
                      'No published examination dates for this category yet.',
                      style: TextStyle(fontSize: 12),
                    )
                  else
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        ChoiceChip(
                          label: const Text('All Dates'),
                          selected: _selectedDate.isEmpty,
                          onSelected: (_) {
                            setState(() => _selectedDate = '');
                            _load();
                          },
                        ),
                        ...markedDates.map(
                          (d) => ChoiceChip(
                            label: Text(d),
                            selected: _selectedDate == d,
                            onSelected: (_) {
                              setState(() => _selectedDate = _selectedDate == d ? '' : d);
                              _load();
                            },
                          ),
                        ),
                      ],
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Examination Marks',
                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 8),
                  if (rows.isEmpty)
                    const Text('No published marks found.', style: TextStyle(fontSize: 12))
                  else
                    ...rows.map(
                      (r) => ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          widget.mode == 'student'
                              ? '${r['subject_name']} — ${r['assessment_name']}'
                              : '${r['student_name']} (${r['class_label']}) • ${r['subject_name']}',
                          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
                        ),
                        subtitle: Text(
                          '${r['assessment_date']} • MM: ${r['max_marks']} • OM: ${r['obtained_marks'] ?? r['status']}',
                          style: const TextStyle(fontSize: 11),
                        ),
                        trailing: Chip(
                          label: Text(
                            r['percentage'] != null
                                ? '${r['percentage']}% (${r['grade'] ?? '—'})'
                                : '${r['status']}',
                            style: const TextStyle(fontSize: 11),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }
}
