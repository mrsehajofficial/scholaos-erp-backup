const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

export interface PrintableReceiptData {
  schoolName?: string;
  documentSubtitle?: string;
  logoUrl?: string;
  schoolAddress?: string;
  schoolPhone?: string;
  receiptFooter?: string;
  receiptNumber: string;
  invoiceNumber?: string;
  sessionName?: string;
  paidAt: string;
  studentName: string;
  admissionNo: string;
  fatherName?: string;
  address?: string;
  className?: string;
  sectionName?: string;
  description?: string;
  paymentMode: string;
  totalFee: string;
  miscFee?: string;
  totalPaid: string;
  pendingFee: string;
  amountLabel: string;
  amountFormatted: string;
}

function formatReceiptDate(raw: string): string {
  const trimmed = (raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T12:00:00`).toLocaleDateString("en-IN");
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toLocaleString("en-IN");
}

function renderCopy(d: PrintableReceiptData, copyLabel: string): string {
  const classSection = [d.className, d.sectionName].filter(Boolean).join(" - ") || "—";
  const schoolTitle = d.schoolName || "School";
  const docSubtitle = d.documentSubtitle || "Fee Payment Receipt";
  const logoSrc = d.logoUrl || "";
  const contactLine = [d.schoolAddress, d.schoolPhone].filter(Boolean).join(" • ");

  return `<div class="copy">
  <div class="h">
    <div class="h-top">
      <div class="brand">
        ${logoSrc ? `<img class="logo" src="${esc(logoSrc)}" alt="${esc(schoolTitle)} Logo" />` : ""}
        <div class="brand-text">
          <h1>${esc(schoolTitle)}</h1>
          ${contactLine ? `<p class="contact">${esc(contactLine)}</p>` : ""}
          <p>${esc(docSubtitle)}</p>
        </div>
      </div>
      <span class="badge">${esc(copyLabel)}</span>
    </div>
  </div>
  <table>
    <tr><td class="k">Receipt No.</td><td>${esc(d.receiptNumber)}</td></tr>
    ${d.invoiceNumber ? `<tr><td class="k">Invoice Ref.</td><td>${esc(d.invoiceNumber)}</td></tr>` : ""}
    ${d.sessionName ? `<tr><td class="k">Session</td><td>${esc(d.sessionName)}</td></tr>` : ""}
    <tr><td class="k">Date</td><td>${esc(formatReceiptDate(d.paidAt))}</td></tr>
    <tr><td class="k">Student</td><td>${esc(d.studentName)} (Adm. ${esc(d.admissionNo)})</td></tr>
    <tr><td class="k">Father Name</td><td>${esc(d.fatherName || "—")}</td></tr>
    <tr><td class="k">Address</td><td>${esc(d.address || "—")}</td></tr>
    <tr><td class="k">Class / Section</td><td>${esc(classSection)}</td></tr>
    ${d.description ? `<tr><td class="k">Particulars</td><td>${esc(d.description)}</td></tr>` : ""}
    <tr><td class="k">Payment Mode</td><td>${esc(d.paymentMode)}</td></tr>
    <tr><td class="k">Total Fee</td><td>${esc(d.totalFee)}</td></tr>
    ${d.miscFee ? `<tr><td class="k">Miscellaneous Fee</td><td>${esc(d.miscFee)}</td></tr>` : ""}
    <tr><td class="k">Total Paid (to date)</td><td>${esc(d.totalPaid)}</td></tr>
    <tr><td class="k">Pending / Balance Fee</td><td><strong>${esc(d.pendingFee)}</strong></td></tr>
  </table>
  <div class="tot">${esc(d.amountLabel)}: ${esc(d.amountFormatted)}</div>
  <div class="sig"><span>Parent / Guardian</span><span>Authorised Signatory</span></div>
  ${d.receiptFooter ? `<div class="foot">${esc(d.receiptFooter)}</div>` : ""}
</div>`;
}

export function buildLandscapeReceiptHtml(d: PrintableReceiptData): string {
  return `<!doctype html><html><head><title>${esc(d.receiptNumber)}</title>
<style>
@page{size:A5 landscape;margin:6mm}
*{box-sizing:border-box}
body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:10px}
.sheet{display:grid;grid-template-columns:1fr 1fr;gap:0;width:100%;max-width:198mm;margin:0 auto}
.copy{padding:8px 10px;border:1px solid #cbd5e1;break-inside:avoid;page-break-inside:avoid}
.copy:first-child{border-right:2px dashed #64748b}
.copy:last-child{border-left:none}
.h{border-bottom:1.5px solid #0f172a;padding-bottom:5px;margin-bottom:6px}
.h-top{display:flex;align-items:center;justify-content:space-between;gap:6px}
.brand{display:flex;align-items:center;gap:7px;min-width:0}
.logo{height:30px;width:auto;max-width:60px;object-fit:contain;flex-shrink:0}
.brand-text{min-width:0}
.h h1{margin:0;font-size:12px;line-height:1.15}
.h p{margin:1px 0 0;font-size:8.5px;color:#475569}
.h p.contact{font-size:7.5px;color:#64748b}
.foot{margin-top:5px;border-top:1px dashed #94a3b8;padding-top:3px;font-size:7.5px;color:#475569;text-align:center}
.badge{font-size:7.5px;font-weight:700;letter-spacing:.04em;padding:1.5px 5px;border:1px solid #0f172a;border-radius:3px;white-space:nowrap;flex-shrink:0}
table{width:100%;border-collapse:collapse;font-size:8.5px;line-height:1.25}
td{padding:2.5px 5px;border:1px solid #cbd5e1;vertical-align:top;word-break:break-word}
td.k{width:38%;background:#f8fafc;font-weight:600}
.tot{margin-top:6px;text-align:right;font-size:11px;font-weight:700}
.sig{margin-top:18px;display:flex;justify-content:space-between;font-size:8.5px;color:#475569}
@media print{
  html,body{width:210mm;height:148mm;margin:0;padding:0}
  .sheet{max-width:none;width:100%}
}
</style></head><body>
<div class="sheet">
${renderCopy(d, "STUDENT COPY")}
${renderCopy(d, "SCHOOL COPY")}
</div>
<script>
window.onload=function(){
  var imgs=Array.prototype.slice.call(document.images||[]);
  Promise.all(imgs.map(function(img){return img.decode?img.decode().catch(function(){}):Promise.resolve();}))
    .then(function(){window.print();});
};
</script>
</body></html>`;
}

export function openLandscapeReceiptWindow(d: PrintableReceiptData): void {
  const w = window.open("", "_blank", "width=840,height=592");
  if (!w) return;
  w.document.write(buildLandscapeReceiptHtml(d));
  w.document.close();
}
