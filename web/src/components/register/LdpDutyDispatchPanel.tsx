"use client";

import { CheckCircle2, Clock3, Send } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, StatCard } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface LdpDispatchClassRow {
  section_id: string;
  section_label: string;
  incharge_name: string;
  incharge_phone: string;
  has_duties: boolean;
  duty_count: number;
  subject: string;
  teacher_on_duty: string;
  sent: boolean;
  sent_at: string | null;
  sent_to_phone: string;
  whatsapp_status: string;
}

interface LdpDispatchStatusResponse {
  target_date: string;
  is_admin: boolean;
  summary: {
    total_classes: number;
    duties_ready_count: number;
    sent_count: number;
    pending_count: number;
  };
  classes: LdpDispatchClassRow[];
}

function fmtTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export function LdpDutyDispatchPanel() {
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<LdpDispatchStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [overridePhones, setOverridePhones] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<LdpDispatchStatusResponse>(
        `/register/ldp/dispatch-status?target_date=${encodeURIComponent(targetDate)}`,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load LDP dispatch status.");
    } finally {
      setLoading(false);
    }
  }, [targetDate]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSend(row: LdpDispatchClassRow) {
    setBusyId(row.section_id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<
        LdpDispatchStatusResponse & { last_dispatch?: { status: string; to_phone: string } }
      >("/register/ldp/dispatch-send", {
        method: "POST",
        body: JSON.stringify({
          section_id: row.section_id,
          target_date: targetDate,
          override_phone: (overridePhones[row.section_id] ?? "").trim() || undefined,
        }),
      });
      setData(res);
      setNotice(
        `LDP Duty message for ${row.section_label} sent to WhatsApp (${res.last_dispatch?.to_phone ?? row.incharge_phone}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send LDP duty message.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="space-y-3 border-blue-200 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            LDP Duty WhatsApp Dispatch &amp; Report
          </h3>
          <p className="text-xs text-slate-500">
            Send each class&apos;s LDP Duty Roster on WhatsApp (to Class Incharge or override
            number) and track which classes have been sent.
          </p>
        </div>
        <input
          type="date"
          value={targetDate}
          onChange={(e) => setTargetDate(e.target.value)}
          aria-label="LDP dispatch date"
          className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
        />
      </div>

      {error ? <Alert title="LDP Dispatch">{error}</Alert> : null}
      {notice ? (
        <Alert title="LDP Dispatch" tone="success">
          {notice}
        </Alert>
      ) : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <StatCard label="Total Classes" value={data.summary.total_classes} />
            <StatCard label="Duties Ready" value={data.summary.duties_ready_count} />
            <StatCard label="Sent ✓" value={data.summary.sent_count} />
            <StatCard label="Pending" value={data.summary.pending_count} />
          </div>

          <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600">
                <tr className="border-b border-slate-200">
                  <th className="px-3 py-2 font-semibold">Class &amp; Section</th>
                  <th className="px-3 py-2 font-semibold">Class Incharge</th>
                  <th className="px-3 py-2 font-semibold">Duties on {data.target_date}</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Send WhatsApp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.classes.map((c) => (
                  <tr
                    key={c.section_id}
                    className={c.sent ? "bg-white" : c.has_duties ? "bg-blue-50/30" : "bg-slate-50/30"}
                  >
                    <td className="px-3 py-2 font-bold text-slate-900">{c.section_label}</td>
                    <td className="px-3 py-2">
                      <span className="font-medium text-slate-800">{c.incharge_name}</span>
                      {c.incharge_phone ? (
                        <span className="block font-mono text-[10px] text-slate-500">
                          {c.incharge_phone}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {c.has_duties ? (
                        <span>
                          {c.duty_count} duties{c.subject ? ` • ${c.subject}` : ""}
                          {c.teacher_on_duty ? ` • ${c.teacher_on_duty}` : ""}
                        </span>
                      ) : (
                        <span className="text-slate-400">No duties for date</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {c.sent ? (
                        <Badge tone="green">
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3" />
                            Sent ✓ {fmtTime(c.sent_at)}
                          </span>
                        </Badge>
                      ) : (
                        <Badge tone="amber">
                          <span className="inline-flex items-center gap-1">
                            <Clock3 className="h-3 w-3" />
                            Pending
                          </span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {data.is_admin ? (
                          <Input
                            value={overridePhones[c.section_id] ?? ""}
                            onChange={(e) =>
                              setOverridePhones((prev) => ({
                                ...prev,
                                [c.section_id]: e.target.value,
                              }))
                            }
                            placeholder="Any WA # (optional)"
                            aria-label={`Override WhatsApp for ${c.section_label}`}
                          />
                        ) : null}
                        <Button
                          size="sm"
                          variant={c.sent ? "secondary" : "primary"}
                          disabled={busyId !== null}
                          onClick={() => void handleSend(c)}
                        >
                          <Send className="h-3 w-3" />
                          <span>
                            {busyId === c.section_id
                              ? "Sending..."
                              : c.sent
                                ? "Resend"
                                : "Send"}
                          </span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : loading ? (
        <p className="text-xs text-slate-500">Loading LDP dispatch report...</p>
      ) : null}
    </Card>
  );
}
