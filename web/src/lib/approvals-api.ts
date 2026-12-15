import { apiRequest } from "@/lib/api-client";

export interface ApprovalSummary {
  pending_count: number;
  by_type: Record<string, number>;
}

export interface CentralApprovalItem {
  id: string;
  source: "central" | "syllabus";
  request_type: string;
  type_label: string;
  title: string;
  summary: string;
  status: "pending" | "approved" | "rejected";
  requested_by_name: string | null;
  reviewed_by_name: string | null;
  review_remark: string;
  created_at: string;
  reviewed_at: string | null;
}

export function getApprovalsSummary() {
  return apiRequest<ApprovalSummary>("/approvals/summary");
}

export function listApprovals(
  status: "pending" | "approved" | "rejected" | "all" = "pending",
  requestType = "all",
) {
  const sp = new URLSearchParams({ status, request_type: requestType });
  return apiRequest<CentralApprovalItem[]>(`/approvals?${sp.toString()}`);
}

export async function reviewApprovalItem(
  source: "central" | "syllabus",
  id: string,
  action: "approve" | "reject",
  remark = "",
) {
  const res = await apiRequest<{ id: string; status: string }>(
    `/approvals/${source}/${id}/${action}`,
    { method: "POST", body: JSON.stringify({ remark }) },
  );
  notifyApprovalsChanged();
  return res;
}

export function notifyApprovalsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("scholaos-approvals-changed"));
    window.dispatchEvent(new Event("scholaos-notifications-changed"));
  }
}
