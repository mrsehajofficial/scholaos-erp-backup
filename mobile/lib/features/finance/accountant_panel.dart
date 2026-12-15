import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/finance/dual_receipt_sheet.dart';

const _sessionMonths = [
  'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'January', 'February', 'March',
];

class AccountantPanel extends ConsumerStatefulWidget {
  const AccountantPanel({this.isStudentView = false, super.key});
  final bool isStudentView;

  @override
  ConsumerState<AccountantPanel> createState() => _AccountantPanelState();
}

class _AccountantPanelState extends ConsumerState<AccountantPanel> {
  int _tab = 0; // 0=Overview, 1=Collect Fee, 2=Fee Structures
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _recon;
  List<Map<String, dynamic>> _invoices = const [];
  List<Map<String, dynamic>> _payments = const [];
  List<Map<String, dynamic>> _structures = const [];
  List<Map<String, dynamic>> _sessions = const [];
  List<Map<String, dynamic>> _classes = const [];
  List<Map<String, dynamic>> _sections = const [];
  List<Map<String, dynamic>> _students = const [];

  // Collect Fee state
  String? _sessionId;
  String? _classId;
  String? _sectionId;
  String? _studentId;
  String _feeType = 'monthly';
  final Set<String> _months = {};
  final _rateCtrl = TextEditingController();
  final _randomCtrl = TextEditingController();
  final _miscCtrl = TextEditingController();
  final _descCtrl = TextEditingController();
  String _method = 'cash';
  final _chequeCtrl = TextEditingController();
  bool _submitting = false;
  Map<String, dynamic>? _lastReceipt;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _rateCtrl.dispose();
    _randomCtrl.dispose();
    _miscCtrl.dispose();
    _descCtrl.dispose();
    _chequeCtrl.dispose();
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
        dio.get<Map<String, dynamic>>('/finance/reconciliation').catchError((_) => Response<Map<String, dynamic>>(requestOptions: RequestOptions(), data: null)),
        dio.get<dynamic>('/finance/invoices').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/finance/payments').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        if (!widget.isStudentView) ...[
          dio.get<dynamic>('/finance/fee-structures').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
          dio.get<dynamic>('/academics/sessions').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
          dio.get<dynamic>('/academics/classes').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
          dio.get<dynamic>('/academics/sections').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        ],
      ]);
      if (!mounted) return;
      final sess = !widget.isStudentView ? ((res[4].data as List?) ?? const []).cast<Map<String, dynamic>>() : const <Map<String, dynamic>>[];
      setState(() {
        _recon = res[0].data;
        _invoices = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _payments = ((res[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
        if (!widget.isStudentView) {
          _structures = ((res[3].data as List?) ?? const []).cast<Map<String, dynamic>>();
          _sessions = sess;
          _classes = ((res[5].data as List?) ?? const []).cast<Map<String, dynamic>>();
          _sections = ((res[6].data as List?) ?? const []).cast<Map<String, dynamic>>();
          if (_sessionId == null && sess.isNotEmpty) {
            final active = sess.firstWhere((s) => s['is_active'] == true, orElse: () => sess.first);
            _sessionId = active['id']?.toString();
          }
        }
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadSectionStudents(String secId) async {
    try {
      final res = await ref.read(authDioClientProvider).client.get<dynamic>('/academics/students', queryParameters: {'section_id': secId});
      final raw = res.data;
      final list = raw is List ? raw : ((raw as Map<String, dynamic>?)?['items'] as List? ?? []);
      if (!mounted) return;
      setState(() => _students = list.cast<Map<String, dynamic>>());
    } catch (_) {}
  }

  Future<void> _submitPayment() async {
    if (_sessionId == null || _studentId == null) return;
    setState(() => _submitting = true);
    try {
      final ordered = _sessionMonths.where(_months.contains).toList();
      final miscVal = double.tryParse(_miscCtrl.text.trim()) ?? 0;
      final res = await ref.read(authDioClientProvider).client.post<Map<String, dynamic>>(
        '/finance/quick-collect',
        data: {
          'student_id': _studentId,
          'academic_session_id': _sessionId,
          'fee_type': _feeType,
          'months': _feeType == 'monthly' ? ordered : [],
          'monthly_rate': _feeType == 'monthly' ? _rateCtrl.text.trim() : null,
          'amount': _feeType == 'random' ? (_randomCtrl.text.trim().isEmpty ? '0' : _randomCtrl.text.trim()) : null,
          'misc_amount': miscVal > 0 ? miscVal.toStringAsFixed(2) : '0.00',
          'description': _feeType == 'random' ? _descCtrl.text.trim() : '',
          'payment_method': _method,
          'cheque_no': _method == 'cheque' ? _chequeCtrl.text.trim() : '',
          'idempotency_key': 'mob-${_studentId!.substring(0, 8)}-${DateTime.now().millisecondsSinceEpoch}',
        },
      );
      if (!mounted) return;
      setState(() {
        _lastReceipt = res.data;
        _months.clear();
        _randomCtrl.clear();
        _miscCtrl.clear();
        _descCtrl.clear();
        _chequeCtrl.clear();
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Payment recorded: ${res.data?['receipt_number'] ?? ''}')),
      );
      _load();
    } catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mapDioError(err).detail)));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final classSecs = _sections.where((s) => s['class_id']?.toString() == _classId).toList();
    final baseAmt = _feeType == 'monthly'
        ? (double.tryParse(_rateCtrl.text.trim()) ?? 0) * _months.length
        : (double.tryParse(_randomCtrl.text.trim()) ?? 0);
    final miscAmt = double.tryParse(_miscCtrl.text.trim()) ?? 0;
    final totalAmt = baseAmt + (miscAmt > 0 ? miscAmt : 0);

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (!widget.isStudentView) ...[
            SegmentedButton<int>(
              segments: const [
                ButtonSegment(value: 0, label: Text('Overview')),
                ButtonSegment(value: 1, label: Text('Collect Fee')),
                ButtonSegment(value: 2, label: Text('Structures')),
              ],
              selected: {_tab},
              onSelectionChanged: (s) => setState(() => _tab = s.first),
            ),
            const SizedBox(height: 12),
          ],
          if (_error != null) ...[
            ErpErrorBanner(message: _error!, onRetry: _load),
            const SizedBox(height: 12),
          ],
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_tab == 1 && !widget.isStudentView) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Fee Collection Counter', style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 10),
                    DropdownButtonFormField<String?>(
                      initialValue: _sessionId,
                      decoration: const InputDecoration(labelText: 'Select Session'),
                      items: _sessions.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text((s['name'] ?? '').toString()))).toList(),
                      onChanged: (v) => setState(() => _sessionId = v),
                    ),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String?>(
                      initialValue: _classId,
                      decoration: const InputDecoration(labelText: 'Select Class'),
                      items: _classes.map((c) => DropdownMenuItem(value: c['id'].toString(), child: Text((c['name'] ?? '').toString()))).toList(),
                      onChanged: (v) => setState(() {
                        _classId = v;
                        _sectionId = null;
                        _studentId = null;
                        _students = const [];
                      }),
                    ),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String?>(
                      initialValue: _sectionId,
                      decoration: const InputDecoration(labelText: 'Select Section'),
                      items: classSecs.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text((s['name'] ?? '').toString()))).toList(),
                      onChanged: (v) {
                        setState(() {
                          _sectionId = v;
                          _studentId = null;
                        });
                        if (v != null) _loadSectionStudents(v);
                      },
                    ),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String?>(
                      initialValue: _studentId,
                      decoration: const InputDecoration(labelText: 'Select Student'),
                      items: _students.map((s) => DropdownMenuItem(value: s['id'].toString(), child: Text('${s['full_name']} (${s['father_name'] ?? s['admission_no']})'))).toList(),
                      onChanged: (v) => setState(() => _studentId = v),
                    ),
                    const SizedBox(height: 10),
                    SegmentedButton<String>(
                      segments: const [
                        ButtonSegment(value: 'monthly', label: Text('Monthly Fee')),
                        ButtonSegment(value: 'random', label: Text('Random Amount')),
                      ],
                      selected: {_feeType},
                      onSelectionChanged: (s) => setState(() => _feeType = s.first),
                    ),
                    const SizedBox(height: 10),
                    if (_feeType == 'monthly') ...[
                      TextField(
                        controller: _rateCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'Monthly Fee Rate (₹)'),
                        onChanged: (_) => setState(() {}),
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        children: _sessionMonths.map((m) {
                          final sel = _months.contains(m);
                          return FilterChip(
                            label: Text(m.substring(0, 3)),
                            selected: sel,
                            onSelected: (v) => setState(() => v ? _months.add(m) : _months.remove(m)),
                          );
                        }).toList(),
                      ),
                    ] else ...[
                      TextField(
                        controller: _randomCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'Amount (₹)'),
                        onChanged: (_) => setState(() {}),
                      ),
                      const SizedBox(height: 8),
                      TextField(
                        controller: _descCtrl,
                        decoration: const InputDecoration(labelText: 'Particulars'),
                      ),
                    ],
                    const SizedBox(height: 8),
                    TextField(
                      controller: _miscCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(labelText: 'Miscellaneous Amount (₹) (round-off / extra)'),
                      onChanged: (_) => setState(() {}),
                    ),
                    const SizedBox(height: 10),
                    SegmentedButton<String>(
                      segments: const [
                        ButtonSegment(value: 'cash', label: Text('Cash')),
                        ButtonSegment(value: 'cheque', label: Text('Cheque')),
                      ],
                      selected: {_method},
                      onSelectionChanged: (s) => setState(() => _method = s.first),
                    ),
                    if (_method == 'cheque') ...[
                      const SizedBox(height: 8),
                      TextField(controller: _chequeCtrl, decoration: const InputDecoration(labelText: 'Cheque Number')),
                    ],
                    const SizedBox(height: 12),
                    Text('Total Amount: ₹${totalAmt.toStringAsFixed(0)}', style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      children: [
                        FilledButton(
                          onPressed: _submitting || _studentId == null || totalAmt <= 0 ? null : _submitPayment,
                          child: Text(_submitting ? 'Submitting...' : 'Submit Payment'),
                        ),
                        if (_lastReceipt != null)
                          OutlinedButton.icon(
                            onPressed: () {
                              final r = _lastReceipt!;
                              final st = _students.where((s) => s['id']?.toString() == _studentId).firstOrNull;
                              showDualCopyReceiptDialog(
                                context,
                                PrintableReceiptData(
                                  schoolName: 'Cosmonaut International School',
                                  receiptNumber: (r['receipt_number'] ?? '').toString(),
                                  sessionName: (r['session_name'] ?? '').toString(),
                                  paidAt: (r['paid_at'] ?? '').toString(),
                                  studentName: (r['student_name'] ?? '').toString(),
                                  admissionNo: (r['admission_no'] ?? '').toString(),
                                  fatherName: (st?['father_name'] ?? '—').toString(),
                                  address: (st?['address'] ?? '—').toString(),
                                  particulars: (r['description'] ?? '').toString(),
                                  paymentMode: (r['payment_method'] ?? 'cash').toString().toUpperCase(),
                                  totalFee: '₹${r['student_total_fee'] ?? r['amount']}',
                                  totalPaid: '₹${r['student_total_paid'] ?? r['amount']}',
                                  pendingFee: '₹${r['student_pending_balance'] ?? 0}',
                                  amountPaidNow: '₹${r['amount'] ?? 0}',
                                ),
                              );
                            },
                            icon: const Icon(Icons.print_outlined, size: 18),
                            label: const Text('Dual-Copy Receipt'),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ] else if (_tab == 2 && !widget.isStudentView) ...[
            if (_structures.isEmpty)
              const ErpEmptyState(icon: Icons.layers_outlined, title: 'No Fee Structures', subtitle: 'Class fee structures appear here.')
            else
              ..._structures.map((f) => Card(
                    child: ListTile(
                      leading: const Icon(Icons.layers_outlined),
                      title: Text('${f['class_name'] ?? ''} • ${f['student_type'] ?? 'All'}'),
                      subtitle: Text('Medium: ${f['medium'] ?? 'English'}'),
                      trailing: Text('₹${f['amount'] ?? 0}', style: const TextStyle(fontWeight: FontWeight.w700)),
                    ),
                  )),
          ] else ...[
            if (_recon != null) ...[
              GridView.count(
                crossAxisCount: 2,
                crossAxisSpacing: 10,
                mainAxisSpacing: 10,
                childAspectRatio: 1.55,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                children: [
                  ErpStatCard(
                    label: 'Total Collected',
                    value: '${_recon!['total_collected'] ?? '0.00'}',
                    icon: Icons.payments_outlined,
                    accentColor: const Color(0xFF16A34A),
                  ),
                  ErpStatCard(
                    label: 'Outstanding',
                    value: '${_recon!['total_outstanding'] ?? '0.00'}',
                    icon: Icons.pending_actions_outlined,
                    accentColor: const Color(0xFFD97706),
                  ),
                ],
              ),
              const SizedBox(height: 14),
            ],
            Text(
              'Fee Invoices (${_invoices.length})',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            if (_invoices.isEmpty)
              const ErpEmptyState(
                icon: Icons.receipt_long_outlined,
                title: 'No Fee Invoices',
                subtitle: 'Student fee invoices and balances will appear here.',
              )
            else
              Card(
                child: Column(
                  children: _invoices.take(20).map((inv) {
                    return ListTile(
                      leading: const Icon(Icons.receipt_outlined),
                      title: Text(inv['invoice_number']?.toString() ?? 'Invoice'),
                      subtitle: Text(
                        'Net: ${inv['net_amount'] ?? '0'} • Paid: ${inv['paid_amount'] ?? '0'} • Due: ${inv['due_date'] ?? '—'}',
                      ),
                      trailing: Chip(label: Text('${inv['status'] ?? 'pending'}')),
                    );
                  }).toList(),
                ),
              ),
            const SizedBox(height: 16),
            Text(
              'Recent Payments (${_payments.length})',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            if (_payments.isEmpty)
              const ErpEmptyState(
                icon: Icons.account_balance_wallet_outlined,
                title: 'No Payments Recorded',
                subtitle: 'Verified fee receipts will appear here.',
              )
            else
              Card(
                child: Column(
                  children: _payments.take(15).map((p) {
                    return ListTile(
                      leading: const Icon(Icons.check_circle_outline_rounded, color: Color(0xFF16A34A)),
                      title: Text('${p['receipt_number'] ?? ''} • ${p['amount'] ?? ''}'),
                      subtitle: Text('Method: ${p['payment_method'] ?? p['method'] ?? '—'}'),
                    );
                  }).toList(),
                ),
              ),
          ],
        ],
      ),
    );
  }
}
