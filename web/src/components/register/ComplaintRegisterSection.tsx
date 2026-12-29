"use client";

import {
  CheckCircle2,
  Clock3,
  MessageSquarePlus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { complaintElapsedMs, formatElapsed, ONE_DAY_MS } from "@/lib/elapsed";
import { Alert, Badge, Button, Card, Input, Select, StatCard } from "@/components/ui/primitives";
import {
  addComplaintNote,
  CONSENT_MODE_LABELS,
  closeComplaint,
  type ComplaintConsentMode,
  type ComplaintEventRecord,
  type ComplaintListResponse,
  type ComplaintLookups,
  type ComplaintRecord,
  type ComplaintStatus,
  createComplaint,
  getComplaint,
  getComplaintLookups,
  listComplaints,
  reopenComplaint,
  updateComplaint,
} from "@/lib/complaint-api";

function fmtDate(iso?: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

function fmtStamp(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN");
}

const EVENT_LABEL: Record<ComplaintEventRecord["event_type"], string> = {
  registered: "Registered",
  assigned: "Assigned",
  updated: "Details updated",
  note: "Follow-up note",
  closed: "Closed with parent's permission",
  reopened: "Reopened",
};

function useNow(fast: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), fast ? 1000 : 30_000);
    return () => clearInterval(id);
  }, [fast]);
  return now;
}

function StatusBadge({ c }: { c: ComplaintRecord }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {c.status === "pending" ? (
        <Badge tone="amber">Pending</Badge>
      ) : (
        <Badge tone="green">Closed</Badge>
      )}
      {c.reopen_count > 0 ? <Badge tone="red">Reopened ×{c.reopen_count}</Badge> : null}
    </span>
  );
}

