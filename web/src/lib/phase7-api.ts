import { apiRequest } from "@/lib/api-client";

export interface NotificationItem {
  id: string;
  channel: string;
  category: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
}

export async function listMyNotifications(): Promise<NotificationItem[]> {
  return apiRequest<NotificationItem[]>("/notifications");
}

export async function getNotificationById(
  id: string,
): Promise<NotificationItem & { read_at?: string | null }> {
  return apiRequest<NotificationItem & { read_at?: string | null }>(`/notifications/${id}`);
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiRequest(`/notifications/${id}/read`, { method: "POST" });
  notifyNotificationsChanged();
}

export async function markNotificationUnread(id: string): Promise<void> {
  await apiRequest(`/notifications/${id}/unread`, { method: "POST" });
  notifyNotificationsChanged();
}

export async function deleteNotification(id: string): Promise<void> {
  await apiRequest(`/notifications/${id}`, { method: "DELETE" });
  notifyNotificationsChanged();
}

export interface UnreadSummary {
  unread: number;
  critical_unread?: number;
  latest_id: string | null;
  latest_title: string | null;
  latest_at: string | null;
  latest_category?: string | null;
}

export function getUnreadSummary() {
  return apiRequest<UnreadSummary>("/notifications/unread-count");
}

export async function markAllNotificationsRead() {
  const res = await apiRequest<{ marked: number }>("/notifications/read-all", { method: "POST" });
  notifyNotificationsChanged();
  return res;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  target_role: string;
  audience_label: string;
  published_by_name: string | null;
  created_at: string;
}

export function listSentAnnouncements() {
  return apiRequest<AnnouncementItem[]>("/notifications/announcements");
}

export function publishAnnouncement(payload: { title: string; body: string; target_role: string }) {
  return apiRequest<{ id: string; notified_users: number; audience_label: string }>(
    "/notifications/announcements",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function deleteAnnouncement(id: string) {
  return apiRequest<{ removed_notifications: number }>(`/notifications/announcements/${id}`, {
    method: "DELETE",
  });
}

/** Tell the header bell to refresh immediately. */
export function notifyNotificationsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("scholaos-notifications-changed"));
  }
}

export async function createAIConversation(): Promise<{ id: string }> {
  return apiRequest<{ id: string }>("/ai/conversations", { method: "POST" });
}

export async function askAIAssistant(
  conversationId: string,
  payload: { prompt: string; include_finance?: boolean },
): Promise<{
  answer: string;
  provider: string;
  verified_sources: string[];
}> {
  return apiRequest(`/ai/conversations/${conversationId}/ask`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
