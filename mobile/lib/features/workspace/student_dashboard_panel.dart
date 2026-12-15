import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_charts.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class StudentDashboardPanel extends ConsumerStatefulWidget {
  const StudentDashboardPanel({
    required this.isParent,
    required this.onNavigate,
    super.key,
  });
  final bool isParent;
  final ValueChanged<String> onNavigate;

  @override
  ConsumerState<StudentDashboardPanel> createState() => _StudentDashboardPanelState();
}

class _StudentDashboardPanelState extends ConsumerState<StudentDashboardPanel> {
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _profile;
  Map<String, dynamic>? _att;
  Map<String, dynamic>? _perf;
  List<Map<String, dynamic>> _homework = const [];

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
        dio.get<Map<String, dynamic>>('/academics/me/profile').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
        dio.get<dynamic>('/academics/homework').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<Map<String, dynamic>>('/analytics/performance/explorer', queryParameters: {'category': 'overall'}).catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
      ]);
      final prof = res[0].data;
      final stId = (prof?['student']?['id'] ?? '').toString();
      Map<String, dynamic>? attData;
      if (stId.isNotEmpty) {
        final attRes = await dio.get<Map<String, dynamic>>('/attendance/students/$stId').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null));
        attData = attRes.data;
      }
      if (!mounted) return;
      setState(() {
        _profile = prof;
        _homework = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _perf = res[2].data;
        _att = attData;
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
    final st = _profile?['student'] as Map<String, dynamic>?;
    final attPct = _att?['attendance_percentage']?.toString() ?? '0';
    final pendingFee = st?['pending_fees']?.toString() ?? '0';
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
            'Welcome, ${st?['full_name'] ?? user?.fullName ?? 'Student'}',
            style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(
            widget.isParent
                ? 'Child attendance, performance, fees, homework & syllabus'
                : 'Personal attendance, schedule, exam results, fees & homework',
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
                  label: 'Attendance',
                  value: '$attPct%',
                  icon: Icons.event_available_outlined,
                  onTap: () => widget.onNavigate('my_attendance'),
                ),
                ErpStatCard(
                  label: 'Overall Score',
                  value: '$avgPct%',
                  icon: Icons.bar_chart_outlined,
                  onTap: () => widget.onNavigate('my_performance'),
                ),
                ErpStatCard(
                  label: 'Pending Fees',
                  value: '₹$pendingFee',
                  icon: Icons.receipt_long_outlined,
                  onTap: () => widget.onNavigate('my_fees'),
                ),
                ErpStatCard(
                  label: 'Homework',
                  value: '${_homework.length}',
                  icon: Icons.assignment_outlined,
                  onTap: () => widget.onNavigate('academics'),
                ),
              ],
            ),
            if (series.isNotEmpty) ...[
              const SizedBox(height: 16),
              ErpLineAreaChartCard(
                title: 'My Academic Trend',
                subtitle: 'Score % across assessments',
                data: series,
              ),
            ],
            const SizedBox(height: 16),
            Text('Latest Homework', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            if (_homework.isEmpty)
              const Card(child: Padding(padding: EdgeInsets.all(14), child: Text('No homework assigned.')))
            else
              ..._homework.take(5).map((h) => Card(
                    child: ListTile(
                      leading: const Icon(Icons.assignment_outlined),
                      title: Text((h['title'] ?? 'Homework').toString()),
                      subtitle: Text('Due: ${(h['due_date'] ?? '—').toString()}'),
                    ),
                  )),
          ],
        ],
      ),
    );
  }
}
