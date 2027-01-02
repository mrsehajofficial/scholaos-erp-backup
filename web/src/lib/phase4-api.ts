import { apiRequest } from "@/lib/api-client";

export interface AssessmentItem {
  id: string;
  examination_id?: string | null;
  name: string;
  academic_session_id?: string;
  assessment_type_id?: string;
  section_id: string;
  subject_id: string;
  max_marks: string;
  passing_marks: string;
  assessment_date: string;
  difficulty_level: string;
  status: "draft" | "submitted" | "reviewed" | "approved" | "published";
}

export interface MarkItem {
  id: string;
  assessment_id: string;
  student_id: string;
  student_name: string;
  status: "present" | "absent" | "exempted" | "missing";
  marks_obtained: string | null;
  remarks: string | null;
}

export interface StudentSubjectsResponse {
  student_id: string;
  student_name: string;
  section_id: string | null;
  section_label: string | null;
  subjects: Array<{ id: string; name: string; code: string }>;
}

export interface SectionSubjectsResponse {
  section_id: string;
  section_label: string;
  subjects: Array<{ id: string; name: string; code: string }>;
  all_subjects: Array<{ id: string; name: string; code: string }>;
}

export interface ClassExamMatrixSubject {
  assessment_id: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  max_marks: string;
  passing_marks: string;
  status: AssessmentItem["status"];
}

export interface ClassExamMatrixStudentRow {
  student_id: string;
  admission_no: string;
  full_name: string;
  father_name?: string;
  guardian_name?: string;
  roll_number: number | null;
  marks: Record<
    string,
    {
      status: "present" | "absent" | "exempted" | "missing";
      marks_obtained: string | null;
    }
  >;
}

export interface ClassExamMatrixResponse {
  exam_name: string;
  section_id: string;
  subjects: ClassExamMatrixSubject[];
  students: ClassExamMatrixStudentRow[];
}

export interface GroupedSectionExam {
  group_key: string;
  name: string;
  section_id: string;
  section_label: string;
  assessment_type_id: string;
  category_code: string;
  category_name: string;
  assessment_date: string;
  max_marks: string;
  passing_marks: string;
  overall_status: AssessmentItem["status"] | "mixed";
  next_action: "submit" | "review" | "approve" | "publish" | null;
  assessments: AssessmentItem[];
  subject_names: string[];
}

const STATUS_RANK: Record<AssessmentItem["status"], number> = {
  draft: 0,
  submitted: 1,
  reviewed: 2,
  approved: 3,
  published: 4,
};

