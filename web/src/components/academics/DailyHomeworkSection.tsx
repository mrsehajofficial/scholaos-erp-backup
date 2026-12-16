"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  StatCard,
} from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { notifyNotificationsChanged } from "@/lib/phase7-api";

export interface HomeworkTodayEntry {
  id: string;
  title: string;
  instructions: string;
  due_date: string;
  created_at: string;
}

export interface HomeworkSubjectStatus {
  class_subject_id: string;
  class_id: string;
  class_name: string;
  section_id: string;
  section_name: string;
  section_label: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  teacher_id: string;
  teacher_staff_id: string;
  teacher_name: string;
  teacher_phone: string;
  has_teacher_whatsapp: boolean;
  student_count: number;
  student_whatsapp_count: number;
  sent_today: boolean;
  is_overdue: boolean;
  alerted_today: boolean;
  today_entries: HomeworkTodayEntry[];
}

export interface HomeworkFeedItem {
  id: string;
  class_subject_id: string;
  section_label: string;
  class_name: string;
  section_name: string;
  subject_name: string;
  teacher_name: string;
  title: string;
  instructions: string;
  due_date: string;
  created_at: string;
}

export interface HomeworkDispatchLogItem {
  id: string;
  timestamp: string;
  kind: "student_homework" | "admin_missing_alert" | "teacher_missing_reminder" | "test_message";
  section_label: string;
  subject_name: string;
  teacher_name: string;
  recipient_count: number;
  sent_count: number;
  queued_count: number;
  failed_count: number;
  status: string;
  detail: string;
  preview_text: string;
}

export interface HomeworkWhatsAppPublicConfig {
  enabled: boolean;
  is_configured: boolean;
  provider: "meta_cloud" | "custom_webhook";
  meta_phone_number_id: string;
  has_meta_access_token: boolean;
  meta_api_version: string;
  webhook_url: string;
  has_webhook_api_key: boolean;
  daily_cutoff_time: string;
  daily_cutoff_label: string;
  auto_deadline_check_enabled: boolean;
  skip_sundays: boolean;
  admin_whatsapp_phone: string;
  default_country_code: string;
  last_cutoff_checked_date: string | null;
  last_cutoff_checked_at: string | null;
}

export interface DailyHomeworkTrackerResponse {
  target_date: string;
  school_timezone: string;
  school_local_time: string;
  school_local_time_label: string;
  daily_cutoff_time: string;
  daily_cutoff_label: string;
  is_past_cutoff: boolean;
  can_post_homework: boolean;
  can_manage_settings: boolean;
  summary: {
    total_subjects: number;
    sent_count: number;
    missing_count: number;
    overdue_count: number;
    completion_pct: number;
  };
  whatsapp_config: HomeworkWhatsAppPublicConfig;
  subject_statuses: HomeworkSubjectStatus[];
  recent_homework: HomeworkFeedItem[];
  dispatch_logs: HomeworkDispatchLogItem[];
}

function nextSchoolDayIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + (d.getDay() === 6 ? 2 : 1));
  return d.toISOString().slice(0, 10);
}

const LOG_KIND_LABEL: Record<string, string> = {
  student_homework: "Students WhatsApp Homework",
  admin_missing_alert: "Admin Missing-HW Alert",
  teacher_missing_reminder: "Teacher Missing-HW Reminder",
  test_message: "WhatsApp API Test",
};

