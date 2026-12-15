import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_charts.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class BehaviourPanel extends ConsumerStatefulWidget {
  const BehaviourPanel({required this.roleMode, super.key});
  final String roleMode; // admin | teacher | student

  @override
  ConsumerState<BehaviourPanel> createState() => _BehaviourPanelState();
}

class _BehaviourPanelState extends ConsumerState<BehaviourPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _records = const [];
  List<Map<String, dynamic>> _students = const [];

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
        dio.get<dynamic>('/academics/behaviour').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        if (widget.roleMode != 'student')
          dio.get<dynamic>('/academics/students').catchError((_) => Response(requestOptions: RequestOptions(), data: []))
        else
          Future.value(Response(requestOptions: RequestOptions(), data: [])),
      ]);
      final rawB = res[0].data;
      final listB = rawB is List ? rawB : ((rawB as Map<String, dynamic>?)?['items'] as List? ?? []);
      final rawS = res[1].data;
      final listS = rawS is List ? rawS : ((rawS as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() {
        _records = listB.cast<Map<String, dynamic>>();
        _students = listS.cast<Map<String, dynamic>>();
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _recordObservation() async {
    if (_students.isEmpty) return;
    String selectedStudentId = _students.first['id'].toString();
    String category = 'Positive Conduct';
    int delta = 5;
    final remarkCtrl = TextEditingController();

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setD) => AlertDialog(
          title: const Text('Record Behaviour Observation'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: selectedStudentId,
                  decoration: const InputDecoration(labelText: 'Student'),
                  items: _students
                      .take(100)
                      .map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text('${s['full_name']} (${s['admission_no']})')))
                      .toList(),
                  onChanged: (v) => setD(() => selectedStudentId = v ?? selectedStudentId),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<int>(
                  initialValue: delta,
                  decoration: const InputDecoration(labelText: 'Score Impact'),
                  items: const [
                    DropdownMenuItem(value: 5, child: Text('Positive (+5)')),
                    DropdownMenuItem(value: 10, child: Text('Exemplary (+10)')),
                    DropdownMenuItem(value: -5, child: Text('Needs Improvement (-5)')),
                  ],
                  onChanged: (v) => setD(() {
                    delta = v ?? 5;
                    category = delta > 0 ? 'Positive Conduct' : 'Discipline Warning';
                  }),
                ),
                const SizedBox(height: 10),
                TextField(controller: remarkCtrl, decoration: const InputDecoration(labelText: 'Observation / Remark')),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Submit')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(authDioClientProvider).client.post<void>('/academics/behaviour', data: {
        'student_id': selectedStudentId,
        'category': category,
        'score_delta': delta,
        'remark': remarkCtrl.text.trim(),
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            widget.roleMode == 'teacher'
                ? 'Behaviour observation submitted — awaiting Admin approval.'
                : 'Behaviour observation recorded.',
          ),
        ),
      );
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  @override
  Widget build(BuildContext context) {
    double running = 75;
    final trajectory = _records.reversed.map((r) {
      final d = double.tryParse((r['score_delta'] ?? 0).toString()) ?? 0;
      running = (running + d).clamp(0, 100);
      return ErpChartPoint(label: (r['recorded_date'] ?? '').toString(), value: running);
    }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (widget.roleMode != 'student')
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton.icon(
                onPressed: _recordObservation,
                icon: const Icon(Icons.add, size: 18),
                label: const Text('Record Observation'),
              ),
            ),
          const SizedBox(height: 12),
          if (trajectory.isNotEmpty) ...[
            ErpLineAreaChartCard(
              title: 'Behaviour Progression Trajectory',
              subtitle: 'Score progression across recorded observations',
              data: trajectory,
            ),
            const SizedBox(height: 12),
          ],
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_records.isEmpty)
            const ErpEmptyState(
              icon: Icons.psychology_outlined,
              title: 'No Behaviour Records',
              subtitle: 'Student behaviour observations and progression will appear here.',
            )
          else
            ..._records.map((r) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.psychology_outlined),
                    title: Text('${r['student_name'] ?? 'Student'} • ${r['category'] ?? ''}'),
                    subtitle: Text('${r['remark'] ?? ''}\nScore: ${r['score_delta'] ?? 0} • ${r['recorded_date'] ?? ''}'),
                    isThreeLine: true,
                    trailing: ErpStatusBadge(label: (r['approval_status'] ?? 'approved').toString()),
                  ),
                )),
        ],
      ),
    );
  }
}