export function ComplaintRegisterSection() {
  const [data, setData] = useState<ComplaintListResponse | null>(null);
  const [lookups, setLookups] = useState<ComplaintLookups>({ students: [], staff: [] });
  const [statusTab, setStatusTab] = useState<"all" | ComplaintStatus>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<ComplaintRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listComplaints({
        status: statusTab === "all" ? undefined : statusTab,
        q: search.trim() || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the Complaint Register.");
    } finally {
      setLoading(false);
    }
  }, [statusTab, search]);

  useEffect(() => {
    const t = setTimeout(() => void load(), search ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  useEffect(() => {
    getComplaintLookups("")
      .then((res) => setLookups((p) => ({ ...p, staff: res.staff })))
      .catch(() => undefined);
  }, []);

  async function openComplaint(id: string) {
    setError(null);
    try {
      setSelected(await getComplaint(id));
      if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open complaint.");
    }
  }

  function applyUpdated(updated: ComplaintRecord, message: string) {
    setSelected(updated);
    setNotice(message);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("scholaos-complaints-changed"));
    }
    void load();
  }

  const summary = data?.summary ?? { total: 0, pending: 0, closed: 0, reopened: 0 };
  const isAdmin = data?.is_admin ?? false;
  const nowRef = Date.now();
  const needsFastTick =
    (data?.complaints ?? []).some(
      (c) => c.status === "pending" && complaintElapsedMs(c, nowRef) < ONE_DAY_MS,
    ) ||
    (selected?.status === "pending" && complaintElapsedMs(selected, nowRef) < ONE_DAY_MS);
  const now = useNow(Boolean(needsFastTick));

  return (
    <div className="min-w-0 space-y-4">
      <Card className="space-y-3 print:hidden">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">Complaint Register</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-slate-500">
              Any staff member can register a complaint. It stays <strong>Pending</strong> until
              the Administrator closes it with the parent&apos;s permission. Closed complaints
              remain in the register permanently with their full history.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" />
              <span>Print</span>
            </Button>
            <Button size="sm" onClick={() => setShowForm((v) => !v)}>
              <Plus className="h-3.5 w-3.5" />
              <span>Register Complaint</span>
            </Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <StatCard label="Total Complaints" value={summary.total} />
          <StatCard label="Pending" value={summary.pending} hint="Waiting for Admin to close" />
          <StatCard label="Closed" value={summary.closed} hint="Parent confirmed" />
          <StatCard label="Reopened" value={summary.reopened} hint="Closed then raised again" />
        </div>
      </Card>

      {error ? <Alert title="Complaint Register">{error}</Alert> : null}
      {notice ? (
        <Alert title="Complaint Register" tone="success">
          {notice}
        </Alert>
      ) : null}

      {showForm ? (
        <RegisterForm
          isAdmin={isAdmin}
          staff={lookups.staff}
          onCancel={() => setShowForm(false)}
          onCreated={(c) => {
            setShowForm(false);
            setNotice(
              `Complaint #${c.complaint_no} registered. It is Pending until the Administrator closes it.`,
            );
            setSelected(c);
            if (typeof window !== "undefined") {
              window.dispatchEvent(new Event("scholaos-complaints-changed"));
            }
            void load();
          }}
          onError={setError}
        />
      ) : null}

      {selected ? (
        <ComplaintDetail
          key={selected.id}
          complaint={selected}
          now={now}
          isAdmin={isAdmin}
          staff={lookups.staff}
          onClose={() => setSelected(null)}
          onUpdated={applyUpdated}
          onError={setError}
        />
      ) : null}

      <Card className="space-y-3 p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-3 print:hidden">
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ["all", `All (${summary.total})`],
                ["pending", `Pending (${summary.pending})`],
                ["closed", `Closed (${summary.closed})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStatusTab(id)}
                className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  statusTab === id
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student, class, details..."
              aria-label="Search complaints"
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wide text-slate-600">
                {[
                  "S. No.",
                  "Date of Complaint",
                  "Student Name & Class",
                  "Complaint Details",
                  "Received By",
                  "Assigned To",
                  "Resolution",
                  "Date of Resolution",
                  "Remarks",
                  "Parent's Confirmation",
                  "Status",
                ].map((h) => (
                  <th key={h} className="border-b border-slate-200 px-3 py-2.5">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={11} className="px-3 py-10 text-center text-slate-500">
                    Loading complaints...
                  </td>
                </tr>
              ) : (data?.complaints.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={11} className="px-3 py-10 text-center text-slate-500">
                    {summary.total === 0
                      ? "No complaints registered yet."
                      : "No complaints match this filter."}
                  </td>
                </tr>
              ) : (
                data?.complaints.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => void openComplaint(c.id)}
                    className={`cursor-pointer border-b border-slate-100 align-top transition hover:bg-blue-50/50 ${
                      c.status === "pending" ? "bg-amber-50/30" : ""
                    }`}
                  >
                    <td className="px-3 py-2.5 font-bold text-slate-900">{c.complaint_no}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(c.complaint_date)}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{c.student_name}</div>
                      <div className="text-[11px] text-slate-500">{c.class_label || "—"}</div>
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5 text-slate-700">
                      {c.complaint_details}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">
                        {c.received_by_name || c.raised_by_name || "—"}
                      </div>
                      {c.raised_by_name && c.raised_by_name !== c.received_by_name ? (
                        <div className="text-[11px] text-slate-500">
                          Entered by {c.raised_by_name}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">{c.assigned_to_name || "—"}</td>
                    <td className="max-w-[220px] px-3 py-2.5 text-slate-700">
                      {c.status === "closed" ? c.resolution : "—"}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {c.status === "closed" ? fmtDate(c.resolution_date) : "—"}
                    </td>
                    <td className="max-w-[180px] px-3 py-2.5 text-slate-600">
                      {c.remarks || "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      {c.parent_consent_given ? (
                        <span className="inline-flex items-start gap-1 text-emerald-700">
                          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            {c.parent_consent_by}
                            <span className="block text-[11px] text-slate-500">
                              {c.parent_consent_mode
                                ? CONSENT_MODE_LABELS[c.parent_consent_mode]
                                : ""}
                            </span>
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-400">Awaiting</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge c={c} />
                      <div className="mt-1 text-[11px] text-slate-500">
                        {c.status === "pending" ? "Open " : "Solved in "}
                        {formatElapsed(complaintElapsedMs(c, now))}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function RegisterForm({
  isAdmin,
  staff,
  onCancel,
  onCreated,
  onError,
}: {
  isAdmin: boolean;
  staff: ComplaintLookups["staff"];
  onCancel: () => void;
  onCreated: (c: ComplaintRecord) => void;
  onError: (msg: string | null) => void;
}) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ComplaintLookups["students"]>([]);
  const [picked, setPicked] = useState<ComplaintLookups["students"][number] | null>(null);
  const [manualName, setManualName] = useState("");
  const [manualClass, setManualClass] = useState("");
  const [details, setDetails] = useState("");
  const [assignee, setAssignee] = useState("");
  const [receiver, setReceiver] = useState("");
  const [receiverOther, setReceiverOther] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (picked || query.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      getComplaintLookups(query.trim())
        .then((r) => setResults(r.students))
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [query, picked]);

  const studentOk = picked !== null || manualName.trim().length > 0;
  const receiverOk = receiver !== "__other" || receiverOther.trim().length > 0;
  const canSubmit = studentOk && receiverOk && details.trim().length >= 3 && !saving;

  async function submit() {
    setSaving(true);
    onError(null);
    try {
      const created = await createComplaint({
        complaint_date: date,
        student_id: picked?.id ?? null,
        student_name: picked ? undefined : manualName.trim(),
        class_label: picked ? undefined : manualClass.trim(),
        complaint_details: details.trim(),
        assigned_to_user_id: isAdmin && assignee ? assignee : null,
        received_by_user_id: receiver && receiver !== "__other" ? receiver : null,
        received_by_name: receiver === "__other" ? receiverOther.trim() : undefined,
      });
      onCreated(created);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to register complaint.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-3 print:hidden">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-extrabold text-slate-900">Register a New Complaint</h3>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close form"
          className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Input
          label="Date of Complaint"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <div className="relative sm:col-span-2">
          <Input
            label="Student (search by name or admission no.)"
            value={picked ? `${picked.full_name} (${picked.admission_no})` : query}
            onChange={(e) => {
              setPicked(null);
              setQuery(e.target.value);
            }}
            placeholder="Type at least 2 letters..."
          />
          {picked ? (
            <p className="mt-1 text-[11px] text-slate-500">
              {picked.class_label || "No active class"}
              {picked.guardian_name ? ` • Guardian: ${picked.guardian_name}` : ""}
            </p>
          ) : null}
          {results.length > 0 ? (
            <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
              {results.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setPicked(s);
                      setResults([]);
                    }}
                    className="block w-full cursor-pointer px-3 py-2 text-left text-xs hover:bg-blue-50"
                  >
                    <span className="font-semibold text-slate-900">{s.full_name}</span>
                    <span className="ml-2 text-slate-500">
                      {s.admission_no} • {s.class_label || "—"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {!picked ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Or type name (if not in ERP)"
            value={manualName}
            onChange={(e) => setManualName(e.target.value)}
          />
          <Input
            label="Class (if not in ERP)"
            value={manualClass}
            onChange={(e) => setManualClass(e.target.value)}
            placeholder="e.g. 3rd N"
          />
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label
          htmlFor="complaint-details"
          className="block text-[11px] font-semibold text-slate-600"
        >
          Complaint Details
        </label>
        <textarea
          id="complaint-details"
          rows={4}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Describe the complaint clearly (what happened, when, who reported it)..."
          className="w-full rounded-lg border border-slate-200 bg-white p-3 text-[13px]"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Received By"
          value={receiver}
          onChange={(e) => setReceiver(e.target.value)}
        >
          <option value="">Myself (the person logged in)</option>
          {staff.map((s) => (
            <option key={s.user_id} value={s.user_id}>
              {s.name}
            </option>
          ))}
          <option value="__other">Someone else (type name)…</option>
        </Select>
        {receiver === "__other" ? (
          <Input
            label="Name of person who received it"
            value={receiverOther}
            onChange={(e) => setReceiverOther(e.target.value)}
            placeholder="e.g. Front desk — Mrs. Rekha"
          />
        ) : (
          <div />
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {isAdmin ? (
          <Select
            label="Assign To (optional)"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <option value="">Not assigned yet</option>
            {staff.map((s) => (
              <option key={s.user_id} value={s.user_id}>
                {s.name}
              </option>
            ))}
          </Select>
        ) : (
          <div />
        )}
        <div className="flex items-end justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!canSubmit} onClick={() => void submit()}>
            {saving ? "Registering..." : "Submit Complaint"}
          </Button>
        </div>
      </div>
      <p className="text-[11px] text-slate-500">
        &quot;Received By&quot; is the person who took the complaint from the parent. Your own
        login is always saved separately as who entered it. The Administrator is notified and the
        complaint stays Pending until it is closed.
      </p>
    </Card>
  );
}

function EventLine({ ev }: { ev: ComplaintEventRecord }) {
  const d = ev.data as Record<string, string | undefined>;
  const prev = (ev.data.previous_closure ?? null) as Record<string, string> | null;
  return (
    <li className="relative border-l-2 border-slate-200 pb-4 pl-4 last:pb-0">
      <span
        className={`absolute -left-[5px] top-1 h-2 w-2 rounded-full ${
          ev.event_type === "closed"
            ? "bg-emerald-600"
            : ev.event_type === "reopened"
              ? "bg-rose-600"
              : "bg-blue-600"
        }`}
      />
      <p className="text-xs font-bold text-slate-900">
        {EVENT_LABEL[ev.event_type]}
        <span className="ml-2 font-medium text-slate-500">
          {ev.actor_name} • {fmtStamp(ev.created_at)}
        </span>
      </p>
      {ev.note ? (
        <p className="mt-0.5 whitespace-pre-wrap text-xs text-slate-700">{ev.note}</p>
      ) : null}
      {ev.event_type === "closed" ? (
        <p className="mt-0.5 text-[11px] text-emerald-700">
          Parent confirmed: {d.parent_consent_by} (
          {CONSENT_MODE_LABELS[(d.parent_consent_mode ?? "in_person") as ComplaintConsentMode]})
          {d.parent_consent_note ? ` — ${d.parent_consent_note}` : ""}
        </p>
      ) : null}
      {prev ? (
        <p className="mt-0.5 text-[11px] text-slate-500">
          Earlier closure kept on record: “{prev.resolution}” — confirmed by{" "}
          {prev.parent_consent_by} on {fmtDate(prev.resolution_date)}
        </p>
      ) : null}
    </li>
  );
}

function ComplaintDetail({
  complaint,
  now,
  isAdmin,
  staff,
  onClose,
  onUpdated,
  onError,
}: {
  complaint: ComplaintRecord;
  now: number;
  isAdmin: boolean;
  staff: ComplaintLookups["staff"];
  onClose: () => void;
  onUpdated: (c: ComplaintRecord, message: string) => void;
  onError: (msg: string | null) => void;
}) {
  const c = complaint;
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState(c.assigned_to_user_id ?? "");
  const [deadlineDate, setDeadlineDate] = useState(c.deadline_date ?? "");
  const [busy, setBusy] = useState(false);
  const [showClose, setShowClose] = useState(false);
  const [showReopen, setShowReopen] = useState(false);

  const [resolution, setResolution] = useState("");
  const [resolutionDate, setResolutionDate] = useState(new Date().toISOString().slice(0, 10));
  const [remarks, setRemarks] = useState("");
  const [consent, setConsent] = useState(false);
  const [consentBy, setConsentBy] = useState("");
  const [consentMode, setConsentMode] = useState<ComplaintConsentMode | "">("");
  const [consentNote, setConsentNote] = useState("");
  const [reopenReason, setReopenReason] = useState("");

  const closeReady = useMemo(
    () =>
      resolution.trim().length >= 3 && consent && consentBy.trim().length > 0 && consentMode !== "",
    [resolution, consent, consentBy, consentMode],
  );

  async function run(fn: () => Promise<ComplaintRecord>, message: string) {
    setBusy(true);
    onError(null);
    try {
      onUpdated(await fn(), message);
      setNote("");
      setShowClose(false);
      setShowReopen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-4 border-2 border-slate-300 print:border-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Complaint #{c.complaint_no} • {fmtDate(c.complaint_date)}
          </p>
          <h3 className="text-base font-extrabold text-slate-900">
            {c.student_name}
            <span className="ml-2 text-xs font-medium text-slate-500">
              {c.class_label}
              {c.admission_no ? ` • Adm ${c.admission_no}` : ""}
              {c.guardian_name ? ` • Guardian: ${c.guardian_name}` : ""}
            </span>
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge c={c} />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100 print:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs sm:col-span-2">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Complaint Details
          </p>
          <p className="whitespace-pre-wrap text-slate-800">{c.complaint_details}</p>
        </div>
        <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs">
          <p>
            <span className="text-slate-500">Received by:</span>{" "}
            <strong>{c.received_by_name || c.raised_by_name || "—"}</strong>
          </p>
          {c.raised_by_name && c.raised_by_name !== c.received_by_name ? (
            <p>
              <span className="text-slate-500">Entered in ERP by:</span>{" "}
              <strong>{c.raised_by_name}</strong>
            </p>
          ) : null}
          <p>
            <span className="text-slate-500">Assigned to:</span>{" "}
            <strong>{c.assigned_to_name || "Not assigned"}</strong>
          </p>
          <p>
            <span className="text-slate-500">Deadline:</span>{" "}
            <strong>{c.deadline_date || "Not set"}</strong>
            {c.resolved_on_time ? (
              <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                Resolved on time (+1)
              </span>
            ) : null}
          </p>
          <p className="flex items-center gap-1 text-slate-600">
            <Clock3 className="h-3.5 w-3.5" />
            {c.status === "pending"
              ? `Pending for ${formatElapsed(complaintElapsedMs(c, now))}`
              : `Closed after ${formatElapsed(complaintElapsedMs(c, now))}`}
          </p>
        </div>
      </div>

      {c.status === "closed" ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
          <p className="flex items-center gap-1.5 font-bold text-emerald-800">
            <CheckCircle2 className="h-4 w-4" /> Solved on {fmtDate(c.resolution_date)} — closed by{" "}
            {c.closed_by_name}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-slate-800">{c.resolution}</p>
          <p className="mt-1 text-emerald-800">
            Parent&apos;s confirmation: {c.parent_consent_by}
            {c.parent_consent_mode ? ` (${CONSENT_MODE_LABELS[c.parent_consent_mode]})` : ""}
            {c.parent_consent_note ? ` — ${c.parent_consent_note}` : ""}
          </p>
          {c.remarks ? <p className="mt-1 text-slate-600">Remarks: {c.remarks}</p> : null}
        </div>
      ) : (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
          <strong>Pending</strong> — this complaint stays open until the Administrator closes it
          after the parent&apos;s permission is recorded.
        </div>
      )}

      <div>
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
          Permanent History
        </p>
        <ul>
          {(c.events ?? []).map((ev) => (
            <EventLine key={ev.id} ev={ev} />
          ))}
        </ul>
      </div>

      {c.can_add_note ? (
        <div className="flex flex-col gap-2 border-t border-slate-200 pt-3 sm:flex-row print:hidden">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a follow-up note (e.g. spoke to parent, student counselled)..."
            aria-label="Follow-up note"
            className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs"
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || note.trim().length < 2}
            onClick={() =>
              void run(() => addComplaintNote(c.id, note.trim()), "Follow-up note added.")
            }
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Add Note</span>
          </Button>
        </div>
      ) : null}

      {isAdmin && c.status === "pending" ? (
        <div className="space-y-3 border-t border-slate-200 pt-3 print:hidden">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-full sm:w-64">
              <Select
                label="Assign To"
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              >
                <option value="">Not assigned</option>
                {staff.map((s) => (
                  <option key={s.user_id} value={s.user_id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-full sm:w-44">
              <Input
                label="Resolution Deadline"
                type="date"
                value={deadlineDate}
                onChange={(e) => setDeadlineDate(e.target.value)}
              />
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={
                busy ||
                (assignee === (c.assigned_to_user_id ?? "") &&
                  deadlineDate === (c.deadline_date ?? ""))
              }
              onClick={() =>
                void run(
                  () =>
                    updateComplaint(c.id, {
                      ...(assignee
                        ? { assigned_to_user_id: assignee }
                        : { clear_assignment: true }),
                      ...(deadlineDate
                        ? { deadline_date: deadlineDate }
                        : { clear_deadline: true }),
                    }),
                  "Assignment & deadline saved.",
                )
              }
            >
              Save
            </Button>
            <Button size="sm" onClick={() => setShowClose((v) => !v)}>
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Close Complaint</span>
            </Button>
          </div>

          {showClose ? (
            <div className="space-y-3 rounded-lg border border-slate-300 bg-slate-50/60 p-3">
              <p className="text-xs font-bold text-slate-900">
                Close Complaint #{c.complaint_no} — requires the parent&apos;s permission
              </p>
              <div className="space-y-1.5">
                <label
                  htmlFor="close-resolution"
                  className="block text-[11px] font-semibold text-slate-600"
                >
                  Resolution
                </label>
                <textarea
                  id="close-resolution"
                  rows={3}
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                  placeholder="How was this solved? (e.g. Student counselled, now talking politely)"
                  className="w-full rounded-lg border border-slate-200 bg-white p-3 text-[13px]"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Date of Resolution"
                  type="date"
                  value={resolutionDate}
                  onChange={(e) => setResolutionDate(e.target.value)}
                />
                <Input
                  label="Remarks (optional)"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                />
              </div>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong>The parent has given permission to close this complaint</strong> — they
                  are satisfied with the resolution.
                </span>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Confirmed by (parent / guardian)"
                  value={consentBy}
                  onChange={(e) => setConsentBy(e.target.value)}
                  placeholder={c.guardian_name ? `Father — ${c.guardian_name}` : "e.g. Father — Mr. Sharma"}
                />
                <Select
                  label="How was it confirmed?"
                  value={consentMode}
                  onChange={(e) => setConsentMode(e.target.value as ComplaintConsentMode | "")}
                >
                  <option value="">Select...</option>
                  {(Object.keys(CONSENT_MODE_LABELS) as ComplaintConsentMode[]).map((k) => (
                    <option key={k} value={k}>
                      {CONSENT_MODE_LABELS[k]}
                    </option>
                  ))}
                </Select>
              </div>
              <Input
                label="Confirmation note (optional)"
                value={consentNote}
                onChange={(e) => setConsentNote(e.target.value)}
                placeholder="e.g. Called on 18/12 at 11:30, parent agreed"
              />
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setShowClose(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={busy || !closeReady}
                  onClick={() =>
                    void run(
                      () =>
                        closeComplaint(c.id, {
                          resolution: resolution.trim(),
                          resolution_date: resolutionDate,
                          remarks: remarks.trim(),
                          parent_consent_given: consent,
                          parent_consent_by: consentBy.trim(),
                          parent_consent_mode: consentMode as ComplaintConsentMode,
                          parent_consent_note: consentNote.trim(),
                        }),
                      `Complaint #${c.complaint_no} closed. The full history is saved permanently.`,
                    )
                  }
                >
                  {busy ? "Closing..." : "Confirm & Close Complaint"}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {isAdmin && c.status === "closed" ? (
        <div className="space-y-2 border-t border-slate-200 pt-3 print:hidden">
          {!showReopen ? (
            <Button size="sm" variant="secondary" onClick={() => setShowReopen(true)}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reopen Complaint</span>
            </Button>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="Why is it being reopened?"
                aria-label="Reopen reason"
                className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs"
              />
              <Button
                size="sm"
                variant="danger"
                disabled={busy || reopenReason.trim().length < 3}
                onClick={() =>
                  void run(
                    () => reopenComplaint(c.id, reopenReason.trim()),
                    `Complaint #${c.complaint_no} reopened. The earlier closure stays in its history.`,
                  )
                }
              >
                Confirm Reopen
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowReopen(false)}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </Card>
  );
}
