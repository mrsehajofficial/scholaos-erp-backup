import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class UsersAccessPanel extends ConsumerStatefulWidget {
  const UsersAccessPanel({super.key});

  @override
  ConsumerState<UsersAccessPanel> createState() => _UsersAccessPanelState();
}

class _UsersAccessPanelState extends ConsumerState<UsersAccessPanel> {
  final _searchCtrl = TextEditingController();
  int _tab = 0; // 0=Users, 1=Roles
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _users = const [];
  List<Map<String, dynamic>> _roles = const [];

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
      final res = await Future.wait([
        dio.get<dynamic>('/users', queryParameters: {'page': 1, 'page_size': 100}).catchError((_) => Response(requestOptions: RequestOptions(), data: {'items': []})),
        dio.get<dynamic>('/rbac/roles').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      final rawU = res[0].data;
      final listU = rawU is List ? rawU : ((rawU as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() {
        _users = listU.cast<Map<String, dynamic>>();
        _roles = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _toggleAdmin(Map<String, dynamic> u) async {
    final isAdmin = (u['primary_role'] ?? '') == 'school_admin';
    final nextRole = isAdmin ? 'teacher' : 'school_admin';
    try {
      await ref.read(authDioClientProvider).client.patch<void>('/users/${u['id']}', data: {'primary_role': nextRole});
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Role updated to $nextRole.')));
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  Future<void> _toggleActive(Map<String, dynamic> u) async {
    final active = u['is_active'] != false;
    try {
      await ref.read(authDioClientProvider).client.patch<void>('/users/${u['id']}', data: {'is_active': !active});
      if (!mounted) return;
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  Future<void> _deleteUser(Map<String, dynamic> u) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete User'),
        content: Text('Permanently delete ${u['full_name']} (${u['email']})?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(authDioClientProvider).client.delete<void>('/users/${u['id']}');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('User deleted.')));
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  Future<void> _resetPassword(Map<String, dynamic> u) async {
    final pwCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Reset Password: ${u['full_name']}'),
        content: TextField(
          controller: pwCtrl,
          obscureText: true,
          decoration: const InputDecoration(labelText: 'New Password (min 8 chars)'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Reset')),
        ],
      ),
    );
    if (ok != true || pwCtrl.text.trim().length < 8) return;
    try {
      await ref.read(authDioClientProvider).client.post<void>(
        '/users/${u['id']}/reset-password',
        data: {'new_password': pwCtrl.text.trim()},
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Password reset.')));
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = _users.where((u) {
      if (q.isEmpty) return true;
      return (u['full_name'] ?? '').toString().toLowerCase().contains(q) ||
          (u['email'] ?? '').toString().toLowerCase().contains(q) ||
          (u['primary_role'] ?? '').toString().toLowerCase().contains(q);
    }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          SegmentedButton<int>(
            segments: [
              ButtonSegment(value: 0, label: Text('Users (${_users.length})')),
              ButtonSegment(value: 1, label: Text('Roles (${_roles.length})')),
            ],
            selected: {_tab},
            onSelectionChanged: (s) => setState(() => _tab = s.first),
          ),
          const SizedBox(height: 12),
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_tab == 1)
            ..._roles.map((r) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.admin_panel_settings_outlined),
                    title: Text((r['display_name'] ?? r['name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text('Key: ${r['name'] ?? ''}'),
                  ),
                ))
          else ...[
            TextField(
              controller: _searchCtrl,
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'Search users by name, email, or role...',
              ),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 10),
            ...filtered.map((u) {
              final role = (u['primary_role'] ?? '').toString();
              final active = u['is_active'] != false;
              return Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text((u['full_name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                                Text((u['email'] ?? '').toString(), style: Theme.of(context).textTheme.bodySmall),
                              ],
                            ),
                          ),
                          ErpStatusBadge(label: role),
                          const SizedBox(width: 6),
                          ErpStatusBadge(label: active ? 'active' : 'disabled'),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        children: [
                          if (role == 'teacher' || role == 'class_teacher' || role == 'school_admin')
                            OutlinedButton(
                              onPressed: () => _toggleAdmin(u),
                              child: Text(role == 'school_admin' ? 'Remove Admin' : 'Make Admin'),
                            ),
                          OutlinedButton(
                            onPressed: () => _resetPassword(u),
                            child: const Text('Reset PW'),
                          ),
                          OutlinedButton(
                            onPressed: () => _toggleActive(u),
                            child: Text(active ? 'Disable' : 'Enable'),
                          ),
                          TextButton(
                            onPressed: () => _deleteUser(u),
                            child: const Text('Delete', style: TextStyle(color: Colors.red)),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              );
            }),
          ],
        ],
      ),
    );
  }
}
