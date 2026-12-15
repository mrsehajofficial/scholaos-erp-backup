import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class SyllabusTrackingPanel extends ConsumerStatefulWidget {
  const SyllabusTrackingPanel({required this.roleMode, super.key});
  final String roleMode; // admin | teacher | student

  @override
  ConsumerState<SyllabusTrackingPanel> createState() => _SyllabusTrackingPanelState();
}

class _SyllabusTrackingPanelState extends ConsumerState<SyllabusTrackingPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _classes = const [];
  List<Map<String, dynamic>> _sections = const [];
  List<Map<String, dynamic>> _subjects = const [];
  List<Map<String, dynamic>> _chapters = const [];
  Map<String, dynamic>? _schedule;

  String? _classId;
  String? _sectionId;
  String? _subjectId;
  String _statusFilter = 'all'; // all | pending | completed | behind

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
        dio.get<dynamic>('/academics/classes').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/sections').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/subjects').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/syllabus').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<Map<String, dynamic>>('/academics/syllabus/semester-schedule').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
      ]);
      if (!mounted) return;
      final cls = ((res[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
      final secs = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
      final subs = ((res[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
      setState(() {
        _classes = cls;
        _sections = secs;
        _subjects = subs;
        _chapters = ((res[3].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _schedule = res[4].data;
        _classId ??= cls.isNotEmpty ? cls.first['id']?.toString() : null;
        _subjectId ??= subs.isNotEmpty ? subs.first['id']?.toString() : null;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _toggleMilestone(Map<String, dynamic> ch, String field, bool current) async {
    if (widget.roleMode == 'student') return;
    try {
      await ref.read(authDioClientProvider).client.patch<void>(
        '/academics/syllabus/${ch['id']}',
        data: {field: !current},
      );
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  Future<void> _addChapter() async {
    if (_classId == null || _subjectId == null) return;
    final titleCtrl = TextEditingController();
    int semester = 1;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setD) => AlertDialog(
          title: const Text('Add Syllabus Chapter'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: titleCtrl, decoration: const InputDecoration(labelText: 'Chapter Title')),
              const SizedBox(height: 10),
              DropdownButtonFormField<int>(
                initialValue: semester,
                decoration: const InputDecoration(labelText: 'Semester Half'),
                items: const [
                  DropdownMenuItem(value: 1, child: Text('Semester 1 (First Half)')),
                  DropdownMenuItem(value: 2, child: Text('Semester 2 (Second Half)')),
                ],
                onChanged: (v) => setD(() => semester = v ?? 1),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Add')),
          ],
        ),
      ),
    );
    if (ok != true || titleCtrl.text.trim().isEmpty) return;
    try {
      await ref.read(authDioClientProvider).client.post<void>('/academics/syllabus', data: {
        'class_id': _classId,
        if (_sectionId != null) 'section_id': _sectionId,
        'subject_id': _subjectId,
        'semester': semester,
        'title': titleCtrl.text.trim(),
      });
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final classSections = _sections.where((s) => _classId == null || s['class_id']?.toString() == _classId).toList();
    final filtered = _chapters.where((ch) {
      if (_classId != null && ch['class_id']?.toString() != _classId) return false;
      if (_sectionId != null && ch['section_id'] != null && ch['section_id']?.toString() != _sectionId) return false;
      if (_subjectId != null && ch['subject_id']?.toString() != _subjectId) return false;
      final done = ch['reading_done'] == true &&
          ch['notes_done'] == true &&
          ch['chapter_test_done'] == true &&
          ch['unit_test_done'] == true;
      if (_statusFilter == 'completed' && !done) return false;
      if (_statusFilter == 'pending' && done) return false;
      if (_statusFilter == 'behind' && ch['is_behind'] != true) return false;
      return true;
    }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_schedule != null) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Two-Semester Cutoffs', style: TextStyle(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 4),
                    Text('Sem 1: ${_schedule!['sem1_start'] ?? '—'} → ${_schedule!['sem1_end'] ?? '—'}', style: Theme.of(context).textTheme.bodySmall),
                    Text('Sem 2: ${_schedule!['sem2_start'] ?? '—'} → ${_schedule!['sem2_end'] ?? '—'}', style: Theme.of(context).textTheme.bodySmall),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 10),
          ],
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              SizedBox(
                width: 160,
                child: DropdownButtonFormField<String?>(
                  initialValue: _classId,
                  decoration: const InputDecoration(labelText: 'Class'),
                  items: [
                    const DropdownMenuItem(value: null, child: Text('All Classes')),
                    ..._classes.map((c) => DropdownMenuItem(value: c['id'].toString(), child: Text((c['name'] ?? '').toString()))),
                  ],
                  onChanged: (v) => setState(() {
                    _classId = v;
                    _sectionId = null;
                  }),
                ),
              ),
              SizedBox(
                width: 160,
                child: DropdownButtonFormField<String?>(
                  initialValue: _sectionId,
                  decoration: const InputDecoration(labelText: 'Section'),
                  items: [
                    const DropdownMenuItem(value: null, child: Text('All Sections')),
                    ...classSections.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text((s['name'] ?? '').toString()))),
                  ],
                  onChanged: (v) => setState(() => _sectionId = v),
                ),
              ),
              SizedBox(
                width: 170,
                child: DropdownButtonFormField<String?>(
                  initialValue: _subjectId,
                  decoration: const InputDecoration(labelText: 'Subject'),
                  items: [
                    const DropdownMenuItem(value: null, child: Text('All Subjects')),
                    ..._subjects.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text((s['name'] ?? '').toString()))),
                  ],
                  onChanged: (v) => setState(() => _subjectId = v),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'all', label: Text('All')),
                ButtonSegment(value: 'pending', label: Text('Pending')),
                ButtonSegment(value: 'behind', label: Text('Behind')),
                ButtonSegment(value: 'completed', label: Text('Completed')),
              ],
              selected: {_statusFilter},
              onSelectionChanged: (s) => setState(() => _statusFilter = s.first),
            ),
          ),
          if (widget.roleMode == 'admin') ...[
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton.icon(onPressed: _addChapter, icon: const Icon(Icons.add, size: 18), label: const Text('Add Chapter')),
            ),
          ],
          const SizedBox(height: 12),
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (filtered.isEmpty)
            const ErpEmptyState(
              icon: Icons.menu_book_outlined,
              title: 'No Syllabus Chapters',
              subtitle: 'No chapters match the current class, section, subject, and status filter.',
            )
          else
            ...filtered.map((ch) {
              final r = ch['reading_done'] == true;
              final n = ch['notes_done'] == true;
              final ct = ch['chapter_test_done'] == true;
              final ut = ch['unit_test_done'] == true;
              final done = r && n && ct && ut;
              return Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${ch['title'] ?? 'Chapter'} (Sem ${ch['semester'] ?? 1})',
                              style: const TextStyle(fontWeight: FontWeight.w700),
                            ),
                          ),
                          ErpStatusBadge(label: done ? 'completed' : 'pending'),
                        ],
                      ),
                      if (ch['approval_status'] == 'pending')
                        const Padding(
                          padding: EdgeInsets.only(top: 4),
                          child: Text('Awaiting Admin Approval', style: TextStyle(fontSize: 11, color: Colors.orange)),
                        ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        children: [
                          FilterChip(label: const Text('Reading'), selected: r, onSelected: widget.roleMode == 'student' ? null : (_) => _toggleMilestone(ch, 'reading_done', r)),
                          FilterChip(label: const Text('Notes/Work'), selected: n, onSelected: widget.roleMode == 'student' ? null : (_) => _toggleMilestone(ch, 'notes_done', n)),
                          FilterChip(label: const Text('Test'), selected: ct, onSelected: widget.roleMode == 'student' ? null : (_) => _toggleMilestone(ch, 'chapter_test_done', ct)),
                          FilterChip(label: const Text('Unit Test'), selected: ut, onSelected: widget.roleMode == 'student' ? null : (_) => _toggleMilestone(ch, 'unit_test_done', ut)),
                        ],
                      ),
                    ],
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }
}
