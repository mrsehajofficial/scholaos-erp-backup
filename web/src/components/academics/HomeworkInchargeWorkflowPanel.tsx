"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Send,
  ShieldAlert,
} from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, StatCard } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface TeacherPacketItem {
  class_subject_id: string;
  section_id: string;
  section_label: string;
  subject_name: string;
  incharge_name: string;
  text: string;
  no_homework: boolean;
  due_date: string;
  filled: boolean;
}

interface InchargeSubjectRow {
  class_subject_id: string;
  subject_name: string;
  teacher_name: string;
  collected: boolean;
  text: string;
  no_homework: boolean;
  due_date: string;
  submitted_at: string | null;
}

interface InchargeSectionRow {
  section_id: string;
  section_label: string;
  incharge_name: string;
  incharge_phone: string;
  incharge_user_id: string | null;
  total_subjects: number;
  collected_count: number;
  all_collected: boolean;
  sent: boolean;
  sent_at: string | null;
  sent_by_name: string;
  sent_to_phone: string;
  whatsapp_status: string;
  is_missed_deadline: boolean;
  penalty_applied: boolean;
  penalty_at: string | null;
  subjects?: InchargeSubjectRow[];
}

interface WorkflowState {
  target_date: string;
  final_deadline_time: string;
  final_deadline_label: string;
  is_past_final_deadline: boolean;
  is_admin: boolean;
  is_incharge: boolean;
  teacher_packet: {
    teacher_name: string;
    total_count: number;
    filled_count: number;
    all_filled: boolean;
    submitted: boolean;
    submitted_at: string | null;
    items: TeacherPacketItem[];
  } | null;
  incharge_sections: InchargeSectionRow[];
  admin_classes: InchargeSectionRow[];
  admin_summary: {
    total_classes: number;
    sent_count: number;
    pending_count: number;
    missed_count: number;
    penalties_count: number;
  } | null;
}

function fmtTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export function HomeworkInchargeWorkflowPanel({
  targetDate,
  roleMode,
}: {
  targetDate: string;
  roleMode: "admin" | "teacher" | "student";
}) {
  const [state, setState] = useState<WorkflowState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [localDrafts, setLocalDrafts] = useState<
    Record<string, { text: string; no_homework: boolean; due_date: string }>
  >({});
  const [overridePhones, setOverridePhones] = useState<Record<string, string>>({});

  const syncDrafts = useCallback((wf: WorkflowState) => {
    const next: Record<string, { text: string; no_homework: boolean; due_date: string }> = {};
    for (const it of wf.teacher_packet?.items ?? []) {
      next[it.class_subject_id] = {
        text: it.text,
        no_homework: it.no_homework,
        due_date: it.due_date,
      };
    }
    setLocalDrafts(next);
  }, []);

  const load = useCallback(async () => {
    if (roleMode === "student") return;
    setLoading(true);
    setError(null);
    try {
      const q = targetDate ? `?target_date=${encodeURIComponent(targetDate)}` : "";
      const wf = await apiRequest<WorkflowState>(`/academics/homework/workflow${q}`);
      setState(wf);
      syncDrafts(wf);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load homework workflow.");
    } finally {
      setLoading(false);
    }
  }, [targetDate, roleMode, syncDrafts]);

  useEffect(() => {
    void load();
  }, [load]);

  if (roleMode === "student") return null;

  async function saveAllHomework() {
    if (!state?.teacher_packet) return;
    setBusyKey("save_all");
    setError(null);
    setNotice(null);
    try {
      const itemsPayload = state.teacher_packet.items.map((item) => {
        const d = localDrafts[item.class_subject_id] ?? {
          text: item.text,
          no_homework: item.no_homework,
          due_date: item.due_date,
        };
        return {
          class_subject_id: item.class_subject_id,
          text: d.text,
          no_homework: d.no_homework,
          due_date: d.due_date || undefined,
        };
      });
      const wf = await apiRequest<
        WorkflowState & { notified_incharges?: number; missing_subjects?: string[] }
      >("/academics/homework/workflow/save-and-submit", {
        method: "POST",
        body: JSON.stringify({
          target_date: targetDate || undefined,
          items: itemsPayload,
        }),
      });
      setState(wf);
      syncDrafts(wf);
      if (wf.teacher_packet?.submitted) {
        setNotice(
          `All ${wf.teacher_packet.total_count} classes & subjects saved and sent to ${wf.notified_incharges ?? 0} Class Incharge(s) ✓`,
        );
      } else {
        const rem = wf.missing_subjects ?? [];
        setNotice(
          `Saved ${wf.teacher_packet?.filled_count ?? 0}/${wf.teacher_packet?.total_count ?? 0} drafts. Fill remaining (${rem.length}) to send to Class Incharges: ${rem.join(", ")}`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save homework.");
    } finally {
      setBusyKey(null);
    }
  }

  async function inchargeSend(sec: InchargeSectionRow, overrideIncomplete = false) {
    setBusyKey(`send_${sec.section_id}`);
    setError(null);
    setNotice(null);
    try {
      const wf = await apiRequest<
        WorkflowState & { last_dispatch?: { status: string; to_phone: string } }
      >("/academics/homework/workflow/incharge-send", {
        method: "POST",
        body: JSON.stringify({
          target_date: targetDate || undefined,
          section_id: sec.section_id,
          override_phone: (overridePhones[sec.section_id] ?? "").trim() || undefined,
          override_incomplete: overrideIncomplete,
        }),
      });
      setState(wf);
      setNotice(
        `Combined homework for ${sec.section_label} sent to WhatsApp (${wf.last_dispatch?.to_phone ?? sec.incharge_phone}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send combined homework.");
    } finally {
      setBusyKey(null);
    }
  }

  async function applyPenalties() {
    setBusyKey("penalties");
    setError(null);
    setNotice(null);
    try {
      const wf = await apiRequest<WorkflowState & { penalties_applied_now?: number }>(
        "/academics/homework/workflow/check-penalties",
        {
          method: "POST",
          body: JSON.stringify({ target_date: targetDate || undefined }),
        },
      );
      setState(wf);
      setNotice(
        `Deadline check complete — applied ${wf.penalties_applied_now ?? 0} new -1 behaviour penalty record(s).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply deadline penalties.");
    } finally {
      setBusyKey(null);
    }
  }

  if (loading && !state) {
    return (
      <Card className="p-4 text-xs text-slate-500">Loading homework collection workflow...</Card>
    );
  }

  if (!state) return null;

  const pkt = state.teacher_packet;

  return (
    <div className="space-y-4">
      {error ? <Alert title="Homework Workflow">{error}</Alert> : null}
      {notice ? (
        <Alert title="Homework Workflow" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* TEACHER: All-or-Nothing Subject Homework Packet */}
      {roleMode === "teacher" && pkt && pkt.total_count > 0 ? (() => {
        const localFilledCount = pkt.items.filter((it) => {
          const d = localDrafts[it.class_subject_id];
          if (!d) return it.filled;
          return d.no_homework || d.text.trim().length >= 2;
        }).length;
        const localAllFilled = localFilledCount === pkt.total_count;
        const isLocked = pkt.submitted;
        return (
        <Card className="space-y-3 border-blue-200">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                1. My Classes &amp; Subjects
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                {isLocked
                  ? "Today's homework has been submitted and locked for the day."
                  : (
                    <>
                      Fill homework for <strong>every class &amp; subject</strong> you teach, then
                      click <strong>Save</strong> once. Nothing is sent to any Class Incharge until
                      all <strong>{pkt.total_count}</strong> are filled.
                    </>
                  )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={isLocked ? "green" : localAllFilled ? "blue" : "amber"}>
                {isLocked
                  ? `Submitted & Locked ✓ (${fmtTime(pkt.submitted_at)})`
                  : `${localFilledCount} / ${pkt.total_count} Filled`}
              </Badge>
              <Button
                size="sm"
                disabled={isLocked || busyKey !== null}
                onClick={() => void saveAllHomework()}
              >
                <Send className="h-3.5 w-3.5" />
                <span>
                  {isLocked
                    ? "Locked for Today ✓"
                    : busyKey === "save_all"
                      ? "Saving..."
                      : localAllFilled
                        ? "Save & Submit All"
                        : `Save (${localFilledCount}/${pkt.total_count})`}
                </span>
              </Button>
            </div>
          </div>

          {isLocked ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
              Homework submitted and locked for today ({state.target_date}). It cannot be edited or
              re-submitted.
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            {pkt.items.map((item) => {
              const d = localDrafts[item.class_subject_id] ?? {
                text: item.text,
                no_homework: item.no_homework,
                due_date: item.due_date,
              };
              const isLocalFilled = d.no_homework || d.text.trim().length >= 2;
              return (
                <div
                  key={item.class_subject_id}
                  className={`space-y-2 rounded-lg border p-3 ${
                    isLocalFilled
                      ? "border-emerald-200 bg-emerald-50/30"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-slate-900">
                        {item.section_label} • {item.subject_name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Incharge: {item.incharge_name}
                      </p>
                    </div>
                    <Badge tone={isLocalFilled ? "green" : "amber"}>
                      {d.no_homework
                        ? "No HW ✓"
                        : item.filled
                          ? "Saved ✓"
                          : isLocalFilled
                            ? "Ready"
                            : "Pending"}
                    </Badge>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
                    <input
                      type="checkbox"
                      disabled={isLocked}
                      checked={d.no_homework}
                      onChange={(e) =>
                        setLocalDrafts((prev) => ({
                          ...prev,
                          [item.class_subject_id]: { ...d, no_homework: e.target.checked },
                        }))
                      }
                    />
                    <span>No Homework Today</span>
                  </label>

                  {!d.no_homework ? (
                    <textarea
                      rows={2}
                      disabled={isLocked}
                      value={d.text}
                      onChange={(e) =>
                        setLocalDrafts((prev) => ({
                          ...prev,
                          [item.class_subject_id]: { ...d, text: e.target.value },
                        }))
                      }
                      placeholder={`Write ${item.subject_name} homework for ${item.section_label}...`}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-600"
                    />
                  ) : null}

                  <div className="flex items-center justify-start gap-2">
                    <input
                      type="date"
                      disabled={isLocked}
                      min={new Date().toISOString().slice(0, 10)}
                      value={d.due_date}
                      onChange={(e) => {
                        const today = new Date().toISOString().slice(0, 10);
                        const nextVal = e.target.value && e.target.value < today ? today : e.target.value;
                        setLocalDrafts((prev) => ({
                          ...prev,
                          [item.class_subject_id]: { ...d, due_date: nextVal },
                        }));
                      }}
                      className="h-8 rounded-md border border-slate-300 bg-white px-2 text-[11px] disabled:bg-slate-100 disabled:text-slate-600"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
        );
      })() : null}

      {/* CLASS INCHARGE: Collected Subjects & Combine + Send to My WhatsApp */}
      {roleMode === "teacher" && state.incharge_sections.length > 0 ? (
        <div className="space-y-3">
          {state.incharge_sections.map((sec) => (
            <Card key={sec.section_id} className="space-y-3 border-emerald-200">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    2. Class Incharge Collection — {sec.section_label}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Once all <strong>{sec.total_subjects}</strong> subject teachers submit, click{" "}
                    <strong>Combine &amp; Send to My WhatsApp</strong> ({sec.incharge_phone || "No phone"})
                    so you can forward it to the class group.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    tone={
                      sec.sent ? "green" : sec.all_collected ? "blue" : "amber"
                    }
                  >
                    {sec.sent
                      ? `Sent ✓ (${fmtTime(sec.sent_at)})`
                      : `${sec.collected_count} / ${sec.total_subjects} Collected`}
                  </Badge>
                  <Button
                    size="sm"
                    disabled={!sec.all_collected || busyKey !== null}
                    onClick={() => void inchargeSend(sec, false)}
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>
                      {busyKey === `send_${sec.section_id}`
                        ? "Sending..."
                        : sec.sent
                          ? "Resend to My WhatsApp"
                          : "Combine & Send to My WhatsApp"}
                    </span>
                  </Button>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {(sec.subjects ?? []).map((subj) => (
                  <div
                    key={subj.class_subject_id}
                    className={`rounded-md border p-2.5 text-xs ${
                      subj.collected
                        ? "border-emerald-200 bg-emerald-50/40"
                        : "border-slate-200 bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{subj.subject_name}</span>
                      <Badge tone={subj.collected ? "green" : "amber"}>
                        {subj.collected ? "Ready ✓" : "Waiting"}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-500">{subj.teacher_name}</p>
                    {subj.collected ? (
                      <p className="mt-1 whitespace-pre-wrap text-[11px] text-slate-800">
                        {subj.no_homework ? "No homework today" : subj.text}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {/* ADMIN: Clean Class-Level Status Panel */}
      {roleMode === "admin" && state.admin_summary ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Class-Level Homework Status (Deadline: {state.final_deadline_label})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Tracks whether each class&apos;s Incharge sent the combined homework message. Past
                deadline classes receive an automatic <strong>-1 behaviour/performance</strong>{" "}
                deduction.
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={!state.is_past_final_deadline || busyKey !== null}
              onClick={() => void applyPenalties()}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>
                {busyKey === "penalties"
                  ? "Applying..."
                  : state.is_past_final_deadline
                    ? "Apply -1 Penalties for Missed Classes"
                    : `Deadline at ${state.final_deadline_label}`}
              </span>
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-5">
            <StatCard label="Total Classes" value={state.admin_summary.total_classes} />
            <StatCard label="Sent ✓" value={state.admin_summary.sent_count} />
            <StatCard label="Pending" value={state.admin_summary.pending_count} />
            <StatCard label="Missed Deadline" value={state.admin_summary.missed_count} />
            <StatCard label="-1 Penalties" value={state.admin_summary.penalties_count} />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2 font-semibold">Class &amp; Section</th>
                  <th className="px-3 py-2 font-semibold">Class Incharge</th>
                  <th className="px-3 py-2 font-semibold">Subjects Collected</th>
                  <th className="px-3 py-2 font-semibold">Incharge Status</th>
                  <th className="px-3 py-2 font-semibold">Penalty</th>
                  <th className="px-3 py-2 text-right font-semibold">Admin Override Send</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {state.admin_classes.map((c) => (
                  <tr
                    key={c.section_id}
                    className={
                      c.sent
                        ? "bg-white"
                        : c.is_missed_deadline
                          ? "bg-rose-50/50"
                          : "bg-amber-50/20"
                    }
                  >
                    <td className="px-3 py-2.5 font-bold text-slate-900">{c.section_label}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-slate-800">{c.incharge_name}</span>
                      {c.incharge_phone ? (
                        <span className="block font-mono text-[10px] text-slate-500">
                          {c.incharge_phone}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-slate-700">
                      {c.collected_count} / {c.total_subjects}
                    </td>
                    <td className="px-3 py-2.5">
                      {c.sent ? (
                        <Badge tone="green">
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3" />
                            Sent ✓ {fmtTime(c.sent_at)}
                          </span>
                        </Badge>
                      ) : c.is_missed_deadline ? (
                        <Badge tone="red">
                          <span className="inline-flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            Missed Deadline
                          </span>
                        </Badge>
                      ) : (
                        <Badge tone="amber">
                          <span className="inline-flex items-center gap-1">
                            <Clock3 className="h-3 w-3" />
                            Not Sent Yet
                          </span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {c.penalty_applied ? (
                        <Badge tone="red">-1 Applied</Badge>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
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
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busyKey !== null || c.collected_count === 0}
                          onClick={() => void inchargeSend(c, true)}
                        >
                          Send
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
