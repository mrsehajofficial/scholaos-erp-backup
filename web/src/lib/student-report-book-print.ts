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

function hasVal(v: unknown): boolean {
  return v !== null && v !== undefined && String(v).trim() !== "";
}

function fmtDate(value: unknown): string {
  if (!hasVal(value)) return "—";
  const raw = String(value).trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const dt = new Date(`${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}T00:00:00`);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
  }
  return raw;
}

function fmtDateTime(value: unknown): string {
  if (!hasVal(value)) return "—";
  const dt = new Date(String(value));
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dateSortKey(value: unknown): string {
  if (!hasVal(value)) return "0000-00-00";
  const raw = String(value).trim();
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return raw;
}

function kvRow(label: string, value: unknown): string {
  const v = hasVal(value) ? value : "—";
  return `<div class="kv"><span class="k">${esc(label)}</span><span class="v">${esc(v)}</span></div>`;
}

export interface ExhaustiveStudentDbDump {
  attendance_records: Array<Record<string, unknown>>;
  behaviour_records: Array<Record<string, unknown>>;
  complaints: Array<Record<string, unknown>>;
  complaint_events?: Array<Record<string, unknown>>;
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

interface TimelineEntry {
  sortDate: string;
  dateLabel: string;
  badge: string;
  tone: "pos" | "neg" | "warn" | "info" | "neu";
  summary: string;
  details: string;
  actor: string;
}

/**
 * Generate a complete, multi-page A4 Student Report Book PDF where EVERY SINGLE
 * detail (every absence, mistake, HW/book/uniform lapse, behaviour observation,
 * complaint, LDP absent duty & replacement, mark, note, gatepass, payment,
 * concession, certificate, library issue, achievement) is clearly dated and
 * presented in both a Chronological Master Timeline and dedicated sections.
 */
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

  // Unified data sources (prefer full untruncated dbDump when loaded)
  const attRows: Array<Record<string, unknown>> =
    dbDump?.attendance_records && dbDump.attendance_records.length > 0
      ? dbDump.attendance_records
      : (profile.attendance_details?.recent_logs ?? []).map((r) => ({
          attendance_date: r.date,
          status: r.status,
          homework_completed: r.homework_completed,
          book_completed: r.book_completed,
          uniform_proper: r.uniform_proper,
          uniform_remark: r.uniform_remark,
          remarks: r.remarks,
        }));

  const behRows: Array<Record<string, unknown>> =
    dbDump?.behaviour_records && dbDump.behaviour_records.length > 0
      ? dbDump.behaviour_records
      : (profile.behaviour?.records ?? []).map((b) => ({
          observed_date: b.observed_date,
          evaluation_type: b.evaluation_label || b.evaluation_type,
          category: b.category_label || b.category,
          rating: b.rating,
          score_delta: b.score_delta,
          title: b.title,
          remarks: b.remarks,
          recorded_by_name: b.recorded_by_name,
        }));

  const markRows: Array<Record<string, unknown>> =
    dbDump?.marks && dbDump.marks.length > 0
      ? dbDump.marks
      : (profile.performance?.assessments ?? []).map((a) => ({
          assessment_date: a.date,
          assessment_name: a.assessment,
          subject_name: a.subject,
          marks_obtained: a.marks_obtained,
          max_marks: a.max_marks,
          status: a.percentage !== null ? `${a.percentage}%` : "",
          remarks: a.remarks,
        }));

  const noteRows: Array<Record<string, unknown>> =
    dbDump?.progress_notes && dbDump.progress_notes.length > 0
      ? dbDump.progress_notes
      : (registers?.progress_notes ?? []).map((n) => ({
          entry_date: n.entry_date,
          tone: n.tone,
          highlights: n.highlights,
          remarks: n.remarks,
          recorded_by_name: n.recorded_by_name,
        }));

  const ldpObsRows: Array<Record<string, unknown>> =
    dbDump?.ldp_observations && dbDump.ldp_observations.length > 0
      ? dbDump.ldp_observations
      : (ldp?.observations ?? []).map((o) => ({
          date: o.date,
          subject: o.subject,
          task: o.task,
          role: "Assigned",
          is_absent: false,
          replacement_name: "",
          entry_on_stage: o.entry_on_stage,
          intro: o.intro,
          topical_statement: o.topical_statement,
          body_of_talk: o.body_of_talk,
          stage_presence: o.stage_presence,
          eloquence: o.eloquence,
          delivery: o.delivery,
          remark: `${o.total_marks}/${o.max_marks}${o.is_star_performer ? " ★ Star" : ""}`,
        }));

  const ldpDutyRows: Array<Record<string, unknown>> =
    dbDump?.ldp_duties && dbDump.ldp_duties.length > 0
      ? dbDump.ldp_duties
      : (ldp?.duties ?? []).map((d) => ({
          month: d.month,
          date: d.date,
          subject: d.subject,
          duty: d.duty,
          teacher: "",
        }));

  const complaintRows = dbDump?.complaints ?? [];
  const complaintEvents = dbDump?.complaint_events ?? [];
  const invoiceRows: Array<Record<string, unknown>> =
    dbDump?.invoices && dbDump.invoices.length > 0
      ? dbDump.invoices
      : (profile.invoices ?? []).map((inv) => ({
          invoice_number: inv.invoice_number,
          due_date: inv.due_date,
          net_amount: inv.net_amount,
          paid_amount: inv.paid_amount,
          balance: inv.balance,
          status: inv.status,
        }));
  const paymentRows = dbDump?.payments ?? [];
  const concessionRows = dbDump?.concessions ?? [];
  const certificateRows = dbDump?.certificates ?? [];
  const gatepassRows = dbDump?.gatepasses ?? [];
  const libraryRows = dbDump?.library_issues ?? [];
  const transportRows = dbDump?.transport ?? [];
  const achievementRows = dbDump?.achievements ?? [];
  const happyCalls = registers?.sheets_by_page?.happy_calling ?? [];

  // Red-Flag Date Index (for instant glance at every key date!)
  const absentDates: string[] = [];
  const halfLateDates: string[] = [];
  const disciplineLapseDates: string[] = [];
  for (const r of attRows) {
    const dt = fmtDate(r.attendance_date);
    const status = String(r.status || "").toLowerCase();
    const subj = hasVal(r.subject_name) ? ` (${String(r.subject_name)})` : "";
    if (status === "absent") absentDates.push(`${dt}${subj}`);
    else if (status === "half_day" || status === "late") {
      halfLateDates.push(`${dt} [${status.replace("_", " ").toUpperCase()}]${subj}`);
    }
    const lapses: string[] = [];
    if (r.homework_completed === false) lapses.push("HW Incomplete");
    if (r.book_completed === false) lapses.push("Book/NB");
    if (r.uniform_proper === false)
      lapses.push(
        hasVal(r.uniform_remark) ? `Uniform: ${String(r.uniform_remark)}` : "Uniform/Hygiene",
      );
    if (lapses.length > 0) disciplineLapseDates.push(`${dt} (${lapses.join(", ")})`);
  }

  const concernDates: string[] = [];
  for (const b of behRows) {
    const delta = Number(b.score_delta ?? 0);
    const ev = String(b.evaluation_type || "").toLowerCase();
    if (delta < 0 || ev.includes("concern") || ev.includes("needs")) {
      concernDates.push(
        `${fmtDate(b.observed_date)} — ${String(b.title || b.category || "Mistake/Concern")}`,
      );
    }
  }

  const ldpAbsentDates: string[] = [];
  for (const o of ldpObsRows) {
    if (o.is_absent) {
      ldpAbsentDates.push(
        `${fmtDate(o.date)} (${String(o.task || "LDP Duty")}${hasVal(o.replacement_name) ? ` → Replaced by ${String(o.replacement_name)}` : ""})`,
      );
    }
  }

  // Build Unified Chronological Date-by-Date Master Timeline
  const timeline: TimelineEntry[] = [];

  for (const r of attRows) {
    const status = String(r.status || "").toLowerCase();
    const checks: string[] = [];
    if (r.homework_completed === false) checks.push("Homework Incomplete");
    if (r.book_completed === false) checks.push("Book/Notebook Incomplete");
    if (r.uniform_proper === false) {
      checks.push(`Uniform/Hygiene: ${hasVal(r.uniform_remark) ? String(r.uniform_remark) : "Improper"}`);
    }
    const subj = hasVal(r.subject_name) ? ` [${String(r.subject_name)}]` : "";
    const remark = hasVal(r.remarks) ? String(r.remarks) : "";
    const tone: TimelineEntry["tone"] =
      status === "absent"
        ? "neg"
        : status === "half_day" || status === "late" || checks.length > 0
          ? "warn"
          : "pos";
    const summary =
      status === "absent"
        ? `ABSENT${subj}`
        : `${status.replace("_", " ").toUpperCase()}${subj}${checks.length ? ` • ${checks.join(", ")}` : ""}`;
    timeline.push({
      sortDate: dateSortKey(r.attendance_date),
      dateLabel: fmtDate(r.attendance_date),
      badge: status === "absent" ? "ABSENT" : checks.length ? "DISCIPLINE" : "ATTENDANCE",
      tone,
      summary,
      details: [checks.length ? checks.join(" • ") : "All checks OK", remark]
        .filter(Boolean)
        .join(" | "),
      actor: String(r.marked_by_name || "—"),
    });
  }

  for (const b of behRows) {
    const delta = Number(b.score_delta ?? 0);
    const deltaStr = delta > 0 ? `+${delta}` : String(delta);
    const ev = String(b.evaluation_type || "").replaceAll("_", " ").toUpperCase();
    const tone: TimelineEntry["tone"] =
      delta > 0 ? "pos" : delta < 0 || ev.includes("CONCERN") ? "neg" : "warn";
    timeline.push({
      sortDate: dateSortKey(b.observed_date),
      dateLabel: fmtDate(b.observed_date),
      badge: "BEHAVIOUR",
      tone,
      summary: `${String(b.title || "Observation")} (${deltaStr} pts)`,
      details: `${ev} • ${String(b.category || "").replaceAll("_", " ")}${hasVal(b.rating) ? ` • Rating ${b.rating}/5` : ""}${hasVal(b.remarks) ? ` — ${String(b.remarks)}` : ""}`,
      actor: String(b.recorded_by_name || "—"),
    });
  }

  for (const c of complaintRows) {
    timeline.push({
      sortDate: dateSortKey(c.complaint_date),
      dateLabel: fmtDate(c.complaint_date),
      badge: "COMPLAINT",
      tone: String(c.status).toLowerCase() === "closed" ? "info" : "neg",
      summary: `Complaint #${String(c.complaint_no || "—")} (${String(c.status || "").toUpperCase()})`,
      details: [
        String(c.complaint_details || ""),
        hasVal(c.resolution) ? `Resolution (${fmtDate(c.resolution_date)}): ${String(c.resolution)}` : "",
        hasVal(c.remarks) ? `Remarks: ${String(c.remarks)}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
      actor: String(c.raised_by_name || c.assigned_to_name || "—"),
    });
  }

  for (const ce of complaintEvents) {
    timeline.push({
      sortDate: dateSortKey(ce.created_at),
      dateLabel: fmtDate(ce.created_at),
      badge: "COMPLAINT LOG",
      tone: "info",
      summary: `Complaint #${String(ce.complaint_no || "—")}: ${String(ce.event_type || "").toUpperCase()}`,
      details: String(ce.note || "—"),
      actor: String(ce.actor_name || "—"),
    });
  }

  for (const n of noteRows) {
    const hl = Array.isArray(n.highlights) ? n.highlights.join(", ") : "";
    timeline.push({
      sortDate: dateSortKey(n.entry_date),
      dateLabel: fmtDate(n.entry_date),
      badge: "INDIVIDUAL REPORT",
      tone: String(n.tone).toLowerCase() === "attention" ? "neg" : "info",
      summary: `Progress Note (${String(n.tone || "").toUpperCase()})`,
      details: [hl, String(n.remarks || "")].filter(Boolean).join(" — ") || "—",
      actor: String(n.recorded_by_name || "—"),
    });
  }

  for (const hc of happyCalls) {
    const ent = (hc.student_entry ?? {}) as Record<string, unknown>;
    const dt = hc.sheet_date || hc.month_label;
    timeline.push({
      sortDate: dateSortKey(dt),
      dateLabel: fmtDate(dt),
      badge: "HAPPY CALL",
      tone: "info",
      summary: `${String(hc.title || "Happy Calling")} (${String(ent.status || ent.call_status || "Logged")})`,
      details: String(ent.remarks || ent.remark || ent.feedback || JSON.stringify(ent)),
      actor: "—",
    });
  }

  for (const o of ldpObsRows) {
    const isAbs = Boolean(o.is_absent);
    const p = [
      `Entry:${o.entry_on_stage || "-"}`,
      `Intro:${o.intro || "-"}`,
      `Topic:${o.topical_statement || "-"}`,
      `Body:${o.body_of_talk || "-"}`,
      `Presence:${o.stage_presence || "-"}`,
      `Eloquence:${o.eloquence || "-"}`,
      `Delivery:${o.delivery || "-"}`,
    ].join(" • ");
    timeline.push({
      sortDate: dateSortKey(o.date),
      dateLabel: fmtDate(o.date),
      badge: isAbs ? "LDP ABSENT" : "LDP STAGE",
      tone: isAbs ? "neg" : o.role === "Replacement" ? "info" : "pos",
      summary: isAbs
        ? `ABSENT for LDP: ${String(o.task || "Stage Duty")}${hasVal(o.replacement_name) ? ` (Replaced by ${String(o.replacement_name)})` : ""}`
        : `${o.role === "Replacement" ? "Replacement: " : ""}${String(o.task || "LDP Observation")} (${String(o.subject || "—")})`,
      details: [p, hasVal(o.remark) ? `Remark: ${String(o.remark)}` : ""].filter(Boolean).join(" | "),
      actor: "—",
    });
  }

  for (const d of ldpDutyRows) {
    if (!hasVal(d.date)) continue;
    timeline.push({
      sortDate: dateSortKey(d.date),
      dateLabel: fmtDate(d.date),
      badge: "LDP DUTY",
      tone: "info",
      summary: `Assigned Duty: ${String(d.duty || "—")} (${String(d.subject || "—")})`,
      details: `Month: ${String(d.month || "—")}`,
      actor: String(d.teacher || "—"),
    });
  }

  for (const m of markRows) {
    timeline.push({
      sortDate: dateSortKey(m.assessment_date),
      dateLabel: fmtDate(m.assessment_date),
      badge: "EXAM / TEST",
      tone: "info",
      summary: `${String(m.assessment_name || "Assessment")} — ${String(m.subject_name || "—")}`,
      details: `Marks: ${String(m.marks_obtained ?? "—")} / ${String(m.max_marks ?? "—")}${hasVal(m.remarks) ? ` • ${String(m.remarks)}` : ""}`,
      actor: "—",
    });
  }

  for (const p of paymentRows) {
    timeline.push({
      sortDate: dateSortKey(p.paid_at),
      dateLabel: fmtDate(p.paid_at),
      badge: "FEE PAID",
      tone: "pos",
      summary: `Receipt ${String(p.receipt_number || "—")} — ₹${String(p.amount ?? 0)} (${String(p.payment_method || "")})`,
      details: [String(p.particulars || ""), hasVal(p.reference_no) ? `Ref: ${String(p.reference_no)}` : ""]
        .filter(Boolean)
        .join(" • ") || "—",
      actor: String(p.collected_by_name || "—"),
    });
  }

  for (const cn of concessionRows) {
    timeline.push({
      sortDate: dateSortKey(cn.created_at),
      dateLabel: fmtDate(cn.created_at),
      badge: "CONCESSION",
      tone: "info",
      summary: `Concession ₹${String(cn.amount ?? 0)}${hasVal(cn.invoice_number) ? ` on ${String(cn.invoice_number)}` : ""}`,
      details: String(cn.reason || "—"),
      actor: String(cn.approved_by_name || "—"),
    });
  }

  for (const g of gatepassRows) {
    timeline.push({
      sortDate: dateSortKey(g.out_time),
      dateLabel: fmtDate(g.out_time),
      badge: "GATEPASS",
      tone: "warn",
      summary: `Campus Exit (${String(g.status || "").toUpperCase()}) — ${String(g.reason || "—")}`,
      details: `Out: ${fmtDateTime(g.out_time)}${hasVal(g.expected_return_time) ? ` • Expected Return: ${fmtDateTime(g.expected_return_time)}` : ""} • Taken by: ${String(g.issued_to_name || "—")} (${String(g.relation || "—")})`,
      actor: String(g.issued_by_name || "—"),
    });
  }

  for (const cert of certificateRows) {
    timeline.push({
      sortDate: dateSortKey(cert.issue_date),
      dateLabel: fmtDate(cert.issue_date),
      badge: "CERTIFICATE",
      tone: "info",
      summary: `${String(cert.certificate_type || "").toUpperCase()} Certificate #${String(cert.certificate_no || "—")}`,
      details: String(cert.remarks || "—"),
      actor: String(cert.issued_by_name || "—"),
    });
  }

  for (const li of libraryRows) {
    timeline.push({
      sortDate: dateSortKey(li.issued_date),
      dateLabel: fmtDate(li.issued_date),
      badge: "LIBRARY",
      tone: "info",
      summary: `Book Issued: ${String(li.book_title || "—")} (${String(li.status || "").toUpperCase()})`,
      details: `Due: ${fmtDate(li.due_date)}${hasVal(li.returned_date) ? ` • Returned: ${fmtDate(li.returned_date)}` : " • Not yet returned"}`,
      actor: "—",
    });
  }

  for (const a of achievementRows) {
    timeline.push({
      sortDate: dateSortKey(a.achieved_date),
      dateLabel: fmtDate(a.achieved_date),
      badge: "ACHIEVEMENT",
      tone: "pos",
      summary: `${String(a.title || "Achievement")} (${String(a.category || "")})`,
      details: String(a.description || "—"),
      actor: "—",
    });
  }

  // Sort newest → oldest so the most recent mistakes / absences appear right at the top
  timeline.sort((a, b) => b.sortDate.localeCompare(a.sortDate));

  // HTML Builders
  const parentsHtml = (profile.parents ?? [])
    .map(
      (p) =>
        `<tr><td>${esc(p.relationship || "Guardian")}</td><td><strong>${esc(p.full_name)}</strong></td><td>${esc(p.phone || "—")}</td><td>${esc(p.email || "—")}</td></tr>`,
    )
    .join("");

  const customFieldsHtml = (profile.custom_fields ?? [])
    .filter((f) => hasVal(f.value))
    .map((f) => kvRow(f.label, f.value))
    .join("");

  const siblingsHtml = (profile.siblings ?? [])
    .map(
      (sb) =>
        `<tr><td>${esc(sb.admission_no)}</td><td>${esc(sb.full_name)}</td><td>${esc(sb.section_label || "—")}</td><td>${esc(sb.gender || "—")}</td><td>${esc(sb.phone || "—")}</td><td>${esc(sb.status)}</td></tr>`,
    )
    .join("");

  const timelineHtml = timeline
    .map(
      (e) =>
        `<tr>
          <td class="nowrap"><strong>${esc(e.dateLabel)}</strong></td>
          <td class="nowrap"><span class="pill ${e.tone}">${esc(e.badge)}</span></td>
          <td><strong>${esc(e.summary)}</strong></td>
          <td>${esc(e.details || "—")}</td>
          <td>${esc(e.actor || "—")}</td>
        </tr>`,
    )
    .join("");

  const att = profile.attendance;
  const attDetails = profile.attendance_details;
  const monthlyAttHtml = (attDetails?.monthly_trend ?? [])
    .map(
      (m) =>
        `<tr><td>${esc(m.month)}</td><td class="num">${esc(m.present_days)}</td><td class="num">${esc(m.total_days)}</td><td class="num"><strong>${esc(m.percentage)}%</strong></td></tr>`,
    )
    .join("");

  const fullAttHtml = attRows
    .map((r) => {
      const status = String(r.status || "").toLowerCase();
      const tone = status === "absent" ? "neg" : status === "present" ? "pos" : "warn";
      const checks: string[] = [];
      if (r.homework_completed === false) checks.push("HW Incomplete");
      if (r.book_completed === false) checks.push("Book/NB Incomplete");
      if (r.uniform_proper === false) {
        checks.push(`Uniform/Hygiene: ${hasVal(r.uniform_remark) ? String(r.uniform_remark) : "Improper"}`);
      }
      return `<tr>
        <td class="nowrap"><strong>${esc(fmtDate(r.attendance_date))}</strong></td>
        <td class="nowrap"><span class="pill ${tone}">${esc(status.replace("_", " ").toUpperCase())}</span></td>
        <td>${esc(r.subject_name || "Daily")}</td>
        <td>${esc(checks.length ? checks.join(" • ") : "All OK")}</td>
        <td>${esc(r.remarks || "—")}</td>
        <td>${esc(r.marked_by_name || "—")}</td>
      </tr>`;
    })
    .join("");

  const beh = profile.behaviour;
  const behCatHtml = (beh?.category_summary ?? [])
    .map(
      (c) =>
        `<tr><td>${esc(c.label)}</td><td class="num">${esc(c.count)}</td><td class="num">${esc(c.average_rating)} / 5</td></tr>`,
    )
    .join("");

  const fullBehHtml = behRows
    .map((b) => {
      const delta = Number(b.score_delta ?? 0);
      const deltaStr = delta > 0 ? `+${delta}` : String(delta);
      const tone = delta > 0 ? "pos" : delta < 0 ? "neg" : "neu";
      return `<tr>
        <td class="nowrap"><strong>${esc(fmtDate(b.observed_date))}</strong></td>
        <td><span class="pill ${tone}">${esc(String(b.evaluation_type || "").replaceAll("_", " ").toUpperCase())}</span></td>
        <td>${esc(String(b.category || "").replaceAll("_", " "))}</td>
        <td class="num">${hasVal(b.rating) ? `${esc(b.rating)}/5` : "—"}</td>
        <td class="num"><strong class="${tone}">${esc(deltaStr)}</strong></td>
        <td><strong>${esc(b.title || "Observation")}</strong></td>
        <td>${esc(b.remarks || "—")}</td>
        <td>${esc(b.recorded_by_name || "—")}</td>
      </tr>`;
    })
    .join("");

  const complaintsHtml = complaintRows
    .map((c) => {
      const statusTone = String(c.status).toLowerCase() === "closed" ? "info" : "neg";
      const extra: string[] = [];
      if (hasVal(c.resolution)) extra.push(`Resolution (${fmtDate(c.resolution_date)}): ${String(c.resolution)}`);
      if (hasVal(c.remarks)) extra.push(`Remarks: ${String(c.remarks)}`);
      if (c.parent_consent_given) {
        extra.push(
          `Parent Consent: ${String(c.parent_consent_by || "Yes")} (${String(c.parent_consent_mode || "")})`,
        );
      }
      return `<tr>
        <td class="nowrap"><strong>${esc(fmtDate(c.complaint_date))}</strong></td>
        <td class="nowrap">#${esc(c.complaint_no)}</td>
        <td><span class="pill ${statusTone}">${esc(String(c.status || "").toUpperCase())}</span></td>
        <td>${esc(c.complaint_details)}</td>
        <td>${esc(extra.join(" • ") || "—")}</td>
        <td>${esc([c.raised_by_name && `Raised: ${c.raised_by_name}`, c.assigned_to_name && `Assigned: ${c.assigned_to_name}`, c.closed_by_name && `Closed: ${c.closed_by_name}`].filter(Boolean).join(" • ") || "—")}</td>
      </tr>`;
    })
    .join("");

  const complaintEventsHtml = complaintEvents
    .map(
      (ce) =>
        `<tr>
          <td class="nowrap">${esc(fmtDateTime(ce.created_at))}</td>
          <td class="nowrap">#${esc(ce.complaint_no)}</td>
          <td>${esc(String(ce.event_type || "").toUpperCase())}</td>
          <td>${esc(ce.note || "—")}</td>
          <td>${esc(ce.actor_name || "—")} (${esc(ce.actor_role || "—")})</td>
        </tr>`,
    )
    .join("");

  const progressNotesHtml = noteRows
    .map((n) => {
      const hl = Array.isArray(n.highlights) ? n.highlights.join(", ") : "—";
      return `<tr>
        <td class="nowrap"><strong>${esc(fmtDate(n.entry_date))}</strong></td>
        <td>${esc(String(n.tone || "").toUpperCase())}</td>
        <td>${esc(hl || "—")}</td>
        <td>${esc(n.remarks || "—")}</td>
        <td>${esc(n.recorded_by_name || "—")}</td>
      </tr>`;
    })
    .join("");

  const happyCallsHtml = happyCalls
    .map((sh) => {
      const ent = (sh.student_entry ?? {}) as Record<string, unknown>;
      return `<tr>
        <td class="nowrap"><strong>${esc(fmtDate(sh.sheet_date || sh.month_label))}</strong></td>
        <td>${esc(sh.title)}</td>
        <td>${esc(ent.status || ent.call_status || ent.called_to || "—")}</td>
        <td>${esc(ent.remarks || ent.remark || ent.feedback || JSON.stringify(ent))}</td>
      </tr>`;
    })
    .join("");

  const ldpObsHtml = ldpObsRows
    .map((o) => {
      const stText = o.is_absent
        ? `ABSENT (Replaced by ${String(o.replacement_name || "—")})`
        : o.role === "Replacement"
          ? "Covered as Replacement"
          : "Present";
      const tone = o.is_absent ? "neg" : o.role === "Replacement" ? "info" : "pos";
      const p = `E:${o.entry_on_stage || "-"} • I:${o.intro || "-"} • T:${o.topical_statement || "-"} • B:${o.body_of_talk || "-"} • S:${o.stage_presence || "-"} • El:${o.eloquence || "-"} • D:${o.delivery || "-"}`;
      return `<tr>
        <td class="nowrap"><strong>${esc(fmtDate(o.date))}</strong></td>
        <td>${esc(o.subject || "—")}</td>
        <td>${esc(o.task || "—")}</td>
        <td><span class="pill ${tone}">${esc(stText)}</span></td>
        <td>${esc(p)}</td>
        <td>${esc(o.remark || "—")}</td>
      </tr>`;
    })
    .join("");

  const ldpDutiesHtml = ldpDutyRows
    .map(
      (d) =>
        `<tr>
          <td class="nowrap"><strong>${esc(fmtDate(d.date || d.month))}</strong></td>
          <td>${esc(d.month || "—")}</td>
          <td>${esc(d.subject || "—")}</td>
          <td>${esc(d.duty || "—")}</td>
          <td>${esc(d.teacher || "—")}</td>
        </tr>`,
    )
    .join("");

  const perf = profile.performance;
  const subjAvgHtml = (perf?.subject_averages ?? [])
    .map(
      (s) =>
        `<tr><td><strong>${esc(s.subject)}</strong></td><td class="num">${esc(s.assessments_count)}</td><td class="num">${esc(s.average_pct)}%</td><td class="num">${esc(s.highest_pct)}%</td><td class="num">${esc(s.lowest_pct)}%</td></tr>`,
    )
    .join("");

  const assessHtml = markRows
    .map((m) => {
      const obt = Number(m.marks_obtained);
      const max = Number(m.max_marks);
      const pct =
        !Number.isNaN(obt) && !Number.isNaN(max) && max > 0
          ? `${Math.round((obt / max) * 100)}%`
          : "—";
      return `<tr>
        <td class="nowrap"><strong>${esc(fmtDate(m.assessment_date))}</strong></td>
        <td>${esc(m.assessment_name)}</td>
        <td>${esc(m.subject_name || "—")}</td>
        <td class="num">${esc(m.marks_obtained ?? "—")} / ${esc(m.max_marks ?? "—")}</td>
        <td class="num">${esc(pct)}</td>
        <td>${esc(m.remarks || "—")}</td>
      </tr>`;
    })
    .join("");

  const fin = profile.finance_summary;
  const invRowsHtml = invoiceRows
    .map(
      (inv) =>
        `<tr>
          <td><strong>${esc(inv.invoice_number)}</strong></td>
          <td class="nowrap">${esc(fmtDate(inv.issue_date))}</td>
          <td class="nowrap">${esc(fmtDate(inv.due_date))}</td>
          <td class="num">₹${esc(inv.net_amount)}</td>
          <td class="num">₹${esc(inv.paid_amount)}</td>
          <td class="num"><strong>₹${esc(inv.balance)}</strong></td>
          <td>${esc(String(inv.status || "").toUpperCase())}</td>
        </tr>`,
    )
    .join("");

  const payRowsHtml = paymentRows
    .map(
      (p) =>
        `<tr>
          <td><strong>${esc(p.receipt_number)}</strong></td>
          <td class="nowrap">${esc(fmtDateTime(p.paid_at))}</td>
          <td class="num">₹${esc(p.amount)}</td>
          <td>${esc(String(p.payment_method || "").replaceAll("_", " ").toUpperCase())}</td>
          <td>${esc(p.reference_no || "—")}</td>
          <td>${esc(p.particulars || "—")}</td>
          <td>${esc(p.collected_by_name || "—")}</td>
        </tr>`,
    )
    .join("");

  const concRowsHtml = concessionRows
    .map(
      (c) =>
        `<tr>
          <td class="nowrap">${esc(fmtDate(c.created_at))}</td>
          <td>${esc(c.invoice_number || "—")}</td>
          <td class="num"><strong>₹${esc(c.amount)}</strong></td>
          <td>${esc(c.reason || "—")}</td>
          <td>${esc(c.approved_by_name || "—")}</td>
        </tr>`,
    )
    .join("");

  const redFlagBox = (title: string, items: string[], cls: string) =>
    `<div class="rf-card ${cls}">
      <div class="rf-title">${esc(title)} (${items.length})</div>
      <div class="rf-body">${
        items.length > 0 ? items.map((x) => `<span class="rf-chip">${esc(x)}</span>`).join("") : `<span class="rf-none">None recorded</span>`
      }</div>
    </div>`;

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
      font-size: 9.5px;
      line-height: 1.38;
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
      padding: 9mm 10mm;
      box-shadow: 0 8px 28px rgba(15, 23, 42, 0.14);
    }
    .page-break { page-break-before: always; break-before: page; }
    .top-bar {
      height: 6px;
      background: linear-gradient(90deg, #0f2557 0%, #1d4ed8 60%, #0f2557 100%);
      margin: -9mm -10mm 10px -10mm;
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
      margin-bottom: 10px;
    }
    .hero-name { font-size: 16px; font-weight: 800; color: #0f2557; }
    .hero-sub { font-size: 10px; color: #334155; margin-top: 2px; }
    .hero-meta { text-align: right; font-size: 8.8px; color: #475569; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 6px;
      margin-bottom: 10px;
    }
    .kpi {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 6px 7px;
      background: #f8fafc;
    }
    .kpi-label { font-size: 7.2px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .kpi-val { font-size: 12px; font-weight: 800; color: #0f2557; margin-top: 2px; }
    .kpi-val.red { color: #991b1b; }
    .rf-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 5px;
      margin: 6px 0 10px 0;
    }
    .rf-card {
      border: 1px solid #cbd5e1;
      border-left-width: 4px;
      border-radius: 4px;
      padding: 5px 8px;
      background: #f8fafc;
      page-break-inside: avoid;
    }
    .rf-card.red { border-left-color: #dc2626; background: #fef2f2; }
    .rf-card.amber { border-left-color: #d97706; background: #fffbeb; }
    .rf-title { font-size: 8.2px; font-weight: 800; color: #0f172a; margin-bottom: 3px; text-transform: uppercase; }
    .rf-body { display: flex; flex-wrap: wrap; gap: 3px; }
    .rf-chip {
      display: inline-block;
      background: #fff;
      border: 1px solid #cbd5e1;
      border-radius: 3px;
      padding: 1px 5px;
      font-size: 7.8px;
      font-weight: 600;
      color: #0f172a;
    }
    .rf-none { font-size: 8px; color: #64748b; font-style: italic; }
    h2 {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #fff;
      background: #0f2557;
      padding: 4px 8px;
      border-radius: 4px;
      margin: 12px 0 6px 0;
      page-break-after: avoid;
    }
    h3 {
      font-size: 9px;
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
      padding: 2.5px 0;
      gap: 8px;
    }
    .kv .k { color: #64748b; font-size: 8.5px; }
    .kv .v { font-weight: 600; color: #0f172a; font-size: 8.5px; text-align: right; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 8px;
      font-size: 7.9px;
    }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th {
      background: #f1f5f9;
      color: #0f2557;
      font-weight: 700;
      padding: 3.5px 5px;
      border: 1px solid #cbd5e1;
      text-align: left;
    }
    td {
      padding: 3.5px 5px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
      word-break: break-word;
    }
    tbody tr:nth-child(even) { background: #f8fafc; }
    th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
    td.nowrap { white-space: nowrap; }
    .empty { font-size: 8.5px; color: #64748b; font-style: italic; margin: 3px 0 6px 0; }
    .pill {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 99px;
      font-size: 6.9px;
      font-weight: 700;
      white-space: nowrap;
    }
    .pos { color: #065f46; background: #d1fae5; }
    .neg { color: #991b1b; background: #fee2e2; }
    .warn { color: #92400e; background: #fef3c7; }
    .info { color: #1e40af; background: #dbeafe; }
    .neu { color: #334155; background: #e2e8f0; }
    strong.pos, strong.neg, strong.neu { background: transparent; padding: 0; }
    .signatures {
      display: flex;
      justify-content: space-between;
      margin-top: 22px;
      padding-top: 10px;
      font-size: 9px;
      font-weight: 700;
      color: #334155;
      page-break-inside: avoid;
    }
    .sig { border-top: 1px solid #0f172a; padding-top: 4px; min-width: 140px; text-align: center; }
    .footer {
      margin-top: 10px;
      text-align: center;
      font-size: 7.8px;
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
    <span><strong>Complete Student Report Book</strong> — ${esc(st.full_name)} (${esc(st.admission_no)}) &bull; ${timeline.length} dated events</span>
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
        <div>Total Dated Events: <strong>${timeline.length}</strong></div>
        <div>Generated: ${esc(generatedAt)}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">Attendance</div>
        <div class="kpi-val">${att?.attendance_pct !== null && att?.attendance_pct !== undefined ? `${att.attendance_pct}%` : "—"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Absent Days</div>
        <div class="kpi-val ${absentDates.length > 0 ? "red" : ""}">${absentDates.length}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Academic Avg</div>
        <div class="kpi-val">${perf?.overall_percentage !== null && perf?.overall_percentage !== undefined ? `${perf.overall_percentage}%` : "—"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Behaviour Score</div>
        <div class="kpi-val">${beh ? `${beh.current_score} (${beh.net_delta >= 0 ? `+${beh.net_delta}` : beh.net_delta})` : "75 (0)"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Concerns / Mistakes</div>
        <div class="kpi-val ${concernDates.length > 0 ? "red" : ""}">${concernDates.length}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">LDP Absent Duties</div>
        <div class="kpi-val ${ldpAbsentDates.length > 0 ? "red" : ""}">${ldpAbsentDates.length}</div>
      </div>
    </div>

    <!-- Quick Red-Flag Date Index -->
    <h2>Key Dates Summary (Absences, Mistakes &amp; Missed Duties)</h2>
    <div class="rf-grid">
      ${redFlagBox("Absent Dates", absentDates, "red")}
      ${redFlagBox("Half-Day / Late Dates", halfLateDates, "amber")}
      ${redFlagBox("Homework / Book / Uniform & Hygiene Lapses", disciplineLapseDates, "amber")}
      ${redFlagBox("Behaviour Concerns / Mistakes", concernDates, "red")}
      ${redFlagBox("LDP Duty Absent Dates", ldpAbsentDates, "red")}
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
      ${kvRow("Date of Birth", fmtDate(st.date_of_birth))}
      ${kvRow("Gender", st.gender)}
      ${kvRow("Category", st.category)}
      ${kvRow("Financial Status", st.financial_status)}
      ${kvRow("Phone", st.phone)}
      ${kvRow("Emergency Phone", st.guardian_emergency_phone)}
      ${kvRow("Admission Date", fmtDate(st.admission_date))}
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

    <!-- 2. Chronological Master Timeline -->
    <div class="page-break"></div>
    <h2>2. Chronological Date-by-Date Master Timeline (${timeline.length} Events — Newest First)</h2>
    ${
      timelineHtml
        ? `<table><thead><tr><th>Date</th><th>Category</th><th>Event / Mistake / Status</th><th>Complete Details &amp; Remarks</th><th>By / Teacher</th></tr></thead><tbody>${timelineHtml}</tbody></table>`
        : `<p class="empty">No dated events recorded yet.</p>`
    }

    <!-- 3. Attendance & Daily Discipline Log -->
    <div class="page-break"></div>
    <h2>3. Complete Attendance &amp; Daily Discipline Log (${attRows.length} Records)</h2>
    <div class="kv-grid">
      ${kvRow("Total Records", attRows.length)}
      ${kvRow("Present Days", attDetails?.present_count ?? att?.present_count ?? 0)}
      ${kvRow("Absent Days", absentDates.length)}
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
      fullAttHtml
        ? `<h3>Every Daily &amp; Period Attendance Entry</h3><table><thead><tr><th>Date</th><th>Status</th><th>Period / Type</th><th>HW / Book / Uniform &amp; Hygiene</th><th>Remarks</th><th>Marked By</th></tr></thead><tbody>${fullAttHtml}</tbody></table>`
        : `<p class="empty">No attendance records marked yet.</p>`
    }

    <!-- 4. Complete Behaviour History -->
    <div class="page-break"></div>
    <h2>4. Complete Behaviour &amp; Mistake Observation History (${behRows.length} Records)</h2>
    <div class="kv-grid">
      ${kvRow("Baseline Score", beh?.baseline_score ?? 75)}
      ${kvRow("Current Score", beh?.current_score ?? 75)}
      ${kvRow("Net Points", beh ? (beh.net_delta >= 0 ? `+${beh.net_delta}` : beh.net_delta) : 0)}
      ${kvRow("Trend", beh?.trend_direction ?? "steady")}
      ${kvRow("Positive Observations", beh?.positive_count ?? 0)}
      ${kvRow("Concerns / Mistakes", concernDates.length)}
    </div>
    ${
      behCatHtml
        ? `<h3>Category Summary</h3><table><thead><tr><th>Category</th><th class="num">Count</th><th class="num">Avg Rating</th></tr></thead><tbody>${behCatHtml}</tbody></table>`
        : ""
    }
    ${
      fullBehHtml
        ? `<h3>Every Behaviour Observation &amp; Mistake (With Exact Date)</h3><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th class="num">Rating</th><th class="num">Pts</th><th>Title</th><th>Full Remark / Detail</th><th>Recorded By</th></tr></thead><tbody>${fullBehHtml}</tbody></table>`
        : `<p class="empty">No behaviour observations recorded yet.</p>`
    }

    <!-- 5. Complaints & Events -->
    ${
      complaintsHtml || complaintEventsHtml
        ? `<h2>5. Complaints Register &amp; Event History (${complaintRows.length})</h2>
           ${complaintsHtml ? `<table><thead><tr><th>Date</th><th>No.</th><th>Status</th><th>Complaint Details</th><th>Resolution / Consent / Remarks</th><th>Staff Involved</th></tr></thead><tbody>${complaintsHtml}</tbody></table>` : ""}
           ${complaintEventsHtml ? `<h3>Complaint Activity Timeline (${complaintEvents.length})</h3><table><thead><tr><th>Date &amp; Time</th><th>No.</th><th>Event</th><th>Note</th><th>Actor</th></tr></thead><tbody>${complaintEventsHtml}</tbody></table>` : ""}`
        : `<h2>5. Complaints Register History (0)</h2><p class="empty">No complaints recorded for this student.</p>`
    }

    <!-- 6. Individual Report Notes & Happy Calling -->
    <h2>6. Individual Progress Notes &amp; Happy Calling History</h2>
    ${
      progressNotesHtml
        ? `<h3>Individual Progress Notes (${noteRows.length})</h3><table><thead><tr><th>Date</th><th>Tone</th><th>Highlights</th><th>Detailed Remarks</th><th>Recorded By</th></tr></thead><tbody>${progressNotesHtml}</tbody></table>`
        : `<p class="empty">No individual progress notes saved yet.</p>`
    }
    ${
      happyCallsHtml
        ? `<h3>Happy Calling Log (${happyCalls.length})</h3><table><thead><tr><th>Date / Month</th><th>Sheet</th><th>Status</th><th>Call Details / Remarks</th></tr></thead><tbody>${happyCallsHtml}</tbody></table>`
        : `<p class="empty">No Happy Calling entries recorded yet.</p>`
    }

    <!-- 7. LDP Stage Observations & Duties -->
    <div class="page-break"></div>
    <h2>7. LDP Duty Roster, Stage Observations &amp; Absent Duties</h2>
    ${
      ldpObsHtml
        ? `<h3>Every LDP Stage Observation (${ldpObsRows.length})</h3><table><thead><tr><th>Date</th><th>Subject</th><th>Task</th><th>Status / Absent &amp; Replacement</th><th>7-Pillar Scores</th><th>Remark</th></tr></thead><tbody>${ldpObsHtml}</tbody></table>`
        : `<p class="empty">No LDP stage observations recorded yet.</p>`
    }
    ${
      ldpDutiesHtml
        ? `<h3>Every Allotted LDP Duty (${ldpDutyRows.length})</h3><table><thead><tr><th>Date</th><th>Month</th><th>Subject</th><th>Duty</th><th>Teacher On Duty</th></tr></thead><tbody>${ldpDutiesHtml}</tbody></table>`
        : `<p class="empty">No LDP duties allotted yet.</p>`
    }

    <!-- 8. Academics -->
    <h2>8. Academic Performance &amp; Examination History (${markRows.length} Entries)</h2>
    ${
      subjAvgHtml
        ? `<h3>Subject-Wise Averages</h3><table><thead><tr><th>Subject</th><th class="num">Exams</th><th class="num">Avg %</th><th class="num">Highest</th><th class="num">Lowest</th></tr></thead><tbody>${subjAvgHtml}</tbody></table>`
        : ""
    }
    ${
      assessHtml
        ? `<h3>All Exam &amp; Test Marks (With Dates)</h3><table><thead><tr><th>Date</th><th>Assessment</th><th>Subject</th><th class="num">Marks</th><th class="num">%</th><th>Remarks</th></tr></thead><tbody>${assessHtml}</tbody></table>`
        : `<p class="empty">No exam or test marks recorded yet.</p>`
    }

    <!-- 9. Fee Ledger, Payments & Concessions -->
    <h2>9. Fee Ledger, Payment Receipts &amp; Concessions</h2>
    ${fin ? `<div class="kv-grid">${kvRow("Total Billed", `₹${fin.total_billed}`)}${kvRow("Total Paid", `₹${fin.total_paid}`)}${kvRow("Pending Balance", `₹${fin.total_outstanding}`)}</div>` : ""}
    ${
      invRowsHtml
        ? `<h3>Invoices (${invoiceRows.length})</h3><table><thead><tr><th>Invoice #</th><th>Issue Date</th><th>Due Date</th><th class="num">Net</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th></tr></thead><tbody>${invRowsHtml}</tbody></table>`
        : `<p class="empty">No invoices recorded.</p>`
    }
    ${
      payRowsHtml
        ? `<h3>Payment Receipts (${paymentRows.length})</h3><table><thead><tr><th>Receipt #</th><th>Paid Date &amp; Time</th><th class="num">Amount</th><th>Mode</th><th>Reference</th><th>Particulars</th><th>Collected By</th></tr></thead><tbody>${payRowsHtml}</tbody></table>`
        : ""
    }
    ${
      concRowsHtml
        ? `<h3>Concessions (${concessionRows.length})</h3><table><thead><tr><th>Date</th><th>Invoice #</th><th class="num">Amount</th><th>Reason</th><th>Approved By</th></tr></thead><tbody>${concRowsHtml}</tbody></table>`
        : ""
    }

    <!-- 10. Other Records -->
    <h2>10. Achievements, Certificates, Gatepasses, Library &amp; Transport</h2>
    ${
      achievementRows.length > 0
        ? `<h3>Achievements (${achievementRows.length})</h3><table><thead><tr><th>Date</th><th>Title</th><th>Category</th><th>Description</th></tr></thead><tbody>${achievementRows.map((a) => `<tr><td class="nowrap"><strong>${esc(fmtDate(a.achieved_date))}</strong></td><td><strong>${esc(a.title)}</strong></td><td>${esc(a.category)}</td><td>${esc(a.description || "—")}</td></tr>`).join("")}</tbody></table>`
        : `<p class="empty">No achievements recorded.</p>`
    }
    ${
      certificateRows.length > 0
        ? `<h3>Certificates Issued (${certificateRows.length})</h3><table><thead><tr><th>Issue Date</th><th>Type</th><th>Certificate No.</th><th>Remarks</th><th>Issued By</th></tr></thead><tbody>${certificateRows.map((c) => `<tr><td class="nowrap"><strong>${esc(fmtDate(c.issue_date))}</strong></td><td>${esc(c.certificate_type)}</td><td>${esc(c.certificate_no)}</td><td>${esc(c.remarks || "—")}</td><td>${esc(c.issued_by_name || "—")}</td></tr>`).join("")}</tbody></table>`
        : ""
    }
    ${
      gatepassRows.length > 0
        ? `<h3>Campus Gatepasses (${gatepassRows.length})</h3><table><thead><tr><th>Out Date &amp; Time</th><th>Expected Return</th><th>Reason</th><th>Taken By</th><th>Status</th><th>Issued By</th></tr></thead><tbody>${gatepassRows.map((g) => `<tr><td class="nowrap"><strong>${esc(fmtDateTime(g.out_time))}</strong></td><td class="nowrap">${esc(fmtDateTime(g.expected_return_time))}</td><td>${esc(g.reason)}</td><td>${esc(g.issued_to_name)} (${esc(g.relation)})</td><td>${esc(String(g.status || "").toUpperCase())}</td><td>${esc(g.issued_by_name || "—")}</td></tr>`).join("")}</tbody></table>`
        : ""
    }
    ${
      libraryRows.length > 0
        ? `<h3>Library Issues (${libraryRows.length})</h3><table><thead><tr><th>Issued Date</th><th>Due Date</th><th>Returned Date</th><th>Book</th><th>Status</th></tr></thead><tbody>${libraryRows.map((l) => `<tr><td class="nowrap"><strong>${esc(fmtDate(l.issued_date))}</strong></td><td class="nowrap">${esc(fmtDate(l.due_date))}</td><td class="nowrap">${esc(fmtDate(l.returned_date))}</td><td>${esc(l.book_title)}</td><td>${esc(String(l.status || "").toUpperCase())}</td></tr>`).join("")}</tbody></table>`
        : ""
    }
    ${
      transportRows.length > 0
        ? `<h3>Transport Allocation</h3><table><thead><tr><th>Route</th><th>Pickup Stop</th><th class="num">Monthly Fee</th><th>Status</th></tr></thead><tbody>${transportRows.map((t) => `<tr><td>${esc(t.route_name)}</td><td>${esc(t.pickup_stop)}</td><td class="num">₹${esc(t.monthly_fee ?? 0)}</td><td>${t.is_active ? "ACTIVE" : "INACTIVE"}</td></tr>`).join("")}</tbody></table>`
        : ""
    }

    <div class="signatures">
      <div class="sig">Class Incharge Signature</div>
      <div class="sig">Parent / Guardian Signature</div>
      <div class="sig">Principal Signature</div>
    </div>
    <div class="footer">
      Cosmonaut International School &bull; Complete Student Report Book &bull; Generated from School OS ERP on ${esc(generatedAt)}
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
