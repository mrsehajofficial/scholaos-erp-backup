import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/finance/dual_receipt_sheet.dart';

class ReportsPanel extends ConsumerStatefulWidget {
  const ReportsPanel({super.key});

  @override
  ConsumerState<ReportsPanel> createState() => _ReportsPanelState();
}

class _ReportsPanelState extends ConsumerState<ReportsPanel> {
  String _view = 'ledger'; // by_class | by_cash | summary | ledger | receipts
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _invoices = const [];
  List<Map<String, dynamic>> _payments = const [];
  List<Map<String, dynamic>> _students = const [];
  String? _selectedStudentId;
  String _search = '';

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
        dio.get<dynamic>('/finance/invoices').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/finance/payments').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/academics/students').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      final invs = ((res[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
      final pays = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
      final rawS = res[2].data;
      final sts = (rawS is List ? rawS : ((rawS as Map<String, dynamic>?)?['items'] as List? ?? [])).cast<Map<String, dynamic>>();
      if (!mounted) return;
      setState(() {
        _invoices = invs;
        _payments = pays;
        _students = sts;
        _selectedStudentId ??= invs.isNotEmpty ? invs.first['student_id']?.toString() : null;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  double _num(dynamic v) => double.tryParse((v ?? 0).toString()) ?? 0;

  @override
  Widget build(BuildContext context) {
    final q = _search.trim().toLowerCase();
    final studentMap = {for (final s in _students) s['id'].toString(): s};
    final filteredPays = _payments.where((p) {
      if (q.isEmpty) return true;
      return (p['student_name'] ?? '').toString().toLowerCase().contains(q) ||
          (p['receipt_number'] ?? '').toString().toLowerCase().contains(q);
    }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'ledger', label: Text('Student Ledger')),
                ButtonSegment(value: 'receipts', label: Text('Fee Receipts')),
                ButtonSegment(value: 'by_cash', label: Text('Cash / Cheque')),
                ButtonSegment(value: 'summary', label: Text('Fee Summary')),
              ],
              selected: {_view},
              onSelectionChanged: (s) => setState(() => _view = s.first),
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Search student or receipt #...'),
            onChanged: (v) => setState(() => _search = v),
          ),
          const SizedBox(height: 12),
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_view == 'ledger') ...[
            DropdownButtonFormField<String?>(
              initialValue: _selectedStudentId,
              decoration: const InputDecoration(labelText: 'Select Student for Ledger'),
              items: {for (final i in _invoices) i['student_id'].toString(): '${i['student_name']} (${i['admission_no']})'}
                  .entries
                  .take(150)
                  .map((e) => DropdownMenuItem(value: e.key, child: Text(e.value)))
                  .toList(),
              onChanged: (v) => setState(() => _selectedStudentId = v),
            ),
            const SizedBox(height: 10),
            Builder(builder: (_) {
              final stInvs = _invoices.where((i) => i['student_id']?.toString() == _selectedStudentId).toList();
              final stPays = _payments.where((p) => p['student_id']?.toString() == _selectedStudentId && p['status'] != 'voided').toList();
              final totNet = stInvs.fold<double>(0, (s, i) => s + _num(i['net_amount']));
              final totPaid = stInvs.fold<double>(0, (s, i) => s + _num(i['paid_amount']));
              final totBal = stInvs.fold<double>(0, (s, i) => s + _num(i['balance']));
              final totMisc = stInvs.fold<double>(0, (s, i) => s + _num(i['misc_amount']));
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  GridView.count(
                    crossAxisCount: 2,
                    crossAxisSpacing: 8,
                    mainAxisSpacing: 8,
                    childAspectRatio: 1.75,
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    children: [
                      ErpStatCard(label: 'Total Fee', value: '₹${totNet.toStringAsFixed(0)}', icon: Icons.account_balance_wallet_outlined),
                      ErpStatCard(label: 'Miscellaneous Fee', value: '₹${totMisc.toStringAsFixed(0)}', icon: Icons.add_circle_outline),
                      ErpStatCard(label: 'Total Paid', value: '₹${totPaid.toStringAsFixed(0)}', icon: Icons.check_circle_outline),
                      ErpStatCard(label: 'Pending Balance', value: '₹${totBal.toStringAsFixed(0)}', icon: Icons.pending_actions_outlined),
                    ],
                  ),
                  const SizedBox(height: 10),
                  ...stInvs.map((inv) => Card(
                        child: ListTile(
                          leading: const Icon(Icons.description_outlined),
                          title: Text('${inv['invoice_number']} • ${inv['particulars'] ?? 'Fee Assigned'}'),
                          subtitle: Text('Due: ${inv['due_date'] ?? ''} • Misc: ₹${inv['misc_amount'] ?? 0}'),
                          trailing: Text('₹${inv['net_amount'] ?? 0}', style: const TextStyle(fontWeight: FontWeight.w700)),
                        ),
                      )),
                  ...stPays.map((p) => Card(
                        child: ListTile(
                          leading: const Icon(Icons.receipt_long_outlined),
                          title: Text('${p['receipt_number']} • ${p['particulars'] ?? 'Payment'}'),
                          subtitle: Text('${(p['paid_at'] ?? '').toString().split('T').first} • ${(p['method'] ?? '').toString().toUpperCase()}'),
                          trailing: Text('- ₹${p['amount'] ?? 0}', style: const TextStyle(fontWeight: FontWeight.w700, color: Color(0xFF047857))),
                        ),
                      )),
                ],
              );
            }),
          ] else if (_view == 'receipts') ...[
            ...filteredPays.take(100).map((p) {
              final st = studentMap[p['student_id']?.toString()];
              return Card(
                child: ListTile(
                  leading: const Icon(Icons.receipt_outlined),
                  title: Text('${p['receipt_number']} • ${p['student_name']}'),
                  subtitle: Text('${p['particulars'] ?? 'Fee Payment'} • ₹${p['amount']} (${(p['method'] ?? '').toString().toUpperCase()})'),
                  trailing: IconButton(
                    icon: const Icon(Icons.print_outlined),
                    onPressed: () {
                      final inv = _invoices.where((i) => i['student_id'] == p['student_id']).toList();
                      final totF = inv.fold<double>(0, (s, i) => s + _num(i['net_amount']));
                      final totP = inv.fold<double>(0, (s, i) => s + _num(i['paid_amount']));
                      final totB = inv.fold<double>(0, (s, i) => s + _num(i['balance']));
                      showDualCopyReceiptDialog(
                        context,
                        PrintableReceiptData(
                          schoolName: 'Cosmonaut International School',
                          receiptNumber: (p['receipt_number'] ?? '').toString(),
                          invoiceNumber: (p['invoice_number'] ?? '').toString(),
                          paidAt: (p['paid_at'] ?? '').toString(),
                          studentName: (p['student_name'] ?? '').toString(),
                          admissionNo: (st?['admission_no'] ?? '').toString(),
                          fatherName: (st?['father_name'] ?? '—').toString(),
                          address: (st?['address'] ?? '—').toString(),
                          particulars: (p['particulars'] ?? '').toString(),
                          paymentMode: (p['method'] ?? 'cash').toString().toUpperCase(),
                          totalFee: '₹${totF.toStringAsFixed(0)}',
                          totalPaid: '₹${totP.toStringAsFixed(0)}',
                          pendingFee: '₹${totB.toStringAsFixed(0)}',
                          amountPaidNow: '₹${p['amount'] ?? 0}',
                        ),
                      );
                    },
                  ),
                ),
              );
            }),
          ] else if (_view == 'by_cash') ...[
            Builder(builder: (_) {
              final active = filteredPays.where((p) => p['status'] != 'voided').toList();
              final cash = active.where((p) => (p['method'] ?? '').toString().toLowerCase() == 'cash').fold<double>(0, (s, p) => s + _num(p['amount']));
              final cheque = active.where((p) => (p['method'] ?? '').toString().toLowerCase() == 'cheque').fold<double>(0, (s, p) => s + _num(p['amount']));
              return Column(
                children: [
                  GridView.count(
                    crossAxisCount: 2,
                    crossAxisSpacing: 8,
                    mainAxisSpacing: 8,
                    childAspectRatio: 1.75,
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    children: [
                      ErpStatCard(label: 'Cash Total', value: '₹${cash.toStringAsFixed(0)}', icon: Icons.payments_outlined),
                      ErpStatCard(label: 'Cheque Total', value: '₹${cheque.toStringAsFixed(0)}', icon: Icons.receipt_outlined),
                    ],
                  ),
                  const SizedBox(height: 10),
                  ...active.take(100).map((p) => Card(
                        child: ListTile(
                          title: Text('${p['receipt_number']} • ${p['student_name']}'),
                          subtitle: Text('${p['particulars'] ?? 'Fee Payment'} • ${(p['method'] ?? '').toString().toUpperCase()}'),
                          trailing: Text('₹${p['amount']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                        ),
                      )),
                ],
              );
            }),
          ] else ...[
            Builder(builder: (_) {
              final exp = _invoices.fold<double>(0, (s, i) => s + _num(i['net_amount']));
              final rec = _invoices.fold<double>(0, (s, i) => s + _num(i['paid_amount']));
              final pen = _invoices.fold<double>(0, (s, i) => s + _num(i['balance']));
              return GridView.count(
                crossAxisCount: 2,
                crossAxisSpacing: 8,
                mainAxisSpacing: 8,
                childAspectRatio: 1.65,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                children: [
                  ErpStatCard(label: 'Expected Fees', value: '₹${exp.toStringAsFixed(0)}', icon: Icons.account_balance_outlined),
                  ErpStatCard(label: 'Received Fees', value: '₹${rec.toStringAsFixed(0)}', icon: Icons.check_circle_outline),
                  ErpStatCard(label: 'Pending Balance', value: '₹${pen.toStringAsFixed(0)}', icon: Icons.pending_actions_outlined),
                  ErpStatCard(label: 'Total Invoices', value: '${_invoices.length}', icon: Icons.receipt_long_outlined),
                ],
              );
            }),
          ],
        ],
      ),
    );
  }
}
