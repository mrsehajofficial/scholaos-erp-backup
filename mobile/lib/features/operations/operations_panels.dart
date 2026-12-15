import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/core/widgets/erp_ui.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class SalaryPanel extends ConsumerStatefulWidget {
  const SalaryPanel({super.key});

  @override
  ConsumerState<SalaryPanel> createState() => _SalaryPanelState();
}

class _SalaryPanelState extends ConsumerState<SalaryPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _structures = const [];
  List<Map<String, dynamic>> _payroll = const [];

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
        dio.get<dynamic>('/operations/salary-structures').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/operations/payroll').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      if (!mounted) return;
      setState(() {
        _structures = ((res[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _payroll = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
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
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else ...[
            Text('Salary Structures (${_structures.length})', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            if (_structures.isEmpty)
              const ErpEmptyState(icon: Icons.payments_outlined, title: 'No Salary Structures', subtitle: 'Configured staff pay structures appear here.')
            else
              ..._structures.map((s) => Card(
                    child: ListTile(
                      leading: const Icon(Icons.payments_outlined),
                      title: Text((s['staff_name'] ?? s['employee_code'] ?? 'Staff').toString()),
                      subtitle: Text('Basic: ₹${s['basic_salary'] ?? 0} • Allowances: ₹${s['allowances'] ?? 0}'),
                      trailing: Text('₹${s['net_salary'] ?? s['basic_salary'] ?? 0}', style: const TextStyle(fontWeight: FontWeight.w700)),
                    ),
                  )),
            const SizedBox(height: 14),
            Text('Payroll Runs (${_payroll.length})', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            ..._payroll.take(20).map((p) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.receipt_outlined),
                    title: Text('${p['staff_name'] ?? 'Staff'} • ${p['pay_month'] ?? ''}'),
                    subtitle: Text('Net: ₹${p['net_paid'] ?? p['amount'] ?? 0}'),
                    trailing: ErpStatusBadge(label: (p['status'] ?? 'paid').toString()),
                  ),
                )),
          ],
        ],
      ),
    );
  }
}

class TransportationPanel extends ConsumerStatefulWidget {
  const TransportationPanel({super.key});

  @override
  ConsumerState<TransportationPanel> createState() => _TransportationPanelState();
}

