import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class SettingsPanel extends ConsumerStatefulWidget {
  const SettingsPanel({super.key});

  @override
  ConsumerState<SettingsPanel> createState() => _SettingsPanelState();
}

class _SettingsPanelState extends ConsumerState<SettingsPanel> {
  bool _loading = true;
  String? _error;
  bool _syllabusRequireApproval = true;
  bool _forceDailyRelogin = false;
  String _ipAction = 'require_reauth';
  final _schoolNameCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _addrCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _schoolNameCtrl.dispose();
    _phoneCtrl.dispose();
    _addrCtrl.dispose();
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
        dio.get<Map<String, dynamic>>('/school/settings').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
        dio.get<Map<String, dynamic>>('/academics/syllabus/mark-settings').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
      ]);
      final s = res[0].data ?? {};
      final syl = res[1].data ?? {};
      final sec = (s['security_policy_json'] as Map<String, dynamic>?) ?? {};
      if (!mounted) return;
      setState(() {
        _schoolNameCtrl.text = (s['school_name'] ?? '').toString();
        _phoneCtrl.text = (s['phone'] ?? '').toString();
        _addrCtrl.text = (s['address'] ?? '').toString();
        _ipAction = (sec['ip_change_action'] ?? 'require_reauth').toString();
        _forceDailyRelogin = sec['force_daily_relogin'] == true;
        _syllabusRequireApproval = syl['require_admin_approval'] != false;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _saveSettings() async {
    try {
      final dio = ref.read(authDioClientProvider).client;
      await Future.wait([
        dio.put<void>('/school/settings', data: {
          'school_name': _schoolNameCtrl.text.trim(),
          'phone': _phoneCtrl.text.trim(),
          'address': _addrCtrl.text.trim(),
          'security_policy_json': {
            'ip_change_action': _ipAction,
            'force_daily_relogin': _forceDailyRelogin,
          },
        }),
        dio.put<void>('/academics/syllabus/mark-settings', data: {
          'require_admin_approval': _syllabusRequireApproval,
        }),
      ]);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Settings saved.')));
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
        if (_loading)
          const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
        else ...[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('School & Security Configuration', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 12),
                  TextField(controller: _schoolNameCtrl, decoration: const InputDecoration(labelText: 'School Name')),
                  const SizedBox(height: 10),
                  TextField(controller: _phoneCtrl, decoration: const InputDecoration(labelText: 'Contact Phone')),
                  const SizedBox(height: 10),
                  TextField(controller: _addrCtrl, decoration: const InputDecoration(labelText: 'Address')),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    initialValue: _ipAction,
                    decoration: const InputDecoration(labelText: 'Session IP Mismatch Policy'),
                    items: const [
                      DropdownMenuItem(value: 'require_reauth', child: Text('Strict Lock (Logout on IP mismatch)')),
                      DropdownMenuItem(value: 'require_reauth_privileged', child: Text('Lock Privileged Roles')),
                      DropdownMenuItem(value: 'log_only', child: Text('Log Only')),
                    ],
                    onChanged: (v) => setState(() => _ipAction = v ?? 'require_reauth'),
                  ),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Force Daily Security Re-login (Asia/Kolkata)'),
                    value: _forceDailyRelogin,
                    onChanged: (v) => setState(() => _forceDailyRelogin = v),
                  ),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Require Admin Approval for Syllabus Marking'),
                    value: _syllabusRequireApproval,
                    onChanged: (v) => setState(() => _syllabusRequireApproval = v),
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(onPressed: _saveSettings, child: const Text('Save Settings')),
                  ),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }
}
