import 'package:material_ui/material_ui.dart';

class PrintableReceiptData {
  const PrintableReceiptData({
    required this.schoolName,
    required this.receiptNumber,
    this.invoiceNumber = '',
    this.sessionName = '',
    required this.paidAt,
    required this.studentName,
    required this.admissionNo,
    this.fatherName = '—',
    this.address = '—',
    this.classSection = '—',
    this.particulars = '',
    required this.paymentMode,
    required this.totalFee,
    required this.totalPaid,
    required this.pendingFee,
    required this.amountPaidNow,
  });

  final String schoolName;
  final String receiptNumber;
  final String invoiceNumber;
  final String sessionName;
  final String paidAt;
  final String studentName;
  final String admissionNo;
  final String fatherName;
  final String address;
  final String classSection;
  final String particulars;
  final String paymentMode;
  final String totalFee;
  final String totalPaid;
  final String pendingFee;
  final String amountPaidNow;
}

Future<void> showDualCopyReceiptDialog(BuildContext context, PrintableReceiptData data) {
  return showDialog<void>(
    context: context,
    builder: (ctx) => Dialog(
      insetPadding: const EdgeInsets.all(12),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 920),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Landscape Dual-Copy Receipt • ${data.receiptNumber}',
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                  ),
                  IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close)),
                ],
              ),
              const SizedBox(height: 8),
              Flexible(
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: SingleChildScrollView(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _ReceiptCopyCard(data: data, copyLabel: 'STUDENT COPY'),
                        Container(
                          width: 2,
                          height: 410,
                          margin: const EdgeInsets.symmetric(horizontal: 10),
                          color: const Color(0xFF94A3B8),
                        ),
                        _ReceiptCopyCard(data: data, copyLabel: 'SCHOOL COPY'),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

class _ReceiptCopyCard extends StatelessWidget {
  const _ReceiptCopyCard({required this.data, required this.copyLabel});
  final PrintableReceiptData data;
  final String copyLabel;

  Widget _row(String k, String v, {bool bold = false}) {
    return Container(
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: Color(0xFFCBD5E1))),
      ),
      padding: const EdgeInsets.symmetric(vertical: 4, horizontal: 6),
      child: Row(
        children: [
          SizedBox(
            width: 135,
            child: Text(k, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF334155))),
          ),
          Expanded(
            child: Text(
              v,
              style: TextStyle(fontSize: 11, fontWeight: bold ? FontWeight.w800 : FontWeight.w500),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 390,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: const Color(0xFFCBD5E1)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Text(
                  data.schoolName,
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(border: Border.all(color: const Color(0xFF0F172A))),
                child: Text(copyLabel, style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w800)),
              ),
            ],
          ),
          const Text('Fee Payment Receipt', style: TextStyle(fontSize: 11, color: Color(0xFF475569))),
          const Divider(thickness: 1.5, color: Color(0xFF0F172A)),
          _row('Receipt No.', data.receiptNumber),
          if (data.invoiceNumber.isNotEmpty) _row('Invoice Ref.', data.invoiceNumber),
          if (data.sessionName.isNotEmpty) _row('Session', data.sessionName),
          _row('Date', data.paidAt),
          _row('Student', '${data.studentName} (Adm. ${data.admissionNo})'),
          _row('Father Name', data.fatherName),
          _row('Address', data.address),
          _row('Class / Section', data.classSection),
          if (data.particulars.isNotEmpty) _row('Particulars', data.particulars),
          _row('Payment Mode', data.paymentMode),
          _row('Total Fee', data.totalFee),
          _row('Total Paid (to date)', data.totalPaid),
          _row('Pending / Balance Fee', data.pendingFee, bold: true),
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerRight,
            child: Text(
              'Receipt Amount: ${data.amountPaidNow}',
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
            ),
          ),
          const SizedBox(height: 22),
          const Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text('Parent / Guardian', style: TextStyle(fontSize: 10, color: Color(0xFF475569))),
              Text('Authorised Signatory', style: TextStyle(fontSize: 10, color: Color(0xFF475569))),
            ],
          ),
        ],
      ),
    );
  }
}
