"use client";

import { ArrowLeft, Check, Copy, ExternalLink, Mail, MailOpen, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import {
  deleteNotification,
  getNotificationById,
  markNotificationRead,
  markNotificationUnread,
  type NotificationItem,
} from "@/lib/phase7-api";
import { getRoleWorkspaceConfig } from "@/lib/roles";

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

function resolveContextAction(
  item: NotificationItem,
  navIds: Set<string>,
  isAdmin: boolean,
): { tab: string; label: string } | null {
  if (item.category === "critical_alert") {
    const lower = `${item.title} ${item.body}`.toLowerCase();
    if (lower.includes("homework") && navIds.has("homework")) {
      return { tab: "homework", label: "Open Daily Homework Compliance" };
    }
    if (navIds.has("fees")) {
      return { tab: "fees", label: "Open Fee Excel Sync & Review Unmatched" };
    }
    if (navIds.has("students")) {
      return { tab: "students", label: "Open Student Records" };
    }
    return null;
  }
  if (item.category === "homework" && navIds.has("homework")) {
    return { tab: "homework", label: "Open Daily Homework Section" };
  }
  if (item.category === "approval") {
    if (isAdmin && navIds.has("approvals")) {
      return { tab: "approvals", label: "Open Approvals Queue" };
    }
    const lower = `${item.title} ${item.body}`.toLowerCase();
    if (lower.includes("syllabus") && navIds.has("syllabus")) {
      return { tab: "syllabus", label: "Open Syllabus" };
    }
    return null;
  }
  if (item.category === "syllabus" && navIds.has("syllabus")) {
    return { tab: "syllabus", label: "Open Syllabus" };
  }
  if (item.category === "fee") {
    if (navIds.has("fees")) return { tab: "fees", label: "Open Fee Management" };
    if (navIds.has("my_fees")) return { tab: "my_fees", label: "Open My Fees" };
  }
  if (item.category === "exam") {
    if (navIds.has("examination")) return { tab: "examination", label: "Open Examinations" };
    if (navIds.has("my_performance")) return { tab: "my_performance", label: "View Performance" };
  }
  if (item.category === "attendance") {
    if (navIds.has("attendance")) return { tab: "attendance", label: "Open Attendance" };
    if (navIds.has("my_attendance")) return { tab: "my_attendance", label: "Open My Attendance" };
  }
  if (item.category === "behaviour" && navIds.has("behaviour")) {
    return { tab: "behaviour", label: "Open Behaviour" };
  }
  return null;
}

export function NotificationDetailPage({ notificationId }: { notificationId: string }) {
  const { user } = useAuth();
  const router = useRouter();
  const [item, setItem] = useState<(NotificationItem & { read_at?: string | null }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roleConfig = getRoleWorkspaceConfig(user?.primary_role);
  const roleSlug = roleConfig.routeSlug;
  const backUrl = `/workspace/${roleSlug}?tab=notifications`;
  const isAdmin = Boolean(
    user &&
      (user.is_platform_admin ||
        user.primary_role === "super_admin" ||
        user.primary_role === "school_admin"),
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getNotificationById(notificationId)
      .then(async (data) => {
        if (cancelled) return;
        setItem(data);
        if (!data.is_read) {
          try {
            await markNotificationRead(data.id);
            if (!cancelled) {
              setItem((prev) => (prev ? { ...prev, is_read: true } : prev));
            }
          } catch {
            /* ignore read-mark error */
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load notification.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notificationId]);

  const contextAction = useMemo(() => {
    if (!item) return null;
    const navIds = new Set(roleConfig.navItems.map((n) => n.id));
    return resolveContextAction(item, navIds, isAdmin);
  }, [item, roleConfig.navItems, isAdmin]);

  async function toggleRead() {
    if (!item || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (item.is_read) {
        await markNotificationUnread(item.id);
        setItem({ ...item, is_read: false });
      } else {
        await markNotificationRead(item.id);
        setItem({ ...item, is_read: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update read status.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy() {
    if (!item || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(`${item.title}\n\n${item.body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore clipboard error */
    }
  }

  async function handleDelete() {
    if (!item || busy) return;
    if (!window.confirm("Delete this notification from your inbox?")) return;
    setBusy(true);
    setError(null);
    try {
      await deleteNotification(item.id);
      router.push(backUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete notification.");
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <p className="py-8 text-center text-xs text-slate-500">Loading notification...</p>
      </Card>
    );
  }

  if (error && !item) {
    return (
      <div className="space-y-4">
        <Button size="sm" variant="secondary" onClick={() => router.push(backUrl)}>
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
          Back to Notifications
        </Button>
        <Alert title="Notification unavailable">{error}</Alert>
      </div>
    );
  }

  if (!item) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="secondary" onClick={() => router.push(backUrl)}>
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
          Back to Notifications
        </Button>
        <Badge tone={item.is_read ? "neutral" : "blue"}>
          {item.is_read ? "Read" : "Unread"}
        </Badge>
      </div>

      {error ? <Alert title="Action failed">{error}</Alert> : null}
      {item.category === "critical_alert" ? (
        <Alert title="CRITICAL SYSTEM ALERT — Immediate Admin / Super Admin Review Required">
          One or more financial/student entries could not be matched to any existing ERP student
          record. Review the unmatched details below and verify Fees or Student Admissions.
        </Alert>
      ) : null}

      <Card
        className={`space-y-4 p-6 ${
          item.category === "critical_alert" ? "border-rose-300 border-l-4 border-l-rose-600" : ""
        }`}
      >
        <div className="space-y-2 border-b border-slate-200 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={item.category === "critical_alert" ? "red" : "blue"}>
              {CATEGORY_LABEL[item.category] ?? item.category}
            </Badge>
            <span className="text-xs text-slate-500">
              {new Date(item.created_at).toLocaleString("en-IN", {
                weekday: "short",
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
          <h1 className="text-lg font-bold text-slate-900">{item.title}</h1>
        </div>

        <div className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
          {item.body}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
          {contextAction ? (
            <Button
              size="sm"
              onClick={() => router.push(`/workspace/${roleSlug}?tab=${contextAction.tab}`)}
            >
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
              {contextAction.label}
            </Button>
          ) : null}
          {item.category === "critical_alert" &&
          roleConfig.navItems.some((n) => n.id === "students") ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => router.push(`/workspace/${roleSlug}?tab=students`)}
            >
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
              Open Student Directory
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void toggleRead()}>
            {item.is_read ? (
              <>
                <Mail className="mr-1.5 h-3.5 w-3.5" />
                Mark as Unread
              </>
            ) : (
              <>
                <MailOpen className="mr-1.5 h-3.5 w-3.5" />
                Mark as Read
              </>
            )}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void handleCopy()}>
            {copied ? (
              <>
                <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
                Copied
              </>
            ) : (
              <>
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Copy Text
              </>
            )}
          </Button>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => void handleDelete()}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Delete
          </Button>
        </div>
      </Card>
    </div>
  );
}
