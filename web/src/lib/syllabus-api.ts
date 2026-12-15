import { apiRequest } from "@/lib/api-client";

export interface SyllabusClassOption {
  id: string;
  name: string;
  numeric_order: number;
}

export interface SyllabusSubjectOption {
  id: string;
  code: string;
  name: string;
  subject_type: string;
}

export interface SyllabusSectionOption {
  id: string;
  name: string;
}

export interface SyllabusTeacherOption {
  id: string;
  full_name: string;
  designation: string;
  specialization: string;
}

export interface SyllabusAssignedTeacher {
  teacher_id: string;
  teacher_name: string;
  designation: string;
  section_id: string | null;
  section_name: string;
  source: string;
}

export type SyllabusScheduleScopeLevel = "default" | "school" | "class" | "class_subject";

export interface SyllabusSemesterSchedule {
  academic_session_id: string;
  class_id: string | null;
  subject_id: string | null;
  scope_level: SyllabusScheduleScopeLevel;
  session_name: string;
  session_start_date: string;
  session_end_date: string;
  sem1_start_date: string;
  sem1_end_date: string;
  sem2_start_date: string;
  sem2_end_date: string;
  sem1_total_days: number;
  sem2_total_days: number;
  current_semester: 1 | 2;
  today: string;
  is_customized: boolean;
}

export interface SyllabusSectionMilestoneState {
  section_id: string;
  section_name: string;
  teacher_display: string;
  reading_completed: boolean;
  notebook_completed: boolean;
  test_completed: boolean;
  unit_test_completed: boolean;
  status_label: "completed" | "pending";
  is_completed: boolean;
  missing_milestones: string[];
  completed_milestones_count: number;
  total_milestones_count: number;
  chapter_completion_pct: number;
  completion_status: string;
  completed_at: string | null;
  updated_by_name?: string | null;
  updated_at?: string | null;
  is_overdue: boolean;
}

export interface SyllabusChapterDetail {
  id: string;
  academic_session_id: string;
  class_id: string;
  class_name: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  section_id?: string | null;
  teacher_display: string;
  semester: 1 | 2;
  chapter_number: number;
  unit_code: string;
  title: string;
  description: string;
  planned_hours: number;
  custom_start_date: string | null;
  custom_end_date: string | null;
  allocated_start_date: string;
  allocated_end_date: string;
  allocated_days: number;
  is_custom_timing: boolean;
  reading_completed: boolean;
  notebook_completed: boolean;
  test_completed: boolean;
  unit_test_completed: boolean;
  status_label: "completed" | "pending";
  is_completed: boolean;
  is_overdue: boolean;
  missing_milestones: string[];
  completed_milestones_count: number;
  total_milestones_count: number;
  chapter_completion_pct: number;
  completion_status: string;
  completed_at: string | null;
  updated_by_name?: string | null;
  updated_at?: string | null;
  section_progress: Record<string, SyllabusSectionMilestoneState>;
}

export interface SyllabusSectionSubjectProgress {
  class_id: string;
  class_name: string;
  class_order: number;
  section_id: string;
  section_name: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  teacher_display: string;
  teachers: SyllabusAssignedTeacher[];
  schedule_scope: SyllabusScheduleScopeLevel;
  sem1_start_date: string | null;
  sem1_end_date: string | null;
  sem2_start_date: string | null;
  sem2_end_date: string | null;
  sem1_total_days: number;
  sem2_total_days: number;
  total_chapters: number;
  completed_chapters: number;
  pending_chapters: number;
  overdue_chapters: number;
  overall_completion_pct: number;
  milestone_progress_pct: number;
  sem1_total: number;
  sem1_completed: number;
  sem1_pending: number;
  sem1_completion_pct: number;
  sem1_milestone_pct: number;
  sem1_days_per_chapter: number | null;
  sem2_total: number;
  sem2_completed: number;
  sem2_pending: number;
  sem2_completion_pct: number;
  sem2_milestone_pct: number;
  sem2_days_per_chapter: number | null;
}

