import type { Student360Profile } from "@/lib/erp-api";
import type { StudentLdpSummaryResponse } from "@/lib/ldp-register-api";
import type { StudentRegisterOverviewResponse } from "@/lib/register-api";

function esc(value: unknown): string {
  return String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function kvRow(label: string, value: unknown): string {
  const v = value !== null && value !== undefined && String(value).trim() !== "" ? value : "—";
  return `<div class="kv"><span class="k">${esc(label)}</span><span class="v">${esc(v)}</span></div>`;
}

/**
 * Generate a complete, beautifully formatted, multi-section A4 Student Report Book PDF
 * containing EVERY single detail: personal/family/custom fields, siblings, attendance &
 * daily check log (HW/Book/Uniform & Hygiene), academics, complete behaviour observation
 * history, register progress notes, Happy Calling, LDP 7-pillar observations & duties,
 * and fee summary.
 */
export interface ExhaustiveStudentDbDump {
  attendance_records: Array<Record<string, unknown>>;
  behaviour_records: Array<Record<string, unknown>>;
  complaints: Array<Record<string, unknown>>;
  marks: Array<Record<string, unknown>>;
  progress_notes: Array<Record<string, unknown>>;
  ldp_observations: Array<Record<string, unknown>>;
  ldp_duties: Array<Record<string, unknown>>;
  invoices: Array<Record<string, unknown>>;
  payments: Array<Record<string, unknown>>;
  concessions: Array<Record<string, unknown>>;
  certificates: Array<Record<string, unknown>>;
  gatepasses: Array<Record<string, unknown>>;
  library_issues: Array<Record<string, unknown>>;
  transport: Array<Record<string, unknown>>;
  achievements: Array<Record<string, unknown>>;
}

export function printCompleteStudentReportBook(opts: {
  profile: Student360Profile;
  registers?: StudentRegisterOverviewResponse | null;
  ldp?: StudentLdpSummaryResponse | null;
  dbDump?: ExhaustiveStudentDbDump | null;
}): boolean {
  if (typeof window === "undefined") return false;
  const win = window.open("", "_blank", "width=1024,height=900");
  if (!win) return false;

  const { profile, registers, ldp, dbDump } = opts;
  const st = profile.student;
  const activeEnr =
    profile.enrollments?.find((e) => e.status === "active") ?? profile.enrollments?.[0];
  const origin = window.location.origin;
  const logoUrl = `${origin}/cis-logo.jpg`;
  const generatedAt = new Date().toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const classLabel = activeEnr?.section_label || "—";

  // 1. Personal & Family
  const parentsHtml = (profile.parents ?? [])
    .map(
      (p) =>
        `<tr><td>${esc(p.relationship || "Guardian")}</td><td><strong>${esc(p.full_name)}</strong></td><td>${esc(p.phone || "—")}</td><td>${esc(p.email || "—")}</td></tr>`,
    )
    .join("");

  const customFieldsHtml = (profile.custom_fields ?? [])
    .filter((f) => String(f.value ?? "").trim() !== "")
    .map((f) => kvRow(f.label, f.value))
    .join("");

  const siblingsHtml = (profile.siblings ?? [])
    .map(
      (sb) =>
        `<tr><td>${esc(sb.admission_no)}</td><td>${esc(sb.full_name)}</td><td>${esc(sb.section_label || "—")}</td><td>${esc(sb.gender || "—")}</td><td>${esc(sb.phone || "—")}</td><td>${esc(sb.status)}</td></tr>`,
    )
    .join("");

  // 2. Attendance
  const att = profile.attendance;
  const attDetails = profile.attendance_details;
  const monthlyAttHtml = (attDetails?.monthly_trend ?? [])
    .map(
      (m) =>
        `<tr><td>${esc(m.month)}</td><td class="num">${esc(m.present_days)}</td><td class="num">${esc(m.total_days)}</td><td class="num"><strong>${esc(m.percentage)}%</strong></td></tr>`,
    )
    .join("");

  const dailyAttHtml = (attDetails?.recent_logs ?? [])
    .map((r) => {
      const checks: string[] = [];
      if (r.homework_completed === false) checks.push("HW Incomplete");
      if (r.book_completed === false) checks.push("Book/NB Incomplete");
      if (r.uniform_proper === false)
        checks.push(`Uniform/Hygiene: ${r.uniform_remark || "Improper"}`);
      return `<tr>
        <td class="nowrap">${esc(r.date)}</td>
        <td>${esc(String(r.status || "").replace("_", " ").toUpperCase())}</td>
        <td>${esc(checks.length ? checks.join(" • ") : "All OK")}</td>
        <td>${esc(r.remarks || "—")}</td>
      </tr>`;
    })
    .join("");

  // 3. Academics / Exams
  const perf = profile.performance;
  const subjAvgHtml = (perf?.subject_averages ?? [])
    .map(
      (s) =>
        `<tr><td><strong>${esc(s.subject)}</strong></td><td class="num">${esc(s.assessments_count)}</td><td class="num">${esc(s.average_pct)}%</td><td class="num">${esc(s.highest_pct)}%</td><td class="num">${esc(s.lowest_pct)}%</td></tr>`,
    )
    .join("");

  const assessHtml = (perf?.assessments ?? [])
    .map(
      (a) =>
        `<tr>
          <td class="nowrap">${esc(a.date)}</td>
          <td>${esc(a.assessment)}</td>
          <td>${esc(a.subject)}</td>
          <td class="num">${esc(a.marks_obtained ?? "—")} / ${esc(a.max_marks)}</td>
          <td class="num">${a.percentage !== null ? `${a.percentage}%` : "—"}</td>
          <td>${esc(a.remarks || "—")}</td>
        </tr>`,
    )
    .join("");

  // 4. Complete Behaviour Observation History (EVERY SINGLE DETAIL)
  const beh = profile.behaviour;
  const behRowsHtml = (beh?.records ?? [])
    .map((rec) => {
      const deltaStr = rec.score_delta > 0 ? `+${rec.score_delta}` : String(rec.score_delta);
      const toneCls = rec.score_delta > 0 ? "pos" : rec.score_delta < 0 ? "neg" : "neu";
      return `<tr>
        <td class="nowrap">${esc(rec.observed_date)}</td>
        <td><span class="pill ${toneCls}">${esc(rec.evaluation_label || rec.evaluation_type)}</span></td>
        <td>${esc(rec.category_label || rec.category)}</td>
        <td class="num"><strong class="${toneCls}">${esc(deltaStr)}</strong></td>
        <td class="num">${esc(rec.score_after)}</td>
        <td><strong>${esc(rec.title || "Observation")}</strong></td>
        <td>${esc(rec.remarks || "—")}</td>
        <td>${esc(rec.recorded_by_name || "—")}</td>
      </tr>`;
    })
    .join("");

  const behCatHtml = (beh?.category_summary ?? [])
    .map(
      (c) =>
        `<tr><td>${esc(c.label)}</td><td class="num">${esc(c.count)}</td><td class="num">${esc(c.average_rating)} / 5</td></tr>`,
    )
    .join("");

  // 5. Register Notes & Happy Calling
  const progressNotesHtml = (registers?.progress_notes ?? [])
    .map(
      (n) =>
        `<tr>
          <td class="nowrap">${esc(n.entry_date)}</td>
          <td>${esc(String(n.tone || "").toUpperCase())}</td>
          <td>${esc((n.highlights ?? []).join(", ") || "—")}</td>
          <td>${esc(n.remarks || "—")}</td>
          <td>${esc(n.recorded_by_name || "—")}</td>
        </tr>`,
    )
    .join("");

  const happyCalls = registers?.sheets_by_page?.happy_calling ?? [];
  const happyCallsHtml = happyCalls
    .map((sh) => {
      const ent = (sh.student_entry ?? {}) as Record<string, unknown>;
      return `<tr>
        <td class="nowrap">${esc(sh.sheet_date || sh.month_label || "—")}</td>
        <td>${esc(sh.title)}</td>
        <td>${esc(ent.status || ent.call_status || ent.called_to || "—")}</td>
        <td>${esc(ent.remarks || ent.remark || ent.feedback || JSON.stringify(ent))}</td>
      </tr>`;
    })
    .join("");

  // 6. LDP Duties & 15-Mark Stage Observations
  const ldpObsHtml = (ldp?.observations ?? [])
    .map((o) => {
      const pillars = [
        `Entry:${o.entry_on_stage || "—"}`,
        `Intro:${o.intro || "—"}`,
        `Topic:${o.topical_statement || "—"}`,
        `Body:${o.body_of_talk || "—"}`,
        `Presence:${o.stage_presence || "—"}`,
        `Eloquence:${o.eloquence || "—"}`,
        `Delivery:${o.delivery || "—"}`,
      ].join(" • ");
      const tags: string[] = [];
      if (o.is_star_performer) tags.push("★ Star Performer");
      if (o.is_improving_student) tags.push("Improving");
      return `<tr>
          <td class="nowrap">${esc(o.date || "—")}</td>
          <td>${esc(o.subject || "—")}</td>
          <td>${esc(o.task || "—")}</td>
          <td>${esc(pillars)}</td>
          <td class="num"><strong>${esc(o.total_marks)} / ${esc(o.max_marks)}</strong></td>
          <td>${esc(tags.join(", ") || "—")}</td>
        </tr>`;
    })
    .join("");

  const ldpDutiesHtml = (ldp?.duties ?? [])
    .map(
      (d) =>
        `<tr>
          <td class="nowrap">${esc(d.date || d.month || "—")}</td>
          <td>${esc(d.subject || "—")}</td>
          <td>${esc(d.duty || "—")}</td>
        </tr>`,
    )
    .join("");

  // 7. Fee Summary & Invoices
  const fin = profile.finance_summary;
  const invRowsHtml = (profile.invoices ?? [])
    .map(
      (inv) =>
        `<tr>
          <td>${esc(inv.invoice_number)}</td>
          <td class="nowrap">${esc(inv.due_date)}</td>
          <td class="num">₹${esc(inv.net_amount)}</td>
          <td class="num">₹${esc(inv.paid_amount)}</td>
          <td class="num"><strong>₹${esc(inv.balance)}</strong></td>
          <td>${esc(String(inv.status || "").toUpperCase())}</td>
        </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Complete Student Report Book — ${esc(st.full_name)} (${esc(st.admission_no)})</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 14px;
      background: #e2e8f0;
      font-family: system-ui, -apple-system, "Segoe UI", Arial, sans-serif;
      color: #0f172a;
      font-size: 10px;
      line-height: 1.4;
    }
    .toolbar {
      max-width: 192mm;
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
    .book {
      max-width: 192mm;
      margin: 0 auto;
      background: #fff;
      padding: 10mm 11mm;
      box-shadow: 0 8px 28px rgba(15, 23, 42, 0.14);
    }
    .top-bar {
      height: 6px;
      background: linear-gradient(90deg, #0f2557 0%, #1d4ed8 60%, #0f2557 100%);
      margin: -10mm -11mm 10px -11mm;
    }
    .letterhead {
      display: flex;
      align-items: center;
      gap: 12px;
      border-bottom: 2px solid #0f2557;
      padding-bottom: 8px;
      margin-bottom: 10px;
    }
    .logo { width: 92px; height: 56px; object-fit: contain; flex-shrink: 0; }
    .lh-text { flex: 1; text-align: center; }
    .school { font-size: 18px; font-weight: 800; color: #0f2557; text-transform: uppercase; }
    .addr { font-size: 9px; color: #475569; margin-top: 2px; }
    .hero {
      background: #eff6ff;
      border: 1.5px solid #bfdbfe;
      border-radius: 8px;
      padding: 10px 12px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
    }
    .hero-name { font-size: 16px; font-weight: 800; color: #0f2557; }
    .hero-sub { font-size: 10px; color: #334155; margin-top: 2px; }
    .hero-meta { text-align: right; font-size: 9px; color: #475569; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 7px;
      margin-bottom: 12px;
    }
    .kpi {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 7px 9px;
      background: #f8fafc;
    }
    .kpi-label { font-size: 8px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .kpi-val { font-size: 13px; font-weight: 800; color: #0f2557; margin-top: 2px; }
    h2 {
      font-size: 10.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #fff;
      background: #0f2557;
      padding: 4px 8px;
      border-radius: 4px;
      margin: 12px 0 6px 0;
      page-break-after: avoid;
    }
    h3 {
      font-size: 9.5px;
      font-weight: 700;
      color: #0f2557;
      margin: 8px 0 4px 0;
      page-break-after: avoid;
    }
    .kv-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 2px 14px;
      margin-bottom: 6px;
    }
    .kv {
      display: flex;
      justify-content: space-between;
      border-bottom: 1px solid #e2e8f0;
      padding: 3px 0;
      gap: 8px;
    }
    .kv .k { color: #64748b; font-size: 9px; }
    .kv .v { font-weight: 600; color: #0f172a; font-size: 9px; text-align: right; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 8px;
      font-size: 8.2px;
    }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th {
      background: #f1f5f9;
      color: #0f2557;
      font-weight: 700;
      padding: 4px 5px;
      border: 1px solid #cbd5e1;
      text-align: left;
    }
    td {
      padding: 4px 5px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
      word-break: break-word;
    }
    tbody tr:nth-child(even) { background: #f8fafc; }
    th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
    td.nowrap { white-space: nowrap; }
    .empty { font-size: 9px; color: #64748b; font-style: italic; margin: 3px 0 6px 0; }
    .pill {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 99px;
      font-size: 7.5px;
      font-weight: 700;
    }
    .pos { color: #065f46; background: #d1fae5; }
    .neg { color: #991b1b; background: #fee2e2; }
    .neu { color: #334155; background: #e2e8f0; }
    strong.pos, strong.neg, strong.neu { background: transparent; padding: 0; }
    .signatures {
      display: flex;
      justify-content: space-between;
      margin-top: 24px;
      padding-top: 10px;
      font-size: 9.5px;
      font-weight: 700;
      color: #334155;
      page-break-inside: avoid;
    }
    .sig { border-top: 1px solid #0f172a; padding-top: 4px; min-width: 140px; text-align: center; }
    .footer {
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
      .book { box-shadow: none; max-width: 100%; padding: 0; }
      .top-bar { margin: 0 0 8px 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span><strong>Complete Student Report Book</strong> — ${esc(st.full_name)} (${esc(st.admission_no)})</span>
    <button class="btn" onclick="window.print()">Download PDF / Print</button>
  </div>
  <div class="book">
    <div class="top-bar"></div>
    <div class="letterhead">
      <img class="logo" src="${logoUrl}" alt="CIS" />
      <div class="lh-text">
        <div class="school">Cosmonaut International School</div>
        <div class="addr">Jamal – Chopta Road, Village Barasari, Sirsa (Haryana) – 125055 &bull; School Code: 42276</div>
        <div class="addr">Email: cis.sirsa@gmail.com &bull; Phone: 97810-98792, 98134-80249 &bull; www.cosmonaut.co.in</div>
      </div>
    </div>

    <div class="hero">
      <div>
        <div class="hero-name">${esc(st.full_name)}</div>
        <div class="hero-sub">Admission No.: <strong>${esc(st.admission_no)}</strong> &bull; Class: <strong>${esc(classLabel)}</strong> &bull; Roll No.: <strong>${esc(activeEnr?.roll_number ?? "—")}</strong></div>
      </div>
      <div class="hero-meta">
        <div><strong>STUDENT COMPLETE REPORT BOOK</strong></div>
        <div>Session: ${esc(activeEnr?.session || "Current")}</div>
        <div>Generated: ${esc(generatedAt)}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">Attendance</div>
        <div class="kpi-val">${att?.attendance_pct !== null && att?.attendance_pct !== undefined ? `${att.attendance_pct}%` : "—"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Academic Avg</div>
        <div class="kpi-val">${perf?.overall_percentage !== null && perf?.overall_percentage !== undefined ? `${perf.overall_percentage}%` : "—"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Behaviour Score</div>
        <div class="kpi-val">${beh ? `${beh.current_score} (${beh.net_delta >= 0 ? `+${beh.net_delta}` : beh.net_delta} pts)` : "75 (0 pts)"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Observations Logged</div>
        <div class="kpi-val">${beh?.total_records ?? 0}</div>
      </div>
    </div>

    <!-- 1. Personal & Family -->
    <h2>1. Personal, Family &amp; Enrollment Details</h2>
    <div class="kv-grid">
      ${kvRow("Full Name", st.full_name)}
      ${kvRow("Admission No.", st.admission_no)}
      ${kvRow("Class & Section", classLabel)}
      ${kvRow("Roll Number", activeEnr?.roll_number)}
      ${kvRow("Father's Name", st.father_name)}
      ${kvRow("Mother's Name", st.mother_name)}
      ${kvRow("Date of Birth", st.date_of_birth)}
      ${kvRow("Gender", st.gender)}
      ${kvRow("Category", st.category)}
      ${kvRow("Financial Status", st.financial_status)}
      ${kvRow("Phone", st.phone)}
      ${kvRow("Emergency Phone", st.guardian_emergency_phone)}
      ${kvRow("Admission Date", st.admission_date)}
      ${kvRow("Status", st.status)}
      ${kvRow("Address", st.address)}
      ${kvRow("City / State", [st.city, st.state].filter(Boolean).join(", "))}
      ${customFieldsHtml}
    </div>
    ${
      parentsHtml
        ? `<h3>Linked Parents / Guardians</h3><table><thead><tr><th>Relationship</th><th>Name</th><th>Phone</th><th>Email</th></tr></thead><tbody>${parentsHtml}</tbody></table>`
        : ""
    }
    ${
      siblingsHtml
        ? `<h3>Siblings</h3><table><thead><tr><th>Adm. No.</th><th>Name</th><th>Class</th><th>Gender</th><th>Phone</th><th>Status</th></tr></thead><tbody>${siblingsHtml}</tbody></table>`
        : ""
    }

    <!-- 2. Attendance & Daily Check History -->
    <h2>2. Attendance Summary &amp; Daily Discipline Log</h2>
    <div class="kv-grid">
      ${kvRow("Total Working Days Recorded", attDetails?.total_records ?? att?.total_records ?? 0)}
      ${kvRow("Present Days", attDetails?.present_count ?? att?.present_count ?? 0)}
      ${kvRow("Absent Days", attDetails?.absent_count ?? 0)}
      ${kvRow("Late / Half / Excused", `${attDetails?.late_count ?? 0} / ${attDetails?.half_day_count ?? 0} / ${attDetails?.excused_count ?? 0}`)}
      ${kvRow("Homework Completion %", attDetails?.homework_pct !== null && attDetails?.homework_pct !== undefined ? `${attDetails.homework_pct}%` : "—")}
      ${kvRow("Book / Notebook %", attDetails?.book_pct !== null && attDetails?.book_pct !== undefined ? `${attDetails.book_pct}%` : "—")}
      ${kvRow("Uniform & Hygiene %", attDetails?.uniform_pct !== null && attDetails?.uniform_pct !== undefined ? `${attDetails.uniform_pct}%` : "—")}
    </div>
    ${
      monthlyAttHtml
        ? `<h3>Monthly Attendance Breakdown</h3><table><thead><tr><th>Month</th><th class="num">Present</th><th class="num">Total Days</th><th class="num">%</th></tr></thead><tbody>${monthlyAttHtml}</tbody></table>`
        : ""
    }
    ${
      dailyAttHtml
        ? `<h3>Complete Daily Attendance &amp; Check Log (${attDetails?.recent_logs.length ?? 0} records)</h3><table><thead><tr><th>Date</th><th>Status</th><th>HW / Book / Uniform &amp; Hygiene</th><th>Remarks</th></tr></thead><tbody>${dailyAttHtml}</tbody></table>`
        : `<p class="empty">No daily attendance records marked yet.</p>`
    }

    <!-- 3. Academic Performance -->
    <h2>3. Academic Performance &amp; Examination History</h2>
    ${
      subjAvgHtml
        ? `<h3>Subject-Wise Averages</h3><table><thead><tr><th>Subject</th><th class="num">Exams</th><th class="num">Avg %</th><th class="num">Highest</th><th class="num">Lowest</th></tr></thead><tbody>${subjAvgHtml}</tbody></table>`
        : ""
    }
    ${
      assessHtml
        ? `<h3>All Exam &amp; Test Marks (${perf?.assessments.length ?? 0} entries)</h3><table><thead><tr><th>Date</th><th>Assessment</th><th>Subject</th><th class="num">Marks</th><th class="num">%</th><th>Remarks</th></tr></thead><tbody>${assessHtml}</tbody></table>`
        : `<p class="empty">No exam or test marks recorded yet.</p>`
    }

    <!-- 4. Complete Behaviour Observation History -->
    <h2>4. Complete Behaviour &amp; Conduct Observation History (${beh?.records.length ?? 0} records)</h2>
    <div class="kv-grid">
      ${kvRow("Baseline Score", beh?.baseline_score ?? 75)}
      ${kvRow("Current Score", beh?.current_score ?? 75)}
      ${kvRow("Net Points", beh ? (beh.net_delta >= 0 ? `+${beh.net_delta}` : beh.net_delta) : 0)}
      ${kvRow("Trend", beh?.trend_direction ?? "steady")}
      ${kvRow("Positive Observations", beh?.positive_count ?? 0)}
      ${kvRow("Concern / Negative Observations", beh?.concern_count ?? 0)}
    </div>
    ${
      behCatHtml
        ? `<h3>Category Summary</h3><table><thead><tr><th>Category</th><th class="num">Count</th><th class="num">Avg Rating</th></tr></thead><tbody>${behCatHtml}</tbody></table>`
        : ""
    }
    ${
      behRowsHtml
        ? `<h3>Every Single Behaviour Observation</h3><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th class="num">Pts</th><th class="num">Score After</th><th>Title</th><th>Full Remark / Detail</th><th>Recorded By</th></tr></thead><tbody>${behRowsHtml}</tbody></table>`
        : `<p class="empty">No behaviour observations recorded yet.</p>`
    }

    <!-- 5. Register Notes & Happy Calling -->
    <h2>5. Individual Progress Notes &amp; Happy Calling History</h2>
    ${
      progressNotesHtml
        ? `<h3>Individual Progress Notes (${registers?.progress_notes?.length ?? 0})</h3><table><thead><tr><th>Date</th><th>Tone</th><th>Highlights</th><th>Detailed Remarks</th><th>Recorded By</th></tr></thead><tbody>${progressNotesHtml}</tbody></table>`
        : `<p class="empty">No individual progress notes saved in register yet.</p>`
    }
    ${
      happyCallsHtml
        ? `<h3>Happy Calling Log (${happyCalls.length})</h3><table><thead><tr><th>Date / Month</th><th>Sheet</th><th>Status</th><th>Call Details / Remarks</th></tr></thead><tbody>${happyCallsHtml}</tbody></table>`
        : `<p class="empty">No Happy Calling entries recorded yet.</p>`
    }

    <!-- 6. LDP Duty & 15-Mark Stage Observations -->
    <h2>6. LDP Duty Roster &amp; Stage Observations (Out of 15)</h2>
    ${
      ldpObsHtml
        ? `<h3>Stage Observation Sheets (${ldp?.observations?.length ?? 0})</h3><table><thead><tr><th>Date</th><th>Subject</th><th>LDP Task</th><th>7-Pillar Breakdown</th><th class="num">Total</th><th>Recognition</th></tr></thead><tbody>${ldpObsHtml}</tbody></table>`
        : `<p class="empty">No LDP stage observations recorded yet.</p>`
    }
    ${
      ldpDutiesHtml
        ? `<h3>Allotted LDP Duties (${ldp?.duties?.length ?? 0})</h3><table><thead><tr><th>Date / Month</th><th>Subject</th><th>Duty</th></tr></thead><tbody>${ldpDutiesHtml}</tbody></table>`
        : ""
    }

    <!-- 7. Fee Summary -->
    ${
      invRowsHtml || fin
        ? `<h2>7. Fee &amp; Account Summary</h2>
           ${fin ? `<div class="kv-grid">${kvRow("Total Billed", `₹${fin.total_billed}`)}${kvRow("Total Paid", `₹${fin.total_paid}`)}${kvRow("Pending Balance", `₹${fin.total_outstanding}`)}</div>` : ""}
           ${invRowsHtml ? `<table><thead><tr><th>Invoice #</th><th>Due Date</th><th class="num">Net</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th></tr></thead><tbody>${invRowsHtml}</tbody></table>` : ""}`
        : ""
    }

    <!-- 8. Exhaustive Full-Database Records (Zero Truncation) -->
    ${
      dbDump
        ? (() => {
            const parts: string[] = [];
            if (dbDump.attendance_records.length > 0) {
              const rows = dbDump.attendance_records
                .map((r) => {
                  const chk: string[] = [];
                  if (r.homework_completed === false) chk.push("HW Incomplete");
                  if (r.book_completed === false) chk.push("Book/NB Incomplete");
                  if (r.uniform_proper === false)
                    chk.push(`Uniform/Hygiene: ${esc(r.uniform_remark || "Improper")}`);
                  return `<tr><td class="nowrap">${esc(r.attendance_date)}</td><td>${esc(String(r.status || "").toUpperCase())}</td><td>${chk.length ? chk.join(" • ") : "All OK"}</td><td>${esc(r.remarks || "—")}</td></tr>`;
                })
                .join("");
              parts.push(`<h2>8. Complete Database Attendance Log (${dbDump.attendance_records.length} days)</h2><table><thead><tr><th>Date</th><th>Status</th><th>HW / Book / Uniform &amp; Hygiene</th><th>Remarks</th></tr></thead><tbody>${rows}</tbody></table>`);
            }
            if (dbDump.behaviour_records.length > 0) {
              const rows = dbDump.behaviour_records
                .map(
                  (b) =>
                    `<tr><td class="nowrap">${esc(b.observed_date)}</td><td>${esc(b.evaluation_type)}</td><td>${esc(b.category)}</td><td class="num"><strong>${esc(b.score_delta)}</strong></td><td><strong>${esc(b.title)}</strong></td><td>${esc(b.remarks || "—")}</td><td>${esc(b.recorded_by_name || "—")}</td></tr>`,
                )
                .join("");
              parts.push(`<h2>9. Complete Behaviour Records (All ${dbDump.behaviour_records.length} entries)</h2><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th class="num">Pts</th><th>Title</th><th>Full Remark</th><th>Recorded By</th></tr></thead><tbody>${rows}</tbody></table>`);
            }
            if (dbDump.ldp_observations.length > 0 || dbDump.ldp_duties.length > 0) {
              const obsRows = dbDump.ldp_observations
                .map((o) => {
                  const stText = o.is_absent
                    ? `ABSENT (Replaced by ${o.replacement_name || "—"})`
                    : o.role === "Replacement"
                      ? "Covered as Replacement"
                      : "Present";
                  const p = `E:${o.entry_on_stage || "-"} I:${o.intro || "-"} T:${o.topical_statement || "-"} B:${o.body_of_talk || "-"} S:${o.stage_presence || "-"} El:${o.eloquence || "-"} D:${o.delivery || "-"}`;
                  return `<tr><td class="nowrap">${esc(o.date)}</td><td>${esc(o.subject)}</td><td>${esc(o.task)}</td><td><strong>${esc(stText)}</strong></td><td>${esc(p)}</td><td>${esc(o.remark || "—")}</td></tr>`;
                })
                .join("");
              const dutyRows = dbDump.ldp_duties
                .map(
                  (d) =>
                    `<tr><td class="nowrap">${esc(d.date || d.month)}</td><td>${esc(d.subject)}</td><td>${esc(d.duty)}</td><td>${esc(d.teacher || "—")}</td></tr>`,
                )
                .join("");
              parts.push(
                `<h2>10. Complete LDP Duties &amp; Absent/Replacement Log</h2>` +
                  (obsRows
                    ? `<h3>Every LDP Stage Observation (${dbDump.ldp_observations.length})</h3><table><thead><tr><th>Date</th><th>Subject</th><th>Task</th><th>Status / Absent Info</th><th>7-Pillar Scores</th><th>Remark</th></tr></thead><tbody>${obsRows}</tbody></table>`
                    : "") +
                  (dutyRows
                    ? `<h3>Every Allotted LDP Duty (${dbDump.ldp_duties.length})</h3><table><thead><tr><th>Date / Month</th><th>Subject</th><th>Duty</th><th>Teacher On Duty</th></tr></thead><tbody>${dutyRows}</tbody></table>`
                    : ""),
              );
            }
            if (dbDump.complaints.length > 0) {
              const rows = dbDump.complaints
                .map(
                  (c) =>
                    `<tr><td class="nowrap">${esc(c.complaint_date)}</td><td>${esc(c.category)}</td><td>${esc(String(c.status || "").toUpperCase())}</td><td><strong>${esc(c.title)}</strong></td><td>${esc(c.description || "—")}</td><td>${esc(c.resolution_notes || "—")}</td><td>${esc(c.assigned_to_name || "—")}</td></tr>`,
                )
                .join("");
              parts.push(`<h2>11. Complaints History (${dbDump.complaints.length})</h2><table><thead><tr><th>Date</th><th>Category</th><th>Status</th><th>Title</th><th>Description</th><th>Resolution</th><th>Assigned To</th></tr></thead><tbody>${rows}</tbody></table>`);
            }
            if (dbDump.payments.length > 0 || dbDump.concessions.length > 0) {
              const pRows = dbDump.payments
                .map(
                  (p) =>
                    `<tr><td>${esc(p.receipt_number)}</td><td class="nowrap">${esc(p.payment_date)}</td><td class="num">₹${esc(p.amount)}</td><td>${esc(p.payment_method)}</td><td>${esc(p.remarks || "—")}</td></tr>`,
                )
                .join("");
              const cRows = dbDump.concessions
                .map(
                  (c) =>
                    `<tr><td>${esc(c.concession_type)}</td><td class="num">${c.amount ? `₹${esc(c.amount)}` : `${esc(c.percentage)}%`}</td><td>${esc(c.reason || "—")}</td></tr>`,
                )
                .join("");
              parts.push(
                `<h2>12. Complete Fee Receipts &amp; Concessions</h2>` +
                  (pRows
                    ? `<h3>Payment Receipts (${dbDump.payments.length})</h3><table><thead><tr><th>Receipt #</th><th>Date</th><th class="num">Amount</th><th>Mode</th><th>Remarks</th></tr></thead><tbody>${pRows}</tbody></table>`
                    : "") +
                  (cRows
                    ? `<h3>Concessions (${dbDump.concessions.length})</h3><table><thead><tr><th>Type</th><th class="num">Value</th><th>Reason</th></tr></thead><tbody>${cRows}</tbody></table>`
                    : ""),
              );
            }
            if (
              dbDump.certificates.length > 0 ||
              dbDump.gatepasses.length > 0 ||
              dbDump.library_issues.length > 0 ||
              dbDump.transport.length > 0 ||
              dbDump.achievements.length > 0
            ) {
              parts.push(`<h2>13. Certificates, Gatepasses, Library, Transport &amp; Achievements</h2>`);
              if (dbDump.achievements.length > 0) {
                parts.push(`<h3>Achievements (${dbDump.achievements.length})</h3><table><thead><tr><th>Date</th><th>Title</th><th>Category</th><th>Description</th></tr></thead><tbody>${dbDump.achievements.map((a) => `<tr><td class="nowrap">${esc(a.achievement_date)}</td><td><strong>${esc(a.title)}</strong></td><td>${esc(a.category)}</td><td>${esc(a.description || "—")}</td></tr>`).join("")}</tbody></table>`);
              }
              if (dbDump.certificates.length > 0) {
                parts.push(`<h3>Certificates (${dbDump.certificates.length})</h3><table><thead><tr><th>Type</th><th>Number</th><th>Issued Date</th><th>Remarks</th></tr></thead><tbody>${dbDump.certificates.map((c) => `<tr><td>${esc(c.certificate_type)}</td><td>${esc(c.certificate_number)}</td><td class="nowrap">${esc(c.issued_date)}</td><td>${esc(c.remarks || "—")}</td></tr>`).join("")}</tbody></table>`);
              }
              if (dbDump.gatepasses.length > 0) {
                parts.push(`<h3>Gatepasses (${dbDump.gatepasses.length})</h3><table><thead><tr><th>Issued</th><th>Reason</th><th>Pickup Person</th><th>Phone</th><th>Status</th></tr></thead><tbody>${dbDump.gatepasses.map((g) => `<tr><td class="nowrap">${esc(String(g.issued_at || "").slice(0, 10))}</td><td>${esc(g.reason)}</td><td>${esc(g.pickup_person)}</td><td>${esc(g.pickup_phone)}</td><td>${esc(g.status)}</td></tr>`).join("")}</tbody></table>`);
              }
              if (dbDump.library_issues.length > 0) {
                parts.push(`<h3>Library Issues (${dbDump.library_issues.length})</h3><table><thead><tr><th>Book</th><th>Issued</th><th>Due</th><th>Returned</th><th>Status</th></tr></thead><tbody>${dbDump.library_issues.map((l) => `<tr><td>${esc(l.book_title)}</td><td class="nowrap">${esc(l.issued_date)}</td><td class="nowrap">${esc(l.due_date)}</td><td class="nowrap">${esc(l.returned_date || "—")}</td><td>${esc(l.status)}</td></tr>`).join("")}</tbody></table>`);
              }
              if (dbDump.transport.length > 0) {
                parts.push(`<h3>Transport Allocation</h3><table><thead><tr><th>Route</th><th>Stop</th><th>Pickup Time</th><th>Status</th></tr></thead><tbody>${dbDump.transport.map((t) => `<tr><td>${esc(t.route_name)}</td><td>${esc(t.stop_name)}</td><td>${esc(t.pickup_time || "—")}</td><td>${esc(t.status)}</td></tr>`).join("")}</tbody></table>`);
              }
            }
            return parts.join("\n");
          })()
        : ""
    }

    <div class="signatures">
      <div class="sig">Class Incharge Signature</div>
      <div class="sig">Parent / Guardian Signature</div>
      <div class="sig">Principal Signature</div>
    </div>
    <div class="footer">
      Cosmonaut International School &bull; Complete Student Report Book &bull; Generated from ScholaOS ERP on ${esc(generatedAt)}
    </div>
  </div>
  <script>setTimeout(function() { window.print(); }, 300);</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
