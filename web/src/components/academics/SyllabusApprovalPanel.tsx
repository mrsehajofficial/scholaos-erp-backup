"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  getSyllabusMarkSettings,
  listSyllabusMarkRequests,
  reviewSyllabusMarkRequest,
  updateSyllabusMarkSettings,
  type SyllabusMarkRequestItem,
} from "@/lib/syllabus-api";

function fmt(ts: string) {
  try {
    return new Date(ts).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return ts;
  }
}

export function SyllabusApprovalPanel({ onChanged }: { onChanged?: () => void }) {
  const [requiresApproval, setRequiresApproval] = useState<boolean | null>(null);
  const [savingToggle, setSavingToggle] = useState(false);
  const [view, setView] = useState<"pending" | "all">("pending");
  const [items, setItems] = useState<SyllabusMarkRequestItem[]>([]);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, list] = await Promise.all([
        getSyllabusMarkSettings(),
        listSyllabusMarkRequests(view === "pending" ? "pending" : "all"),
      ]);
      setRequiresApproval(s.requires_approval);
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load approval requests.");
    }
  }, [view]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle() {
    if (requiresApproval === null) return;
    const next = !requiresApproval;
    if (
      !next &&
      items.some((i) => i.status === "pending") &&
      !window.confirm(
        "Turn off approval? Requests already waiting stay in the queue until you review them.",
      )
    ) {
      return;
    }
    setSavingToggle(true);
    setError(null);
    try {
      const res = await updateSyllabusMarkSettings(next);
      setRequiresApproval(res.requires_approval);
      setNotice(
        res.requires_approval
          ? "Approval is ON. Teacher syllabus marks now wait for Administrator approval."
          : "Approval is OFF. Teacher syllabus marks now apply immediately.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update setting.");
    } finally {
      setSavingToggle(false);
    }
  }

  async function review(item: SyllabusMarkRequestItem, action: "approve" | "reject") {
    const remark = (remarks[item.id] ?? "").trim();
    if (action === "reject" && !remark) {
      setError("Add a short reason before rejecting, so the teacher knows what to fix.");
      return;
    }
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      await reviewSyllabusMarkRequest(item.id, action, remark);
      setNotice(
        `${action === "approve" ? "Approved" : "Rejected"}: ${item.milestone_label} — ${item.chapter_title} (${item.class_name} ${item.section_name}).`,
      );
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to review request.");
    } finally {
      setBusyId(null);
    }
  }

  const pendingCount = items.filter((i) => i.status === "pending").length;

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Teacher Marking Approval</h3>
          <p className="text-xs text-slate-500">
            When on, every milestone a teacher marks waits here until an Administrator approves it.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2.5">
          <span className="text-xs font-medium text-slate-700">
            {requiresApproval ? "Approval required" : "Approval not required"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(requiresApproval)}
            aria-label="Require admin approval for syllabus marks"
            disabled={requiresApproval === null || savingToggle}
            onClick={() => void toggle()}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
              requiresApproval ? "bg-blue-600" : "bg-slate-300"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                requiresApproval ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
        </label>
      </div>

      {error ? <Alert title="Approval action failed">{error}</Alert> : null}
      {notice ? (
        <Alert title="Updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-3">
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
          {(
            [
              ["pending", `Waiting (${view === "pending" ? pendingCount : "…"})`],
              ["all", "History"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`rounded px-3 py-1 font-medium ${
                view === id ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <Button size="sm" variant="secondary" onClick={() => void load()}>
          Refresh
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="py-4 text-center text-xs text-slate-500">
          {view === "pending" ? "No marks are waiting for approval." : "No reviewed requests yet."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-semibold">Class / Subject</th>
                <th className="px-3 py-2 font-semibold">Chapter</th>
                <th className="px-3 py-2 font-semibold">Milestone</th>
                <th className="px-3 py-2 font-semibold">Teacher</th>
                <th className="px-3 py-2 font-semibold">
                  {view === "pending" ? "Remark" : "Outcome"}
                </th>
                {view === "pending" ? (
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((i) => (
                <tr key={i.id}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-900">
                      {i.class_name} – {i.section_name}
                    </div>
                    <div className="text-slate-500">{i.subject_name}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="text-slate-900">
                      Ch {i.chapter_number}: {i.chapter_title}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone="blue">{i.milestone_label}</Badge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="text-slate-900">{i.requested_by_name ?? "—"}</div>
                    <div className="text-slate-500">{fmt(i.created_at)}</div>
                    {i.teacher_note ? (
                      <div className="mt-0.5 italic text-slate-600">“{i.teacher_note}”</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    {view === "pending" ? (
                      <input
                        type="text"
                        maxLength={300}
                        value={remarks[i.id] ?? ""}
                        onChange={(e) => setRemarks((r) => ({ ...r, [i.id]: e.target.value }))}
                        placeholder="Required to reject"
                        className="w-44 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    ) : (
                      <div>
                        <Badge
                          tone={
                            i.status === "approved"
                              ? "green"
                              : i.status === "rejected"
                                ? "red"
                                : "amber"
                          }
                        >
                          {i.status}
                        </Badge>
                        {i.reviewed_by_name ? (
                          <div className="mt-0.5 text-slate-500">by {i.reviewed_by_name}</div>
                        ) : null}
                        {i.review_remark ? (
                          <div className="text-slate-600">{i.review_remark}</div>
                        ) : null}
                      </div>
                    )}
                  </td>
                  {view === "pending" ? (
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1.5">
                        <Button
                          size="sm"
                          disabled={busyId === i.id}
                          onClick={() => void review(i, "approve")}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busyId === i.id}
                          onClick={() => void review(i, "reject")}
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
  );
}