export interface SyllabusClassSubjectProgress {
  class_id: string;
  class_name: string;
  class_order: number;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  teacher_display: string;
  teachers: SyllabusAssignedTeacher[];
  schedule_scope: SyllabusScheduleScopeLevel;
  sem1_start_date: string | null;
  sem1_end_date: string | null;
  sem2_start_date: string | null;
  sem2_end_date: string | null;
  sem1_total_days: number;
  sem2_total_days: number;
  total_chapters: number;
  completed_chapters: number;
  pending_chapters: number;
  overdue_chapters: number;
  overall_completion_pct: number;
  milestone_progress_pct: number;
  sem1_total: number;
  sem1_completed: number;
  sem1_pending: number;
  sem1_completion_pct: number;
  sem1_milestone_pct: number;
  sem1_days_per_chapter: number | null;
  sem2_total: number;
  sem2_completed: number;
  sem2_pending: number;
  sem2_completion_pct: number;
  sem2_milestone_pct: number;
  sem2_days_per_chapter: number | null;
}

export interface SyllabusSummaryMetrics {
  total_chapters: number;
  completed_chapters: number;
  pending_chapters: number;
  overdue_pending_chapters: number;
  overall_completion_pct: number;
  milestone_progress_pct: number;
  sem1_total: number;
  sem1_completed: number;
  sem1_pending: number;
  sem1_completion_pct: number;
  sem1_milestone_pct: number;
  sem2_total: number;
  sem2_completed: number;
  sem2_pending: number;
  sem2_completion_pct: number;
  sem2_milestone_pct: number;
}

export interface SyllabusOverviewResponse {
  schedule: SyllabusSemesterSchedule;
  scoped_schedules: SyllabusSemesterSchedule[];
  can_manage_schedule: boolean;
  can_edit_chapters: boolean;
  is_teacher_scoped: boolean;
  allowed_pairs: Array<{ class_id: string; subject_id: string }>;
  allowed_section_triples: Array<{
    class_id: string;
    section_id: string;
    subject_id: string;
  }>;
  class_subjects_map: Record<string, string[]>;
  class_custom_curriculum_map: Record<string, boolean>;
  class_sections_map: Record<string, SyllabusSectionOption[]>;
  all_teachers: SyllabusTeacherOption[];
  available_classes: SyllabusClassOption[];
  available_subjects: SyllabusSubjectOption[];
  summary: SyllabusSummaryMetrics;
  subject_progress: SyllabusClassSubjectProgress[];
  section_subject_progress: SyllabusSectionSubjectProgress[];
  chapters: SyllabusChapterDetail[];
}

export function getSyllabusOverview(params?: {
  academic_session_id?: string;
  class_id?: string;
  section_id?: string;
  subject_id?: string;
  semester?: 1 | 2;
}) {
  const sp = new URLSearchParams();
  if (params?.academic_session_id) sp.set("academic_session_id", params.academic_session_id);
  if (params?.class_id) sp.set("class_id", params.class_id);
  if (params?.section_id) sp.set("section_id", params.section_id);
  if (params?.subject_id) sp.set("subject_id", params.subject_id);
  if (params?.semester) sp.set("semester", String(params.semester));
  const qs = sp.toString();
  return apiRequest<SyllabusOverviewResponse>(
    `/academics/syllabus/overview${qs ? `?${qs}` : ""}`,
  );
}

