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
  ["class_wise_syllabus", "Class Wise Syllabus"],
  ["printing_request", "Printing Requests"],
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

function fmtLabel(key: string): string {
  return key
    .replaceAll("_", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtPayloadValue(val: unknown): string {
  if (val === null || val === undefined || val === "") return "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (Array.isArray(val)) return val.map((x) => String(x)).join(", ") || "—";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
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
  const [viewItem, setViewItem] = useState<CentralApprovalItem | null>(null);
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
                  <th className="px-3 py-2.5 text-right font-semibold">Action</th>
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
                      {item.student_info ? (
                        <div className="mt-0.5 text-[11px] font-medium text-blue-700">
                          {item.student_info.full_name} ({item.student_info.admission_no})
                          {item.student_info.class_label
                            ? ` • ${item.student_info.class_label}`
                            : ""}
                        </div>
                      ) : null}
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
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setViewItem(item)}
                        >
                          View
                        </Button>
                        {item.status === "pending" ? (
                          <>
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
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Full Approval Details Modal */}
      {viewItem ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setViewItem(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="blue">{viewItem.type_label}</Badge>
                  <Badge
                    tone={
                      viewItem.status === "approved"
                        ? "green"
                        : viewItem.status === "rejected"
                          ? "red"
                          : "amber"
                    }
                  >
                    {viewItem.status.toUpperCase()}
                  </Badge>
                </div>
                <h3 className="text-base font-bold text-slate-900">{viewItem.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setViewItem(null)}
                className="cursor-pointer rounded-lg px-2.5 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>

            {viewItem.student_info ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-blue-800">
                  Student Details
                </p>
                <div className="grid gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <span className="text-slate-500">Student Name: </span>
                    <strong className="text-slate-900">{viewItem.student_info.full_name}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Admission No.: </span>
                    <strong className="text-slate-900">{viewItem.student_info.admission_no}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Class &amp; Section: </span>
                    <strong className="text-slate-900">
                      {viewItem.student_info.class_label || "—"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Father&apos;s Name: </span>
                    <strong className="text-slate-900">
                      {viewItem.student_info.father_name || "—"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Phone: </span>
                    <strong className="text-slate-900">
                      {viewItem.student_info.phone || "—"}
                    </strong>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs sm:grid-cols-2">
              <div>
                <span className="text-slate-500">Requested By: </span>
                <strong className="text-slate-900">
                  {viewItem.requested_by_name ?? "Staff"}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Requested At: </span>
                <strong className="text-slate-900">{fmtTime(viewItem.created_at)}</strong>
              </div>
              {viewItem.reviewed_by_name ? (
                <div>
                  <span className="text-slate-500">Reviewed By: </span>
                  <strong className="text-slate-900">{viewItem.reviewed_by_name}</strong>
                </div>
              ) : null}
              {viewItem.reviewed_at ? (
                <div>
                  <span className="text-slate-500">Reviewed At: </span>
                  <strong className="text-slate-900">{fmtTime(viewItem.reviewed_at)}</strong>
                </div>
              ) : null}
            </div>

            {viewItem.summary ? (
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  Summary / Reason
                </p>
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-800 whitespace-pre-wrap">
                  {viewItem.summary}
                </div>
              </div>
            ) : null}

            {viewItem.review_remark ? (
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  Admin Review Remark
                </p>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 whitespace-pre-wrap">
                  {viewItem.review_remark}
                </div>
              </div>
            ) : null}

            {viewItem.payload_json && Object.keys(viewItem.payload_json).length > 0 ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  All Submitted Details
                </p>
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-slate-100">
                      {Object.entries(viewItem.payload_json)
                        .filter(([k]) => !k.endsWith("_id") && k !== "academic_session_id")
                        .map(([k, v]) => (
                          <tr key={k} className="hover:bg-slate-50/70">
                            <th className="w-44 bg-slate-50 px-3 py-2 font-semibold text-slate-600 align-top">
                              {fmtLabel(k)}
                            </th>
                            <td className="px-3 py-2 text-slate-900 break-words whitespace-pre-wrap">
                              {fmtPayloadValue(v)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {viewItem.status === "pending" ? (
              <div className="space-y-3 border-t border-slate-200 pt-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Admin Remark (required to reject)
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    value={remarks[viewItem.id] ?? ""}
                    onChange={(e) =>
                      setRemarks((prev) => ({ ...prev, [viewItem.id]: e.target.value }))
                    }
                    placeholder="Enter reason or remark..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => setViewItem(null)}
                  >
                    Close
                  </Button>
                  <Button
                    variant="danger"
                    disabled={busyId === viewItem.id}
                    onClick={async () => {
                      await handleReview(viewItem, "reject");
                      setViewItem(null);
                    }}
                  >
                    Reject Request
                  </Button>
                  <Button
                    disabled={busyId === viewItem.id}
                    onClick={async () => {
                      await handleReview(viewItem, "approve");
                      setViewItem(null);
                    }}
                  >
                    Approve Request
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end border-t border-slate-200 pt-3">
                <Button variant="secondary" onClick={() => setViewItem(null)}>
                  Close
                </Button>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
