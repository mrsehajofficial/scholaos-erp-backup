"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

type AuditCategory = "all" | "marks" | "fees" | "people" | "auth" | "admin";
type ForensicsSubTab = "audit_stream" | "login_radar" | "active_sessions";

interface ForensicAuditEvent {
  id: string;
  actor_email: string;
  actor_role: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  ip_address: string;
  request_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  metadata_json: Record<string, unknown>;
  severity: "critical" | "high" | "normal";
  created_at: string;
}

interface LoginForensicItem {
  id: string;
  email: string;
  outcome: string;
  ip_address: string;
  user_agent: string;
  risk_flags: string[];
  created_at: string;
}

interface ActiveSessionForensicItem {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: string;
  client_type: string;
  device_info: string;
  origin_ip: string;
  last_ip: string;
  ip_change_count: number;
  risk_level: string;
  mfa_verified: boolean;
  is_current_session: boolean;
  last_seen_at: string;
  created_at: string;
}

interface ForensicsOverviewResponse {
  generated_at: string;
  kpis: {
    total_audit_events: number;
    login_attempts_24h: number;
    failed_logins_24h: number;
    active_sessions_now: number;
    mark_and_exam_mutations: number;
    fee_and_finance_mutations: number;
    locked_or_flagged_users: number;
  };
  active_sessions: ActiveSessionForensicItem[];
  login_forensics: LoginForensicItem[];
  audit_stream: ForensicAuditEvent[];
}

