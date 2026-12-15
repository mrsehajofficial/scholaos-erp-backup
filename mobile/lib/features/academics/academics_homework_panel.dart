import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class AcademicsHomeworkPanel extends ConsumerStatefulWidget {
  const AcademicsHomeworkPanel({super.key});

  @override
  ConsumerState<AcademicsHomeworkPanel> createState() => _AcademicsHomeworkPanelState();
}

class _AcademicsHomeworkPanelState extends ConsumerState<AcademicsHomeworkPanel> {
  bool _loading = true;
  String? _error;
  int _tab = 0; // 0 = Homework, 1 = Materials, 2 = Old Papers
  List<Map<String, dynamic>> _homework = const [];
  List<Map<String, dynamic>> _materials = const [];
  List<Map<String, dynamic>> _oldPapers = const [];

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
      final results = await Future.wait([
        dio.get<dynamic>('/academics/homework').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/materials').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/operations/old-papers').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      if (!mounted) return;
      setState(() {
        _homework = ((results[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _materials = ((results[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _oldPapers = ((results[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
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
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          SegmentedButton<int>(
            segments: const [
              ButtonSegment(value: 0, icon: Icon(Icons.assignment_outlined, size: 17), label: Text('Homework')),
              ButtonSegment(value: 1, icon: Icon(Icons.menu_book_outlined, size: 17), label: Text('Materials')),
              ButtonSegment(value: 2, icon: Icon(Icons.history_edu_outlined, size: 17), label: Text('Old Papers')),
            ],
            selected: {_tab},
            onSelectionChanged: (s) => setState(() => _tab = s.first),
          ),
          const SizedBox(height: 12),
          if (_error != null) ...[
            ErpErrorBanner(message: _error!, onRetry: _load),
            const SizedBox(height: 12),
          ],
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_tab == 0)
            _homework.isEmpty
                ? const ErpEmptyState(
                    icon: Icons.assignment_outlined,
                    title: 'No Homework Assigned',
                    subtitle: 'Assigned class homework will appear here once posted by teachers.',
                  )
                : Card(
                    child: Column(
                      children: _homework.map((h) {
                        return ListTile(
                          leading: const Icon(Icons.assignment_turned_in_outlined),
                          title: Text(h['title']?.toString() ?? 'Homework'),
                          subtitle: Text(h['description']?.toString() ?? ''),
                          trailing: Text(h['due_date']?.toString() ?? ''),
                        );
                      }).toList(),
                    ),
                  )
          else if (_tab == 1)
            _materials.isEmpty
                ? const ErpEmptyState(
                    icon: Icons.menu_book_outlined,
                    title: 'No Study Materials',
                    subtitle: 'Published reference links and study guides will appear here.',
                  )
                : Card(
                    child: Column(
                      children: _materials.map((m) {
                        return ListTile(
                          leading: const Icon(Icons.link_rounded),
                          title: Text(m['title']?.toString() ?? 'Material'),
                          subtitle: Text(m['resource_url']?.toString() ?? ''),
                        );
                      }).toList(),
                    ),
                  )
          else
            _oldPapers.isEmpty
                ? const ErpEmptyState(
                    icon: Icons.history_edu_outlined,
                    title: 'No Old Question Papers',
                    subtitle: 'Previous-year question paper links will appear here once added.',
                  )
                : Card(
                    child: Column(
                      children: _oldPapers.map((p) {
                        return ListTile(
                          leading: const Icon(Icons.description_outlined),
                          title: Text(p['title']?.toString() ?? 'Paper'),
                          subtitle: Text(p['resource_url']?.toString() ?? ''),
                          trailing: Chip(label: Text('${p['exam_year'] ?? ''}')),
                        );
                      }).toList(),
                    ),
                  ),
        ],
      ),
    );
  }
}
