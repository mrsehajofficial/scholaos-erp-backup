import { apiRequest } from "@/lib/api-client";

export interface TeacherBehaviourCategory {
  key: string;
  label: string;
  score_delta: number;
}

export interface TeacherBehaviourItem {
  id: string;
  staff_id: string;
  staff_name: string;
  employee_code: string;
  record_date: string;
  category: string;
  category_label: string;
  score_delta: number;
  reason: string;
  details: string;
  notification_sent: boolean;
  created_at: string;
}

export interface TeacherDeadlineItem {
  id: string;
  staff_id: string;
  staff_name: string;
  section_id: string | null;
  section_name: string | null;
  subject_id: string | null;
  subject_name: string | null;
  title: string;
  deadline_date: string;
  is_completed: boolean;
  is_overdue: boolean;
  penalty: number;
  completed_at: string | null;
  notes: string;
  change_request_status?: "none" | "pending" | "approved" | "rejected";
  requested_action?: "edit" | "delete" | null;
  requested_title?: string | null;
  requested_deadline_date?: string | null;
  change_request_reason?: string;
  created_at: string;
}

export interface TeacherProgressionPoint {
  date: string;
  day: number;
  delta: number;
  score: number;
}

export interface TeacherLeaderboardRow {
  rank: number;
  staff_id: string;
  staff_name: string;
  employee_code: string;
  designation: string;
  is_me: boolean;
  leaves_count: number;
  cl_allowance: number;
  chargeable_leaves: number;
  leave_score: number;
  missed_deadlines_count: number;
  total_deadlines_count: number;
  syllabus_score: number;
  complaints_resolved_on_time: number;
  complaint_score: number;
  uniform_score: number;
  english_score: number;
  misbehaviour_score: number;
  exceptional_score: number;
  behaviour_score: number;
  total_score: number;
  progression: TeacherProgressionPoint[];
}

export interface TeacherLeaderboardResponse {
  month: string;
  period_start: string;
  period_end: string;
  cl_allowance: number;
  is_current_month: boolean;
  leaderboard: TeacherLeaderboardRow[];
  my_staff_id: string | null;
}

export interface TeacherYearlyMonthPoint {
  month: string;
  month_num: number;
  label: string;
  leaves_count: number;
  leave_score: number;
  syllabus_score: number;
  behaviour_score: number;
  complaint_score: number;
  total_score: number;
}

export interface TeacherYearlyTrendResponse {
  year: number;
  staff_id: string | null;
  staff_name: string;
  employee_code?: string;
  trend: "increasing" | "decreasing" | "flat";
  yearly_total?: number;
  months: TeacherYearlyMonthPoint[];
}

export const getTeacherYearlyTrend = (staffId?: string, year?: number) => {
  const qs = new URLSearchParams();
  if (staffId) qs.set("staff_id", staffId);
  if (year) qs.set("year", String(year));
  const q = qs.toString();
  return apiRequest<TeacherYearlyTrendResponse>(
    `/teacher-performance/yearly${q ? `?${q}` : ""}`,
  );
};

export const getTeacherLeaderboard = (month?: string) =>
  apiRequest<TeacherLeaderboardResponse>(
    month
      ? `/teacher-performance/leaderboard?month=${encodeURIComponent(month)}`
      : "/teacher-performance/leaderboard",
  );

export const listTeacherBehaviour = (month?: string, staffId?: string) => {
  const qs = new URLSearchParams();
  if (month) qs.set("month", month);
  if (staffId) qs.set("staff_id", staffId);
  const q = qs.toString();
  return apiRequest<{
    month: string;
    categories: TeacherBehaviourCategory[];
    items: TeacherBehaviourItem[];
  }>(`/teacher-performance/behaviour${q ? `?${q}` : ""}`);
};

export const createTeacherBehaviour = (payload: {
  staff_id: string;
  record_date: string;
  category: string;
  reason: string;
  details?: string;
}) =>
  apiRequest<TeacherBehaviourItem>("/teacher-performance/behaviour", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const deleteTeacherBehaviour = (recordId: string) =>
  apiRequest<void>(`/teacher-performance/behaviour/${encodeURIComponent(recordId)}`, {
    method: "DELETE",
  });

export const listTeacherDeadlines = (month?: string, staffId?: string) => {
  const qs = new URLSearchParams();
  if (month) qs.set("month", month);
  if (staffId) qs.set("staff_id", staffId);
  const q = qs.toString();
  return apiRequest<{ month: string; items: TeacherDeadlineItem[] }>(
    `/teacher-performance/deadlines${q ? `?${q}` : ""}`,
  );
};

export const createTeacherDeadline = (payload: {
  staff_id?: string;
  section_id?: string;
  subject_id?: string;
  title: string;
  deadline_date: string;
  notes?: string;
}) =>
  apiRequest<TeacherDeadlineItem>("/teacher-performance/deadlines", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const toggleTeacherDeadlineComplete = (deadlineId: string) =>
  apiRequest<TeacherDeadlineItem>(
    `/teacher-performance/deadlines/${encodeURIComponent(deadlineId)}/complete`,
    { method: "POST" },
  );

export const deleteTeacherDeadline = (deadlineId: string) =>
  apiRequest<void>(`/teacher-performance/deadlines/${encodeURIComponent(deadlineId)}`, {
    method: "DELETE",
  });

export const requestTeacherDeadlineChange = (
  deadlineId: string,
  payload: {
    action: "edit" | "delete";
    requested_title?: string;
    requested_deadline_date?: string;
    reason: string;
  },
) =>
  apiRequest<TeacherDeadlineItem>(
    `/teacher-performance/deadlines/${encodeURIComponent(deadlineId)}/request-change`,
    { method: "POST", body: JSON.stringify(payload) },
  );

export const reviewTeacherDeadlineChange = (
  deadlineId: string,
  payload: { decision: "approve" | "reject"; admin_note?: string },
) =>
  apiRequest<TeacherDeadlineItem | { status: string; id: string }>(
    `/teacher-performance/deadlines/${encodeURIComponent(deadlineId)}/review-change`,
    { method: "POST", body: JSON.stringify(payload) },
  );
