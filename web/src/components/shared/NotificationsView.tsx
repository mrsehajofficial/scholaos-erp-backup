"use client";

import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import { getRoleWorkspaceConfig } from "@/lib/roles";
import {
  deleteAnnouncement,
  listMyNotifications,
  listSentAnnouncements,
  markAllNotificationsRead,
  notifyNotificationsChanged,
  publishAnnouncement,
  type AnnouncementItem,
  type NotificationItem,
} from "@/lib/phase7-api";

const CATEGORY_LABEL: Record<string, string> = {
  critical_alert: "CRITICAL ALERT",
  announcement: "Announcement",
  message: "Message",
  attendance: "Attendance",
  fee: "Fees",
  exam: "Examination",
  syllabus: "Syllabus",
  homework: "Homework",
  approval: "Approval",
};

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const s = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function fullTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function NotificationsView({ canBroadcast }: { canBroadcast: boolean }) {
  const { user } = useAuth();
  const router = useRouter();
  const roleSlug = getRoleWorkspaceConfig(user?.primary_role).routeSlug;
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [sent, setSent] = useState<AnnouncementItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [targetRole, setTargetRole] = useState("all");
  const [publishing, setPublishing] = useState(false);
  const [search, setSearch] = useState("");
  const [readFilter, setReadFilter] = useState<"all" | "unread" | "critical" | "read">("all");
  const [tab, setTab] = useState<"inbox" | "sent">("inbox");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [rows, sentRows] = await Promise.all([
        listMyNotifications(),
        canBroadcast ? listSentAnnouncements().catch(() => []) : Promise.resolve([]),
      ]);
      setItems(rows);
      setSent(sentRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notifications.");
    } finally {
      setLoaded(true);
    }
  }, [canBroadcast]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener("scholaos-notifications-changed", onChange);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30000);
    return () => {
      window.removeEventListener("scholaos-notifications-changed", onChange);
      window.clearInterval(id);
    };
  }, [load]);

  const unread = items.filter((n) => !n.is_read).length;
  const criticalUnread = items.filter((n) => !n.is_read && n.category === "critical_alert").length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((n) => {
      if (readFilter === "unread" && n.is_read) return false;
      if (readFilter === "critical" && n.category !== "critical_alert") return false;
      if (readFilter === "read" && !n.is_read) return false;
      if (!q) return true;
      return n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q);
    });
  }, [items, search, readFilter]);

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPublishing(true);
    try {
      const res = await publishAnnouncement({
        title: title.trim(),
        body: body.trim(),
        target_role: targetRole,
      });
      setTitle("");
      setBody("");
      setNotice(
        res.notified_users > 0
          ? `Announcement sent to ${res.notified_users} ${res.audience_label.toLowerCase()} user(s).`
          : `Announcement saved, but no active ${res.audience_label.toLowerCase()} accounts exist yet to receive it.`,
      );
      await load();
      notifyNotificationsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish announcement.");
    } finally {
      setPublishing(false);
    }
  }

  function openItem(n: NotificationItem) {
    router.push(`/workspace/${roleSlug}/notifications/${n.id}`);
  }

  async function handleMarkAll() {
    try {
      await markAllNotificationsRead();
      setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mark all as read.");
    }
  }

  async function handleDelete(a: AnnouncementItem) {
    if (!window.confirm(`Withdraw "${a.title}"? It will be removed from every recipient's inbox.`)) {
      return;
    }
    try {
      const res = await deleteAnnouncement(a.id);
      setNotice(`Withdrawn. Removed from ${res.removed_notifications} inbox(es).`);
      await load();
      notifyNotificationsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to withdraw announcement.");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        subtitle={canBroadcast ? "Your inbox and school announcements" : "Your inbox"}
        actions={
          <div className="flex items-center gap-2">
            {criticalUnread > 0 ? (
              <Badge tone="red">{criticalUnread} CRITICAL</Badge>
            ) : null}
            <Badge tone={unread > 0 ? "red" : "neutral"}>{unread} unread</Badge>
            {unread > 0 ? (
              <Button size="sm" variant="secondary" onClick={() => void handleMarkAll()}>
                Mark all as read
              </Button>
            ) : null}
          </div>
        }
      />

      {error ? <Alert title="Notification error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Done" tone="success">
          {notice}
        </Alert>
      ) : null}

      {canBroadcast ? (
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">New Announcement</h3>
          <form onSubmit={handlePublish} className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <Input
                label="Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. School closed on Friday"
                minLength={3}
                maxLength={180}
                required
              />
            </div>
            <Select
              label="Send To"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
            >
              <option value="all">Everyone</option>
              <option value="staff">All Staff</option>
              <option value="teacher">Teachers</option>
              <option value="admin">Administration</option>
              <option value="student">Students</option>
              <option value="parent">Parents</option>
            </Select>
            <div className="space-y-1.5 md:col-span-3">
              <label htmlFor="ann-body" className="block text-sm font-medium text-slate-700">
                Message
              </label>
              <textarea
                id="ann-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={4}
                minLength={3}
                required
                placeholder="Write the full announcement..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div className="md:col-span-3">
              <Button type="submit" disabled={publishing}>
                {publishing ? "Sending..." : "Send Announcement"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {canBroadcast ? (
            <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
              {(
                [
                  ["inbox", `Inbox (${items.length})`],
                  ["sent", `Sent (${sent.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`rounded px-3 py-1 font-medium ${
                    tab === id ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <h3 className="text-sm font-semibold text-slate-900">Inbox</h3>
          )}
          {tab === "inbox" ? (
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notifications..."
                className="w-56 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                value={readFilter}
                onChange={(e) =>
                  setReadFilter(e.target.value as "all" | "unread" | "critical" | "read")
                }
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="all">All</option>
                <option value="unread">Unread</option>
                <option value="critical">Critical Alerts Only</option>
                <option value="read">Read</option>
              </select>
            </div>
          ) : null}
        </div>

        {tab === "inbox" ? (
          !loaded ? (
            <p className="py-6 text-center text-xs text-slate-500">Loading...</p>
          ) : filtered.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              {items.length === 0 ? "You have no notifications yet." : "No matching notifications."}
            </p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {filtered.map((n) => {
                const isCritical = n.category === "critical_alert";
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openItem(n)}
                      className={`flex w-full items-start gap-3 px-2 py-3 text-left transition-colors ${
                        isCritical
                          ? n.is_read
                            ? "border-l-4 border-l-rose-400 bg-rose-50/35 hover:bg-rose-50/70"
                            : "border-l-4 border-l-rose-600 bg-rose-50/85 hover:bg-rose-100/70"
                          : n.is_read
                            ? "hover:bg-slate-50"
                            : "bg-blue-50/40 hover:bg-slate-50"
                      }`}
                    >
                      <span
                        className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                          n.is_read
                            ? "bg-transparent"
                            : isCritical
                              ? "animate-pulse bg-rose-600"
                              : "bg-blue-600"
                        }`}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm ${
                              isCritical ? "text-rose-950" : "text-slate-900"
                            } ${n.is_read ? "font-medium" : "font-bold"}`}
                          >
                            {n.title}
                          </span>
                          <Badge tone={isCritical ? "red" : "neutral"}>
                            {CATEGORY_LABEL[n.category] ?? n.category}
                          </Badge>
                        </span>
                        <span
                          className={`mt-0.5 block line-clamp-2 text-xs ${
                            isCritical ? "text-rose-900/90" : "text-slate-600"
                          }`}
                        >
                          {n.body}
                        </span>
                      </span>
                      <span
                        className="shrink-0 text-[11px] text-slate-500"
                        title={fullTime(n.created_at)}
                      >
                        {timeAgo(n.created_at)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : sent.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">No announcements sent yet.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {sent.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{a.title}</span>
                    <Badge tone="blue">{a.audience_label}</Badge>
                  </div>
                  <p className="whitespace-pre-line text-xs text-slate-600">{a.body}</p>
                  <p className="text-[11px] text-slate-500">
                    {a.published_by_name ? `${a.published_by_name} • ` : ""}
                    {fullTime(a.created_at)}
                  </p>
                </div>
                <Button size="sm" variant="danger" onClick={() => void handleDelete(a)}>
                  Withdraw
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
