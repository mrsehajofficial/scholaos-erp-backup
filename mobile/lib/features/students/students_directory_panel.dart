import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/rbac/permission_guard.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/students/student_profile_screen.dart';

class StudentsDirectoryPanel extends ConsumerStatefulWidget {
  const StudentsDirectoryPanel({super.key});

  @override
  ConsumerState<StudentsDirectoryPanel> createState() => _StudentsDirectoryPanelState();
}

class _StudentsDirectoryPanelState extends ConsumerState<StudentsDirectoryPanel> {
  final _searchController = TextEditingController();
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _students = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final dio = ref.read(authDioClientProvider).client;
      final q = _searchController.text.trim();
      final res = await dio.get<dynamic>(
        '/academics/students',
        queryParameters: q.isEmpty ? null : {'search': q},
      );
      final raw = res.data;
      final list = raw is List ? raw : ((raw as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() => _students = list.cast<Map<String, dynamic>>());
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openEnrollDialog() async {
    final admCtrl = TextEditingController();
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    String gender = 'male';
    final formKey = GlobalKey<FormState>();

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Enroll New Student'),
        content: Form(
          key: formKey,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextFormField(
                  controller: admCtrl,
                  decoration: const InputDecoration(labelText: 'Admission Number'),
                  validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'Full Name'),
                  validator: (v) => (v == null || v.trim().length < 2) ? 'Required' : null,
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: gender,
                  decoration: const InputDecoration(labelText: 'Gender'),
                  items: const [
                    DropdownMenuItem(value: 'male', child: Text('Male')),
                    DropdownMenuItem(value: 'female', child: Text('Female')),
                    DropdownMenuItem(value: 'other', child: Text('Other')),
                  ],
                  onChanged: (v) => gender = v ?? 'male',
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: phoneCtrl,
                  decoration: const InputDecoration(labelText: 'Phone (optional)'),
                  keyboardType: TextInputType.phone,
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              if (!formKey.currentState!.validate()) return;
              try {
                final dio = ref.read(authDioClientProvider).client;
                await dio.post<Map<String, dynamic>>(
                  '/academics/students',
                  data: {
                    'admission_no': admCtrl.text.trim(),
                    'full_name': nameCtrl.text.trim(),
                    'gender': gender,
                    'phone': phoneCtrl.text.trim().isEmpty ? null : phoneCtrl.text.trim(),
                    'admission_date': DateTime.now().toIso8601String().substring(0, 10),
                  },
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              } catch (err) {
                if (ctx.mounted) {
                  ScaffoldMessenger.of(ctx).showSnackBar(
                    SnackBar(content: Text(mapDioError(err).detail)),
                  );
                }
              }
            },
            child: const Text('Enroll'),
          ),
        ],
      ),
    );
    admCtrl.dispose();
    nameCtrl.dispose();
    phoneCtrl.dispose();
    if (saved == true) await _load();
  }

  Future<void> _openEditStudentDialog(Map<String, dynamic> detail) async {
    final admCtrl = TextEditingController(text: detail['admission_no']?.toString() ?? '');
    final nameCtrl = TextEditingController(text: detail['full_name']?.toString() ?? '');
    final fatherCtrl = TextEditingController(text: detail['father_name']?.toString() ?? '');
    final phoneCtrl = TextEditingController(text: detail['phone']?.toString() ?? '');
    final cityCtrl = TextEditingController(text: detail['city']?.toString() ?? '');
    final stateCtrl = TextEditingController(text: detail['state']?.toString() ?? '');
    String gender = (detail['gender']?.toString().toLowerCase() ?? 'male');
    if (!['male', 'female', 'other'].contains(gender)) gender = 'male';
    String statusVal = detail['status']?.toString() ?? 'active';
    if (!['active', 'transferred', 'withdrawn', 'archived'].contains(statusVal)) {
      statusVal = 'active';
    }
    final formKey = GlobalKey<FormState>();

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Edit Student Profile'),
        content: Form(
          key: formKey,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextFormField(
                  controller: admCtrl,
                  decoration: const InputDecoration(labelText: 'Admission Number'),
                  validator: (v) => (v == null || v.trim().isEmpty) ? 'Required' : null,
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'Full Name'),
                  validator: (v) => (v == null || v.trim().length < 2) ? 'Required' : null,
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: fatherCtrl,
                  decoration: const InputDecoration(labelText: 'Father / Guardian Name'),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: gender,
                  decoration: const InputDecoration(labelText: 'Gender'),
                  items: const [
                    DropdownMenuItem(value: 'male', child: Text('Male')),
                    DropdownMenuItem(value: 'female', child: Text('Female')),
                    DropdownMenuItem(value: 'other', child: Text('Other')),
                  ],
                  onChanged: (v) => gender = v ?? 'male',
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: phoneCtrl,
                  decoration: const InputDecoration(labelText: 'Phone'),
                  keyboardType: TextInputType.phone,
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: cityCtrl,
                  decoration: const InputDecoration(labelText: 'City'),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: stateCtrl,
                  decoration: const InputDecoration(labelText: 'State'),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: statusVal,
                  decoration: const InputDecoration(labelText: 'Status'),
                  items: const [
                    DropdownMenuItem(value: 'active', child: Text('Active')),
                    DropdownMenuItem(value: 'transferred', child: Text('Transferred')),
                    DropdownMenuItem(value: 'withdrawn', child: Text('Withdrawn')),
                    DropdownMenuItem(value: 'archived', child: Text('Archived')),
                  ],
                  onChanged: (v) => statusVal = v ?? 'active',
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              if (!formKey.currentState!.validate()) return;
              try {
                final dio = ref.read(authDioClientProvider).client;
                await dio.patch<Map<String, dynamic>>(
                  '/academics/students/${detail['id']}',
                  data: {
                    'admission_no': admCtrl.text.trim(),
                    'full_name': nameCtrl.text.trim(),
                    'father_name': fatherCtrl.text.trim().isEmpty ? null : fatherCtrl.text.trim(),
                    'gender': gender,
                    'phone': phoneCtrl.text.trim().isEmpty ? null : phoneCtrl.text.trim(),
                    'city': cityCtrl.text.trim().isEmpty ? null : cityCtrl.text.trim(),
                    'state': stateCtrl.text.trim().isEmpty ? null : stateCtrl.text.trim(),
                    'status': statusVal,
                  },
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              } catch (err) {
                if (ctx.mounted) {
                  ScaffoldMessenger.of(ctx).showSnackBar(
                    SnackBar(content: Text(mapDioError(err).detail)),
                  );
                }
              }
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
    admCtrl.dispose();
    nameCtrl.dispose();
    fatherCtrl.dispose();
    phoneCtrl.dispose();
    cityCtrl.dispose();
    stateCtrl.dispose();
    if (saved == true) await _load();
  }

  Future<void> _showStudentDetail(Map<String, dynamic> student) async {
    final dio = ref.read(authDioClientProvider).client;
    Map<String, dynamic>? detail;
    try {
      final res = await dio.get<Map<String, dynamic>>('/academics/students/${student['id']}');
      detail = res.data;
    } catch (_) {
      detail = student;
    }
    if (!mounted) return;
    final canUpdate = hasPermission(ref.read(authNotifierProvider).user, 'students.update');

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(
                  child: Text((detail?['full_name']?.toString() ?? 'S').substring(0, 1).toUpperCase()),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        detail?['full_name']?.toString() ?? '',
                        style: Theme.of(ctx).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      Text('Admission No: ${detail?['admission_no'] ?? ''}'),
                    ],
                  ),
                ),
                Chip(label: Text('${detail?['status'] ?? 'active'}')),
              ],
            ),
            const Divider(height: 24),
            Text('Gender: ${detail?['gender'] ?? '—'}'),
            Text('Admission Date: ${detail?['admission_date'] ?? '—'}'),
            if (detail?['phone'] != null) Text('Phone: ${detail?['phone']}'),
            if (detail?['father_name'] != null) Text('Guardian: ${detail?['father_name']}'),
            if (detail?['city'] != null || detail?['state'] != null)
              Text('Location: ${detail?['city'] ?? ''} ${detail?['state'] ?? ''}'),
            const SizedBox(height: 16),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (detail != null)
                  OutlinedButton.icon(
                    onPressed: () {
                      Navigator.pop(ctx);
                      Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => StudentProfileScreen(studentId: detail!['id'].toString()),
                        ),
                      );
                    },
                    icon: const Icon(Icons.person_outline, size: 18),
                    label: const Text('Open Full Profile'),
                  ),
                if (canUpdate && detail != null)
                  FilledButton.icon(
                    onPressed: () {
                      Navigator.pop(ctx);
                      _openEditStudentDialog(detail!);
                    },
                    icon: const Icon(Icons.edit_outlined, size: 18),
                    label: const Text('Edit Student Info'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final canCreate = hasPermission(ref.watch(authNotifierProvider).user, 'students.create');
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _searchController,
                  onSubmitted: (_) => _load(),
                  decoration: InputDecoration(
                    hintText: 'Search by name or admission no...',
                    prefixIcon: const Icon(Icons.search_rounded),
                    suffixIcon: IconButton(
                      onPressed: _load,
                      icon: const Icon(Icons.arrow_forward_rounded),
                    ),
                  ),
                ),
              ),
              if (canCreate) ...[
                const SizedBox(width: 10),
                FilledButton.icon(
                  onPressed: _openEnrollDialog,
                  icon: const Icon(Icons.person_add_outlined, size: 18),
                  label: const Text('Enroll'),
                ),
              ],
            ],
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
          else if (_students.isEmpty)
            const ErpEmptyState(
              icon: Icons.school_outlined,
              title: 'No Students Found',
              subtitle: 'Enroll a student or import records from Gurukul 2.0 to populate the directory.',
            )
          else
            Card(
              child: Column(
                children: _students.map((s) {
                  return ListTile(
                    leading: CircleAvatar(
                      child: Text(
                        (s['full_name']?.toString() ?? 'S').substring(0, 1).toUpperCase(),
                      ),
                    ),
                    title: Text(s['full_name']?.toString() ?? ''),
                    subtitle: Text('${s['admission_no'] ?? ''} • ${s['gender'] ?? '—'}'),
                    trailing: const Icon(Icons.chevron_right_rounded),
                    onTap: () => _showStudentDetail(s),
                  );
                }).toList(),
              ),
            ),
        ],
      ),
    );
  }
}
