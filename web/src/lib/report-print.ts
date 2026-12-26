function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function csvCell(value: string): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.includes(",") || cleaned.includes('"') || cleaned.includes("\n")) {
    return `"${cleaned.replaceAll('"', '""')}"`;
  }
  return cleaned;
}

export interface FormattedReportOptions {
  title: string;
  subtitle?: string;
  containerId: string;
  orientation?: "portrait" | "landscape";
}

/**
 * Extract table rows from a live report container and open a beautifully formatted
 * Cosmonaut International School A4 PDF / Print window.
 */
export function downloadFormattedReportPdf(opts: FormattedReportOptions): boolean {
  if (typeof window === "undefined") return false;
  const container = document.getElementById(opts.containerId);
  if (!container) return false;

  const tables = Array.from(container.querySelectorAll("table"));
  if (tables.length === 0) return false;

  const win = window.open("", "_blank", "width=1200,height=860");
  if (!win) return false;

  const origin = window.location.origin;
  const logoUrl = `${origin}/cis-logo.jpg`;
  const generatedAt = new Date().toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  // Auto-detect orientation based on column count
  const maxCols = tables.reduce((mx, tbl) => {
    const firstRow = tbl.querySelector("tr");
    return Math.max(mx, firstRow ? firstRow.children.length : 0);
  }, 0);
  const orientation = opts.orientation ?? (maxCols > 6 ? "landscape" : "portrait");

  const renderedTables = tables
    .map((tbl, idx) => {
      const thead = tbl.querySelector("thead");
      const tbody = tbl.querySelector("tbody");
      const tfoot = tbl.querySelector("tfoot");

      const rowHtml = (tr: Element, cellTag: "th" | "td") => {
        const cells = Array.from(tr.children)
          .filter((el) => {
            const cls = el.className || "";
            return !cls.includes("print:hidden");
          })
          .map((el) => {
            const text = (el.textContent || "").replace(/\s+/g, " ").trim();
            const isNum = /^[\d,₹.\-+%() ]+$/.test(text) && text.length > 0 && /\d/.test(text);
            return `<${cellTag}${isNum ? ' class="num"' : ""}>${esc(text || "—")}</${cellTag}>`;
          })
          .join("");
        return `<tr>${cells}</tr>`;
      };

      const h = thead
        ? `<thead>${Array.from(thead.querySelectorAll("tr")).map((r) => rowHtml(r, "th")).join("")}</thead>`
        : "";
      const b = tbody
        ? `<tbody>${Array.from(tbody.querySelectorAll("tr")).map((r) => rowHtml(r, "td")).join("")}</tbody>`
        : "";
      const f = tfoot
        ? `<tfoot>${Array.from(tfoot.querySelectorAll("tr")).map((r) => rowHtml(r, "td")).join("")}</tfoot>`
        : "";

      const sectionTitle =
        tables.length > 1 ? `<div class="table-section-title">Section ${idx + 1}</div>` : "";
      return `${sectionTitle}<table>${h}${b}${f}</table>`;
    })
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${esc(opts.title)} — Cosmonaut International School</title>
  <style>
    @page { size: A4 ${orientation}; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 14px;
      background: #e2e8f0;
      font-family: system-ui, -apple-system, "Segoe UI", Arial, sans-serif;
      color: #0f172a;
    }
    .toolbar {
      max-width: ${orientation === "landscape" ? "277mm" : "190mm"};
      margin: 0 auto 10px auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: #334155;
    }
    .btn {
      background: #0f2557;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 7px 15px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .sheet {
      max-width: ${orientation === "landscape" ? "277mm" : "190mm"};
      min-height: 180mm;
      margin: 0 auto;
      background: #fff;
      padding: 10mm 12mm;
      box-shadow: 0 8px 28px rgba(15, 23, 42, 0.12);
    }
    .top-bar {
      height: 5px;
      background: linear-gradient(90deg, #0f2557 0%, #1d4ed8 60%, #0f2557 100%);
      margin: -10mm -12mm 10px -12mm;
    }
    .letterhead {
      display: flex;
      align-items: center;
      gap: 12px;
      border-bottom: 2px solid #0f2557;
      padding-bottom: 8px;
      margin-bottom: 10px;
    }
    .logo { width: 88px; height: 54px; object-fit: contain; flex-shrink: 0; }
    .lh-text { flex: 1; text-align: center; }
    .school { font-size: 17px; font-weight: 800; color: #0f2557; text-transform: uppercase; letter-spacing: 0.3px; }
    .addr { font-size: 9.5px; color: #475569; margin-top: 2px; }
    .report-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      margin-bottom: 10px;
      padding-bottom: 6px;
      border-bottom: 1px solid #cbd5e1;
    }
    .report-title { font-size: 14px; font-weight: 800; color: #0f2557; }
    .report-sub { font-size: 10px; color: #475569; margin-top: 2px; }
    .report-meta { font-size: 9px; color: #64748b; text-align: right; }
    .table-section-title { font-size: 10px; font-weight: 700; color: #0f2557; margin: 10px 0 4px 0; text-transform: uppercase; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: ${maxCols > 9 ? "8px" : "9.2px"};
    }
    thead { display: table-header-group; }
    th {
      background: #0f2557;
      color: #fff;
      font-weight: 700;
      padding: 6px 5px;
      text-align: left;
      border: 1px solid #0f2557;
    }
    td {
      padding: 5px 5px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
      word-break: break-word;
    }
    tbody tr:nth-child(even) { background: #f8fafc; }
    tfoot td {
      background: #eff6ff;
      font-weight: 800;
      border-top: 2px solid #0f2557;
      color: #0f2557;
    }
    th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
    .signatures {
      display: flex;
      justify-content: space-between;
      margin-top: 26px;
      padding-top: 8px;
      font-size: 10px;
      font-weight: 700;
      color: #334155;
    }
    .sig { border-top: 1px solid #334155; padding-top: 4px; min-width: 130px; text-align: center; }
    .footer-note {
      margin-top: 10px;
      text-align: center;
      font-size: 8px;
      color: #64748b;
      border-top: 1px solid #e2e8f0;
      padding-top: 4px;
    }
    @media print {
      body { padding: 0; background: #fff; }
      .toolbar { display: none !important; }
      .sheet { box-shadow: none; max-width: 100%; padding: 0; }
      .top-bar { margin: 0 0 8px 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span><strong>${esc(opts.title)}</strong> — Ready for A4 ${orientation} PDF</span>
    <button class="btn" onclick="window.print()">Download PDF / Print</button>
  </div>
  <div class="sheet">
    <div class="top-bar"></div>
    <div class="letterhead">
      <img class="logo" src="${logoUrl}" alt="CIS" />
      <div class="lh-text">
        <div class="school">Cosmonaut International School</div>
        <div class="addr">Jamal – Chopta Road, Village Barasari, Sirsa (Haryana) – 125055 &bull; School Code: 42276</div>
        <div class="addr">Email: cis.sirsa@gmail.com &bull; Phone: 97810-98792, 98134-80249 &bull; www.cosmonaut.co.in</div>
      </div>
    </div>
    <div class="report-head">
      <div>
        <div class="report-title">${esc(opts.title)}</div>
        ${opts.subtitle ? `<div class="report-sub">${esc(opts.subtitle)}</div>` : ""}
      </div>
      <div class="report-meta">
        <div><strong>Generated:</strong> ${esc(generatedAt)}</div>
        <div>Official School ERP Report</div>
      </div>
    </div>
    ${renderedTables}
    <div class="signatures">
      <div class="sig">Prepared By</div>
      <div class="sig">Verified By / Coordinator</div>
      <div class="sig">Principal Signature</div>
    </div>
    <div class="footer-note">Cosmonaut International School &bull; Computer-generated official report from School OS ERP</div>
  </div>
  <script>setTimeout(function() { window.print(); }, 250);</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

/**
 * Download the primary report table inside a container as a clean Excel-ready CSV file.
 */
export function downloadReportCsv(containerId: string, filenameBase: string): boolean {
  if (typeof window === "undefined") return false;
  const container = document.getElementById(containerId);
  if (!container) return false;
  const table = container.querySelector("table");
  if (!table) return false;

  const rows = Array.from(table.querySelectorAll("tr")).map((tr) =>
    Array.from(tr.children)
      .filter((el) => !(el.className || "").includes("print:hidden"))
      .map((el) => csvCell(el.textContent || ""))
      .join(","),
  );
  if (rows.length === 0) return false;

  const blob = new Blob([`\uFEFF${rows.join("\n")}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const slug = filenameBase.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  a.href = url;
  a.download = `${slug || "report"}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}
