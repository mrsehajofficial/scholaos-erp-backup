import { apiRequest } from "@/lib/api-client";

export type ComplaintStatus = "pending" | "closed";
export type ComplaintConsentMode = "in_person" | "phone" | "written" | "whatsapp";

export const CONSENT_MODE_LABELS: Record<ComplaintConsentMode, string> = {
  in_person: "In person",
  phone: "Phone call",
  written: "Written / signed",
  whatsapp: "WhatsApp",
};

export interface ComplaintEventRecord {
  id: string;
  event_type: "registered" | "assigned" | "updated" | "note" | "closed" | "reopened";
  actor_name: string;
  actor_role: string;
  note: string;
  data: Record<string, unknown>;
  created_at: string | null;
}

export interface ComplaintRecord {
  id: string;
  complaint_no: number;
  complaint_date: string;
  student_id: string | null;
  student_name: string;
  class_label: string;
  admission_no: string;
  guardian_name: string;
  complaint_details: string;
  raised_by_name: string;
  received_by_user_id?: string | null;
  received_by_name: string;
  assigned_to_user_id: string | null;
  assigned_to_name: string;
  status: ComplaintStatus;
  resolution: string;
  resolution_date: string | null;
  deadline_date?: string | null;
  resolved_on_time?: boolean;
  remarks: string;
  parent_consent_given: boolean;
  parent_consent_by: string;
  parent_consent_mode: ComplaintConsentMode | "";
  parent_consent_note: string;
  closed_by_name: string;
  closed_at: string | null;
  created_at?: string | null;
  reopen_count: number;
  days_open: number;
  can_close: boolean;
  can_reopen: boolean;
  can_add_note: boolean;
  events?: ComplaintEventRecord[];
}

export interface ComplaintListResponse {
  complaints: ComplaintRecord[];
  summary: { total: number; pending: number; closed: number; reopened: number };
  is_admin: boolean;
  can_view_all: boolean;
}

export interface ComplaintLookups {
  students: Array<{
    id: string;
    full_name: string;
    admission_no: string;
    class_label: string;
    guardian_name: string;
  }>;
  staff: Array<{ user_id: string; name: string; role: string }>;
}

export function listComplaints(
  params: {
    status?: ComplaintStatus;
    q?: string;
    student_id?: string;
    include_events?: boolean;
  } = {},
) {
  const sp = new URLSearchParams();
  if (params.status) sp.set("status", params.status);
  if (params.q) sp.set("q", params.q);
  if (params.student_id) sp.set("student_id", params.student_id);
  if (params.include_events) sp.set("include_events", "true");
  const qs = sp.toString();
  return apiRequest<ComplaintListResponse>(`/register/complaints${qs ? `?${qs}` : ""}`);
}

export function getComplaint(id: string) {
  return apiRequest<ComplaintRecord>(`/register/complaints/${id}`);
}

export function getComplaintLookups(q = "") {
  return apiRequest<ComplaintLookups>(
    `/register/complaints/lookups${q ? `?q=${encodeURIComponent(q)}` : ""}`,
  );
}

export function createComplaint(payload: {
  complaint_date?: string;
  student_id?: string | null;
  student_name?: string;
  class_label?: string;
  complaint_details: string;
  assigned_to_user_id?: string | null;
  received_by_user_id?: string | null;
  received_by_name?: string;
  deadline_date?: string | null;
}) {
  return apiRequest<ComplaintRecord>("/register/complaints", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function addComplaintNote(id: string, note: string) {
  return apiRequest<ComplaintRecord>(`/register/complaints/${id}/notes`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export function updateComplaint(
  id: string,
  payload: {
    assigned_to_user_id?: string | null;
    clear_assignment?: boolean;
    deadline_date?: string | null;
    clear_deadline?: boolean;
    complaint_details?: string;
    remarks?: string;
  },
) {
  return apiRequest<ComplaintRecord>(`/register/complaints/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function closeComplaint(
  id: string,
  payload: {
    resolution: string;
    resolution_date?: string;
    remarks?: string;
    parent_consent_given: boolean;
    parent_consent_by: string;
    parent_consent_mode: ComplaintConsentMode;
    parent_consent_note?: string;
  },
) {
  return apiRequest<ComplaintRecord>(`/register/complaints/${id}/close`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function reopenComplaint(id: string, reason: string) {
  return apiRequest<ComplaintRecord>(`/register/complaints/${id}/reopen`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}
