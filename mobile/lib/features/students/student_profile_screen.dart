import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class StudentProfileScreen extends ConsumerStatefulWidget {
  const StudentProfileScreen({required this.studentId, super.key});
  final String studentId;

  @override
  ConsumerState<StudentProfileScreen> createState() => _StudentProfileScreenState();
}

class _StudentProfileScreenState extends ConsumerState<StudentProfileScreen> {
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _student;
  Map<String, dynamic>? _att;
  List<Map<String, dynamic>> _invoices = const [];
  List<Map<String, dynamic>> _behaviour = const [];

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
        dio.get<Map<String, dynamic>>('/academics/students/${widget.studentId}').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
        dio.get<Map<String, dynamic>>('/attendance/students/${widget.studentId}').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
        dio.get<dynamic>('/finance/students/${widget.studentId}/invoices').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/behaviour', queryParameters: {'student_id': widget.studentId}).catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      final rawB = res[3].data;
      final listB = rawB is List ? rawB : ((rawB as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() {
        _student = res[0].data;
        _att = res[1].data;
        _invoices = ((res[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _behaviour = listB.cast<Map<String, dynamic>>();
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _student;
    return Scaffold(
      appBar: AppBar(title: Text((s?['full_name'] ?? 'Student Profile').toString())),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Padding(padding: const EdgeInsets.all(16), child: ErpErrorBanner(message: _error!, onRetry: _load))
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text((s?['full_name'] ?? '').toString(), style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                            const SizedBox(height: 6),
                            Text('Admission No: ${s?['admission_no'] ?? '—'} • Gender: ${s?['gender'] ?? '—'}'),
                            Text('Father: ${s?['father_name'] ?? '—'} • Mother: ${s?['mother_name'] ?? '—'}'),
                            Text('Phone: ${s?['phone'] ?? '—'}'),
                            Text('Address: ${[s?['address'], s?['city'], s?['state']].where((e) => e != null && e.toString().isNotEmpty).join(', ')}'),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    GridView.count(
                      crossAxisCount: 2,
                      crossAxisSpacing: 8,
                      mainAxisSpacing: 8,
                      childAspectRatio: 1.7,
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      children: [
                        ErpStatCard(
                          label: 'Attendance',
                          value: '${_att?['attendance_percentage'] ?? 0}%',
                          icon: Icons.event_available_outlined,
                        ),
                        ErpStatCard(
                          label: 'Pending Fees',
                          value: '₹${s?['pending_fees'] ?? 0}',
                          icon: Icons.account_balance_wallet_outlined,
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Text('Fee Invoices (${_invoices.length})', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    ..._invoices.map((i) => Card(
                          child: ListTile(
                            title: Text('${i['invoice_number']} • Net ₹${i['net_amount']}'),
                            subtitle: Text('Paid: ₹${i['paid_amount']} • Balance: ₹${i['balance'] ?? 0}'),
                            trailing: ErpStatusBadge(label: (i['status'] ?? 'pending').toString()),
                          ),
                        )),
                    const SizedBox(height: 12),
                    Text('Behaviour Observations (${_behaviour.length})', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    ..._behaviour.map((b) => Card(
                          child: ListTile(
                            title: Text('${b['category'] ?? 'Observation'} (${b['score_delta'] ?? 0})'),
                            subtitle: Text((b['remark'] ?? '').toString()),
                            trailing: ErpStatusBadge(label: (b['approval_status'] ?? 'approved').toString()),
                          ),
                        )),
                  ],
                ),
    );
  }
}
