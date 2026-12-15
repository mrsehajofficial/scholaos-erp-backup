import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class SchoolAdminPanel extends ConsumerStatefulWidget {
  const SchoolAdminPanel({super.key});

  @override
  ConsumerState<SchoolAdminPanel> createState() => _SchoolAdminPanelState();
}

class _SchoolAdminPanelState extends ConsumerState<SchoolAdminPanel> {
  late Future<Map<String, dynamic>> _summaryFuture;

  @override
  void initState() {
    super.initState();
    _summaryFuture = _loadSummary();
  }

  Future<Map<String, dynamic>> _loadSummary() async {
    try {
      final dio = ref.read(authDioClientProvider).client;
      final usersFuture = dio.get<Map<String, dynamic>>('/users?page=1&page_size=25');
      final rolesFuture = dio.get<List<dynamic>>('/rbac/roles');
      final settingsFuture = dio.get<Map<String, dynamic>>('/school/settings');

      final usersRes = await usersFuture;
      final rolesRes = await rolesFuture;
      final settingsRes = await settingsFuture;

      final users = (usersRes.data?['items'] as List<dynamic>? ?? []);
      final roles = (rolesRes.data ?? []);
      final settings = settingsRes.data ?? {};
      return {
        'users': users.cast<Map<String, dynamic>>(),
        'rolesCount': roles.length,
        'attendanceMode': settings['attendance_mode']?.toString() ?? 'both',
      };
    } catch (err) {
      throw mapDioError(err);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'School Directory & RBAC',
                  style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                ),
                IconButton(
                  tooltip: 'Refresh directory',
                  onPressed: () => setState(() => _summaryFuture = _loadSummary()),
                  icon: const Icon(Icons.refresh_rounded),
                ),
              ],
            ),
            const SizedBox(height: 8),
            FutureBuilder<Map<String, dynamic>>(
              future: _summaryFuture,
              builder: (context, snapshot) {
                if (snapshot.connectionState == ConnectionState.waiting) {
                  return const Padding(
                    padding: EdgeInsets.all(16),
                    child: Center(child: CircularProgressIndicator()),
                  );
                }
                if (snapshot.hasError) {
                  return Text(
                    snapshot.error.toString(),
                    style: TextStyle(color: theme.colorScheme.error),
                  );
                }
                final data = snapshot.data ?? const {};
                final users = (data['users'] as List<Map<String, dynamic>>?) ?? const [];
                final rolesCount = data['rolesCount'] ?? 0;
                final attendanceMode = data['attendanceMode'] ?? 'both';

                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        Chip(label: Text('${users.length} school users')),
                        Chip(label: Text('$rolesCount roles')),
                        Chip(label: Text('Attendance: $attendanceMode')),
                      ],
                    ),
                    const SizedBox(height: 12),
                    ...users.take(6).map(
                          (u) => ListTile(
                            contentPadding: EdgeInsets.zero,
                            leading: const Icon(Icons.person_outline_rounded),
                            title: Text(u['full_name']?.toString() ?? ''),
                            subtitle: Text(u['email']?.toString() ?? ''),
                            trailing: Chip(label: Text(u['primary_role']?.toString() ?? '')),
                          ),
                        ),
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}
