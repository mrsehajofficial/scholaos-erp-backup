"use client";

import { CheckCircle2, Copy, RefreshCw, UserPlus } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface TeacherRegItem {
  id: string;
  full_name: string;
  phone: string;
  email: string;
  designation: string;
  department: string;
  qualification: string;
  gender: string;
  joining_date: string;
  cbse_registration_no?: string;
  cbse_teacher_id?: string;
  status: "pending" | "approved" | "rejected";
  employee_code?: string | null;
  rejection_reason?: string;
  submitted_at: string;
  reviewed_by?: string | null;
}

interface GeneratedCredentials {
  employee_code: string;
  school_code: string;
  email: string;
  temporary_password: string;
  whatsapp_status: string;
}

export function TeacherRegistrationsPanel() {
  const [items, setItems] = useState<TeacherRegItem[]>([]);
  const [counts, setCounts] = useState({ total: 0, pending: 0, approved: 0, rejected: 0 });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creds, setCreds] = useState<GeneratedCredentials | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        summary: { total: number; pending: number; approved: number; rejected: number };
        registrations: TeacherRegItem[];
      }>("/register/teacher-registrations");
      setCounts(res.summary);
      setItems(res.registrations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load teacher registrations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleApprove(id: string) {
    setBusyId(id);
    setError(null);
    setCreds(null);
    setCopied(false);
    try {
      const res = await apiRequest<{ credentials: GeneratedCredentials }>(
        `/register/teacher-registrations/${id}/approve`,
        { method: "POST" },
      );
      setCreds(res.credentials);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(id: string) {
    if (!rejectReason.trim()) {
      setError("Please enter a reason to reject this registration.");
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      await apiRequest(`/register/teacher-registrations/${id}/reject`, {
        method: "POST",
        body: JSON.stringify({ rejection_reason: rejectReason.trim() }),
      });
      setRejectingId(null);
      setRejectReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rejection failed.");
    } finally {
      setBusyId(null);
    }
  }

  const shareLink =
    typeof window !== "undefined" ? `${window.location.origin}/teacher-register` : "/teacher-register";

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-blue-600" />
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Teacher Self-Registrations ({counts.pending} Pending)
            </h2>
            <p className="text-xs text-slate-500">
              Share link:{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-blue-700">
                {shareLink}
              </code>
            </p>
          </div>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => void load()}>
          <RefreshCw className="mr-1 h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {error ? <Alert title="Registration notice">{error}</Alert> : null}

      {creds ? (
        <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-extrabold">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Teacher Approved &amp; Login Generated (WhatsApp: {creds.whatsapp_status})
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText(
                  `Employee ID: ${creds.employee_code}\nSchool Code: ${creds.school_code}\nEmail: ${creds.email}\nTemporary Password: ${creds.temporary_password}`,
                );
                setCopied(true);
              }}
            >
              <Copy className="mr-1 h-3 w-3" />
              {copied ? "Copied!" : "Copy"}
            </Button>
          </div>
          <div className="grid gap-1 font-mono text-[11px] sm:grid-cols-2">
            <div>Employee ID: <strong>{creds.employee_code}</strong></div>
            <div>School Code: <strong>{creds.school_code}</strong></div>
            <div>Email: <strong>{creds.email}</strong></div>
            <div>Temp Password: <strong>{creds.temporary_password}</strong></div>
          </div>
          <p className="text-[11px] text-emerald-800">
            Save or copy this password now — it is hashed securely and will not be shown again.
          </p>
        </div>
      ) : null}

      {loading ? (
        <p className="py-3 text-xs text-slate-500">Loading registrations...</p>
      ) : items.length === 0 ? (
        <p className="py-3 text-xs text-slate-500">
          No teacher registration requests yet. Share the form link above with new teachers.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-600">
                <th className="px-2.5 py-2">Name &amp; Designation</th>
                <th className="px-2.5 py-2">Phone &amp; Email</th>
                <th className="px-2.5 py-2">Qualification / CBSE ID</th>
                <th className="px-2.5 py-2">Status</th>
                <th className="px-2.5 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((r) => (
                <tr key={r.id}>
                  <td className="px-2.5 py-2">
                    <div className="font-bold text-slate-900">{r.full_name}</div>
                    <div className="text-[11px] text-slate-500">
                      {r.designation} • Joined {r.joining_date}
                    </div>
                  </td>
                  <td className="px-2.5 py-2">
                    <div className="font-mono text-[11px] text-slate-800">{r.phone}</div>
                    <div className="text-[11px] text-slate-500">{r.email}</div>
                  </td>
                  <td className="px-2.5 py-2">
                    <div>{r.qualification || "—"}</div>
                    {r.cbse_registration_no ? (
                      <div className="font-mono text-[10px] text-slate-500">
                        CBSE: {r.cbse_registration_no}
                      </div>
                    ) : null}
                    {r.status === "rejected" && r.rejection_reason ? (
                      <div className="mt-0.5 text-[11px] text-rose-700">
                        Reason: {r.rejection_reason}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-2">
                    {r.status === "approved" ? (
                      <Badge tone="green">Approved ({r.employee_code})</Badge>
                    ) : r.status === "rejected" ? (
                      <Badge tone="red">Rejected</Badge>
                    ) : (
                      <Badge tone="amber">Pending</Badge>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-right whitespace-nowrap">
                    {r.status === "pending" ? (
                      rejectingId === r.id ? (
                        <div className="flex flex-col items-end gap-1">
                          <input
                            type="text"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Reason for rejection..."
                            className="w-44 rounded border border-rose-300 bg-white px-2 py-1 text-[11px]"
                          />
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setRejectingId(null);
                                setRejectReason("");
                              }}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              disabled={busyId === r.id}
                              onClick={() => void handleReject(r.id)}
                            >
                              Confirm
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            disabled={busyId === r.id}
                            onClick={() => void handleApprove(r.id)}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyId === r.id}
                            onClick={() => {
                              setRejectingId(r.id);
                              setRejectReason("");
                            }}
                          >
                            Reject
                          </Button>
                        </div>
                      )
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        {r.reviewed_by || "Reviewed"}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
