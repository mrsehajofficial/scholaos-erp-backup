import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_charts.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class TeacherDashboardPanel extends ConsumerStatefulWidget {
  const TeacherDashboardPanel({required this.onNavigate, super.key});
  final ValueChanged<String> onNavigate;

  @override
  ConsumerState<TeacherDashboardPanel> createState() => _TeacherDashboardPanelState();
}

class _TeacherDashboardPanelState extends ConsumerState<TeacherDashboardPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _sections = const [];
  List<Map<String, dynamic>> _allocations = const [];
  List<Map<String, dynamic>> _homework = const [];
  List<Map<String, dynamic>> _assessments = const [];
  Map<String, dynamic>? _syllabusOv;
  Map<String, dynamic>? _perf;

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
      final res = await Future.wait([
        dio.get<dynamic>('/academics/sections').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/allocations').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/homework').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/examinations/assessments').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<Map<String, dynamic>>('/academics/syllabus/overview').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
        dio.get<Map<String, dynamic>>('/analytics/performance/explorer', queryParameters: {'category': 'overall'}).catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
      ]);
      if (!mounted) return;
      setState(() {
        _sections = ((res[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _allocations = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _homework = ((res[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _assessments = ((res[3].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _syllabusOv = res[4].data;
        _perf = res[5].data;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authNotifierProvider).user;
    final sylPct = _syllabusOv?['overall_completion_pct']?.toString() ?? '0';
    final avgPct = _perf?['summary']?['average_pct']?.toString() ?? '0';
    final series = ((_perf?['trend'] as List?) ?? const [])
        .map((e) => ErpChartPoint(
              label: (e['label'] ?? '').toString(),
              value: double.tryParse((e['value'] ?? 0).toString()) ?? 0,
            ))
        .toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            'Welcome, ${user?.fullName ?? 'Teacher'}',
            style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(
            'Assigned classes, daily attendance register, syllabus & marks overview',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const SizedBox(height: 14),
          if (_error != null) ...[
            ErpErrorBanner(message: _error!, onRetry: _load),
            const SizedBox(height: 12),
          ],
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else ...[
            GridView.count(
              crossAxisCount: 2,
              crossAxisSpacing: 10,
              mainAxisSpacing: 10,
              childAspectRatio: 1.55,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              children: [
                ErpStatCard(
                  label: 'Assigned Sections',
                  value: '${_sections.length}',
                  icon: Icons.groups_outlined,
                  onTap: () => widget.onNavigate('my_students'),
                ),
                ErpStatCard(
                  label: 'Subject Allocations',
                  value: '${_allocations.length}',
                  icon: Icons.menu_book_outlined,
                  onTap: () => widget.onNavigate('my_schedule'),
                ),
                ErpStatCard(
                  label: 'Syllabus Done',
                  value: '$sylPct%',
                  icon: Icons.check_circle_outline,
                  onTap: () => widget.onNavigate('syllabus'),
                ),
                ErpStatCard(
                  label: 'Class Avg Score',
                  value: '$avgPct%',
                  icon: Icons.bar_chart_outlined,
                  onTap: () => widget.onNavigate('my_performance'),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilledButton.icon(
                  onPressed: () => widget.onNavigate('my_attendance'),
                  icon: const Icon(Icons.fact_check_outlined, size: 18),
                  label: const Text('Mark Attendance'),
                ),
                OutlinedButton.icon(
                  onPressed: () => widget.onNavigate('syllabus'),
                  icon: const Icon(Icons.menu_book_outlined, size: 18),
                  label: const Text('Mark Syllabus'),
                ),
                OutlinedButton.icon(
                  onPressed: () => widget.onNavigate('behaviour'),
                  icon: const Icon(Icons.psychology_outlined, size: 18),
                  label: const Text('Record Behaviour'),
                ),
                OutlinedButton.icon(
                  onPressed: () => widget.onNavigate('examination'),
                  icon: const Icon(Icons.quiz_outlined, size: 18),
                  label: const Text('Enter Marks'),
                ),
              ],
            ),
            if (series.isNotEmpty) ...[
              const SizedBox(height: 16),
              ErpLineAreaChartCard(
                title: 'Assessment Performance Trend',
                subtitle: 'Average score % across recent assessments',
                data: series,
              ),
            ],
            const SizedBox(height: 16),
            Text('Recent Homework (${_homework.length})', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            if (_homework.isEmpty)
              const Card(child: Padding(padding: EdgeInsets.all(14), child: Text('No homework posted yet.')))
            else
              ..._homework.take(5).map((h) => Card(
                    child: ListTile(
                      leading: const Icon(Icons.assignment_outlined),
                      title: Text((h['title'] ?? 'Homework').toString()),
                      subtitle: Text('Due: ${(h['due_date'] ?? '—').toString()}'),
                    ),
                  )),
            const SizedBox(height: 12),
            Text('Assessments (${_assessments.length})', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            ..._assessments.take(5).map((a) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.quiz_outlined),
                    title: Text((a['name'] ?? '').toString()),
                    subtitle: Text('${a['category'] ?? ''} • ${a['exam_date'] ?? ''}'),
                    trailing: ErpStatusBadge(label: (a['status'] ?? 'draft').toString()),
                  ),
                )),
          ],
        ],
      ),
    );
  }
}
