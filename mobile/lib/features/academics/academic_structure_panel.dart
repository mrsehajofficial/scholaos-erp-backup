import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class AcademicStructurePanel extends ConsumerStatefulWidget {
  const AcademicStructurePanel({super.key});

  @override
  ConsumerState<AcademicStructurePanel> createState() => _AcademicStructurePanelState();
}

class _AcademicStructurePanelState extends ConsumerState<AcademicStructurePanel> {
  int _tab = 0; // 0=Classes/Sections, 1=Subjects, 2=Allocations, 3=Sessions
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _sessions = const [];
  List<Map<String, dynamic>> _classes = const [];
  List<Map<String, dynamic>> _sections = const [];
  List<Map<String, dynamic>> _subjects = const [];
  List<Map<String, dynamic>> _allocations = const [];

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
        dio.get<dynamic>('/academics/sessions').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/classes').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/sections').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/subjects').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/allocations').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      if (!mounted) return;
      setState(() {
        _sessions = ((res[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _classes = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _sections = ((res[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _subjects = ((res[3].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _allocations = ((res[4].data as List?) ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _addSubject() async {
    final nameCtrl = TextEditingController();
    final codeCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Subject'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Subject Name')),
            const SizedBox(height: 10),
            TextField(controller: codeCtrl, decoration: const InputDecoration(labelText: 'Code (e.g. MATH)')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Add')),
        ],
      ),
    );
    if (ok != true || nameCtrl.text.trim().isEmpty || codeCtrl.text.trim().isEmpty) return;
    try {
      await ref.read(authDioClientProvider).client.post<void>('/academics/subjects', data: {
        'name': nameCtrl.text.trim(),
        'code': codeCtrl.text.trim().toUpperCase(),
      });
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  Future<void> _deleteSubject(String id) async {
    try {
      await ref.read(authDioClientProvider).client.delete<void>('/academics/subjects/$id');
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  Future<void> _addClass() async {
    final nameCtrl = TextEditingController();
    final orderCtrl = TextEditingController(text: '${_classes.length + 1}');
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Class'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Class Name (e.g. Grade 10)')),
            const SizedBox(height: 10),
            TextField(controller: orderCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Order')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Add')),
        ],
      ),
    );
    if (ok != true || nameCtrl.text.trim().isEmpty) return;
    try {
      await ref.read(authDioClientProvider).client.post<void>('/academics/classes', data: {
        'name': nameCtrl.text.trim(),
        'numeric_order': int.tryParse(orderCtrl.text.trim()) ?? 1,
      });
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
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
              ButtonSegment(value: 0, label: Text('Classes')),
              ButtonSegment(value: 1, label: Text('Subjects')),
              ButtonSegment(value: 2, label: Text('Allocations')),
              ButtonSegment(value: 3, label: Text('Sessions')),
            ],
            selected: {_tab},
            onSelectionChanged: (s) => setState(() => _tab = s.first),
          ),
          const SizedBox(height: 12),
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_tab == 0) ...[
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('${_classes.length} Classes • ${_sections.length} Sections', style: const TextStyle(fontWeight: FontWeight.w700)),
                FilledButton.icon(onPressed: _addClass, icon: const Icon(Icons.add, size: 18), label: const Text('Add Class')),
              ],
            ),
            const SizedBox(height: 8),
            ..._classes.map((c) {
              final secs = _sections.where((s) => s['class_id'] == c['id']).map((s) => s['name']).join(', ');
              return Card(
                child: ListTile(
                  leading: const Icon(Icons.class_outlined),
                  title: Text((c['name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text(secs.isEmpty ? 'No sections' : 'Sections: $secs'),
                ),
              );
            }),
          ] else if (_tab == 1) ...[
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('${_subjects.length} Subjects', style: const TextStyle(fontWeight: FontWeight.w700)),
                FilledButton.icon(onPressed: _addSubject, icon: const Icon(Icons.add, size: 18), label: const Text('Add Subject')),
              ],
            ),
            const SizedBox(height: 8),
            ..._subjects.map((s) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.book_outlined),
                    title: Text('${s['name']} (${s['code']})'),
                    trailing: IconButton(
                      icon: const Icon(Icons.delete_outline, color: Colors.red),
                      onPressed: () => _deleteSubject(s['id'].toString()),
                    ),
                  ),
                )),
          ] else if (_tab == 2) ...[
            ..._allocations.map((a) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.assignment_ind_outlined),
                    title: Text('${a['section_label'] ?? a['section_id']} • ${a['subject_name'] ?? a['subject_id']}'),
                    subtitle: Text('Teacher: ${a['teacher_name'] ?? 'Assigned'}'),
                  ),
                )),
          ] else ...[
            ..._sessions.map((s) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.date_range_outlined),
                    title: Text((s['name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text('${s['start_date'] ?? ''} → ${s['end_date'] ?? ''}'),
                    trailing: ErpStatusBadge(label: s['is_active'] == true ? 'active' : 'inactive'),
                  ),
                )),
          ],
        ],
      ),
    );
  }
}
