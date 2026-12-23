"use client";

import React, { useCallback, useEffect, useState } from "react";
import { TeacherRegistrationsPanel } from "@/components/admin/TeacherRegistrationsPanel";
import { Alert, Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import {
  listApprovals,
  reviewApprovalItem,
  type CentralApprovalItem,
} from "@/lib/approvals-api";

const TYPE_OPTIONS: Array<[string, string]> = [
  ["all", "All Types"],
  ["syllabus_mark", "Syllabus Milestones"],
  ["attendance_correction", "Attendance Corrections"],
  ["behaviour_record", "Student Behaviour"],
  ["fee_concession", "Fee Concessions"],
  ["payment_void", "Receipt Cancellations"],
  ["certificate_issue", "Certificates / TC"],
  ["gatepass_issue", "Student Gatepasses"],
];

function fmtTime(iso: string) {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function AdminApprovalsSection() {
  const [statusFilter, setStatusFilter] = useState<"pending" | "approved" | "rejected" | "all">(
    "pending",
  );
  const [typeFilter, setTypeFilter] = useState("all");
  const [items, setItems] = useState<CentralApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listApprovals(statusFilter, typeFilter);
      setItems(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load approval requests.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, typeFilter]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener("scholaos-approvals-changed", onChange);
    return () => window.removeEventListener("scholaos-approvals-changed", onChange);
  }, [load]);

  async function handleReview(item: CentralApprovalItem, action: "approve" | "reject") {
    const remark = (remarks[item.id] ?? "").trim();
    if (action === "reject" && !remark) {
      setError("Add a short reason before rejecting so the staff member knows why.");
      return;
    }
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      await reviewApprovalItem(item.source, item.id, action, remark);
      setNotice(
        `${action === "approve" ? "Approved" : "Rejected"} ${item.type_label}: ${item.title}`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to review request.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Admin Approvals"
        subtitle="Review sensitive changes across syllabus, attendance corrections, behaviour, fees, certificates, and gatepasses"
        actions={
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        }
      />

      {error ? <Alert title="Approval error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      <TeacherRegistrationsPanel />

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
            {(
              [
                ["pending", "Waiting"],
                ["approved", "Approved"],
                ["rejected", "Rejected"],
                ["all", "All"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStatusFilter(id)}
                className={`rounded px-3 py-1.5 font-medium ${
                  statusFilter === id ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by request type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            {TYPE_OPTIONS.map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <p className="py-6 text-center text-xs text-slate-500">Loading approvals...</p>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">
            {statusFilter === "pending"
              ? "No requests are waiting for approval."
              : "No matching approval records."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2.5 font-semibold">Type</th>
                  <th className="px-3 py-2.5 font-semibold">Request</th>
                  <th className="px-3 py-2.5 font-semibold">Requested By</th>
                  <th className="px-3 py-2.5 font-semibold">
                    {statusFilter === "pending" ? "Remark" : "Outcome"}
                  </th>
                  {statusFilter === "pending" ? (
                    <th className="px-3 py-2.5 text-right font-semibold">Action</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {items.map((item) => (
                  <tr key={`${item.source}-${item.id}`} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge tone="blue">{item.type_label}</Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{item.title}</div>
                      {item.summary ? (
                        <div className="mt-0.5 text-slate-600">{item.summary}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-medium text-slate-900">
                        {item.requested_by_name ?? "Staff"}
                      </div>
                      <div className="text-slate-500">{fmtTime(item.created_at)}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      {item.status === "pending" ? (
                        <input
                          type="text"
                          maxLength={300}
                          value={remarks[item.id] ?? ""}
                          onChange={(e) =>
                            setRemarks((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          placeholder="Required to reject"
                          className="w-44 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        />
                      ) : (
                        <div className="space-y-0.5">
                          <Badge tone={item.status === "approved" ? "green" : "red"}>
                            {item.status}
                          </Badge>
                          {item.reviewed_by_name ? (
                            <div className="text-slate-500">by {item.reviewed_by_name}</div>
                          ) : null}
                          {item.review_remark ? (
                            <div className="text-slate-600">{item.review_remark}</div>
                          ) : null}
                        </div>
                      )}
                    </td>
                    {statusFilter === "pending" ? (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            disabled={busyId === item.id}
                            onClick={() => void handleReview(item, "approve")}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busyId === item.id}
                            onClick={() => void handleReview(item, "reject")}
                          >
                            Reject
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
