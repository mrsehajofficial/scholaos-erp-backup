import { LDP_DUTY_ROWS, type LdpDutyColumn } from "@/lib/ldp-register-api";

export interface LdpDutyPrintOptions {
  schoolName?: string;
  classLabel: string;
  monthLabel: string;
  inchargeName: string;
  ldpTeacherName: string;
  columns: LdpDutyColumn[];
  cells: Record<string, Record<string, string>>;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Open a clean A4-landscape printable view of the Monthly LDP Duty Roster
 * so teachers/admins can click "Save as PDF" or print directly.
 */
export function printLdpDutyRosterPdf(opts: LdpDutyPrintOptions): boolean {
  if (typeof window === "undefined") return false;
  const win = window.open("", "_blank", "width=1280,height=840");
  if (!win) return false;

  const cols = opts.columns.slice(0, 25);
  const schoolName = escapeHtml(opts.schoolName || "Cosmonaut International School");
  const classLabel = escapeHtml(opts.classLabel || "—");
  const monthLabel = escapeHtml(opts.monthLabel || "—");
  const incharge = escapeHtml(opts.inchargeName || "—");
  const ldpTeacher = escapeHtml(opts.ldpTeacherName || "—");

  const headerSubjects = cols
    .map((c) => `<th>${escapeHtml(c.subject || "—")}</th>`)
    .join("");
  const headerDates = cols
    .map((c) => `<th>${escapeHtml(c.date || "")}</th>`)
    .join("");
  const headerTeachers = cols
    .map(
      (c) =>
        `<th class="teacher-cell">${escapeHtml(c.teacher_name || "—")}</th>`,
    )
    .join("");

  const bodyRows = LDP_DUTY_ROWS.map((row) => {
    const tds = cols
      .map((c) => {
        const val = opts.cells?.[row.duty]?.[c.id] || "";
        return `<td>${escapeHtml(val)}</td>`;
      })
      .join("");
    return `<tr><td class="duty-name">${escapeHtml(row.duty)}</td>${tds}</tr>`;
  }).join("");

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>LDP Duty Roster - ${classLabel} - ${monthLabel}</title>
  <style>
    @page { size: A4 landscape; margin: 6mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Arial, Helvetica, sans-serif;
      color: #0f172a;
      background: #fff;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 4px;
      margin-bottom: 6px;
    }
    .school { font-size: 13px; font-weight: 800; }
    .meta { font-size: 10px; font-weight: 700; display: flex; gap: 16px; }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: ${cols.length > 16 ? "6.2px" : "7.5px"};
    }
    th, td {
      border: 1px solid #334155;
      padding: 2px 2px;
      text-align: center;
      vertical-align: middle;
      word-break: break-word;
      line-height: 1.15;
    }
    th {
      background: #f1f5f9;
      font-weight: 700;
    }
    th.duty-col, td.duty-name {
      width: 112px;
      text-align: left;
      font-weight: 700;
      background: #f8fafc;
      padding-left: 4px;
    }
    th.teacher-cell {
      background: #eef2ff;
      color: #1e3a8a;
      font-weight: 700;
      font-size: ${cols.length > 16 ? "5.6px" : "6.8px"};
    }
    .footer {
      display: flex;
      justify-content: space-between;
      margin-top: 10px;
      font-size: 9px;
      font-weight: 700;
    }
    .no-print {
      margin: 8px 0;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .btn {
      background: #0f172a;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 6px 14px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    @media print {
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button class="btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="header">
    <div>
      <div class="school">${schoolName} — Monthly LDP Duty Roster</div>
    </div>
    <div class="meta">
      <span>Class: ${classLabel}</span>
      <span>Month: ${monthLabel}</span>
      <span>Columns: ${cols.length}/25</span>
    </div>
  </div>
  <table>
    <thead>
      <tr><th class="duty-col">Subject</th>${headerSubjects}</tr>
      <tr><th class="duty-col">Duties / Date</th>${headerDates}</tr>
      <tr><th class="duty-col">Teacher On Duty</th>${headerTeachers}</tr>
    </thead>
    <tbody>
      ${bodyRows}
    </tbody>
  </table>
  <div class="footer">
    <span>Class Incharge: ${incharge}</span>
    <span>LDP Teacher: ${ldpTeacher}</span>
    <span>Principal Signature: _______________________</span>
  </div>
  <script>
    setTimeout(function() { window.print(); }, 250);
  </script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
