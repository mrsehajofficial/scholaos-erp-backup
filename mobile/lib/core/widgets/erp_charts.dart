import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

class ErpChartPoint {
  const ErpChartPoint({
    required this.label,
    required this.value,
    this.secondaryValue,
  });

  final String label;
  final double value;
  final double? secondaryValue;
}

class ErpDonutSegment {
  const ErpDonutSegment({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final double value;
  final Color color;
}

class _ChartEmptyBox extends StatelessWidget {
  const _ChartEmptyBox({required this.message});
  final String message;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      height: 150,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: colors.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: colors.outlineVariant),
      ),
      child: Text(
        message,
        style: Theme.of(context).textTheme.bodySmall?.copyWith(color: colors.onSurfaceVariant),
        textAlign: TextAlign.center,
      ),
    );
  }
}

class ErpLineAreaChartCard extends StatefulWidget {
  const ErpLineAreaChartCard({
    required this.title,
    required this.data,
    this.subtitle,
    this.valueSuffix = '',
    this.color = const Color(0xFF2563EB),
    this.fillArea = false,
    this.emptyMessage = 'No trend records available yet.',
    super.key,
  });

  final String title;
  final String? subtitle;
  final List<ErpChartPoint> data;
  final String valueSuffix;
  final Color color;
  final bool fillArea;
  final String emptyMessage;

  @override
  State<ErpLineAreaChartCard> createState() => _ErpLineAreaChartCardState();
}

