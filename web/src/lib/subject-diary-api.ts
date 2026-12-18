import { apiRequest } from "@/lib/api-client";

export type SubjectDiaryPageId =
  | "timetable"
  | "class_wise_syllabus"
  | "notebook_book_term1"
  | "notebook_book_term2"
  | "class_test_term1"
  | "class_test_term2"
  | "result"
  | "minutes_of_meeting";

export interface SubjectDiaryIndexMeta {
  id: SubjectDiaryPageId;
  srNo: number;
  title: string;
  shortTitle: string;
  pageRange: string;
  description: string;
}

export const SUBJECT_DIARY_INDEX_PAGES: SubjectDiaryIndexMeta[] = [
  {
    id: "timetable",
    srNo: 1,
    title: "Timetable",
    shortTitle: "Timetable",
    pageRange: "1–2",
    description: "Dual 6×7 period timetable grids (Class Section & Subject Teacher schedule)",
  },
  {
    id: "class_wise_syllabus",
    srNo: 2,
    title: "Class Wise Syllabus",
    shortTitle: "Syllabus",
    pageRange: "3–8",
    description: "Month-wise chapter distribution (April to February/March) & verification sign",
  },
  {
    id: "notebook_book_term1",
    srNo: 3,
    title: "Notebook & Book Checking Record ( Term-I )",
    shortTitle: "B / NB (Term-I)",
    pageRange: "9–46",
    description: "Chapter-wise Book (B) and Notebook (NB) checking ticks for Term-I",
  },
  {
    id: "notebook_book_term2",
    srNo: 4,
    title: "Notebook & Book Checking Record ( Term-II )",
    shortTitle: "B / NB (Term-II)",
    pageRange: "47–86",
    description: "Chapter-wise Book (B) and Notebook (NB) checking ticks for Term-II",
  },
  {
    id: "class_test_term1",
    srNo: 5,
    title: "Class Test ( Term-I )",
    shortTitle: "Tests (Term-I)",
    pageRange: "87–126",
    description: "Dated chapter-wise Class Test marks & absentee (Ab) record for Term-I",
  },
  {
    id: "class_test_term2",
    srNo: 6,
    title: "Class Test ( Term-II )",
    shortTitle: "Tests (Term-II)",
    pageRange: "127–166",
    description: "Dated chapter-wise Class Test marks & absentee (Ab) record for Term-II",
  },
  {
    id: "result",
    srNo: 7,
    title: "Result",
    shortTitle: "Result",
    pageRange: "167–190",
    description: "UT-I, UT-II, TERM-I (Theory+Oral), UT-III, UT-IV & TERM-II marks register",
  },
  {
    id: "minutes_of_meeting",
    srNo: 8,
    title: "Minutes of Meeting",
    shortTitle: "Meetings",
    pageRange: "191–248",
    description:
      "General school-wide staff meeting minutes & points discussed (Admin input, visible to all teachers)",
  },
];

export interface SubjectDiaryAllocationSummary {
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
  teacher_name: string;
  is_own_subject: boolean;
  can_edit: boolean;
  can_edit_meetings?: boolean;
  student_count: number;
  completed_pages_count: number;
  total_pages_count: number;
}

export interface SubjectDiaryAllocationsResponse {
  active_session: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
  };
  is_inspector: boolean;
  can_edit_meetings?: boolean;
  general_minutes_sheet?: SubjectDiarySheetRecord | null;
  allocations: SubjectDiaryAllocationSummary[];
}

export interface SubjectDiaryStudentRow {
  sr_no: number;
  student_id: string;
  admission_no: string;
  roll_number: number | null;
  full_name: string;
  display_name: string;
  father_name: string;
  phone: string;
}

export interface SubjectDiarySheetRecord {
  id?: string;
  class_subject_id?: string;
  page_type: SubjectDiaryPageId;
  sheet_key: string;
  title: string;
  columns_json: unknown[];
  entries_json: Record<string, unknown>;
  meta_json: Record<string, unknown>;
  updated_at?: string | null;
}

