import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class PromoteStudentsPanel extends ConsumerStatefulWidget {
  const PromoteStudentsPanel({super.key});

  @override
  ConsumerState<PromoteStudentsPanel> createState() => _PromoteStudentsPanelState();
}

class _PromoteStudentsPanelState extends ConsumerState<PromoteStudentsPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _students = const [];
  List<Map<String, dynamic>> _sections = const [];
  List<Map<String, dynamic>> _sessions = const [];
  final Set<String> _selectedIds = {};
  String _search = '';
  String? _fromSectionId;
  String? _targetSectionId;
  String? _targetSessionId;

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
        dio.get<dynamic>('/academics/students').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/sections').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/sessions').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      final rawS = res[0].data;
      final listS = rawS is List ? rawS : ((rawS as Map<String, dynamic>?)?['items'] as List? ?? []);
      final secs = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
      final sess = ((res[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
      if (!mounted) return;
      setState(() {
        _students = listS.cast<Map<String, dynamic>>();
        _sections = secs;
        _sessions = sess;
        _targetSectionId ??= secs.isNotEmpty ? secs.first['id'].toString() : null;
        _targetSessionId ??= sess.isNotEmpty ? sess.first['id'].toString() : null;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _promote() async {
    if (_selectedIds.isEmpty || _targetSectionId == null || _targetSessionId == null) return;
    try {
      await ref.read(authDioClientProvider).client.post<void>('/academics/students/promote', data: {
        'student_ids': _selectedIds.toList(),
        'target_section_id': _targetSectionId,
        'target_academic_session_id': _targetSessionId,
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Promoted ${_selectedIds.length} student(s).')),
      );
      setState(() => _selectedIds.clear());
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _search.trim().toLowerCase();
    final filtered = _students.where((s) {
      if (_fromSectionId != null && s['section_id']?.toString() != _fromSectionId) return false;
      if (q.isEmpty) return true;
      return (s['full_name'] ?? '').toString().toLowerCase().contains(q) ||
          (s['admission_no'] ?? '').toString().toLowerCase().contains(q);
    }).toList();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
        if (_loading)
          const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
        else ...[
          TextField(
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Filter students by name or admission #...'),
            onChanged: (v) => setState(() => _search = v),
          ),
          const SizedBox(height: 10),
          DropdownButtonFormField<String?>(
            initialValue: _fromSectionId,
            decoration: const InputDecoration(labelText: 'Filter Source Section'),
            items: [
              const DropdownMenuItem(value: null, child: Text('All Sections')),
              ..._sections.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text('${s['class_name'] ?? ''} - ${s['name'] ?? ''}'))),
            ],
            onChanged: (v) => setState(() => _fromSectionId = v),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: DropdownButtonFormField<String?>(
                  initialValue: _targetSessionId,
                  decoration: const InputDecoration(labelText: 'Target Session'),
                  items: _sessions.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text((s['name'] ?? '').toString()))).toList(),
                  onChanged: (v) => setState(() => _targetSessionId = v),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: DropdownButtonFormField<String?>(
                  initialValue: _targetSectionId,
                  decoration: const InputDecoration(labelText: 'Target Section'),
                  items: _sections.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text('${s['class_name'] ?? ''} - ${s['name'] ?? ''}'))).toList(),
                  onChanged: (v) => setState(() => _targetSectionId = v),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: _selectedIds.isEmpty ? null : _promote,
            icon: const Icon(Icons.trending_up_outlined, size: 18),
            label: Text('Promote Selected (${_selectedIds.length})'),
          ),
          const SizedBox(height: 10),
          ...filtered.take(100).map((s) {
            final id = s['id'].toString();
            final checked = _selectedIds.contains(id);
            return CheckboxListTile(
              value: checked,
              title: Text((s['full_name'] ?? '').toString()),
              subtitle: Text('Adm: ${s['admission_no'] ?? ''}'),
              onChanged: (v) => setState(() {
                if (v == true) {
                  _selectedIds.add(id);
                } else {
                  _selectedIds.remove(id);
                }
              }),
            );
          }),
        ],
      ],
    );
  }
}
