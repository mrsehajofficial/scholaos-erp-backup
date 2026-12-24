export interface AppointmentLetterData {
  id: string;
  status: "pending_principal" | "issued" | "rejected";
  salutation: string;
  candidate_name: string;
  relation_type: string;
  guardian_name: string;
  address_line: string;
  city_state_pin: string;
  designation: string;
  ref_no: string;
  issue_date: string;
  joining_date: string;
  monthly_salary: number | null;
  probation_period: string;
  annual_leaves: number;
  min_attendance_days: number;
  principal_name: string;
}

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatInrDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "—";
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" });
}

function formatSalaryInr(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return "—";
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/**
 * Open a locked, non-editable executive A4 Appointment Letter ready to print/save as PDF.
 * Uses the exact Cosmonaut International School logo at `/cis-logo.jpg`.
 */
export function printLockedAppointmentLetter(data: AppointmentLetterData): boolean {
  if (typeof window === "undefined") return false;
  const win = window.open("", "_blank", "width=900,height=1000");
  if (!win) return false;

  const origin = window.location.origin;
  const logoUrl = `${origin}/cis-logo.jpg`;
  const fullName = esc(`${data.salutation} ${data.candidate_name}`.trim());
  const guardian = esc(`${data.relation_type} ${data.guardian_name}`.trim());
  const address = esc(`${data.address_line}, ${data.city_state_pin}`);
  const designation = esc(data.designation);
  const refNo = esc(data.ref_no || "—");
  const issueDate = esc(formatInrDate(data.issue_date));
  const joiningDate = esc(formatInrDate(data.joining_date));
  const salary = esc(formatSalaryInr(data.monthly_salary));
  const probation = esc(data.probation_period || "one (1) year");
  const leaves = Number.isFinite(data.annual_leaves) ? data.annual_leaves : 11;
  const minDays = Number.isFinite(data.min_attendance_days) ? data.min_attendance_days : 24;
  const principalName = esc(data.principal_name || "Mr. Ugersain Dangi");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Appointment Letter - ${esc(data.candidate_name)}</title>
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      background: #e2e8f0;
      font-family: Georgia, "Times New Roman", serif;
      color: #1e293b;
    }
    .toolbar {
      max-width: 210mm;
      margin: 0 auto 12px auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px;
      color: #334155;
    }
    .btn {
      background: #0f2557;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 8px 16px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .page {
      width: 210mm;
      min-height: 297mm;
      margin: 0 auto;
      background: #fff;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.14);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .top-bar { height: 8px; background: linear-gradient(90deg, #0f2557 0%, #1d4ed8 60%, #0f2557 100%); }
    .bottom-bar { height: 6px; background: #0f2557; }
    .content {
      flex: 1;
      display: flex;
      flex-direction: column;
      padding: 12mm 16mm 11mm 16mm;
    }
    .letterhead {
      display: flex;
      align-items: center;
      gap: 14px;
      border-bottom: 2px solid #0f2557;
      padding-bottom: 9px;
      margin-bottom: 12px;
    }
    .logo-box { width: 112px; height: 68px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
    .logo-box img { width: 100%; height: 100%; object-fit: contain; }
    .school-info { flex: 1; text-align: center; }
    .school-name { font-family: system-ui, sans-serif; font-size: 20px; font-weight: 800; color: #0f2557; text-transform: uppercase; margin: 0; }
    .school-address { font-family: system-ui, sans-serif; font-size: 10px; font-weight: 600; color: #334155; margin: 3px 0; }
    .school-contact { font-family: system-ui, sans-serif; font-size: 9px; color: #475569; display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px; }
    .meta-row { display: flex; justify-content: space-between; font-family: system-ui, sans-serif; font-size: 10.5px; color: #334155; margin-bottom: 8px; }
    .doc-title-wrap { text-align: center; margin: 4px 0 12px 0; }
    .doc-title { display: inline-block; font-family: system-ui, sans-serif; font-size: 12.5px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #0f2557; border-bottom: 2px solid #1d4ed8; padding-bottom: 3px; }
    .recipient { border-left: 3px solid #0f2557; padding: 6px 12px; background: #f8fafc; margin-bottom: 11px; font-size: 10.8px; line-height: 1.48; }
    .recipient .to-label { font-family: system-ui, sans-serif; font-size: 8.5px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .recipient .name { font-weight: 700; font-size: 12px; color: #0f172a; }
    .subject { font-family: system-ui, sans-serif; font-size: 10.8px; font-weight: 700; color: #0f2557; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 7px 10px; margin-bottom: 10px; }
    .highlights { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 11px; }
    .highlight-card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; }
    .highlight-label { font-family: system-ui, sans-serif; font-size: 8.2px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .highlight-val { font-family: system-ui, sans-serif; font-size: 11.2px; font-weight: 700; color: #0f2557; margin-top: 2px; }
    .opening { font-size: 10.2px; line-height: 1.44; margin: 0 0 6px 0; text-align: justify; }
    .terms-title { font-family: system-ui, sans-serif; font-size: 9.2px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.7px; color: #0f2557; margin: 2px 0 4px 0; }
    ol.terms { margin: 0; padding-left: 17px; font-size: 9.05px; line-height: 1.36; }
    ol.terms li { margin-bottom: 3.6px; text-align: justify; }
    .closing { font-size: 9.5px; line-height: 1.38; margin: 7px 0 0 0; }
    .accept-box { margin-top: 8px; padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; font-family: system-ui, sans-serif; font-size: 8.9px; line-height: 1.38; }
    .accept-title { font-weight: 800; font-size: 8.6px; text-transform: uppercase; letter-spacing: 0.7px; color: #0f2557; margin-bottom: 3px; }
    .signatures { margin-top: auto; padding-top: 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 28px; font-family: system-ui, sans-serif; }
    .sig-box { font-size: 9.2px; color: #334155; }
    .sig-box.right { text-align: left; }
    .sig-space { height: 28px; }
    .sig-line { border-top: 1.1px solid #0f172a; padding-top: 4px; display: inline-block; min-width: 210px; }
    .sig-name { font-weight: 800; color: #0f2557; font-size: 10.5px; }
    .sig-role { font-size: 8.8px; color: #475569; margin-top: 1px; }
    .footer-caption { font-family: system-ui, sans-serif; font-size: 7.8px; color: #64748b; text-align: center; padding-top: 5px; border-top: 1px solid #e2e8f0; margin-top: 8px; }
    @media print {
      body { padding: 0; background: #fff; }
      .toolbar { display: none !important; }
      .page { box-shadow: none; width: 210mm; height: 297mm; margin: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span><strong>Locked Official Document</strong> — Approved by Principal (${refNo})</span>
    <button class="btn" onclick="window.print()">Print / Save as A4 PDF</button>
  </div>
  <div class="page">
    <div class="top-bar"></div>
    <div class="content">
      <div class="letterhead">
        <div class="logo-box"><img src="${logoUrl}" alt="Cosmonaut International School" /></div>
        <div class="school-info">
          <h1 class="school-name">Cosmonaut International School</h1>
          <div class="school-address">Jamal – Chopta Road, Village Barasari, District Sirsa (Haryana) – 125055</div>
          <div class="school-contact">
            <span><strong>Email:</strong> cis.sirsa@gmail.com</span>
            <span><strong>Phone:</strong> 97810-98792, 98134-80249</span>
            <span><strong>Web:</strong> www.cosmonaut.co.in</span>
            <span><strong>School Code:</strong> 42276</span>
          </div>
        </div>
      </div>

      <div class="meta-row">
        <div><strong>Ref. No.:</strong> ${refNo}</div>
        <div><strong>Date:</strong> ${issueDate}</div>
      </div>

      <div class="doc-title-wrap"><div class="doc-title">Letter of Appointment</div></div>

      <div class="recipient">
        <div class="to-label">To</div>
        <div class="name">${fullName}</div>
        <div>${guardian}</div>
        <div>${address}</div>
      </div>

      <div class="subject">Subject: Appointment for the Post of ${designation} — Cosmonaut International School, Barasari (Sirsa)</div>

      <div class="highlights">
        <div class="highlight-card">
          <div class="highlight-label">Designation</div>
          <div class="highlight-val">${designation}</div>
        </div>
        <div class="highlight-card">
          <div class="highlight-label">Consolidated Pay</div>
          <div class="highlight-val">${salary} / month</div>
        </div>
        <div class="highlight-card">
          <div class="highlight-label">Reporting Date</div>
          <div class="highlight-val">On or before ${joiningDate}</div>
        </div>
      </div>

      <p class="opening">
        Dear <strong>${esc(data.candidate_name)}</strong>, with reference to your application and subsequent interview held at our school, we are pleased to offer you the position of <strong>${designation}</strong> at <strong>Cosmonaut International School, Jamal – Chopta Road, Village Barasari (Sirsa)</strong>, subject to the following terms and conditions:
      </p>

      <div class="terms-title">Terms &amp; Conditions of Employment</div>
      <ol class="terms">
        <li><strong>Remuneration:</strong> You shall receive a consolidated monthly salary of <strong>${salary}</strong>, effective from your date of joining. The salary shall be subject to applicable statutory deductions, wherever applicable.</li>
        <li><strong>Date of Joining:</strong> You are required to report for duty at the Institute on or before <strong>${joiningDate}</strong>. Failure to join within the stipulated period, without prior written approval from the Management, may result in withdrawal of this offer.</li>
        <li><strong>Probation &amp; Confirmation:</strong> You shall remain on probation for a period of <strong>${probation}</strong> from the date of joining. The probation period may be extended by the Management through written communication, subject to applicable rules. Confirmation of service shall depend upon satisfactory work performance, discipline, conduct and fulfilment of assigned responsibilities.</li>
        <li><strong>Service Rules:</strong> You shall be governed by the service rules, code of conduct, disciplinary policies and administrative instructions of the Institute, as amended from time to time, subject to applicable laws and regulations.</li>
        <li><strong>Additional Duties:</strong> In addition to your regular responsibilities, you may be assigned reasonable additional duties related to academic activities, school administration, institutional operations and other school requirements by the Management or any competent authority.</li>
        <li><strong>Notice Period &amp; Termination:</strong> This appointment may be terminated by either party by giving <strong>one (1) month&rsquo;s prior written notice</strong>.</li>
        <li><strong>Minimum Service Commitment:</strong> You are expected to complete at least <strong>one (1) full academic year</strong> of service from your date of joining. Leaving the institution before completion of this period is strongly discouraged. In case you intend to resign before completion of the stipulated period, you must submit a formal written resignation with one month&rsquo;s prior notice and complete all pending responsibilities, documentation and handover procedures to the satisfaction of the Head of the Department/Principal. In the event of a breach of contractual obligations causing demonstrable direct loss to the Institute, the Management reserves the right to pursue appropriate remedies in accordance with applicable law.</li>
        <li><strong>Attendance &amp; Absence:</strong> You shall maintain regular attendance and punctuality as per the prescribed school working schedule. You are expected to complete <strong>${minDays} working days in every four-week period</strong>, subject to the prescribed weekly rest day and applicable working-hour regulations. Absence without prior intimation or approval for <strong>ten (10) consecutive school working days</strong> may be treated as abandonment of service, subject to written communication and an opportunity to explain the absence, in accordance with applicable service rules.</li>
        <li><strong>Leave Policy:</strong> You shall be entitled to leave in accordance with the Institute&rsquo;s applicable service rules and prevailing statutory provisions (standard entitlement: <strong>${leaves} leaves per academic year</strong>). All leave applications must be submitted in advance and approved by the Principal or the competent authority, except in unavoidable circumstances, which must be reported promptly.</li>
        <li><strong>Statutory Deductions:</strong> All applicable statutory deductions, including income tax wherever legally applicable, shall be made in accordance with prevailing income tax laws and other applicable statutory provisions.</li>
        <li><strong>Document Verification:</strong> At the time of joining, you must produce your original educational certificates, testimonials, identity documents and other credentials mentioned in your CV for verification. The originals shall be returned after verification. You must also submit <strong>three (3) sets of self-attested photocopies</strong> along with your latest passport-size photographs.</li>
        <li><strong>Jurisdiction:</strong> Any dispute arising out of or relating to this appointment shall be subject to the jurisdiction of the competent courts at <strong>Sirsa, Haryana</strong>, subject to applicable laws governing jurisdiction.</li>
      </ol>

      <p class="closing">
        We welcome you to the <strong>Cosmonaut International School</strong> family and look forward to a disciplined, professional and fruitful association. Please sign and return the duplicate copy of this letter as a token of your acceptance of the above terms and conditions.
      </p>

      <div class="accept-box">
        <div class="accept-title">Acceptance by the Employee</div>
        I, <strong>${esc(data.candidate_name)}</strong>, have carefully read and understood all the above terms and conditions and hereby accept the appointment and agree to abide by the rules, regulations and policies of Cosmonaut International School.
      </div>

      <div class="signatures">
        <div class="sig-box">
          <div style="font-size:8.6px;font-weight:700;text-transform:uppercase;color:#0f2557;">For Cosmonaut International School</div>
          <div class="sig-space"></div>
          <div class="sig-line">
            <div class="sig-name">${principalName}</div>
            <div class="sig-role">Principal &bull; Cosmonaut International School</div>
            <div class="sig-role">Date: __________________</div>
          </div>
        </div>
        <div class="sig-box right">
          <div style="font-size:8.6px;font-weight:700;text-transform:uppercase;color:#0f2557;">Employee&rsquo;s Signature</div>
          <div class="sig-space"></div>
          <div class="sig-line">
            <div class="sig-name">${esc(data.candidate_name)}</div>
            <div class="sig-role">Name: ______________________</div>
            <div class="sig-role">Date: ______________________</div>
          </div>
        </div>
      </div>

      <div class="footer-caption">
        Cosmonaut International School &bull; Jamal – Chopta Road, Barasari, Sirsa (Haryana) &bull; School Code: 42276 &bull; Official Locked Record (${refNo})
      </div>
    </div>
    <div class="bottom-bar"></div>
  </div>
  <script>setTimeout(function() { window.print(); }, 300);</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