export interface SubjectDiaryWorkspaceResponse {
  active_session: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
  };
  allocation: {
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
    teacher_name: string;
    can_edit: boolean;
    can_edit_meetings?: boolean;
    is_inspector: boolean;
  };
  students: SubjectDiaryStudentRow[];
  sheets_by_page: Partial<Record<SubjectDiaryPageId, SubjectDiarySheetRecord>>;
  erp_autofill: {
    syllabus_chapters: Array<{
      id: string;
      semester: number;
      chapter_number: number;
      unit_code: string;
      title: string;
      start_date: string | null;
    }>;
    section_timetable_by_day: Record<string, string[]>;
    teacher_timetable_by_day: Record<string, string[]>;
    assessments: Array<{
      id: string;
      name: string;
      max_marks: string;
      exam_date: string;
      scores_by_student: Record<string, string>;
    }>;
  };
}

export interface StudentSubjectDiarySummaryResponse {
  enrolled: boolean;
  section_label?: string;
  student_name?: string;
  subjects: Array<{
    class_subject_id: string;
    subject_name: string;
    subject_code: string;
    teacher_name: string;
    has_data: boolean;
    notebook_term1: Array<{ chapter: string; month: string; book: string; notebook: string }>;
    notebook_term2: Array<{ chapter: string; month: string; book: string; notebook: string }>;
    class_tests_term1: Array<{ chapter: string; date: string; max_marks: string; score: string }>;
    class_tests_term2: Array<{ chapter: string; date: string; max_marks: string; score: string }>;
    result_scores: Record<string, string>;
    result_max_marks: Record<string, string>;
  }>;
}

export function listSubjectDiaryAllocations(): Promise<SubjectDiaryAllocationsResponse> {
  return apiRequest<SubjectDiaryAllocationsResponse>("/register/subject-diary/allocations");
}

export function getSubjectDiaryWorkspace(
  classSubjectId: string,
): Promise<SubjectDiaryWorkspaceResponse> {
  return apiRequest<SubjectDiaryWorkspaceResponse>(
    `/register/subject-diary/allocations/${encodeURIComponent(classSubjectId)}/workspace`,
  );
}

export interface GeneralMinutesOfMeetingResponse {
  active_session: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
  };
  can_edit_meetings: boolean;
  sheet: SubjectDiarySheetRecord | null;
  archive?: Array<{
    session_id: string;
    session_name: string;
    meetings: Array<Record<string, unknown>>;
  }>;
}

export function getGeneralMinutesOfMeeting(): Promise<GeneralMinutesOfMeetingResponse> {
  return apiRequest<GeneralMinutesOfMeetingResponse>("/register/subject-diary/minutes-of-meeting");
}

export function saveGeneralMinutesOfMeeting(payload: {
  title: string;
  columns_json: unknown[];
  entries_json: Record<string, unknown>;
  meta_json: Record<string, unknown>;
}): Promise<SubjectDiarySheetRecord> {
  return apiRequest<SubjectDiarySheetRecord>("/register/subject-diary/minutes-of-meeting", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function saveSubjectDiarySheet(
  classSubjectId: string,
  pageType: SubjectDiaryPageId,
  sheetKey: string,
  payload: {
    title: string;
    columns_json: unknown[];
    entries_json: Record<string, unknown>;
    meta_json: Record<string, unknown>;
  },
): Promise<SubjectDiarySheetRecord> {
  return apiRequest<SubjectDiarySheetRecord>(
    `/register/subject-diary/allocations/${encodeURIComponent(classSubjectId)}/sheets/${encodeURIComponent(pageType)}/${encodeURIComponent(sheetKey)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}

export function getStudentSubjectDiaryRecords(
  studentId: string,
): Promise<StudentSubjectDiarySummaryResponse> {
  return apiRequest<StudentSubjectDiarySummaryResponse>(
    `/register/subject-diary/students/${encodeURIComponent(studentId)}`,
  );
}

/** Parse numeric or split Theory+Oral expression like '58+20' or '60+20' into numeric sum. */
export function evaluateSplitMarks(raw: string | undefined | null): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^(ab|abs|absent|a|-)$/i.test(s)) return null;
  const parts = s.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  let total = 0;
  for (const p of parts) {
    const num = Number(p);
    if (!Number.isFinite(num) || num < 0) return null;
    total += num;
  }
  return Math.round(total * 100) / 100;
}

export function isAbsentMark(raw: string | undefined | null): boolean {
  const s = String(raw ?? "").trim();
  return /^(ab|ab\.|abs|absent|a)$/i.test(s);
}
