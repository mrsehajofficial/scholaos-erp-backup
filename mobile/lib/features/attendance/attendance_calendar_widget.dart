import 'package:material_ui/material_ui.dart';

class CalendarAttendanceEntry {
  const CalendarAttendanceEntry({
    required this.date,
    required this.status,
    this.remarks,
    this.homeworkCompleted,
    this.bookCompleted,
    this.uniformProper,
    this.uniformRemark,
  });

  final String date; // YYYY-MM-DD
  final String status;
  final String? remarks;
  final bool? homeworkCompleted;
  final bool? bookCompleted;
  final bool? uniformProper;
  final String? uniformRemark;
}

class AttendanceCalendarWidget extends StatefulWidget {
  const AttendanceCalendarWidget({
    required this.title,
    required this.records,
    super.key,
  });

  final String title;
  final List<CalendarAttendanceEntry> records;

  @override
  State<AttendanceCalendarWidget> createState() => _AttendanceCalendarWidgetState();
}

class _AttendanceCalendarWidgetState extends State<AttendanceCalendarWidget> {
  late int _year;
  late int _month;
  late String _selectedDate;

  static const _months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _year = now.year;
    _month = now.month;
    _selectedDate = _iso(now.year, now.month, now.day);
  }

  String _iso(int y, int m, int d) =>
      '$y-${m.toString().padLeft(2, '0')}-${d.toString().padLeft(2, '0')}';

  String _bucket(String status) {
    final s = status.toLowerCase();
    if (s == 'present' || s == 'late') return 'present';
    if (s == 'absent') return 'absent';
    return 'leave';
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final todayIso = _iso(now.year, now.month, now.day);
    final byDate = {for (final r in widget.records) r.date: r};
    final daysInMonth = DateTime(_year, _month + 1, 0).day;
    final firstWeekday = DateTime(_year, _month, 1).weekday % 7; // 0 = Sun

    int present = 0;
    int absent = 0;
    int leave = 0;
    for (int d = 1; d <= daysInMonth; d++) {
      final rec = byDate[_iso(_year, _month, d)];
      if (rec == null) continue;
      final b = _bucket(rec.status);
      if (b == 'present') {
        present++;
      } else if (b == 'absent') {
        absent++;
      } else {
        leave++;
      }
    }
    final marked = present + absent + leave;
    final pct = marked > 0 ? ((present / marked) * 100).toStringAsFixed(1) : '—';
    final selectedRec = byDate[_selectedDate];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            Chip(label: Text('Rate: $pct%')),
            Chip(label: Text('Present: $present')),
            Chip(label: Text('Absent: $absent')),
            Chip(label: Text('Leave: $leave')),
            Chip(label: Text('Not Marked: ${daysInMonth - marked}')),
          ],
        ),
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
                    Text(
                      widget.title,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                            fontWeight: FontWeight.w600,
                          ),
                    ),
                    Row(
                      children: [
                        IconButton(
                          icon: const Icon(Icons.chevron_left),
                          onPressed: () => setState(() {
                            if (_month == 1) {
                              _month = 12;
                              _year--;
                            } else {
                              _month--;
                            }
                          }),
                        ),
                        Text(
                          '${_months[_month - 1]} $_year',
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                        ),
                        IconButton(
                          icon: const Icon(Icons.chevron_right),
                          onPressed: () => setState(() {
                            if (_month == 12) {
                              _month = 1;
                              _year++;
                            } else {
                              _month++;
                            }
                          }),
                        ),
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 7,
                    crossAxisSpacing: 4,
                    mainAxisSpacing: 4,
                    childAspectRatio: 1.15,
                  ),
                  itemCount: firstWeekday + daysInMonth,
                  itemBuilder: (context, idx) {
                    if (idx < firstWeekday) return const SizedBox.shrink();
                    final day = idx - firstWeekday + 1;
                    final iso = _iso(_year, _month, day);
                    final rec = byDate[iso];
                    final isToday = iso == todayIso;

                    // Exact color rules:
                    // Present -> Green | Absent -> Red | Leave -> Yellow | Not Marked -> White with black text
                    // Today -> Blue indicator without overriding status
                    Color bg = Colors.white;
                    Color fg = Colors.black87;
                    if (rec != null) {
                      final b = _bucket(rec.status);
                      if (b == 'present') {
                        bg = const Color(0xFF16A34A);
                        fg = Colors.white;
                      } else if (b == 'absent') {
                        bg = const Color(0xFFDC2626);
                        fg = Colors.white;
                      } else {
                        bg = const Color(0xFFFACC15);
                        fg = Colors.black87;
                      }
                    }

                    return InkWell(
                      onTap: () => setState(() => _selectedDate = iso),
                      borderRadius: BorderRadius.circular(6),
                      child: Container(
                        decoration: BoxDecoration(
                          color: bg,
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                            color: isToday ? const Color(0xFF2563EB) : const Color(0xFFE2E8F0),
                            width: isToday ? 2.2 : 1,
                          ),
                        ),
                        alignment: Alignment.center,
                        child: Text(
                          '$day',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: fg,
                          ),
                        ),
                      ),
                    );
                  },
                ),
                const SizedBox(height: 12),
                const Wrap(
                  spacing: 12,
                  runSpacing: 6,
                  children: [
                    _LegendDot(color: Color(0xFF16A34A), label: 'Present'),
                    _LegendDot(color: Color(0xFFDC2626), label: 'Absent'),
                    _LegendDot(color: Color(0xFFFACC15), label: 'Leave'),
                    _LegendDot(color: Color(0xFF2563EB), label: 'Today (Border)', isOutline: true),
                    _LegendDot(color: Colors.white, label: 'Not Marked', isOutline: true),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Selected Date: $_selectedDate',
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                if (selectedRec == null)
                  const Text('No attendance record marked on this date.', style: TextStyle(fontSize: 12))
                else ...[
                  Text('Status: ${selectedRec.status}', style: const TextStyle(fontSize: 12)),
                  if (selectedRec.homeworkCompleted != null)
                    Text(
                      'Homework: ${selectedRec.homeworkCompleted! ? "Complete" : "Incomplete"}',
                      style: const TextStyle(fontSize: 12),
                    ),
                  if (selectedRec.bookCompleted != null)
                    Text(
                      'Book: ${selectedRec.bookCompleted! ? "Complete" : "Incomplete"}',
                      style: const TextStyle(fontSize: 12),
                    ),
                  if (selectedRec.uniformProper != null)
                    Text(
                      'Uniform: ${selectedRec.uniformProper! ? "Proper" : "Improper${selectedRec.uniformRemark != null ? " (${selectedRec.uniformRemark})" : ""}"}',
                      style: const TextStyle(fontSize: 12),
                    ),
                  if (selectedRec.remarks != null && selectedRec.remarks!.isNotEmpty)
                    Text('Remarks: ${selectedRec.remarks}', style: const TextStyle(fontSize: 12)),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _LegendDot extends StatelessWidget {
  const _LegendDot({
    required this.color,
    required this.label,
    this.isOutline = false,
  });

  final Color color;
  final String label;
  final bool isOutline;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 12,
          height: 12,
          decoration: BoxDecoration(
            color: isOutline ? Colors.white : color,
            borderRadius: BorderRadius.circular(3),
            border: Border.all(
              color: isOutline ? color : Colors.transparent,
              width: 1.8,
            ),
          ),
        ),
        const SizedBox(width: 4),
        Text(label, style: const TextStyle(fontSize: 11)),
      ],
    );
  }
}