export function DailyHomeworkSection({
  roleMode,
}: {
  roleMode: "teacher" | "admin" | "student";
}) {
  const [data, setData] = useState<DailyHomeworkTrackerResponse | null>(null);
  const [targetDate, setTargetDate] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<"compliance" | "send" | "history" | "settings">(
    roleMode === "admin" ? "compliance" : roleMode === "teacher" ? "send" : "history",
  );

  // Homework composer state
  const [selectedCsIds, setSelectedCsIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [dueDate, setDueDate] = useState(nextSchoolDayIso());
  const [sendWhatsapp, setSendWhatsapp] = useState(true);

  // Filters
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "missing" | "overdue" | "sent">("all");

  // Inline teacher phone editing
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editingPhoneVal, setEditingPhoneVal] = useState("");

  // Admin WhatsApp & Cutoff Settings state
  const [cfgEnabled, setCfgEnabled] = useState(false);
  const [cfgProvider, setCfgProvider] = useState<"meta_cloud" | "custom_webhook">("meta_cloud");
  const [cfgMetaPid, setCfgMetaPid] = useState("");
  const [cfgMetaToken, setCfgMetaToken] = useState("");
  const [cfgMetaVer, setCfgMetaVer] = useState("v21.0");
  const [cfgWebhookUrl, setCfgWebhookUrl] = useState("");
  const [cfgWebhookKey, setCfgWebhookKey] = useState("");
  const [cfgCutoff, setCfgCutoff] = useState("14:30");
  const [cfgAutoCheck, setCfgAutoCheck] = useState(true);
  const [cfgSkipSundays, setCfgSkipSundays] = useState(true);
  const [cfgAdminPhone, setCfgAdminPhone] = useState("");
  const [cfgCountryCode, setCfgCountryCode] = useState("91");
  const [testPhone, setTestPhone] = useState("");

  const loadTracker = useCallback(async (dateOverride?: string) => {
    setLoading(true);
    setError(null);
    try {
      const q = dateOverride ? `?target_date=${encodeURIComponent(dateOverride)}` : "";
      const res = await apiRequest<DailyHomeworkTrackerResponse>(
        `/academics/homework/daily-tracker${q}`,
      );
      setData(res);
      if (!dateOverride) {
        setTargetDate(res.target_date);
      }
      const wc = res.whatsapp_config;
      setCfgEnabled(wc.enabled);
      setCfgProvider(wc.provider);
      setCfgMetaPid(wc.meta_phone_number_id);
      setCfgMetaVer(wc.meta_api_version || "v21.0");
      setCfgWebhookUrl(wc.webhook_url);
      setCfgCutoff(wc.daily_cutoff_time || "14:30");
      setCfgAutoCheck(wc.auto_deadline_check_enabled);
      setCfgSkipSundays(wc.skip_sundays);
      setCfgAdminPhone(wc.admin_whatsapp_phone || "");
      setCfgCountryCode(wc.default_country_code || "91");

      // Auto-select first pending subject for teacher convenience if nothing selected
      if (roleMode === "teacher" && res.subject_statuses.length > 0) {
        setSelectedCsIds((prev) => {
          const validIds = new Set(res.subject_statuses.map((s) => s.class_subject_id));
          const kept = prev.filter((id) => validIds.has(id));
          if (kept.length > 0) return kept;
          const firstMissing = res.subject_statuses.find((s) => !s.sent_today);
          return [firstMissing ? firstMissing.class_subject_id : res.subject_statuses[0].class_subject_id];
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load daily homework tracker.");
    } finally {
      setLoading(false);
    }
  }, [roleMode]);

  useEffect(() => {
    void loadTracker();
  }, [loadTracker]);

  function toggleSubjectSelection(csId: string) {
    setSelectedCsIds((prev) =>
      prev.includes(csId) ? prev.filter((x) => x !== csId) : [...prev, csId],
    );
  }

  async function handleDispatchHomework(e: React.FormEvent) {
    e.preventDefault();
    if (selectedCsIds.length === 0) {
      setError("Select at least one Class & Subject to send homework.");
      return;
    }
    if (!title.trim()) {
      setError("Enter a homework topic or title.");
      return;
    }
    setBusy("dispatch");
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        posted_count: number;
        whatsapp_summary: {
          is_configured: boolean;
          total_recipients: number;
          sent_count: number;
          queued_count: number;
          status: string;
        };
      }>("/academics/homework/dispatch", {
        method: "POST",
        body: JSON.stringify({
          class_subject_ids: selectedCsIds,
          title: title.trim(),
          instructions: instructions.trim(),
          due_date: dueDate,
          send_whatsapp: sendWhatsapp,
        }),
      });
      setTitle("");
      setInstructions("");
      const ws = res.whatsapp_summary;
      const waNote = !sendWhatsapp
        ? "Saved on ERP portal only (WhatsApp skipped)."
        : ws.status === "sent"
          ? `Sent via WhatsApp API to ${ws.sent_count} student/parent number(s).`
          : ws.status === "queued_unconfigured"
            ? `Prepared for ${ws.total_recipients} student WhatsApp number(s) in ERP Dispatch Queue (enable WhatsApp API credentials in settings for live WhatsApp delivery).`
            : `WhatsApp status: ${ws.status} (${ws.sent_count}/${ws.total_recipients} delivered).`;
      setNotice(`Homework posted for ${res.posted_count} subject(s)! ${waNote}`);
      notifyNotificationsChanged();
      await loadTracker(targetDate || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send homework.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRunMissingCheck(force: boolean, singleCsId?: string) {
    setBusy(singleCsId ? `remind_${singleCsId}` : force ? "check_force" : "check_missing");
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        alerted_subjects: number;
        notified_teachers: number;
        notified_admins: number;
        message: string;
      }>("/academics/homework/check-missing", {
        method: "POST",
        body: JSON.stringify({
          force,
          class_subject_id: singleCsId || undefined,
          target_date: targetDate || undefined,
        }),
      });
      setNotice(res.message);
      notifyNotificationsChanged();
      await loadTracker(targetDate || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to dispatch missing-homework alerts.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveTeacherPhone(staffId: string) {
    setBusy(`phone_${staffId}`);
    setError(null);
    try {
      await apiRequest(`/academics/homework/teacher-phone/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({ phone: editingPhoneVal.trim() }),
      });
      setEditingStaffId(null);
      setEditingPhoneVal("");
      setNotice("Updated teacher WhatsApp phone number.");
      await loadTracker(targetDate || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update teacher phone.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteHomework(hwId: string) {
    if (!window.confirm("Delete this posted homework entry?")) return;
    setBusy(`del_${hwId}`);
    setError(null);
    try {
      await apiRequest(`/academics/homework/${hwId}`, { method: "DELETE" });
      setNotice("Homework entry deleted.");
      await loadTracker(targetDate || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete homework.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save_settings");
    setError(null);
    setNotice(null);
    try {
      await apiRequest("/academics/homework/whatsapp-settings", {
        method: "PUT",
        body: JSON.stringify({
          enabled: cfgEnabled,
          provider: cfgProvider,
          meta_phone_number_id: cfgMetaPid.trim(),
          meta_access_token: cfgMetaToken.trim() || undefined,
          meta_api_version: cfgMetaVer.trim() || "v21.0",
          webhook_url: cfgWebhookUrl.trim(),
          webhook_api_key: cfgWebhookKey.trim() || undefined,
          daily_cutoff_time: cfgCutoff.trim(),
          auto_deadline_check_enabled: cfgAutoCheck,
          skip_sundays: cfgSkipSundays,
          admin_whatsapp_phone: cfgAdminPhone.trim(),
          default_country_code: cfgCountryCode.trim() || "91",
        }),
      });
      setCfgMetaToken("");
      setCfgWebhookKey("");
      setNotice(
        `Homework cutoff (${cfgCutoff}) & WhatsApp API configuration saved. Automatic daily checks ${cfgAutoCheck ? "ACTIVE" : "PAUSED"}.`,
      );
      await loadTracker(targetDate || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save WhatsApp settings.");
    } finally {
      setBusy(null);
    }
  }

  async function handleTestWhatsApp() {
    setBusy("test_wa");
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        status: string;
        sent_count: number;
        last_detail: string;
      }>("/academics/homework/whatsapp-test", {
        method: "POST",
        body: JSON.stringify({
          to_phone: testPhone.trim() || cfgAdminPhone.trim() || undefined,
        }),
      });
      setNotice(
        res.status === "sent"
          ? "Test WhatsApp message delivered successfully!"
          : `Test logged (${res.status}): ${res.last_detail}`,
      );
      await loadTracker(targetDate || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "WhatsApp test failed.");
    } finally {
      setBusy(null);
    }
  }

  const classOptions = useMemo(() => {
    const names = new Set((data?.subject_statuses ?? []).map((s) => s.class_name));
    return Array.from(names);
  }, [data?.subject_statuses]);

  const filteredStatuses = useMemo(() => {
    const list = data?.subject_statuses ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((s) => {
      if (classFilter !== "all" && s.class_name !== classFilter) return false;
      if (statusFilter === "missing" && s.sent_today) return false;
      if (statusFilter === "overdue" && !s.is_overdue) return false;
      if (statusFilter === "sent" && !s.sent_today) return false;
      if (!q) return true;
      return (
        s.section_label.toLowerCase().includes(q) ||
        s.subject_name.toLowerCase().includes(q) ||
        s.teacher_name.toLowerCase().includes(q)
      );
    });
  }, [data?.subject_statuses, classFilter, statusFilter, search]);

  const selectedMetaList = useMemo(() => {
    const map = new Map((data?.subject_statuses ?? []).map((s) => [s.class_subject_id, s]));
    return selectedCsIds.map((id) => map.get(id)).filter(Boolean) as HomeworkSubjectStatus[];
  }, [data?.subject_statuses, selectedCsIds]);

  const previewSample = selectedMetaList[0];

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          roleMode === "admin"
            ? "Daily Homework & WhatsApp Compliance"
            : roleMode === "teacher"
              ? "Send Daily Homework (ERP + WhatsApp)"
              : "My Daily Homework"
        }
        subtitle={
          roleMode === "admin"
            ? "Track daily subject homework across all classes, dispatch via WhatsApp API, and automatically alert Admin & Teachers when homework is missed past cutoff"
            : roleMode === "teacher"
              ? "Send daily homework for your assigned subjects through ERP — automatically delivered to students on WhatsApp before the daily cutoff"
              : "Daily subject homework posted by your teachers"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {data ? (
              <Badge tone={data.is_past_cutoff && data.summary.missing_count > 0 ? "red" : "blue"}>
                Daily Cutoff: {data.daily_cutoff_label} • Now: {data.school_local_time_label}
              </Badge>
            ) : null}
            <input
              type="date"
              aria-label="Homework date"
              value={targetDate}
              onChange={(e) => {
                const v = e.target.value;
                setTargetDate(v);
                if (v) void loadTracker(v);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            />
          </div>
        }
      />

      {error ? <Alert title="Homework & WhatsApp Error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Daily Homework & WhatsApp" tone="success">
          {notice}
        </Alert>
      ) : null}

      {data ? (
        <>
          {roleMode === "teacher" && data.summary.missing_count > 0 ? (
            <Alert
              title={
                data.is_past_cutoff
                  ? `OVERDUE PAST ${data.daily_cutoff_label} CUTOFF — ${data.summary.missing_count} Subject(s) Missing Homework`
                  : `Daily Reminder — ${data.summary.missing_count} Assigned Subject(s) Pending Before ${data.daily_cutoff_label}`
              }
            >
              {data.is_past_cutoff
                ? "Today's homework cutoff has passed. Admin is notified on ERP & WhatsApp for any unsent subject — please send homework for your pending subjects immediately below."
                : `Send daily homework for all your assigned subjects before ${data.daily_cutoff_label} so students receive it on WhatsApp on time.`}
            </Alert>
          ) : null}

          {roleMode === "admin" && data.is_past_cutoff && data.summary.missing_count > 0 ? (
            <Alert title={`Cutoff Passed (${data.daily_cutoff_label}) — ${data.summary.missing_count} Subject(s) Have Not Sent Homework`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {data.summary.missing_count} allocated subject(s) have not sent homework to
                  students for {data.target_date}. Dispatch ERP + WhatsApp alerts to Admin and each
                  missing teacher now, or let the automatic cutoff scheduler handle it.
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => void handleRunMissingCheck(false)}
                    disabled={busy !== null}
                  >
                    {busy === "check_missing"
                      ? "Alerting..."
                      : "Alert Unnotified Teachers & Admin Now"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleRunMissingCheck(true)}
                    disabled={busy !== null}
                  >
                    {busy === "check_force" ? "Resending..." : "Force Re-Send All Reminders"}
                  </Button>
                </div>
              </div>
            </Alert>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard
              label={roleMode === "teacher" ? "My Assigned Subjects" : "Total Class Subjects"}
              value={data.summary.total_subjects}
            />
            <StatCard label="Sent Today" value={data.summary.sent_count} />
            <StatCard label="Pending / Missing" value={data.summary.missing_count} />
            <StatCard label="Overdue Past Cutoff" value={data.summary.overdue_count} />
            <StatCard label="Daily Completion" value={`${data.summary.completion_pct}%`} />
          </div>

          {/* Sub-navigation tabs */}
          {roleMode !== "student" ? (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
              {roleMode === "admin" ? (
                <Button
                  size="sm"
                  variant={subTab === "compliance" ? "primary" : "secondary"}
                  onClick={() => setSubTab("compliance")}
                >
                  Daily Subject Compliance ({data.subject_statuses.length})
                </Button>
              ) : null}
              {data.can_post_homework ? (
                <Button
                  size="sm"
                  variant={subTab === "send" ? "primary" : "secondary"}
                  onClick={() => setSubTab("send")}
                >
                  Send Daily Homework (ERP + WhatsApp)
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={subTab === "history" ? "primary" : "secondary"}
                onClick={() => setSubTab("history")}
              >
                Posted History &amp; WhatsApp Logs ({data.recent_homework.length})
              </Button>
              {data.can_manage_settings ? (
                <Button
                  size="sm"
                  variant={subTab === "settings" ? "primary" : "secondary"}
                  onClick={() => setSubTab("settings")}
                >
                  Cutoff Time &amp; WhatsApp API Settings
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* TAB 1: SEND DAILY HOMEWORK (TEACHER DEFAULT & ADMIN COMPOSER) */}
          {subTab === "send" && data.can_post_homework ? (
            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="space-y-4 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      1. Select Subject(s) &amp; Compose Today&apos;s Homework
                    </h3>
                    <p className="text-xs text-slate-500">
                      Click your subject card(s) below, write homework instructions, and send once —
                      ERP delivers it directly to students/parents on WhatsApp.
                    </p>
                  </div>
                  <Badge tone={data.whatsapp_config.is_configured ? "green" : "amber"}>
                    {data.whatsapp_config.is_configured
                      ? "WhatsApp API Live"
                      : "WhatsApp Queue Mode"}
                  </Badge>
                </div>

                {data.subject_statuses.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                    No subject allocations are currently assigned to your teacher profile.
                  </p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {data.subject_statuses.map((s) => {
                      const checked = selectedCsIds.includes(s.class_subject_id);
                      return (
                        <button
                          key={s.class_subject_id}
                          type="button"
                          onClick={() => toggleSubjectSelection(s.class_subject_id)}
                          className={`flex items-start justify-between gap-2 rounded-lg border p-3 text-left text-xs transition ${
                            checked
                              ? "border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/15"
                              : s.sent_today
                                ? "border-emerald-200 bg-emerald-50/40 hover:border-emerald-300"
                                : s.is_overdue
                                  ? "border-rose-300 bg-rose-50/50 hover:border-rose-400"
                                  : "border-slate-200 bg-white hover:border-slate-300"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900">
                              {s.section_label} • {s.subject_name}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              Teacher: {s.teacher_name} • {s.student_whatsapp_count}/
                              {s.student_count} WhatsApp #s
                            </div>
                            {s.today_entries[0] ? (
                              <div className="mt-1 truncate text-[11px] font-medium text-emerald-700">
                                Sent: {s.today_entries[0].title}
                              </div>
                            ) : null}
                          </div>
                          <Badge
                            tone={s.sent_today ? "green" : s.is_overdue ? "red" : "amber"}
                          >
                            {s.sent_today ? "Sent ✓" : s.is_overdue ? "Overdue" : "Pending"}
                          </Badge>
                        </button>
                      );
                    })}
                  </div>
                )}

                <form onSubmit={handleDispatchHomework} className="space-y-3 border-t border-slate-200 pt-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <Input
                        label="Homework Topic / Chapter Title"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Chapter 4 — Exercise 4.2 Q1 to Q8"
                        required
                      />
                    </div>
                    <div>
                      <Input
                        label="Submission Due Date"
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="hw-instructions"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Homework Instructions / Questions for Students
                    </label>
                    <textarea
                      id="hw-instructions"
                      rows={4}
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      placeholder="Write complete homework details that students & parents will receive on WhatsApp and ERP..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      required
                    />
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={sendWhatsapp}
                      onChange={(e) => setSendWhatsapp(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    Automatically send to all enrolled students / parents on WhatsApp via WhatsApp
                    API
                  </label>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="submit"
                      disabled={busy !== null || selectedCsIds.length === 0}
                    >
                      {busy === "dispatch"
                        ? "Sending Homework..."
                        : `Send Homework to ${selectedCsIds.length} Subject(s) (ERP + WhatsApp)`}
                    </Button>
                    {selectedCsIds.length > 1 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedCsIds(selectedCsIds.slice(0, 1))}
                      >
                        Reset Selection
                      </Button>
                    ) : null}
                  </div>
                </form>
              </Card>

              <Card className="space-y-3 bg-emerald-50/40">
                <h3 className="text-sm font-semibold text-slate-900">
                  Live WhatsApp Message Preview
                </h3>
                <p className="text-xs text-slate-500">
                  Exact message sent to{" "}
                  <strong>
                    {selectedMetaList.reduce((acc, s) => acc + s.student_whatsapp_count, 0)}
                  </strong>{" "}
                  student/parent WhatsApp number(s) across{" "}
                  <strong>{selectedMetaList.length}</strong> selected subject(s):
                </p>
                <div className="whitespace-pre-line rounded-xl border border-emerald-200 bg-white p-3.5 font-sans text-xs leading-relaxed text-slate-800 shadow-xs">
                  {`📚 *Cosmonaut International School — Daily Homework*
*Date:* ${targetDate || "Today"}
*Class & Section:* ${previewSample?.section_label ?? "Select Class"}
*Subject:* ${previewSample?.subject_name ?? "Select Subject"}
*Teacher:* ${previewSample?.teacher_name ?? "Teacher"}

*Topic:* ${title.trim() || "(Enter homework topic)"}
*Homework Details:*
${instructions.trim() || "(Enter homework instructions)"}

*Submission Due Date:* ${dueDate}`}
                </div>
              </Card>
            </div>
          ) : null}

          {/* TAB 2: ADMIN DAILY COMPLIANCE MATRIX */}
          {subTab === "compliance" && roleMode === "admin" ? (
            <Card className="space-y-3 p-0 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-56">
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search teacher, subject, class..."
                    />
                  </div>
                  <Select value={classFilter} onChange={(e) => setClassFilter(e.target.value)}>
                    <option value="all">All Classes</option>
                    {classOptions.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as "all" | "missing" | "overdue" | "sent")
                    }
                  >
                    <option value="all">All Subjects ({data.subject_statuses.length})</option>
                    <option value="missing">Missing Today ({data.summary.missing_count})</option>
                    <option value="overdue">
                      Overdue Past Cutoff ({data.summary.overdue_count})
                    </option>
                    <option value="sent">Sent Today ({data.summary.sent_count})</option>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => void handleRunMissingCheck(false)}
                    disabled={busy !== null}
                  >
                    {busy === "check_missing"
                      ? "Checking & Alerting..."
                      : "Run Cutoff Check & Notify Missing"}
                  </Button>
                </div>
              </div>

              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2.5 font-semibold">Class &amp; Section</th>
                    <th className="px-3 py-2.5 font-semibold">Subject</th>
                    <th className="px-3 py-2.5 font-semibold">Assigned Teacher</th>
                    <th className="px-3 py-2.5 font-semibold">Teacher WhatsApp #</th>
                    <th className="px-3 py-2.5 font-semibold">Students WA</th>
                    <th className="px-3 py-2.5 font-semibold">Today&apos;s Status</th>
                    <th className="px-3 py-2.5 font-semibold">Homework Sent</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredStatuses.map((s) => (
                    <tr
                      key={s.class_subject_id}
                      className={
                        s.sent_today
                          ? "bg-white"
                          : s.is_overdue
                            ? "bg-rose-50/40"
                            : "bg-amber-50/20"
                      }
                    >
                      <td className="px-3 py-2.5 font-medium text-slate-900">{s.section_label}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-800">{s.subject_name}</td>
                      <td className="px-3 py-2.5">{s.teacher_name}</td>
                      <td className="px-3 py-2.5">
                        {editingStaffId === s.teacher_staff_id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={editingPhoneVal}
                              onChange={(e) => setEditingPhoneVal(e.target.value)}
                              placeholder="10-digit WhatsApp #"
                              className="w-32 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                            <Button
                              size="sm"
                              onClick={() => void handleSaveTeacherPhone(s.teacher_staff_id)}
                              disabled={busy !== null}
                            >
                              Save
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setEditingStaffId(null)}
                            >
                              ×
                            </Button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStaffId(s.teacher_staff_id);
                              setEditingPhoneVal(s.teacher_phone || "");
                            }}
                            className="inline-flex items-center gap-1 text-left hover:underline"
                          >
                            {s.teacher_phone ? (
                              <span className="font-mono text-slate-700">{s.teacher_phone}</span>
                            ) : (
                              <span className="text-[11px] font-medium text-amber-700">
                                + Add WhatsApp #
                              </span>
                            )}
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-slate-600">
                        {s.student_whatsapp_count} / {s.student_count}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge
                            tone={s.sent_today ? "green" : s.is_overdue ? "red" : "amber"}
                          >
                            {s.sent_today
                              ? "Sent Today ✓"
                              : s.is_overdue
                                ? "Missed Cutoff"
                                : "Pending"}
                          </Badge>
                          {s.alerted_today && !s.sent_today ? (
                            <Badge tone="blue">Reminded</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="max-w-xs truncate px-3 py-2.5 text-slate-600">
                        {s.today_entries[0] ? s.today_entries[0].title : "— Not sent —"}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {!s.sent_today ? (
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy !== null}
                              onClick={() => void handleRunMissingCheck(true, s.class_subject_id)}
                            >
                              {busy === `remind_${s.class_subject_id}`
                                ? "Sending..."
                                : "Remind Teacher"}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setSelectedCsIds([s.class_subject_id]);
                                setSubTab("send");
                              }}
                            >
                              Post
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-emerald-700">Complete</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}

          {/* TAB 3: POSTED HOMEWORK HISTORY & WHATSAPP LOGS (ALSO STUDENT VIEW) */}
          {subTab === "history" || roleMode === "student" ? (
            <div className="space-y-4">
              {roleMode === "student" && data.subject_statuses.length > 0 ? (
                <Card className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Today&apos;s Subject Homework Status ({data.target_date})
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {data.subject_statuses.map((s) => (
                      <div
                        key={s.class_subject_id}
                        className={`rounded-lg border p-3 text-xs ${
                          s.sent_today
                            ? "border-emerald-200 bg-emerald-50/50"
                            : "border-slate-200 bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{s.subject_name}</span>
                          <Badge tone={s.sent_today ? "green" : "neutral"}>
                            {s.sent_today ? "Posted Today" : "No Homework Yet"}
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Teacher: {s.teacher_name}
                        </div>
                        {s.today_entries[0] ? (
                          <div className="mt-1.5 font-medium text-slate-800">
                            {s.today_entries[0].title}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </Card>
              ) : null}

              <Card className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Posted Homework Feed ({data.recent_homework.length})
                </h3>
                {data.recent_homework.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">No homework entries posted yet.</p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {data.recent_homework.map((hw) => (
                      <div
                        key={hw.id}
                        className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone="blue">
                              {hw.section_label} • {hw.subject_name}
                            </Badge>
                            <span className="font-semibold text-slate-900">{hw.title}</span>
                            <span className="text-[11px] text-slate-500">
                              by {hw.teacher_name}
                            </span>
                          </div>
                          {hw.instructions ? (
                            <p className="whitespace-pre-line text-slate-700">{hw.instructions}</p>
                          ) : null}
                          <p className="text-[11px] text-slate-500">
                            Posted: {new Date(hw.created_at).toLocaleString("en-IN")} • Submission
                            Due: <strong>{hw.due_date}</strong>
                          </p>
                        </div>
                        {data.can_post_homework ? (
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busy !== null}
                            onClick={() => void handleDeleteHomework(hw.id)}
                          >
                            Delete
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {roleMode !== "student" && data.dispatch_logs.length > 0 ? (
                <Card className="overflow-x-auto p-0">
                  <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-800">
                    WhatsApp API &amp; Missing-Homework Alert Log ({data.dispatch_logs.length})
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="px-3 py-2 font-semibold">Time</th>
                        <th className="px-3 py-2 font-semibold">Dispatch Type</th>
                        <th className="px-3 py-2 font-semibold">Class / Subject</th>
                        <th className="px-3 py-2 font-semibold">Teacher</th>
                        <th className="px-3 py-2 font-semibold">Recipients</th>
                        <th className="px-3 py-2 font-semibold">WhatsApp Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {data.dispatch_logs.map((lg) => (
                        <tr key={lg.id}>
                          <td className="px-3 py-2 text-slate-500">
                            {new Date(lg.timestamp).toLocaleString("en-IN")}
                          </td>
                          <td className="px-3 py-2">
                            <Badge
                              tone={
                                lg.kind === "student_homework"
                                  ? "green"
                                  : lg.kind === "test_message"
                                    ? "blue"
                                    : "red"
                              }
                            >
                              {LOG_KIND_LABEL[lg.kind] ?? lg.kind}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {lg.section_label} • {lg.subject_name}
                          </td>
                          <td className="px-3 py-2">{lg.teacher_name}</td>
                          <td className="px-3 py-2 tabular-nums">
                            {lg.sent_count > 0
                              ? `${lg.sent_count} / ${lg.recipient_count} sent`
                              : `${lg.recipient_count} number(s)`}
                          </td>
                          <td className="px-3 py-2 text-slate-600">{lg.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              ) : null}
            </div>
          ) : null}

          {/* TAB 4: ADMIN CUTOFF & WHATSAPP API SETTINGS */}
          {subTab === "settings" && data.can_manage_settings ? (
            <Card className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Daily Homework Cutoff Schedule &amp; WhatsApp Business API Configuration
                </h3>
                <p className="text-xs text-slate-500">
                  Configure the exact daily cutoff time (when missing homework triggers ERP +
                  WhatsApp alerts to Admin &amp; missing Teachers) and connect Official Meta
                  WhatsApp Cloud API or any WhatsApp Business HTTP Gateway.
                </p>
              </div>

              <form onSubmit={handleSaveSettings} className="space-y-4">
                <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-3">
                  <div>
                    <Input
                      label="Daily Homework Cutoff Time (24h HH:MM)"
                      type="time"
                      value={cfgCutoff}
                      onChange={(e) => setCfgCutoff(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Input
                      label="Admin WhatsApp Number (Missing-HW Alerts)"
                      value={cfgAdminPhone}
                      onChange={(e) => setCfgAdminPhone(e.target.value)}
                      placeholder="e.g. 9812351611 or +919812351611"
                    />
                  </div>
                  <div>
                    <Input
                      label="Default Country Code"
                      value={cfgCountryCode}
                      onChange={(e) => setCfgCountryCode(e.target.value)}
                      placeholder="91"
                    />
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={cfgAutoCheck}
                      onChange={(e) => setCfgAutoCheck(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    Automatically inform Admin (ERP + WhatsApp) &amp; remind Teachers (ERP +
                    WhatsApp) every day if subject homework is not sent before cutoff time
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={cfgSkipSundays}
                      onChange={(e) => setCfgSkipSundays(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    Skip Sundays automatically
                  </label>
                </div>

                <div className="space-y-3 rounded-lg border border-slate-200 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <input
                        type="checkbox"
                        checked={cfgEnabled}
                        onChange={(e) => setCfgEnabled(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300"
                      />
                      Enable Live Outbound WhatsApp API Delivery
                    </label>

                    <div className="w-64">
                      <Select
                        value={cfgProvider}
                        onChange={(e) =>
                          setCfgProvider(e.target.value as "meta_cloud" | "custom_webhook")
                        }
                      >
                        <option value="meta_cloud">Official Meta WhatsApp Cloud API</option>
                        <option value="custom_webhook">
                          Custom WhatsApp HTTP Gateway (WATI / Ultramsg / Evolution)
                        </option>
                      </Select>
                    </div>
                  </div>

                  {cfgProvider === "meta_cloud" ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Input
                        label="Meta Phone Number ID"
                        value={cfgMetaPid}
                        onChange={(e) => setCfgMetaPid(e.target.value)}
                        placeholder="e.g. 109283746510293"
                      />
                      <Input
                        label={`Meta Access Token ${data.whatsapp_config.has_meta_access_token ? "(Saved — leave blank to keep)" : ""}`}
                        type="password"
                        value={cfgMetaToken}
                        onChange={(e) => setCfgMetaToken(e.target.value)}
                        placeholder="EAAG..."
                      />
                      <Input
                        label="Graph API Version"
                        value={cfgMetaVer}
                        onChange={(e) => setCfgMetaVer(e.target.value)}
                        placeholder="v21.0"
                      />
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input
                        label="WhatsApp Gateway HTTPS Endpoint URL"
                        value={cfgWebhookUrl}
                        onChange={(e) => setCfgWebhookUrl(e.target.value)}
                        placeholder="https://api.your-whatsapp-gateway.com/send"
                      />
                      <Input
                        label={`API Key / Bearer Token ${data.whatsapp_config.has_webhook_api_key ? "(Saved — leave blank to keep)" : ""}`}
                        type="password"
                        value={cfgWebhookKey}
                        onChange={(e) => setCfgWebhookKey(e.target.value)}
                        placeholder="Optional API token"
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-3">
                  <Button type="submit" disabled={busy !== null}>
                    {busy === "save_settings" ? "Saving..." : "Save Cutoff & WhatsApp Settings"}
                  </Button>

                  <div className="flex flex-wrap items-end gap-2">
                    <div className="w-56">
                      <Input
                        label="Send Test WhatsApp To"
                        value={testPhone}
                        onChange={(e) => setTestPhone(e.target.value)}
                        placeholder={cfgAdminPhone || "Enter 10-digit WhatsApp #"}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy !== null}
                      onClick={() => void handleTestWhatsApp()}
                    >
                      {busy === "test_wa" ? "Testing..." : "Send Test WhatsApp"}
                    </Button>
                  </div>
                </div>
              </form>
            </Card>
          ) : null}
        </>
      ) : loading ? (
        <Card>
          <p className="py-8 text-center text-xs text-slate-500">
            Loading daily homework &amp; WhatsApp compliance tracker...
          </p>
        </Card>
      ) : null}
    </div>
  );
}