class _TransportationPanelState extends ConsumerState<TransportationPanel> {
  int _tab = 0; // 0=Buses, 1=Routes, 2=Charges, 3=Schedules, 4=Allocations
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _buses = const [];
  List<Map<String, dynamic>> _routes = const [];
  List<Map<String, dynamic>> _charges = const [];
  List<Map<String, dynamic>> _schedules = const [];
  List<Map<String, dynamic>> _allocations = const [];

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
        dio.get<dynamic>('/operations/transport/buses').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/operations/transport/routes').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/operations/transport/charges').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/operations/transport/schedules').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
        dio.get<dynamic>('/operations/transport/allocations').catchError((_) => Response(requestOptions: RequestOptions(), data: [])),
      ]);
      if (!mounted) return;
      setState(() {
        _buses = ((res[0].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _routes = ((res[1].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _charges = ((res[2].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _schedules = ((res[3].data as List?) ?? const []).cast<Map<String, dynamic>>();
        _allocations = ((res[4].data as List?) ?? const []).cast<Map<String, dynamic>>();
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
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          GridView.count(
            crossAxisCount: 2,
            crossAxisSpacing: 8,
            mainAxisSpacing: 8,
            childAspectRatio: 1.8,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            children: [
              ErpStatCard(label: 'Buses', value: '${_buses.length}', icon: Icons.directions_bus_outlined),
              ErpStatCard(label: 'Routes', value: '${_routes.length}', icon: Icons.route_outlined),
              ErpStatCard(label: 'Stop Charges', value: '${_charges.length}', icon: Icons.location_on_outlined),
              ErpStatCard(label: 'Allocated Students', value: '${_allocations.length}', icon: Icons.people_outline),
            ],
          ),
          const SizedBox(height: 12),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SegmentedButton<int>(
              segments: const [
                ButtonSegment(value: 0, label: Text('Buses')),
                ButtonSegment(value: 1, label: Text('Routes')),
                ButtonSegment(value: 2, label: Text('Charges')),
                ButtonSegment(value: 3, label: Text('Schedules')),
                ButtonSegment(value: 4, label: Text('Students')),
              ],
              selected: {_tab},
              onSelectionChanged: (s) => setState(() => _tab = s.first),
            ),
          ),
          const SizedBox(height: 12),
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_tab == 0)
            ..._buses.map((b) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.directions_bus_outlined),
                    title: Text('Bus ${b['bus_number'] ?? ''} • ${b['driver_name'] ?? 'No driver'}'),
                    subtitle: Text('Phone: ${b['driver_phone'] ?? '—'} • Cap: ${b['capacity'] ?? 40}'),
                    trailing: ErpStatusBadge(label: (b['status'] ?? 'active').toString()),
                  ),
                ))
          else if (_tab == 1)
            ..._routes.map((r) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.route_outlined),
                    title: Text('${r['route_code'] ?? ''} — ${r['route_name'] ?? ''}'),
                    subtitle: Text('${r['start_point'] ?? ''} → ${r['end_point'] ?? ''}'),
                    trailing: Text('₹${r['monthly_fee'] ?? 0}/mo', style: const TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ))
          else if (_tab == 2)
            ..._charges.map((c) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.location_on_outlined),
                    title: Text((c['location_name'] ?? '').toString()),
                    subtitle: Text('Route: ${c['route_name'] ?? c['route_id'] ?? ''}'),
                    trailing: Text('₹${c['monthly_charge'] ?? 0}/mo', style: const TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ))
          else if (_tab == 3)
            (_schedules.isEmpty
                ? const ErpEmptyState(icon: Icons.schedule_outlined, title: 'No Schedules', subtitle: 'Bus trip schedules & maintenance entries appear here.')
                : Column(
                    children: _schedules
                        .map((s) => Card(
                              child: ListTile(
                                leading: const Icon(Icons.schedule_outlined),
                                title: Text((s['shift_label'] ?? '').toString()),
                                subtitle: Text('${s['departure_time'] ?? ''} → ${s['arrival_time'] ?? ''}'),
                              ),
                            ))
                        .toList(),
                  ))
          else
            ..._allocations.take(150).map((a) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.person_pin_circle_outlined),
                    title: Text((a['student_name'] ?? a['pickup_stop'] ?? '').toString()),
                    subtitle: Text('Stop: ${a['pickup_stop'] ?? ''} • Route: ${a['route_name'] ?? ''}'),
                    trailing: Text('₹${a['monthly_fee'] ?? 0}/mo', style: const TextStyle(fontWeight: FontWeight.w700)),
                  ),
                )),
        ],
      ),
    );
  }
}

class HiringPanel extends ConsumerStatefulWidget {
  const HiringPanel({super.key});

  @override
  ConsumerState<HiringPanel> createState() => _HiringPanelState();
}

class _HiringPanelState extends ConsumerState<HiringPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _items = const [];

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
      final res = await ref.read(authDioClientProvider).client.get<dynamic>('/operations/hiring');
      if (!mounted) return;
      setState(() => _items = ((res.data as List?) ?? const []).cast<Map<String, dynamic>>());
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_items.isEmpty)
            const ErpEmptyState(icon: Icons.work_outline_rounded, title: 'No Hiring Postings', subtitle: 'Open recruitment roles appear here.')
          else
            ..._items.map((h) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.work_outline_rounded),
                    title: Text((h['title'] ?? h['role_title'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text('${h['department'] ?? ''} • Applicants: ${h['applicants_count'] ?? 0}'),
                    trailing: ErpStatusBadge(label: (h['status'] ?? 'open').toString()),
                  ),
                )),
        ],
      ),
    );
  }
}

class GalleryPanel extends ConsumerStatefulWidget {
  const GalleryPanel({super.key});

  @override
  ConsumerState<GalleryPanel> createState() => _GalleryPanelState();
}

class _GalleryPanelState extends ConsumerState<GalleryPanel> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _items = const [];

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
      final res = await ref.read(authDioClientProvider).client.get<dynamic>('/operations/gallery');
      if (!mounted) return;
      setState(() => _items = ((res.data as List?) ?? const []).cast<Map<String, dynamic>>());
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null) ErpErrorBanner(message: _error!, onRetry: _load),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_items.isEmpty)
            const ErpEmptyState(icon: Icons.photo_library_outlined, title: 'No Gallery Items', subtitle: 'Campus photos and event albums appear here.')
          else
            ..._items.map((g) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.photo_library_outlined),
                    title: Text((g['title'] ?? 'Album').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text((g['category'] ?? g['description'] ?? '').toString()),
                  ),
                )),
        ],
      ),
    );
  }
}
