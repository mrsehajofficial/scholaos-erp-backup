import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/platform/platform_schools_panel.dart';

class SecurityForensicsPanel extends ConsumerStatefulWidget {
  const SecurityForensicsPanel({super.key});

  @override
  ConsumerState<SecurityForensicsPanel> createState() => _SecurityForensicsPanelState();
}

class _SecurityForensicsPanelState extends ConsumerState<SecurityForensicsPanel> {
  int _tab = 0; // 0=Audit Logs, 1=Live Sessions, 2=Schools
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _audits = const [];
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
      final res = await Future.wait([
        dio.get<dynamic>('/audit', queryParameters: {'page': 1, 'page_size': 30}).catchError((_) => Response(requestOptions: RequestOptions(), data: {'items': []})),
        dio.get<dynamic>('/audit/sessions').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      final auditRaw = res[0].data;
      final auditList = auditRaw is List ? auditRaw : ((auditRaw as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() {
        _audits = auditList.cast<Map<String, dynamic>>();
        _sessions = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _revokeSession(String sessionId) async {
    try {
      final dio = ref.read(authDioClientProvider).client;
      await dio.post<void>('/audit/sessions/$sessionId/revoke');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Session revoked.')));
      _load();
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
        SegmentedButton<int>(
          segments: const [
            ButtonSegment(value: 0, label: Text('Audit Forensics')),
            ButtonSegment(value: 1, label: Text('Active Sessions')),
            ButtonSegment(value: 2, label: Text('Schools')),
          ],
          selected: {_tab},
          onSelectionChanged: (s) => setState(() => _tab = s.first),
        ),
        const SizedBox(height: 12),
        if (_tab == 2)
          const PlatformSchoolsPanel()
        else if (_loading)
          const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
        else if (_error != null)
          ErpErrorBanner(message: _error!, onRetry: _load)
        else if (_tab == 0)
          ..._audits.map((a) => Card(
                child: ListTile(
                  leading: const Icon(Icons.security_outlined),
                  title: Text((a['action'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text('${a['actor_email'] ?? 'System'} • IP: ${a['ip_address'] ?? '—'}\n${a['created_at'] ?? ''}'),
                  isThreeLine: true,
                ),
              ))
        else
          ..._sessions.map((s) => Card(
                child: ListTile(
                  leading: const Icon(Icons.devices_outlined),
                  title: Text('${s['user_email'] ?? s['full_name'] ?? 'Session'} (${s['primary_role'] ?? ''})'),
                  subtitle: Text('Origin IP: ${s['origin_ip'] ?? '—'} • Last IP: ${s['last_ip'] ?? '—'}'),
                  trailing: TextButton(
                    onPressed: () => _revokeSession(s['id'].toString()),
                    child: const Text('Revoke'),
                  ),
                ),
              )),
      ],
    );
  }
}
