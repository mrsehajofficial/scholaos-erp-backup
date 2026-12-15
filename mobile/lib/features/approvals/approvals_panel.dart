import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class ApprovalsPanel extends ConsumerStatefulWidget {
  const ApprovalsPanel({super.key});

  @override
  ConsumerState<ApprovalsPanel> createState() => _ApprovalsPanelState();
}

class _ApprovalsPanelState extends ConsumerState<ApprovalsPanel> {
  bool _loading = true;
  String? _error;
  String _status = 'pending';
  List<Map<String, dynamic>> _items = const [];
  Map<String, dynamic>? _summary;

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
        dio.get<dynamic>('/approvals', queryParameters: {'status': _status}).catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<Map<String, dynamic>>('/approvals/summary').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
      ]);
      final raw = res[0].data;
      final list = raw is List ? raw : ((raw as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() {
        _items = list.cast<Map<String, dynamic>>();
        _summary = res[1].data;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _act(String id, bool approve) async {
    final noteCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(approve ? 'Approve Request' : 'Reject Request'),
        content: TextField(
          controller: noteCtrl,
          decoration: InputDecoration(
            labelText: approve ? 'Approval Note (optional)' : 'Rejection Reason',
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(approve ? 'Approve' : 'Reject'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      final dio = ref.read(authDioClientProvider).client;
      await dio.post<void>(
        '/approvals/$id/${approve ? 'approve' : 'reject'}',
        data: {'review_note': noteCtrl.text.trim()},
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(approve ? 'Approved.' : 'Rejected.')),
      );
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_summary != null) ...[
            GridView.count(
              crossAxisCount: 3,
              crossAxisSpacing: 8,
              mainAxisSpacing: 8,
              childAspectRatio: 1.25,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              children: [
                ErpStatCard(label: 'Pending', value: '${_summary!['pending'] ?? 0}', icon: Icons.hourglass_top),
                ErpStatCard(label: 'Approved', value: '${_summary!['approved'] ?? 0}', icon: Icons.check_circle_outline),
                ErpStatCard(label: 'Rejected', value: '${_summary!['rejected'] ?? 0}', icon: Icons.cancel_outlined),
              ],
            ),
            const SizedBox(height: 12),
          ],
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'pending', label: Text('Pending')),
              ButtonSegment(value: 'approved', label: Text('Approved')),
              ButtonSegment(value: 'rejected', label: Text('Rejected')),
            ],
            selected: {_status},
            onSelectionChanged: (s) {
              setState(() => _status = s.first);
              _load();
            },
          ),
          const SizedBox(height: 12),
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_items.isEmpty)
            ErpEmptyState(
              icon: Icons.verified_user_outlined,
              title: 'No $_status requests',
              subtitle: 'Approval requests for syllabus, behaviour, and receipts appear here.',
            )
          else
            ..._items.map((item) => Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                (item['title'] ?? 'Approval Request').toString(),
                                style: const TextStyle(fontWeight: FontWeight.w700),
                              ),
                            ),
                            ErpStatusBadge(label: (item['status'] ?? _status).toString()),
                          ],
                        ),
                        if ((item['summary'] ?? '').toString().isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text((item['summary'] ?? '').toString(), style: Theme.of(context).textTheme.bodySmall),
                        ],
                        const SizedBox(height: 6),
                        Text(
                          'Type: ${item['request_type'] ?? '—'} • By: ${item['requested_by_name'] ?? 'Staff'}',
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                        if (_status == 'pending') ...[
                          const SizedBox(height: 10),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.end,
                            children: [
                              OutlinedButton(
                                onPressed: () => _act(item['id'].toString(), false),
                                child: const Text('Reject'),
                              ),
                              const SizedBox(width: 8),
                              FilledButton(
                                onPressed: () => _act(item['id'].toString(), true),
                                child: const Text('Approve'),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                )),
        ],
      ),
    );
  }
}