export function assignSyllabusSubjectTeacher(payload: {
  academic_session_id: string;
  class_id: string;
  subject_id: string;
  teacher_id: string;
  section_id?: string | null;
}) {
  return apiRequest<{
    teacher_id: string;
    teacher_name: string;
    sections_updated: number;
  }>("/academics/syllabus/assign-teacher", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function upsertClassCurriculumSubjects(payload: {
  class_id: string;
  subject_ids: string[];
  also_apply_to_class_ids?: string[];
  reset_to_default?: boolean;
}) {
  return apiRequest<{
    updated_classes: number;
    subject_count: number;
    subject_ids: string[];
    has_custom_curriculum: boolean;
  }>("/academics/syllabus/class-subjects", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function createSchoolSubjectForSyllabus(payload: { name: string; code?: string }) {
  return apiRequest<SyllabusSubjectOption>("/academics/subjects", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteSchoolSubjectFromSyllabus(subjectId: string) {
  return apiRequest<{ message: string }>(`/academics/subjects/${subjectId}`, {
    method: "DELETE",
  });
}

export function upsertSyllabusSemesterSchedule(payload: {
  academic_session_id: string;
  class_id?: string | null;
  subject_id?: string | null;
  sem1_start_date: string;
  sem1_end_date: string;
  sem2_start_date?: string;
  sem2_end_date: string;
}) {
  return apiRequest<SyllabusSemesterSchedule>("/academics/syllabus/semester-schedule", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function resetSyllabusSemesterSchedule(params: {
  academic_session_id: string;
  class_id?: string | null;
  subject_id?: string | null;
}) {
  const sp = new URLSearchParams({ academic_session_id: params.academic_session_id });
  if (params.class_id) sp.set("class_id", params.class_id);
  if (params.subject_id) sp.set("subject_id", params.subject_id);
  return apiRequest<{ message: string }>(
    `/academics/syllabus/semester-schedule?${sp.toString()}`,
    { method: "DELETE" },
  );
}

export function createSyllabusChapter(payload: {
  academic_session_id: string;
  class_id: string;
  subject_id: string;
  semester: 1 | 2;
  chapter_number?: number;
  unit_code?: string;
  title: string;
  description?: string;
  planned_hours?: number;
  custom_start_date?: string | null;
  custom_end_date?: string | null;
}) {
  return apiRequest<SyllabusChapterDetail>("/academics/syllabus", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function bulkCreateSyllabusChapters(payload: {
  academic_session_id: string;
  class_id: string;
  subject_id: string;
  semester: 1 | 2;
  chapters: Array<{
    title: string;
    unit_code?: string;
    description?: string;
    planned_hours?: number;
  }>;
}) {
  return apiRequest<SyllabusChapterDetail[]>("/academics/syllabus/bulk", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateSyllabusChapter(
  topicId: string,
  payload: {
    section_id?: string | null;
    semester?: 1 | 2;
    chapter_number?: number;
    unit_code?: string;
    title?: string;
    description?: string;
    planned_hours?: number;
    custom_start_date?: string | null;
    custom_end_date?: string | null;
    clear_custom_dates?: boolean;
    reading_completed?: boolean;
    notebook_completed?: boolean;
    test_completed?: boolean;
    unit_test_completed?: boolean;
    teacher_note?: string;
  },
) {
  return apiRequest<
    SyllabusChapterDetail & {
      pending_approval_milestones?: SyllabusMilestoneKey[];
      approval_message?: string | null;
    }
  >(`/academics/syllabus/${topicId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export type SyllabusMilestoneKey = "reading" | "notebook" | "test" | "unit_test";

export interface SyllabusMarkRequestItem {
  id: string;
  topic_id: string;
  chapter_title: string;
  chapter_number: number;
  class_name: string;
  section_id: string;
  section_name: string;
  subject_name: string;
  milestone: SyllabusMilestoneKey;
  milestone_label: string;
  teacher_note: string;
  status: "pending" | "approved" | "rejected";
  requested_by_name: string | null;
  reviewed_by_name: string | null;
  review_remark: string;
  created_at: string;
  reviewed_at: string | null;
}

export function getSyllabusMarkSettings() {
  return apiRequest<{ requires_approval: boolean }>("/academics/syllabus/mark-settings");
}

export function updateSyllabusMarkSettings(requiresApproval: boolean) {
  return apiRequest<{ requires_approval: boolean }>("/academics/syllabus/mark-settings", {
    method: "PUT",
    body: JSON.stringify({ requires_approval: requiresApproval }),
  });
}

export function listSyllabusMarkRequests(status: "pending" | "approved" | "rejected" | "all" = "pending") {
  return apiRequest<SyllabusMarkRequestItem[]>(
    `/academics/syllabus/mark-requests?status=${status}`,
  );
}

export function reviewSyllabusMarkRequest(
  requestId: string,
  action: "approve" | "reject",
  remark = "",
) {
  return apiRequest<{ id: string; status: string }>(
    `/academics/syllabus/mark-requests/${requestId}/${action}`,
    { method: "POST", body: JSON.stringify({ remark }) },
  );
}

export function deleteSyllabusChapter(topicId: string) {
  return apiRequest<{ message: string }>(`/academics/syllabus/${topicId}`, {
    method: "DELETE",
  });
}
