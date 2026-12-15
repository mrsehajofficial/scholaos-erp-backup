import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/rbac/permission_guard.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class StaffDirectoryPanel extends ConsumerStatefulWidget {
  const StaffDirectoryPanel({super.key});

  @override
  ConsumerState<StaffDirectoryPanel> createState() => _StaffDirectoryPanelState();
}

class _StaffDirectoryPanelState extends ConsumerState<StaffDirectoryPanel> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _staff = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final dio = ref.read(authDioClientProvider).client;
      final res = await dio.get<dynamic>('/academics/staff');
      final raw = res.data;
      final list = raw is List ? raw : ((raw as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() => _staff = list.cast<Map<String, dynamic>>());
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openAddStaff() async {
    final empCtrl = TextEditingController();
    final nameCtrl = TextEditingController();
    final desigCtrl = TextEditingController(text: 'Teacher');
    final deptCtrl = TextEditingController(text: 'Academics');
    final formKey = GlobalKey<FormState>();

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Staff Member'),
        content: Form(
          key: formKey,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextFormField(
                  controller: empCtrl,
                  decoration: const InputDecoration(labelText: 'Employee Code'),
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
                  controller: desigCtrl,
                  decoration: const InputDecoration(labelText: 'Designation'),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: deptCtrl,
                  decoration: const InputDecoration(labelText: 'Department'),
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
                  '/academics/staff',
                  data: {
                    'employee_code': empCtrl.text.trim(),
                    'full_name': nameCtrl.text.trim(),
                    'designation': desigCtrl.text.trim(),
                    'department': deptCtrl.text.trim(),
                    'joining_date': DateTime.now().toIso8601String().substring(0, 10),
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
    empCtrl.dispose();
    nameCtrl.dispose();
    desigCtrl.dispose();
    deptCtrl.dispose();
    if (saved == true) await _load();
  }

  Future<void> _openEditStaff(Map<String, dynamic> staffRow) async {
    final empCtrl = TextEditingController(text: staffRow['employee_code']?.toString() ?? '');
    final nameCtrl = TextEditingController(text: staffRow['full_name']?.toString() ?? '');
    final desigCtrl = TextEditingController(text: staffRow['designation']?.toString() ?? '');
    final deptCtrl = TextEditingController(text: staffRow['department']?.toString() ?? '');
    final phoneCtrl = TextEditingController(text: staffRow['phone']?.toString() ?? '');
    final salaryCtrl = TextEditingController(text: staffRow['base_salary']?.toString() ?? '0.00');
    String empStatus = staffRow['employment_status']?.toString() ?? 'active';
    if (!['active', 'inactive', 'on_leave', 'terminated'].contains(empStatus)) {
      empStatus = 'active';
    }
    final formKey = GlobalKey<FormState>();

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Edit Staff Member'),
        content: Form(
          key: formKey,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextFormField(
                  controller: empCtrl,
                  decoration: const InputDecoration(labelText: 'Employee Code'),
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
                  controller: desigCtrl,
                  decoration: const InputDecoration(labelText: 'Designation'),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: deptCtrl,
                  decoration: const InputDecoration(labelText: 'Department'),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: phoneCtrl,
                  decoration: const InputDecoration(labelText: 'Phone'),
                  keyboardType: TextInputType.phone,
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: salaryCtrl,
                  decoration: const InputDecoration(labelText: 'Base Monthly Salary'),
                  keyboardType: TextInputType.number,
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: empStatus,
                  decoration: const InputDecoration(labelText: 'Employment Status'),
                  items: const [
                    DropdownMenuItem(value: 'active', child: Text('Active')),
                    DropdownMenuItem(value: 'on_leave', child: Text('On Leave')),
                    DropdownMenuItem(value: 'inactive', child: Text('Inactive')),
                    DropdownMenuItem(value: 'terminated', child: Text('Terminated')),
                  ],
                  onChanged: (v) => empStatus = v ?? 'active',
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
                  '/academics/staff/${staffRow['id']}',
                  data: {
                    'employee_code': empCtrl.text.trim(),
                    'full_name': nameCtrl.text.trim(),
                    'designation': desigCtrl.text.trim(),
                    'department': deptCtrl.text.trim(),
                    'phone': phoneCtrl.text.trim().isEmpty ? null : phoneCtrl.text.trim(),
                    'base_salary': salaryCtrl.text.trim().isEmpty ? '0.00' : salaryCtrl.text.trim(),
                    'employment_status': empStatus,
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
            child: const Text('Save Changes'),
          ),
        ],
      ),
    );
    empCtrl.dispose();
    nameCtrl.dispose();
    desigCtrl.dispose();
    deptCtrl.dispose();
    phoneCtrl.dispose();
    salaryCtrl.dispose();
    if (saved == true) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final canManage = hasPermission(ref.watch(authNotifierProvider).user, 'staff.manage');
    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = q.isEmpty
        ? _staff
        : _staff.where((s) {
            final n = (s['full_name']?.toString() ?? '').toLowerCase();
            final c = (s['employee_code']?.toString() ?? '').toLowerCase();
            final d = (s['designation']?.toString() ?? '').toLowerCase();
            return n.contains(q) || c.contains(q) || d.contains(q);
          }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _searchCtrl,
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(
                    hintText: 'Filter staff by name, code, designation...',
                    prefixIcon: Icon(Icons.search_rounded),
                  ),
                ),
              ),
              if (canManage) ...[
                const SizedBox(width: 10),
                FilledButton.icon(
                  onPressed: _openAddStaff,
                  icon: const Icon(Icons.person_add_alt_1_outlined, size: 18),
                  label: const Text('Add'),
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
          else if (filtered.isEmpty)
            const ErpEmptyState(
              icon: Icons.badge_outlined,
              title: 'No Staff Records',
              subtitle: 'Add teaching or non-teaching staff members to populate the directory.',
            )
          else
            Card(
              child: Column(
                children: filtered.map((s) {
                  return ListTile(
                    leading: CircleAvatar(
                      child: Text(
                        (s['full_name']?.toString() ?? 'T').substring(0, 1).toUpperCase(),
                      ),
                    ),
                    title: Text(s['full_name']?.toString() ?? ''),
                    subtitle: Text(
                      '${s['employee_code'] ?? ''} • ${s['designation'] ?? 'Staff'} (${s['department'] ?? 'General'})',
                    ),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Chip(label: Text('${s['employment_status'] ?? 'active'}')),
                        if (canManage)
                          IconButton(
                            tooltip: 'Edit staff',
                            icon: const Icon(Icons.edit_outlined, size: 18),
                            onPressed: () => _openEditStaff(s),
                          ),
                      ],
                    ),
                    onTap: canManage ? () => _openEditStaff(s) : null,
                  );
                }).toList(),
              ),
            ),
        ],
      ),
    );
  }
}
