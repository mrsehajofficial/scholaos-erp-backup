import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class ExaminationsPanel extends ConsumerStatefulWidget {
  const ExaminationsPanel({super.key});

  @override
  ConsumerState<ExaminationsPanel> createState() => _ExaminationsPanelState();
}

class _ExaminationsPanelState extends ConsumerState<ExaminationsPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _assessments = const [];
  List<Map<String, dynamic>> _toppers = const [];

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
        dio.get<dynamic>('/examinations/assessments').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/examinations/toppers?limit=10').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      if (!mounted) return;
      setState(() {
        _assessments = ((res[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _toppers = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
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
    final theme = Theme.of(context);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null) ...[
            ErpErrorBanner(message: _error!, onRetry: _load),
            const SizedBox(height: 12),
          ],
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            )
          else ...[
            Text(
              'Scheduled Assessments & Examinations',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            if (_assessments.isEmpty)
              const ErpEmptyState(
                icon: Icons.quiz_outlined,
                title: 'No Assessments Scheduled',
                subtitle: 'Unit tests, weekly tests, and session exams will appear here.',
              )
            else
              Card(
                child: Column(
                  children: _assessments.map((a) {
                    return ListTile(
                      leading: const Icon(Icons.fact_check_outlined),
                      title: Text(a['name']?.toString() ?? 'Assessment'),
                      subtitle: Text(
                        'Date: ${a['assessment_date'] ?? '—'} • Max: ${a['max_marks'] ?? '—'}',
                      ),
                      trailing: Chip(label: Text('${a['status'] ?? 'draft'}')),
                    );
                  }).toList(),
                ),
              ),
            const SizedBox(height: 16),
            Text(
              'Class Toppers (Published Results)',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            if (_toppers.isEmpty)
              const ErpEmptyState(
                icon: Icons.emoji_events_outlined,
                title: 'No Published Toppers Yet',
                subtitle: 'Toppers appear automatically once assessments are approved and published.',
              )
            else
              Card(
                child: Column(
                  children: _toppers.map((t) {
                    return ListTile(
                      leading: CircleAvatar(child: Text('#${t['rank'] ?? ''}')),
                      title: Text(t['full_name']?.toString() ?? ''),
                      subtitle: Text('${t['class_name'] ?? ''} - ${t['section_name'] ?? ''}'),
                      trailing: Chip(label: Text('${t['percentage'] ?? 0}%')),
                    );
                  }).toList(),
                ),
              ),
          ],
        ],
      ),
    );
  }
}
