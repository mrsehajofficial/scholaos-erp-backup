import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class PlatformSchoolsPanel extends ConsumerStatefulWidget {
  const PlatformSchoolsPanel({super.key});

  @override
  ConsumerState<PlatformSchoolsPanel> createState() => _PlatformSchoolsPanelState();
}

class _PlatformSchoolsPanelState extends ConsumerState<PlatformSchoolsPanel> {
  late Future<List<Map<String, dynamic>>> _schoolsFuture;

  @override
  void initState() {
    super.initState();
    _schoolsFuture = _loadSchools();
  }

  Future<List<Map<String, dynamic>>> _loadSchools() async {
    try {
      final dio = ref.read(authDioClientProvider).client;
      final res = await dio.get<Map<String, dynamic>>('/platform/schools?page=1&page_size=25');
      final items = (res.data?['items'] as List<dynamic>? ?? []);
      return items.cast<Map<String, dynamic>>();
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
                  'Registered Schools',
                  style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                ),
                IconButton(
                  tooltip: 'Refresh schools',
                  onPressed: () => setState(() => _schoolsFuture = _loadSchools()),
                  icon: const Icon(Icons.refresh_rounded),
                ),
              ],
            ),
            const SizedBox(height: 8),
            FutureBuilder<List<Map<String, dynamic>>>(
              future: _schoolsFuture,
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
                final schools = snapshot.data ?? const [];
                if (schools.isEmpty) {
                  return const Text('No school tenants provisioned yet.');
                }
                return Column(
                  children: schools
                      .map(
                        (s) => ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.apartment_rounded),
                          title: Text(s['name']?.toString() ?? ''),
                          subtitle: Text('${s['slug']} • ${s['user_count'] ?? 0} users'),
                          trailing: Chip(label: Text(s['status']?.toString() ?? 'active')),
                        ),
                      )
                      .toList(),
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}
