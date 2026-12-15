import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_charts.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class AdminDashboardPanel extends ConsumerStatefulWidget {
  const AdminDashboardPanel({
    required this.onNavigate,
    super.key,
  });

  final void Function(String destId) onNavigate;

  @override
  ConsumerState<AdminDashboardPanel> createState() => _AdminDashboardPanelState();
}

class _AdminDashboardPanelState extends ConsumerState<AdminDashboardPanel> {
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _dash;
  List<Map<String, dynamic>> _migrationJobs = const [];
  DateTime _targetDate = DateTime.now();

  static const _palette = [
    Color(0xFF2563EB),
    Color(0xFF16A34A),
    Color(0xFFD97706),
    Color(0xFF7C3AED),
    Color(0xFFDC2626),
    Color(0xFF0891B2),
  ];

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
      final dateStr = _targetDate.toIso8601String().substring(0, 10);
      final fromStr = _targetDate.subtract(const Duration(days: 30)).toIso8601String().substring(0, 10);
      final res = await dio.get<Map<String, dynamic>>(
        '/school/dashboard',
        queryParameters: {'target_date': dateStr, 'from_date': fromStr, 'to_date': dateStr},
      );
      List<Map<String, dynamic>> jobs = const [];
      try {
        final jRes = await dio.get<List<dynamic>>('/migrations/jobs');
        jobs = (jRes.data ?? const []).cast<Map<String, dynamic>>();
      } catch (_) {
        // User may not have settings.manage (e.g. principal)
      }
      if (!mounted) return;
      setState(() {
        _dash = res.data;
        _migrationJobs = jobs;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _targetDate,
      firstDate: DateTime(2020),
      lastDate: DateTime(2035),
    );
    if (picked != null) {
      setState(() => _targetDate = picked);
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final counts = (_dash?['counts'] as Map<String, dynamic>?) ?? const {};
    final todayAtt = (_dash?['today_attendance'] as Map<String, dynamic>?) ?? const {};
    final staffAtt = (_dash?['staff_today_attendance'] as Map<String, dynamic>?) ?? const {};
    final finance = (_dash?['finance'] as Map<String, dynamic>?) ?? const {};
    final thought = _dash?['todays_thought'] as Map<String, dynamic>?;

    final attTrend = ((_dash?['attendance_trend'] as List<dynamic>?) ?? const [])
        .cast<Map<String, dynamic>>()
        .map((t) {
      final total = (t['total'] as num?)?.toDouble() ?? 0;
      final present = (t['present'] as num?)?.toDouble() ?? 0;
      final dateLbl = (t['date']?.toString() ?? '').replaceFirst(RegExp(r'^\d{4}-'), '');
      return ErpChartPoint(label: dateLbl, value: total > 0 ? (present / total) * 100 : 0);
    }).toList();

    final admTrend = ((_dash?['monthly_admission_trends'] as List<dynamic>?) ?? const [])
        .cast<Map<String, dynamic>>()
        .map((m) => ErpChartPoint(
              label: m['label']?.toString() ?? '',
              value: (m['value'] as num?)?.toDouble() ?? 0,
            ))
        .toList();

    final clsAtt = ((_dash?['class_attendance_comparison'] as List<dynamic>?) ?? const [])
        .cast<Map<String, dynamic>>()
        .map((c) => ErpChartPoint(
              label: c['label']?.toString() ?? '',
              value: (c['present'] as num?)?.toDouble() ?? 0,
              secondaryValue: (c['absent'] as num?)?.toDouble() ?? 0,
            ))
        .toList();

    final monthlyFee = ((finance['monthly_collection'] as List<dynamic>?) ?? const [])
        .cast<Map<String, dynamic>>()
        .map((m) => ErpChartPoint(
              label: m['month']?.toString() ?? '',
              value: (m['amount'] as num?)?.toDouble() ?? 0,
            ))
        .toList();

    final feeCollected = double.tryParse(finance['fee_collected']?.toString() ?? '0') ?? 0;
    final feeOutstanding = double.tryParse(finance['fee_outstanding']?.toString() ?? '0') ?? 0;

    final desigSegs = ((_dash?['staff_by_designation'] as List<dynamic>?) ?? const [])
        .cast<Map<String, dynamic>>()
        .asMap()
        .entries
        .map((e) => ErpDonutSegment(
              label: e.value['label']?.toString() ?? 'Staff',
              value: (e.value['value'] as num?)?.toDouble() ?? 0,
              color: _palette[e.key % _palette.length],
            ))
        .toList();

    final gradeSegs = ((_dash?['grade_distribution'] as List<dynamic>?) ?? const [])
        .cast<Map<String, dynamic>>()
        .asMap()
        .entries
        .map((e) => ErpDonutSegment(
              label: e.value['label']?.toString() ?? '',
              value: (e.value['value'] as num?)?.toDouble() ?? 0,
              color: _palette[e.key % _palette.length],
            ))
        .toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'School Overview',
                      style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
                    ),
                    Text(
                      'Live PostgreSQL analytics • ${_targetDate.toIso8601String().substring(0, 10)}',
                      style: theme.textTheme.bodySmall?.copyWith(color: colors.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
              OutlinedButton.icon(
                onPressed: _pickDate,
                icon: const Icon(Icons.calendar_today_outlined, size: 15),
                label: Text(_targetDate.toIso8601String().substring(5, 10)),
              ),
              const SizedBox(width: 6),
              IconButton(
                tooltip: 'Refresh dashboard',
                onPressed: _load,
                icon: const Icon(Icons.refresh_rounded),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (_error != null) ...[
            ErpErrorBanner(message: _error!, onRetry: _load),
            const SizedBox(height: 12),
          ],
          if (_loading && _dash == null)
            const Padding(
              padding: EdgeInsets.all(40),
              child: Center(child: CircularProgressIndicator()),
            )
          else ...[
            if (thought != null) ...[
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: colors.primaryContainer.withValues(alpha: 0.45),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: colors.primary.withValues(alpha: 0.25)),
                ),
                child: Row(
                  children: [
                    Icon(Icons.format_quote_rounded, color: colors.primary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Today\'s Thought',
                            style: theme.textTheme.labelSmall?.copyWith(
                              color: colors.primary,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          Text(
                            '"${thought['thought_text'] ?? ''}"${thought['author'] != null && thought['author'].toString().isNotEmpty ? ' — ${thought['author']}' : ''}',
                            style: theme.textTheme.bodySmall?.copyWith(fontStyle: FontStyle.italic),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
            ],
            GridView.count(
              crossAxisCount: MediaQuery.sizeOf(context).width >= 700 ? 4 : 2,
              crossAxisSpacing: 10,
              mainAxisSpacing: 10,
              childAspectRatio: 1.45,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              children: [
                ErpStatCard(
                  label: 'Total Students',
                  value: '${counts['students'] ?? 0}',
                  hint: 'Boys: ${counts['students_boys'] ?? 0} | Girls: ${counts['students_girls'] ?? 0}',
                  icon: Icons.school_outlined,
                  onTap: () => widget.onNavigate('students'),
                ),
                ErpStatCard(
                  label: 'Teaching / Staff',
                  value: '${counts['teachers'] ?? 0} / ${counts['staff'] ?? 0}',
                  hint: 'Non-teaching: ${counts['non_teaching_staff'] ?? 0}',
                  icon: Icons.badge_outlined,
                  onTap: () => widget.onNavigate('staff'),
                ),
                ErpStatCard(
                  label: 'Attendance Today',
                  value: todayAtt['rate_pct'] != null ? '${todayAtt['rate_pct']}%' : '—',
                  hint: 'P: ${todayAtt['present'] ?? 0} | A: ${todayAtt['absent'] ?? 0}',
                  icon: Icons.fact_check_outlined,
                  accentColor: const Color(0xFF16A34A),
                  onTap: () => widget.onNavigate('attendance'),
                ),
                ErpStatCard(
                  label: 'Fee Collected Today',
                  value: '${finance['fee_collected_today'] ?? '0.00'}',
                  hint: 'Staff P/A: ${staffAtt['present'] ?? 0}/${staffAtt['absent'] ?? 0}',
                  icon: Icons.payments_outlined,
                  accentColor: const Color(0xFF0F766E),
                  onTap: () => widget.onNavigate('fees'),
                ),
                ErpStatCard(
                  label: 'Total Received',
                  value: '${finance['fee_collected'] ?? '0.00'}',
                  hint: 'Expected: ${finance['fee_expected'] ?? '0.00'}',
                  icon: Icons.account_balance_wallet_outlined,
                  onTap: () => widget.onNavigate('fees'),
                ),
                ErpStatCard(
                  label: 'Outstanding Fees',
                  value: '${finance['fee_outstanding'] ?? '0.00'}',
                  hint: 'Pending marks: ${counts['pending_marks_submissions'] ?? 0}',
                  icon: Icons.pending_actions_outlined,
                  accentColor: const Color(0xFFD97706),
                  onTap: () => widget.onNavigate('fees'),
                ),
              ],
            ),
            const SizedBox(height: 12),
            ErpLineAreaChartCard(
              title: 'Student Attendance Trend (7 Days)',
              subtitle: 'Daily attendance rate',
              data: attTrend,
              valueSuffix: '%',
            ),
            const SizedBox(height: 10),
            ErpBarChartCard(
              title: 'Class-wise Attendance Comparison',
              subtitle: 'Present vs Absent on selected date',
              primaryLabel: 'Present',
              secondaryLabel: 'Absent',
              primaryColor: const Color(0xFF16A34A),
              secondaryColor: const Color(0xFFDC2626),
              data: clsAtt,
              emptyMessage: 'No class attendance recorded for this date.',
            ),
            const SizedBox(height: 10),
            ErpLineAreaChartCard(
              title: 'Monthly Admission Trends',
              subtitle: 'New student enrollments by month',
              data: admTrend,
              fillArea: true,
              color: const Color(0xFF1D4ED8),
              emptyMessage: 'No historical admission records yet.',
            ),
            const SizedBox(height: 10),
            ErpBarChartCard(
              title: 'Monthly Fee Collection',
              subtitle: 'Verified fee receipts',
              data: monthlyFee,
              emptyMessage: 'No monthly fee payments recorded yet.',
            ),
            const SizedBox(height: 10),
            ErpDonutChartCard(
              title: 'Pending vs Received Fees',
              subtitle: 'Expected: ${finance['fee_expected'] ?? '0.00'}',
              segments: [
                ErpDonutSegment(label: 'Received', value: feeCollected, color: const Color(0xFF16A34A)),
                ErpDonutSegment(
                  label: 'Outstanding',
                  value: feeOutstanding < 0 ? 0 : feeOutstanding,
                  color: const Color(0xFFD97706),
                ),
              ],
              emptyMessage: 'No fee invoices generated yet.',
            ),
            const SizedBox(height: 10),
            ErpDonutChartCard(
              title: 'Exam Grade Distribution',
              subtitle: 'Published assessment score bands',
              segments: gradeSegs,
              emptyMessage: 'No published marks available yet.',
            ),
            const SizedBox(height: 10),
            ErpDonutChartCard(
              title: 'Staff by Designation',
              subtitle: 'Active faculty and non-teaching staff',
              segments: desigSegs,
              emptyMessage: 'No active staff profiles yet.',
            ),
            if (_migrationJobs.isNotEmpty) ...[
              const SizedBox(height: 10),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Legacy Migration Jobs (${_migrationJobs.length})',
                        style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 8),
                      ..._migrationJobs.take(4).map((j) {
                        final sum = (j['summary'] as Map<String, dynamic>?) ?? const {};
                        return ListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.sync_alt_rounded, size: 18),
                          title: Text('${j['entity_type']} (${j['source_format']})'),
                          subtitle: Text('Total: ${sum['total'] ?? 0} • Ready: ${sum['ready'] ?? 0}'),
                          trailing: Chip(label: Text('${j['status']}')),
                        );
                      }),
                    ],
                  ),
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }
}
