import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class ProfileHubPanel extends ConsumerStatefulWidget {
  const ProfileHubPanel({
    required this.experience,
    required this.onNavigateToId,
    super.key,
  });

  final String experience; // 'admin' | 'teacher' | 'student'
  final void Function(String destinationId) onNavigateToId;

  @override
  ConsumerState<ProfileHubPanel> createState() => _ProfileHubPanelState();
}

class _ProfileHubPanelState extends ConsumerState<ProfileHubPanel> {
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _profile;
  List<Map<String, dynamic>> _sessions = const [];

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
      final res = await dio.get<Map<String, dynamic>>('/academics/me/profile');
      final sessRes = await dio.get<List<dynamic>>('/auth/sessions');
      setState(() {
        _profile = res.data;
        _sessions = (sessRes.data ?? []).cast<Map<String, dynamic>>();
      });
    } catch (err) {
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final staff = _profile?['staff'] as Map<String, dynamic>?;
    final student = _profile?['student'] as Map<String, dynamic>?;
    final customFields =
        (_profile?['custom_fields'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            if (widget.experience != 'admin') ...[
              OutlinedButton.icon(
                onPressed: () => widget.onNavigateToId('my_attendance'),
                icon: const Icon(Icons.event_available_outlined, size: 16),
                label: const Text('My Attendance'),
              ),
              OutlinedButton.icon(
                onPressed: () => widget.onNavigateToId('my_schedule'),
                icon: const Icon(Icons.calendar_today_outlined, size: 16),
                label: const Text('My Schedule'),
              ),
              OutlinedButton.icon(
                onPressed: () => widget.onNavigateToId('my_performance'),
                icon: const Icon(Icons.bar_chart_outlined, size: 16),
                label: const Text('My Performance'),
              ),
            ],
            if (widget.experience == 'student')
              OutlinedButton.icon(
                onPressed: () => widget.onNavigateToId('my_fees'),
                icon: const Icon(Icons.receipt_long_outlined, size: 16),
                label: const Text('My Fees'),
              ),
          ],
        ),
        const SizedBox(height: 12),
        if (_error != null)
          Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        if (_loading)
          const Center(child: CircularProgressIndicator())
        else if (student != null) ...[
          _SectionCard(
            title: 'Personal & Academic Information',
            rows: [
              ('Student Name', student['full_name']),
              ("Father's Name", student['father_name']),
              ('Phone Number', student['phone']),
              ('City / State', '${student['city'] ?? ''} ${student['state'] ?? ''}'.trim()),
              ('Address', student['address']),
              ('Category', student['category']),
              ('Admission Number', student['admission_no']),
              ('Roll Number', student['roll_number']),
              ('Class / Section', '${student['class_name'] ?? '—'} - ${student['section_name'] ?? '—'}'),
              ('Class Incharge', student['class_incharge']),
              ('Total Fees', student['total_fees']),
              ('Fees Paid', student['fees_paid']),
              ('Pending Fees', student['pending_fees']),
            ],
          ),
        ] else if (staff != null) ...[
          _SectionCard(
            title: 'Teacher / Staff Profile',
            rows: [
              ('Name', staff['full_name']),
              ('Phone Number', staff['phone']),
              ('Email', staff['email']),
              ('Gender', staff['gender']),
              ('State / City', '${staff['state'] ?? ''} ${staff['city'] ?? ''}'.trim()),
              ('Address', staff['address']),
              ('Category', staff['category']),
              ('Financial Status', staff['financial_status']),
              ('Organization', _profile?['school_name']),
              ('Designation', staff['designation']),
              ('Qualification', staff['qualification']),
              ('Classes Taught', (staff['classes_taught'] as List<dynamic>? ?? []).join(', ')),
              ('Subjects Taught', (staff['subjects_taught'] as List<dynamic>? ?? []).join(', ')),
              ('Class Incharge', (staff['class_incharge'] as List<dynamic>? ?? []).join(', ')),
            ],
          ),
        ] else
          _SectionCard(
            title: 'Account Information',
            rows: [
              ('Name', _profile?['user']?['full_name']),
              ('Email', _profile?['user']?['email']),
              ('Organization', _profile?['school_name']),
              ('Role', _profile?['role']),
            ],
          ),
        if (customFields.isNotEmpty) ...[
          const SizedBox(height: 12),
          _SectionCard(
            title: 'Additional Information',
            rows: customFields.map((f) => (f['label'].toString(), f['value'])).toList(),
          ),
        ],
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'Active Sessions',
                      style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                    ),
                    TextButton(
                      onPressed: () async {
                        await ref.read(authDioClientProvider).client.post<void>('/auth/logout-all');
                        if (mounted) {
                          await ref.read(authNotifierProvider.notifier).logout();
                        }
                      },
                      child: const Text('Revoke All'),
                    ),
                  ],
                ),
                const Divider(height: 12),
                if (_sessions.isEmpty)
                  const Text('No active sessions.', style: TextStyle(fontSize: 12))
                else
                  ..._sessions.map(
                    (s) => ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        '${(s['client_type'] ?? 'api').toString().toUpperCase()} • ${s['origin_ip'] ?? '—'}',
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                      ),
                      subtitle: Text(
                        'Risk: ${s['risk_level']} • ${s['revoked_at'] != null ? 'Revoked' : 'Active'}',
                        style: const TextStyle(fontSize: 11),
                      ),
                      trailing: s['revoked_at'] == null
                          ? TextButton(
                              onPressed: () async {
                                await ref
                                    .read(authDioClientProvider)
                                    .client
                                    .delete<void>('/auth/sessions/${s['id']}');
                                await _load();
                              },
                              child: const Text('Revoke'),
                            )
                          : null,
                    ),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(
            onPressed: () async {
              final curCtrl = TextEditingController();
              final newCtrl = TextEditingController();
              final ok = await showDialog<bool>(
                context: context,
                builder: (ctx) => AlertDialog(
                  title: const Text('Change Own Password'),
                  content: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      TextField(
                        controller: curCtrl,
                        obscureText: true,
                        decoration: const InputDecoration(labelText: 'Current Password'),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: newCtrl,
                        obscureText: true,
                        decoration: const InputDecoration(labelText: 'New Password (min 8 chars)'),
                      ),
                    ],
                  ),
                  actions: [
                    TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
                    FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Update Password')),
                  ],
                ),
              );
              if (ok == true && newCtrl.text.trim().length >= 8) {
                try {
                  await ref.read(authDioClientProvider).client.post<void>(
                    '/auth/change-password',
                    data: {
                      'current_password': curCtrl.text,
                      'new_password': newCtrl.text.trim(),
                    },
                  );
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Password changed successfully.')),
                  );
                } catch (err) {
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text(mapDioError(err).detail)),
                  );
                }
              }
              curCtrl.dispose();
              newCtrl.dispose();
            },
            icon: const Icon(Icons.lock_reset_outlined, size: 18),
            label: const Text('Change Own Password'),
          ),
        ),
      ],
    );
  }
}

class _SectionCard extends StatelessWidget {
  const _SectionCard({required this.title, required this.rows});

  final String title;
  final List<(String, dynamic)> rows;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
            const Divider(height: 16),
            ...rows.map(
              (r) => Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(r.$1, style: const TextStyle(fontSize: 12, color: Colors.black54)),
                    const SizedBox(width: 12),
                    Flexible(
                      child: Text(
                        (r.$2 == null || r.$2.toString().trim().isEmpty) ? '—' : r.$2.toString(),
                        textAlign: TextAlign.end,
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