class _ErpLineAreaChartCardState extends State<ErpLineAreaChartCard> {
  int? _selectedIdx;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final selected = (_selectedIdx != null && _selectedIdx! < widget.data.length)
        ? widget.data[_selectedIdx!]
        : null;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        widget.title,
                        style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      if (widget.subtitle != null)
                        Text(
                          widget.subtitle!,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: colors.onSurfaceVariant,
                            fontSize: 11,
                          ),
                        ),
                    ],
                  ),
                ),
                if (selected != null)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: colors.primaryContainer,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      '${selected.label}: ${selected.value.toStringAsFixed(selected.value == selected.value.roundToDouble() ? 0 : 1)}${widget.valueSuffix}',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: colors.onPrimaryContainer,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            if (widget.data.isEmpty)
              _ChartEmptyBox(message: widget.emptyMessage)
            else
              Column(
                children: [
                  SizedBox(
                    height: 155,
                    width: double.infinity,
                    child: LayoutBuilder(
                      builder: (context, constraints) {
                        return GestureDetector(
                          onTapDown: (details) {
                            if (widget.data.length <= 1) {
                              setState(() => _selectedIdx = 0);
                              return;
                            }
                            final usableW = constraints.maxWidth - 40;
                            final dx = (details.localPosition.dx - 32).clamp(0, usableW);
                            final idx = ((dx / usableW) * (widget.data.length - 1))
                                .round()
                                .clamp(0, widget.data.length - 1);
                            setState(() => _selectedIdx = idx);
                          },
                          child: CustomPaint(
                            painter: _LineAreaPainter(
                              data: widget.data,
                              color: widget.color,
                              fillArea: widget.fillArea,
                              selectedIdx: _selectedIdx,
                              gridColor: colors.outlineVariant,
                              labelColor: colors.onSurfaceVariant,
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  const SizedBox(height: 4),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        widget.data.first.label,
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: colors.onSurfaceVariant,
                          fontSize: 10,
                        ),
                      ),
                      if (widget.data.length > 2)
                        Text(
                          widget.data[widget.data.length ~/ 2].label,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: colors.onSurfaceVariant,
                            fontSize: 10,
                          ),
                        ),
                      Text(
                        widget.data.last.label,
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: colors.onSurfaceVariant,
                          fontSize: 10,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

class _LineAreaPainter extends CustomPainter {
  _LineAreaPainter({
    required this.data,
    required this.color,
    required this.fillArea,
    required this.selectedIdx,
    required this.gridColor,
    required this.labelColor,
  });

  final List<ErpChartPoint> data;
  final Color color;
  final bool fillArea;
  final int? selectedIdx;
  final Color gridColor;
  final Color labelColor;

  @override
  void paint(Canvas canvas, Size size) {
    final maxVal = math.max(1.0, data.map((e) => e.value).reduce(math.max));
    const leftPad = 32.0;
    const rightPad = 10.0;
    const topPad = 10.0;
    const bottomPad = 12.0;
    final chartW = size.width - leftPad - rightPad;
    final chartH = size.height - topPad - bottomPad;

    final gridPaint = Paint()
      ..color = gridColor.withValues(alpha: 0.5)
      ..strokeWidth = 1;

    for (var i = 0; i <= 4; i++) {
      final ratio = i / 4;
      final y = topPad + chartH * (1 - ratio);
      canvas.drawLine(Offset(leftPad, y), Offset(size.width - rightPad, y), gridPaint);
      final tp = TextPainter(
        text: TextSpan(
          text: (maxVal * ratio).round().toString(),
          style: TextStyle(color: labelColor, fontSize: 9),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset(leftPad - tp.width - 4, y - tp.height / 2));
    }

    final pts = <Offset>[];
    for (var i = 0; i < data.length; i++) {
      final x = data.length == 1
          ? leftPad + chartW / 2
          : leftPad + (i / (data.length - 1)) * chartW;
      final y = topPad + chartH * (1 - (data[i].value / maxVal).clamp(0, 1));
      pts.add(Offset(x, y));
    }

    final linePath = Path()..moveTo(pts.first.dx, pts.first.dy);
    for (var i = 1; i < pts.length; i++) {
      linePath.lineTo(pts[i].dx, pts[i].dy);
    }

    if (fillArea && pts.length > 1) {
      final areaPath = Path.from(linePath)
        ..lineTo(pts.last.dx, topPad + chartH)
        ..lineTo(pts.first.dx, topPad + chartH)
        ..close();
      canvas.drawPath(
        areaPath,
        Paint()..color = color.withValues(alpha: 0.16),
      );
    }

    canvas.drawPath(
      linePath,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.2,
    );

    for (var i = 0; i < pts.length; i++) {
      final isSel = selectedIdx == i;
      canvas.drawCircle(pts[i], isSel ? 5.0 : 3.2, Paint()..color = color);
      canvas.drawCircle(
        pts[i],
        isSel ? 5.0 : 3.2,
        Paint()
          ..color = Colors.white
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _LineAreaPainter oldDelegate) =>
      oldDelegate.data != data ||
      oldDelegate.selectedIdx != selectedIdx ||
      oldDelegate.color != color;
}

class ErpBarChartCard extends StatefulWidget {
  const ErpBarChartCard({
    required this.title,
    required this.data,
    this.subtitle,
    this.primaryLabel = 'Value',
    this.secondaryLabel,
    this.primaryColor = const Color(0xFF2563EB),
    this.secondaryColor = const Color(0xFFDC2626),
    this.valueSuffix = '',
    this.emptyMessage = 'No chart records available yet.',
    super.key,
  });

  final String title;
  final String? subtitle;
  final List<ErpChartPoint> data;
  final String primaryLabel;
  final String? secondaryLabel;
  final Color primaryColor;
  final Color secondaryColor;
  final String valueSuffix;
  final String emptyMessage;

  @override
  State<ErpBarChartCard> createState() => _ErpBarChartCardState();
}

class _ErpBarChartCardState extends State<ErpBarChartCard> {
  int? _selectedIdx;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final hasSecondary = widget.data.any((d) => d.secondaryValue != null);
    final selected = (_selectedIdx != null && _selectedIdx! < widget.data.length)
        ? widget.data[_selectedIdx!]
        : null;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        widget.title,
                        style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      if (widget.subtitle != null)
                        Text(
                          widget.subtitle!,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: colors.onSurfaceVariant,
                            fontSize: 11,
                          ),
                        ),
                    ],
                  ),
                ),
                if (selected != null)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: colors.primaryContainer,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      hasSecondary
                          ? '${selected.label}: ${selected.value.round()} / ${(selected.secondaryValue ?? 0).round()}'
                          : '${selected.label}: ${selected.value.toStringAsFixed(selected.value == selected.value.roundToDouble() ? 0 : 1)}${widget.valueSuffix}',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: colors.onPrimaryContainer,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
              ],
            ),
            if (hasSecondary && widget.secondaryLabel != null) ...[
              const SizedBox(height: 6),
              Row(
                children: [
                  _LegendDot(color: widget.primaryColor, label: widget.primaryLabel),
                  const SizedBox(width: 12),
                  _LegendDot(color: widget.secondaryColor, label: widget.secondaryLabel!),
                ],
              ),
            ],
            const SizedBox(height: 12),
            if (widget.data.isEmpty)
              _ChartEmptyBox(message: widget.emptyMessage)
            else
              SizedBox(
                height: 165,
                width: double.infinity,
                child: LayoutBuilder(
                  builder: (context, constraints) {
                    return GestureDetector(
                      onTapDown: (details) {
                        final usableW = constraints.maxWidth - 36;
                        final slotW = usableW / widget.data.length;
                        final idx = ((details.localPosition.dx - 28) / slotW)
                            .floor()
                            .clamp(0, widget.data.length - 1);
                        setState(() => _selectedIdx = idx);
                      },
                      child: CustomPaint(
                        painter: _BarPainter(
                          data: widget.data,
                          hasSecondary: hasSecondary,
                          primaryColor: widget.primaryColor,
                          secondaryColor: widget.secondaryColor,
                          selectedIdx: _selectedIdx,
                          gridColor: colors.outlineVariant,
                          labelColor: colors.onSurfaceVariant,
                        ),
                      ),
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _BarPainter extends CustomPainter {
  _BarPainter({
    required this.data,
    required this.hasSecondary,
    required this.primaryColor,
    required this.secondaryColor,
    required this.selectedIdx,
    required this.gridColor,
    required this.labelColor,
  });

  final List<ErpChartPoint> data;
  final bool hasSecondary;
  final Color primaryColor;
  final Color secondaryColor;
  final int? selectedIdx;
  final Color gridColor;
  final Color labelColor;

  @override
  void paint(Canvas canvas, Size size) {
    final maxVal = math.max(
      1.0,
      data.expand((d) => [d.value, d.secondaryValue ?? 0.0]).reduce(math.max),
    );
    const leftPad = 30.0;
    const rightPad = 8.0;
    const topPad = 10.0;
    const bottomPad = 24.0;
    final chartW = size.width - leftPad - rightPad;
    final chartH = size.height - topPad - bottomPad;

    final gridPaint = Paint()
      ..color = gridColor.withValues(alpha: 0.5)
      ..strokeWidth = 1;

    for (var i = 0; i <= 4; i++) {
      final ratio = i / 4;
      final y = topPad + chartH * (1 - ratio);
      canvas.drawLine(Offset(leftPad, y), Offset(size.width - rightPad, y), gridPaint);
      final tp = TextPainter(
        text: TextSpan(
          text: (maxVal * ratio).round().toString(),
          style: TextStyle(color: labelColor, fontSize: 9),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset(leftPad - tp.width - 4, y - tp.height / 2));
    }

    final slotW = chartW / data.length;
    for (var i = 0; i < data.length; i++) {
      final d = data[i];
      final cx = leftPad + i * slotW + slotW / 2;
      final barW = hasSecondary
          ? math.min(16.0, math.max(6.0, slotW * 0.28))
          : math.min(28.0, math.max(10.0, slotW * 0.52));

      final h1 = (d.value / maxVal).clamp(0.0, 1.0) * chartH;
      final rect1 = RRect.fromRectAndRadius(
        Rect.fromLTWH(
          hasSecondary ? cx - barW - 1.5 : cx - barW / 2,
          topPad + chartH - h1,
          barW,
          h1,
        ),
        const Radius.circular(3),
      );
      canvas.drawRRect(
        rect1,
        Paint()
          ..color = selectedIdx == i ? primaryColor : primaryColor.withValues(alpha: 0.88),
      );

      if (hasSecondary && d.secondaryValue != null) {
        final h2 = (d.secondaryValue! / maxVal).clamp(0.0, 1.0) * chartH;
        final rect2 = RRect.fromRectAndRadius(
          Rect.fromLTWH(cx + 1.5, topPad + chartH - h2, barW, h2),
          const Radius.circular(3),
        );
        canvas.drawRRect(
          rect2,
          Paint()
            ..color = selectedIdx == i ? secondaryColor : secondaryColor.withValues(alpha: 0.88),
        );
      }

      final lbl = d.label.length > 7 ? '${d.label.substring(0, 6)}…' : d.label;
      final tp = TextPainter(
        text: TextSpan(text: lbl, style: TextStyle(color: labelColor, fontSize: 9)),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset(cx - tp.width / 2, topPad + chartH + 5));
    }
  }

  @override
  bool shouldRepaint(covariant _BarPainter oldDelegate) =>
      oldDelegate.data != data || oldDelegate.selectedIdx != selectedIdx;
}

class ErpDonutChartCard extends StatelessWidget {
  const ErpDonutChartCard({
    required this.title,
    required this.segments,
    this.subtitle,
    this.emptyMessage = 'No breakdown data available yet.',
    super.key,
  });

  final String title;
  final String? subtitle;
  final List<ErpDonutSegment> segments;
  final String emptyMessage;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final total = segments.fold<double>(0, (acc, s) => acc + math.max(0, s.value));

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700)),
            if (subtitle != null)
              Text(
                subtitle!,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: colors.onSurfaceVariant,
                  fontSize: 11,
                ),
              ),
            const SizedBox(height: 12),
            if (total <= 0)
              _ChartEmptyBox(message: emptyMessage)
            else
              Row(
                children: [
                  SizedBox(
                    width: 110,
                    height: 110,
                    child: CustomPaint(
                      painter: _DonutPainter(
                        segments: segments,
                        total: total,
                        trackColor: colors.surfaceContainerHighest,
                      ),
                      child: Center(
                        child: Text(
                          total.round().toString(),
                          style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: segments.map((seg) {
                        final pct = ((seg.value / total) * 100).round();
                        return Padding(
                          padding: const EdgeInsets.symmetric(vertical: 3),
                          child: Row(
                            children: [
                              Container(
                                width: 10,
                                height: 10,
                                decoration: BoxDecoration(
                                  color: seg.color,
                                  borderRadius: BorderRadius.circular(2),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  seg.label,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: theme.textTheme.bodySmall,
                                ),
                              ),
                              Text(
                                '${seg.value.round()} ($pct%)',
                                style: theme.textTheme.bodySmall?.copyWith(
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ],
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

class _DonutPainter extends CustomPainter {
  _DonutPainter({
    required this.segments,
    required this.total,
    required this.trackColor,
  });

  final List<ErpDonutSegment> segments;
  final double total;
  final Color trackColor;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) / 2 - 8;
    const stroke = 14.0;
    final rect = Rect.fromCircle(center: center, radius: radius);

    canvas.drawArc(
      rect,
      0,
      math.pi * 2,
      false,
      Paint()
        ..color = trackColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke,
    );

    var start = -math.pi / 2;
    for (final seg in segments) {
      if (seg.value <= 0) continue;
      final sweep = (seg.value / total) * math.pi * 2;
      canvas.drawArc(
        rect,
        start,
        sweep,
        false,
        Paint()
          ..color = seg.color
          ..style = PaintingStyle.stroke
          ..strokeWidth = stroke,
      );
      start += sweep;
    }
  }

  @override
  bool shouldRepaint(covariant _DonutPainter oldDelegate) =>
      oldDelegate.segments != segments || oldDelegate.total != total;
}

class _LegendDot extends StatelessWidget {
  const _LegendDot({required this.color, required this.label});
  final Color color;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 9,
          height: 9,
          decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(2)),
        ),
        const SizedBox(width: 4),
        Text(label, style: Theme.of(context).textTheme.labelSmall),
      ],
    );
  }
}