function formatTs(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export function SuperAdminForensicsPanel() {
  const [subTab, setSubTab] = useState<ForensicsSubTab>("audit_stream");
  const [category, setCategory] = useState<AuditCategory>("all");
  const [search, setSearch] = useState("");
  const [livePoll, setLivePoll] = useState(true);
  const [data, setData] = useState<ForensicsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<ForensicAuditEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadForensics = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        qs.set("category", category);
        qs.set("limit", "150");
        if (search.trim()) qs.set("search", search.trim());
        const res = await apiRequest<ForensicsOverviewResponse>(
          `/audit/forensics/overview?${qs.toString()}`,
        );
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load forensic security feed.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [category, search],
  );

  useEffect(() => {
    void loadForensics(false);
  }, [loadForensics]);

  useEffect(() => {
    if (!livePoll) return;
    const timer = window.setInterval(() => {
      void loadForensics(true);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [livePoll, loadForensics]);

  async function handleKillSession(sess: ActiveSessionForensicItem) {
    if (!window.confirm(`Force-terminate active session for ${sess.full_name} (${sess.email})?`)) {
      return;
    }
    setBusySessionId(sess.id);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/audit/forensics/sessions/${sess.id}/kill`, { method: "POST" });
      setNotice(`Terminated session for ${sess.full_name} (${sess.last_ip}).`);
      await loadForensics(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to terminate session.");
    } finally {
      setBusySessionId(null);
    }
  }

  async function handleKillAllOthers() {
    if (
      !window.confirm(
        "Emergency Lockdown: Force-logout every active user across Web & Mobile except your current Super Admin session?",
      )
    ) {
      return;
    }
    setBusySessionId("all");
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ terminated_count: number }>(
        "/audit/forensics/sessions/kill-others",
        { method: "POST" },
      );
      setNotice(`Emergency purge complete: ${res.terminated_count} active session(s) terminated.`);
      await loadForensics(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Emergency session purge failed.");
    } finally {
      setBusySessionId(null);
    }
  }

  function handleExportForensicsCsv() {
    if (!data) return;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header =
      "Timestamp,Severity,Actor Email,Actor Role,Action,Resource Type,Resource ID,IP Address,Before State,After State\n";
    const rows = data.audit_stream
      .map((e) =>
        [
          esc(e.created_at),
          esc(e.severity.toUpperCase()),
          esc(e.actor_email),
          esc(e.actor_role),
          esc(e.action),
          esc(e.resource_type),
          esc(e.resource_id),
          esc(e.ip_address),
          esc(e.before_state ? JSON.stringify(e.before_state) : ""),
          esc(e.after_state ? JSON.stringify(e.after_state) : ""),
        ].join(","),
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `SuperAdmin_Forensic_Audit_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const kpis = data?.kpis;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Live Security & Forensic Audit Trail"
          subtitle="Super Admin–exclusive immutable PostgreSQL ledger of login IPs, failed attempts, mark edits, fee edits, and active sessions"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={livePoll ? "green" : "neutral"}>
            {livePoll ? "LIVE RADAR • 10s" : "PAUSED"}
          </Badge>
          <Button size="sm" variant="secondary" onClick={() => setLivePoll((v) => !v)}>
            {livePoll ? "Pause Auto-Refresh" : "Resume Live Stream"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void loadForensics(false)}>
            Refresh Now
          </Button>
          <Button size="sm" variant="secondary" onClick={handleExportForensicsCsv} disabled={!data}>
            Export Forensic CSV
          </Button>
        </div>
      </div>

      {error ? <Alert title="Security forensics error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Security action executed" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Card className="space-y-1 p-3.5">
          <p className="text-[11px] font-medium text-slate-500">
            Immutable Audit Events
          </p>
          <p className="text-xl font-bold tabular-nums text-slate-900">
            {kpis?.total_audit_events ?? 0}
          </p>
          <p className="text-[11px] text-slate-500">Append-only DB trigger</p>
        </Card>
        <Card className="space-y-1 p-3.5">
          <p className="text-[11px] font-medium text-slate-500">
            Logins (Last 24h)
          </p>
          <p className="text-xl font-bold tabular-nums text-slate-900">
            {kpis?.login_attempts_24h ?? 0}
          </p>
          <p
            className={`text-[11px] font-medium ${
              (kpis?.failed_logins_24h ?? 0) > 0 ? "text-rose-600" : "text-slate-500"
            }`}
          >
            Failed: {kpis?.failed_logins_24h ?? 0}
          </p>
        </Card>
        <Card className="space-y-1 p-3.5">
          <p className="text-[11px] font-medium text-slate-500">
            Live Active Sessions
          </p>
          <p className="text-xl font-bold tabular-nums text-blue-600">
            {kpis?.active_sessions_now ?? 0}
          </p>
          <p className="text-[11px] text-slate-500">Web &amp; mobile tokens</p>
        </Card>
        <Card className="space-y-1 p-3.5">
          <p className="text-[11px] font-medium text-slate-500">
            Mark &amp; Exam Edits
          </p>
          <p className="text-xl font-bold tabular-nums text-slate-900">
            {kpis?.mark_and_exam_mutations ?? 0}
          </p>
          <p className="text-[11px] text-slate-500">Drafts, entries &amp; publishes</p>
        </Card>
        <Card className="space-y-1 p-3.5">
          <p className="text-[11px] font-medium text-slate-500">
            Fee &amp; Finance Edits
          </p>
          <p className="text-xl font-bold tabular-nums text-slate-900">
            {kpis?.fee_and_finance_mutations ?? 0}
          </p>
          <p className="text-[11px] text-slate-500">Receipts, concessions &amp; refunds</p>
        </Card>
        <Card className="space-y-1 p-3.5">
          <p className="text-[11px] font-medium text-slate-500">
            Flagged / Locked Users
          </p>
          <p
            className={`text-xl font-bold tabular-nums ${
              (kpis?.locked_or_flagged_users ?? 0) > 0
                ? "text-amber-600"
                : "text-slate-900"
            }`}
          >
            {kpis?.locked_or_flagged_users ?? 0}
          </p>
          <p className="text-[11px] text-slate-500">3+ failed logins or disabled</p>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: "audit_stream", label: `Forensic Action Stream (${data?.audit_stream.length ?? 0})` },
              { id: "login_radar", label: `Login IP & Brute-Force Radar (${data?.login_forensics.length ?? 0})` },
              { id: "active_sessions", label: `Active Sessions & Kill Switch (${data?.active_sessions.length ?? 0})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                subTab === t.id
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by actor email, IP address, action, resource..."
          className="w-72 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
        />
      </div>

      {subTab === "audit_stream" ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: "All Events" },
                  { id: "marks", label: "Marks & Exams" },
                  { id: "fees", label: "Fees & Finance" },
                  { id: "people", label: "Students & Staff" },
                  { id: "auth", label: "Auth & Sessions" },
                  { id: "admin", label: "RBAC & Settings" },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                    category === cat.id
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">
              Last synced: {data ? formatTs(data.generated_at) : "—"}
            </p>
          </div>

          {loading && !data ? (
            <p className="py-6 text-xs text-slate-500">Loading forensic audit ledger...</p>
          ) : (data?.audit_stream.length ?? 0) === 0 ? (
            <p className="py-6 text-xs text-slate-500">No audit events match the selected filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Timestamp</th>
                    <th className="px-3 py-2 font-semibold">Severity</th>
                    <th className="px-3 py-2 font-semibold">Actor</th>
                    <th className="px-3 py-2 font-semibold">Action</th>
                    <th className="px-3 py-2 font-semibold">Target Resource</th>
                    <th className="px-3 py-2 font-semibold">Client IP</th>
                    <th className="px-3 py-2 text-right font-semibold">Forensic Diff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data?.audit_stream.map((ev) => (
                    <tr key={ev.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500">
                        {formatTs(ev.created_at)}
                      </td>
                      <td className="px-3 py-2">
                        <Badge
                          tone={
                            ev.severity === "critical"
                              ? "red"
                              : ev.severity === "high"
                                ? "amber"
                                : "neutral"
                          }
                        >
                          {ev.severity.toUpperCase()}
                        </Badge>
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-medium text-slate-900">
                          {ev.actor_email}
                        </p>
                        <p className="text-[11px] text-slate-500">{ev.actor_role}</p>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] font-semibold text-blue-700">
                        {ev.action}
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{ev.resource_type}</span>
                        {ev.resource_id ? (
                          <span className="ml-1 font-mono text-[11px] text-slate-400">
                            #{ev.resource_id.slice(0, 8)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] tabular-nums">
                        {ev.ip_address}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setSelectedEvent(ev)}
                        >
                          Inspect Payload
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : subTab === "login_radar" ? (
        <Card className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold">Authentication &amp; IP Anomaly Log</h3>
            <p className="text-xs text-slate-500">
              Every successful login, wrong password attempt, lockout trigger, MFA challenge, and IP risk flag.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2 font-semibold">Timestamp</th>
                  <th className="px-3 py-2 font-semibold">Outcome</th>
                  <th className="px-3 py-2 font-semibold">Attempted Account</th>
                  <th className="px-3 py-2 font-semibold">Source IP</th>
                  <th className="px-3 py-2 font-semibold">Risk Flags</th>
                  <th className="px-3 py-2 font-semibold">Device / User-Agent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.login_forensics ?? []).map((le) => (
                  <tr key={le.id}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500">
                      {formatTs(le.created_at)}
                    </td>
                    <td className="px-3 py-2">
                      <Badge
                        tone={
                          le.outcome === "success"
                            ? "green"
                            : le.outcome.includes("mfa")
                              ? "amber"
                              : "red"
                        }
                      >
                        {le.outcome}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {le.email}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] tabular-nums">{le.ip_address}</td>
                    <td className="px-3 py-2">
                      {le.risk_flags.length === 0 ? (
                        <span className="text-slate-400">Clean</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {le.risk_flags.map((rf, i) => (
                            <Badge key={i} tone="red">
                              {rf}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="max-w-xs truncate px-3 py-2 text-slate-500" title={le.user_agent}>
                      {le.user_agent}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Live Active Sessions Across Web &amp; Mobile</h3>
              <p className="text-xs text-slate-500">
                Inspect live IP bindings and terminate compromised or unauthorized sessions instantly.
              </p>
            </div>
            <Button
              size="sm"
              variant="danger"
              disabled={busySessionId === "all"}
              onClick={() => void handleKillAllOthers()}
            >
              {busySessionId === "all" ? "Purging..." : "Force-Logout Everyone Else"}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2 font-semibold">User</th>
                  <th className="px-3 py-2 font-semibold">Role</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Origin IP → Last IP</th>
                  <th className="px-3 py-2 font-semibold">Risk</th>
                  <th className="px-3 py-2 font-semibold">Last Active</th>
                  <th className="px-3 py-2 text-right font-semibold">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.active_sessions ?? []).map((sess) => (
                  <tr key={sess.id}>
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-900">
                        {sess.full_name}
                      </p>
                      <p className="text-[11px] text-slate-500">{sess.email}</p>
                    </td>
                    <td className="px-3 py-2">{sess.role}</td>
                    <td className="px-3 py-2 uppercase">{sess.client_type}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">
                      {sess.origin_ip} → {sess.last_ip}
                      {sess.ip_change_count > 0 ? (
                        <span className="ml-1 text-amber-600">({sess.ip_change_count} hop)</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <Badge
                        tone={
                          sess.risk_level === "high"
                            ? "red"
                            : sess.risk_level === "medium"
                              ? "amber"
                              : "green"
                        }
                      >
                        {sess.risk_level}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500">
                      {formatTs(sess.last_seen_at)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {sess.is_current_session ? (
                        <Badge tone="blue">Your Session</Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busySessionId === sess.id}
                          onClick={() => void handleKillSession(sess)}
                        >
                          {busySessionId === sess.id ? "Killing..." : "Kill Session"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {selectedEvent ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Forensic Audit Payload Diff"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedEvent(null);
          }}
        >
          <div className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-mono text-sm font-bold text-slate-900">
                    {selectedEvent.action}
                  </h3>
                  <Badge
                    tone={
                      selectedEvent.severity === "critical"
                        ? "red"
                        : selectedEvent.severity === "high"
                          ? "amber"
                          : "neutral"
                    }
                  >
                    {selectedEvent.severity.toUpperCase()}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Actor: <strong>{selectedEvent.actor_email}</strong> ({selectedEvent.actor_role}) • IP:{" "}
                  <span className="font-mono">{selectedEvent.ip_address}</span> •{" "}
                  {formatTs(selectedEvent.created_at)}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setSelectedEvent(null)}>
                Close
              </Button>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Before State (Previous DB Values)
                </p>
                <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                  {selectedEvent.before_state
                    ? JSON.stringify(selectedEvent.before_state, null, 2)
                    : "// No previous state (new record or action)"}
                </pre>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  After State (Committed DB Values)
                </p>
                <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                  {selectedEvent.after_state
                    ? JSON.stringify(selectedEvent.after_state, null, 2)
                    : "// No after-state payload"}
                </pre>
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600">
              Event UUID: {selectedEvent.id} • Resource: {selectedEvent.resource_type}
              {selectedEvent.resource_id ? ` (${selectedEvent.resource_id})` : ""}
              {selectedEvent.request_id ? ` • Request ID: ${selectedEvent.request_id}` : ""}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