export function groupAssessmentsIntoExaminations(
  assessments: AssessmentItem[],
  subjectById: Map<string, string>,
  sectionById: Map<string, string>,
  typeById?: Map<string, { id: string; code: string; name: string }>,
): GroupedSectionExam[] {
  const buckets = new Map<string, AssessmentItem[]>();
  for (const a of assessments) {
    const key = `${a.name.trim().toLowerCase()}|${a.assessment_type_id ?? ""}|${a.section_id}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.push(a);
    } else {
      buckets.set(key, [a]);
    }
  }

  const groups: GroupedSectionExam[] = [];
  for (const [key, items] of buckets.entries()) {
    const sorted = [...items].sort((x, y) => {
      const sx = subjectById.get(x.subject_id) ?? "";
      const sy = subjectById.get(y.subject_id) ?? "";
      return sx.localeCompare(sy);
    });
    const first = sorted[0];
    const uniqueStatuses = Array.from(new Set(sorted.map((i) => i.status)));
    const overallStatus: GroupedSectionExam["overall_status"] =
      uniqueStatuses.length === 1 ? uniqueStatuses[0] : "mixed";

    // Determine next batch workflow action based on the earliest stage among subject papers
    const minStage = sorted.reduce(
      (min, item) => (STATUS_RANK[item.status] < STATUS_RANK[min] ? item.status : min),
      sorted[0].status,
    );
    const nextAction: GroupedSectionExam["next_action"] =
      minStage === "draft"
        ? "submit"
        : minStage === "submitted"
          ? "review"
          : minStage === "reviewed"
            ? "approve"
            : minStage === "approved"
              ? "publish"
              : null;

    const tInfo = typeById?.get(first.assessment_type_id ?? "");
    groups.push({
      group_key: key,
      name: first.name,
      section_id: first.section_id,
      section_label: sectionById.get(first.section_id) ?? "Section",
      assessment_type_id: first.assessment_type_id ?? "",
      category_code: tInfo?.code ?? "unit_test",
      category_name: tInfo?.name ?? "Unit Test",
      assessment_date: first.assessment_date,
      max_marks: first.max_marks,
      passing_marks: first.passing_marks,
      overall_status: overallStatus,
      next_action: nextAction,
      assessments: sorted,
      subject_names: sorted.map((i) => subjectById.get(i.subject_id) ?? "Subject"),
    });
  }

  return groups.sort((a, b) => {
    const d = b.assessment_date.localeCompare(a.assessment_date);
    if (d !== 0) return d;
    const n = a.name.localeCompare(b.name);
    if (n !== 0) return n;
    return a.section_label.localeCompare(b.section_label);
  });
}

export async function listAssessments(): Promise<AssessmentItem[]> {
  return apiRequest<AssessmentItem[]>("/examinations/assessments");
}

export async function transitionAssessmentStatus(
  assessmentId: string,
  action: "submit" | "review" | "approve" | "publish",
): Promise<AssessmentItem> {
  return apiRequest<AssessmentItem>(
    `/examinations/assessments/${assessmentId}/${action}`,
    { method: "POST" },
  );
}

export async function batchTransitionAssessments(
  assessmentIds: string[],
  action: "submit" | "review" | "approve" | "publish",
  notes?: string,
): Promise<AssessmentItem[]> {
  return apiRequest<AssessmentItem[]>("/examinations/assessments/batch-workflow", {
    method: "POST",
    body: JSON.stringify({ assessment_ids: assessmentIds, action, notes }),
  });
}

export async function deleteAssessment(assessmentId: string): Promise<void> {
  await apiRequest<void>(`/examinations/assessments/${assessmentId}`, {
    method: "DELETE",
  });
}

export async function batchDeleteAssessments(
  assessmentIds: string[],
): Promise<{ deleted_count: number }> {
  return apiRequest<{ deleted_count: number }>("/examinations/assessments/batch-delete", {
    method: "POST",
    body: JSON.stringify({ assessment_ids: assessmentIds }),
  });
}

export async function listAssessmentMarks(assessmentId: string): Promise<MarkItem[]> {
  return apiRequest<MarkItem[]>(`/examinations/assessments/${assessmentId}/marks`);
}

export async function getStudentSubjects(studentId: string): Promise<StudentSubjectsResponse> {
  return apiRequest<StudentSubjectsResponse>(`/examinations/students/${studentId}/subjects`);
}

export async function getSectionSubjects(sectionId: string): Promise<SectionSubjectsResponse> {
  return apiRequest<SectionSubjectsResponse>(`/examinations/sections/${sectionId}/subjects`);
}

export async function scheduleMultiSubjectExam(payload: {
  academic_session_id: string;
  assessment_type_id: string;
  name: string;
  scope: "section" | "class" | "whole_school";
  section_id?: string | null;
  class_id?: string | null;
  subject_ids?: string[] | null;
  max_marks: string;
  passing_marks: string;
  assessment_date: string;
}): Promise<{
  examination_id: string;
  exam_name: string;
  sections_count: number;
  created_assessments_count: number;
  total_assessments_count: number;
  assessments: AssessmentItem[];
}> {
  return apiRequest("/examinations/assessments/schedule", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getClassExamMatrix(params: {
  section_id: string;
  name: string;
  assessment_type_id?: string;
}): Promise<ClassExamMatrixResponse> {
  const qs = new URLSearchParams({
    section_id: params.section_id,
    name: params.name,
  });
  if (params.assessment_type_id) {
    qs.set("assessment_type_id", params.assessment_type_id);
  }
  return apiRequest<ClassExamMatrixResponse>(`/examinations/assessments/matrix?${qs.toString()}`);
}

export async function upsertClassExamMatrix(
  entries: Array<{
    assessment_id: string;
    student_id: string;
    status: "present" | "absent" | "exempted" | "missing";
    marks_obtained: string | null;
  }>,
): Promise<{ saved_count: number }> {
  return apiRequest<{ saved_count: number }>("/examinations/assessments/matrix", {
    method: "PUT",
    body: JSON.stringify({ entries }),
  });
}

export async function upsertStudentExamDraft(payload: {
  academic_session_id: string;
  assessment_type_id: string;
  section_id: string;
  student_id: string;
  name: string;
  max_marks: string;
  passing_marks: string;
  assessment_date: string;
  subjects: Array<{
    subject_id: string;
    status: "present" | "absent" | "exempted" | "missing";
    marks_obtained: string | null;
  }>;
}): Promise<{ assessments: AssessmentItem[]; saved_marks_count: number }> {
  return apiRequest<{ assessments: AssessmentItem[]; saved_marks_count: number }>(
    "/examinations/assessments/student-draft",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export interface ExamDatesheetRow {
  id: string;
  subject_id: string;
  subject_name: string;
  exam_date: string;
  deadline_date: string;
  max_marks: string;
  timing: string;
  notes: string;
}

export interface ExamDatesheetItem {
  id: string;
  exam_type: "UT" | "TERM_SA";
  exam_name: string;
  class_id: string;
  class_label: string;
  default_max_marks: string;
  status: "draft" | "published";
  rows: ExamDatesheetRow[];
  created_by?: string;
  created_at?: string;
  updated_by?: string;
  updated_at?: string;
}

export interface QuestionPaperPrefill {
  exam_name: string;
  class_label: string;
  subject: string;
  deadline_at: string;
}

export const QP_PREFILL_STORAGE_KEY = "scholaos_qp_prefill";

export function computeDayBeforeDate(isoDate: string): string {
  const raw = (isoDate || "").trim().slice(0, 10);
  const parts = raw.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return "";
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (Number.isNaN(dt.getTime())) return "";
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export async function listExamDatesheets(
  examType?: "UT" | "TERM_SA",
): Promise<{ is_admin: boolean; items: ExamDatesheetItem[] }> {
  const qs = examType ? `?exam_type=${encodeURIComponent(examType)}` : "";
  return apiRequest<{ is_admin: boolean; items: ExamDatesheetItem[] }>(
    `/examinations/datesheets${qs}`,
  );
}

export async function saveExamDatesheet(payload: {
  id?: string;
  exam_type: "UT" | "TERM_SA";
  exam_name: string;
  class_id: string;
  class_label: string;
  default_max_marks: string;
  status: "draft" | "published";
  rows: Array<{
    id?: string;
    subject_id?: string;
    subject_name: string;
    exam_date: string;
    max_marks: string;
    timing?: string;
    notes?: string;
  }>;
}): Promise<ExamDatesheetItem> {
  return apiRequest<ExamDatesheetItem>("/examinations/datesheets", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteExamDatesheet(datesheetId: string): Promise<void> {
  await apiRequest(`/examinations/datesheets/${encodeURIComponent(datesheetId)}`, {
    method: "DELETE",
  });
}
