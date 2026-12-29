import { apiRequest } from "@/lib/api-client";

export type RegisterSheetPageType =
  | "student_profile"
  | "bookset"
  | "notebook_checking"
  | "bag_checking"
  | "reading_assessment"
  | "exam_results"
  | "exam_results_term2"
  | "ldp_performance"
  | "lesson_summary"
  | "happy_calling"
  | "foundation_assessment"
  | "work_discipline"
  | "monthly_attendance"
  | "ptm_record";

export type RegisterPageId = RegisterSheetPageType | "individual_progress";

export type ProgressTone = "good" | "improving" | "attention";

export interface RegisterPageMeta {
  id: RegisterPageId;
  indexNo: number;
  title: string;
  shortTitle: string;
  simpleHint: string;
  sheetMode: "single" | "date" | "month" | "exam" | "custom" | "diary";
}

export const REGISTER_INDEX_PAGES: RegisterPageMeta[] = [
  {
    id: "student_profile",
    indexNo: 1,
    title: "Student Profile",
    shortTitle: "Student Profile",
    simpleHint:
      "Read-only student directory automatically synced from school admission records (Name, DOB, Parents, Phone Numbers, Address, Category, and Siblings).",
    sheetMode: "single",
  },
  {
    id: "bookset",
    indexNo: 2,
    title: "Bookset Record",
    shortTitle: "Bookset Check",
    simpleHint:
      "Check which books each student has. Click 'Mark All ✓' first to save time, then tap only the students who do not have a book (✗) or are pending (?).",
    sheetMode: "date",
  },
  {
    id: "notebook_checking",
    indexNo: 3,
    title: "Book & Notebook Checking",
    shortTitle: "Book & Notebook",
    simpleHint:
      "For each subject, tap Book and Notebook: ✓ Complete (Green) or ✗ Incomplete (Red). Tap 'AB' if the student was absent.",
    sheetMode: "month",
  },
  {
    id: "bag_checking",
    indexNo: 4,
    title: "Bag Checking",
    shortTitle: "Bag Checking",
    simpleHint:
      "Check student bag items (Diary, Clean Bag, Cover, Lunchbox & Bottle). Click 'Mark All ✓' first, then tap ✗ only where something is missing.",
    sheetMode: "date",
  },
  {
    id: "reading_assessment",
    indexNo: 5,
    title: "Reading & Handwriting",
    shortTitle: "Reading & Handwriting",
    simpleHint:
      "Enter reading and handwriting marks for each subject (or type AB if Absent). Total marks and class averages calculate automatically.",
    sheetMode: "custom",
  },
  {
    id: "exam_results",
    indexNo: 6,
    title: "Result - Term 1",
    shortTitle: "Result - Term 1",
    simpleHint:
      "Enter Term-1 Unit Test or SA-1 (80+20=100) marks, or load marks directly from ERP Exams in 1 click. Total, %, and 1st / 2nd / 3rd Rank calculate automatically.",
    sheetMode: "exam",
  },
  {
    id: "exam_results_term2",
    indexNo: 7,
    title: "Result - Term 2",
    shortTitle: "Result - Term 2",
    simpleHint:
      "Enter Term-2 Unit Test or SA-2 (80+20=100) marks, or load marks directly from ERP Exams in 1 click. Total, %, and 1st / 2nd / 3rd Rank calculate automatically.",
    sheetMode: "exam",
  },
  {
    id: "ldp_performance",
    indexNo: 8,
    title: "LDP Performance",
    shortTitle: "LDP Skills",
    simpleHint:
      "Tap each skill box: ✓ Done (1 pt), ½ Half (0.5 pt), or ✗ Not yet (0). Total score and 1st / 2nd / 3rd position calculate automatically!",
    sheetMode: "month",
  },
  {
    id: "lesson_summary",
    indexNo: 9,
    title: "Summary Of The Lesson",
    shortTitle: "Lesson Summary",
    simpleHint:
      "Record quick chapter/lesson test marks by date and subject (e.g. out of 10). Type AB if student was absent.",
    sheetMode: "month",
  },
  {
    id: "happy_calling",
    indexNo: 10,
    title: "Happy Calling Record",
    shortTitle: "Happy Calling",
    simpleHint:
      "Parent phone numbers are shown next to each student. Tap a ready remark button (like 'Satisfied' or 'Call Not Picked') or write a short note.",
    sheetMode: "month",
  },
  {
    id: "foundation_assessment",
    indexNo: 11,
    title: "Foundation / Oral Test",
    shortTitle: "Oral / Foundation",
    simpleHint:
      "Enter Oral / Foundation assessment marks for each subject (or AB for Absent). Total and % calculate automatically.",
    sheetMode: "date",
  },
  {
    id: "work_discipline",
    indexNo: 12,
    title: "Student Work & Discipline Record",
    shortTitle: "Work & Discipline",
    simpleHint:
      "Monthly check for Classwork (C.W.), Homework (H.W.), Diary, Notebook Condition, Assignment, Uniform, and Regularity.",
    sheetMode: "month",
  },
  {
    id: "individual_progress",
    indexNo: 13,
    title: "Individual Progress Report",
    shortTitle: "Individual Report",
    simpleHint:
      "Click a student's name on the left, tap ready sentences (like 'Coming in proper uniform', 'Homework complete'), or write a short note.",
    sheetMode: "diary",
  },
  {
    id: "monthly_attendance",
    indexNo: 14,
    title: "Attendance Record (Working Days)",
    shortTitle: "Monthly Attendance",
    simpleHint:
      "Working days per month (April to March) auto-fill from ERP daily attendance. You can also type or adjust monthly totals anytime.",
    sheetMode: "single",
  },
  {
    id: "ptm_record",
    indexNo: 15,
    title: "Parent Teacher Meeting (PTM) Record",
    shortTitle: "PTM Record",
    simpleHint:
      "Tap who attended (Father / Mother) to auto-fill their name! Then tap or write parent feedback and remark (English or Hindi).",
    sheetMode: "date",
  },
];

export const ACADEMIC_MONTH_OPTIONS = [
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
  "January",
  "February",
  "March",
] as const;

export const BAG_CHECK_COLUMNS = [
  { id: "diary", label: "School Diary" },
  { id: "textbook", label: "Textbook" },
  { id: "notebook", label: "Notebook (N.B)" },
  { id: "hw_cw_comp", label: "H.W & C.W Done" },
  { id: "stationery", label: "Stationery" },
  { id: "no_extra", label: "No Extra Items" },
  { id: "bag_clean", label: "Clean Bag" },
  { id: "cover", label: "Book Cover" },
  { id: "practice_nb", label: "Practice N.B" },
  { id: "hw_cw_checked", label: "H.W Checked" },
  { id: "handwriting", label: "Handwriting" },
  { id: "lunch_bottle", label: "Lunch & Bottle" },
] as const;

export const WORK_DISCIPLINE_COLUMNS = [
  { id: "cw", label: "Classwork (C.W.)" },
  { id: "hw", label: "Homework (H.W.)" },
  { id: "diary", label: "School Diary" },
  { id: "nb_condition", label: "N.B. Condition" },
  { id: "assignment", label: "Assignment" },
  { id: "uniform", label: "Proper Uniform" },
  { id: "regularity", label: "Regularity" },
] as const;

export const LDP_SKILL_COLUMNS = [
  { id: "anchoring", label: "Anchoring" },
  { id: "prayer", label: "Prayer" },
  { id: "mantras", label: "Mantras With Meaning" },
  { id: "pledge", label: "Pledge" },
  { id: "school_pledge", label: "School Pledge" },
  { id: "oath", label: "Oath For Student" },
  { id: "preamble", label: "Preamble" },
  { id: "thought", label: "Thought" },
  { id: "self_intro", label: "Self Intro." },
  { id: "conversation", label: "Conversation" },
  { id: "poem", label: "Poem" },
  { id: "story", label: "Story" },
  { id: "manifestation", label: "Manifestation" },
  { id: "chapter_summary", label: "Summary Of Chapt." },
  { id: "daily_routine", label: "Daily Routine" },
  { id: "subject_quiz", label: "Subject Quiz" },
  { id: "olq", label: "Officer Like Qualities" },
  { id: "description", label: "Description" },
  { id: "mastering_concept", label: "Mastering The Concept" },
] as const;

export const HAPPY_CALLING_QUICK_CHIPS = [
  "Satisfied",
  "All OK, No Problem",
  "Call Not Picked",
  "Not Studying at Home",
  "Health Issue — All OK",
  "Pay Attention to Marks",
] as const;

export const PTM_RELATIONS = [
  "Father",
  "Mother",
  "Grandfather",
  "Grandmother",
  "Uncle / Chacha",
  "Aunt / Chachi",
  "Guardian",
] as const;

export const PTM_FEEDBACK_CHIPS = [
  "Good / Satisfied",
  "Very Happy (सब बहुत अच्छा)",
  "Needs Study at Home",
  "Change Seat Request",
  "Focus on Handwriting",
] as const;

export const INDIVIDUAL_PROGRESS_READY_POINTS = [
  "Coming in proper uniform regularly.",
  "Doing homework regularly with learning.",
  "Reciting LDP duties at home and responding well in class.",
  "Books and notebooks are complete.",
  "Handwriting is improving nicely.",
  "Good behaviour and obedient in class.",
  "Much better improvement than before.",
  "No complaint from home.",
  "Not studying properly at home — needs more attention.",
] as const;

export interface RegisterSectionSummary {
  section_id: string;
  class_id: string;
  class_name: string;
  section_name: string;
  label: string;
  incharge_teacher_id: string | null;
  incharge_name: string | null;
  student_count: number;
  can_edit: boolean;
  updated_pages_count: number;
  total_pages_count: number;
  last_updated_at: string | null;
}

export interface RegisterSectionsListResponse {
  active_session: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
  };
  is_inspector: boolean;
  sections: RegisterSectionSummary[];
}

export interface RegisterStudentProfileFields {
  dob: string;
  father_name: string;
  father_phone: string;
  mother_name: string;
  mother_phone: string;
  address: string;
  house: string;
  category: string;
  sibling_record: string;
}

export interface RegisterRosterStudent {
  sr_no: number;
  student_id: string;
  roll_number: number | null;
  admission_no: string;
  full_name: string;
  erp_profile: RegisterStudentProfileFields;
  profile: RegisterStudentProfileFields;
}

export interface RegisterSheetRecord {
  id?: string;
  page_type: RegisterSheetPageType;
  sheet_key: string;
  title: string;
  sheet_date: string | null;
  month_label: string;
  columns_json: unknown[];
  entries_json: Record<string, unknown>;
  meta_json: Record<string, unknown>;
  updated_at?: string;
  updated_by_name?: string;
}

export interface ErpExamSnapshot {
  snapshot_key: string;
  title: string;
  subjects: Array<{
    id: string;
    label: string;
    max_marks: number;
    date: string;
  }>;
  student_marks: Record<string, Record<string, string>>;
}

export interface RegisterWorkspaceResponse {
  section: {
    section_id: string;
    class_id: string;
    class_name: string;
    section_name: string;
    label: string;
    incharge_name: string;
    can_edit: boolean;
    session_id: string;
    session_name: string;
  };
  class_subjects: string[];
  roster: RegisterRosterStudent[];
  erp_monthly_attendance: {
    months: string[];
    working_days: Record<string, number>;
    student_present_days: Record<string, Record<string, number>>;
  };
  erp_exam_snapshots: ErpExamSnapshot[];
  sheets_by_page: Record<RegisterSheetPageType, RegisterSheetRecord[]>;
  progress_notes_summary: Record<
    string,
    {
      count: number;
      latest_date: string;
      latest_tone: ProgressTone;
    }
  >;
  page_status: Record<
    RegisterPageId,
    {
      has_saved_sheets: boolean;
      is_auto_populated: boolean;
      sheets_count: number;
      last_updated_at: string | null;
    }
  >;
}

export interface StudentProgressNoteItem {
  id: string;
  student_id: string;
  entry_date: string;
  tone: ProgressTone;
  highlights: string[];
  remarks: string;
  recorded_by_name: string;
  created_at: string;
}

export interface StudentRegisterSheetEntry {
  id: string;
  page_type: RegisterSheetPageType;
  sheet_key: string;
  title: string;
  sheet_date: string | null;
  month_label: string;
  columns_json: unknown[];
  meta_json: Record<string, unknown>;
  student_entry: Record<string, unknown>;
  computed: {
    student_score?: number | null;
    max_marks?: number;
    student_rank?: number | null;
  };
  updated_at: string;
  updated_by_name: string;
}

export interface StudentRegisterSummaryItem {
  has_data: boolean;
  badge: string;
  summary: string;
  entries_count: number;
}

export interface StudentRegisterOverviewResponse {
  enrolled: boolean;
  student: {
    student_id: string;
    admission_no: string;
    full_name: string;
    roll_number: number | null;
    sr_no: number;
    erp_profile: RegisterStudentProfileFields;
    profile: RegisterStudentProfileFields;
  };
  section: {
    section_id: string;
    class_id: string;
    class_name: string;
    section_name: string;
    label: string;
    incharge_name: string;
    can_edit: boolean;
    session_id: string;
    session_name: string;
  } | null;
  class_subjects: string[];
  erp_monthly_attendance: {
    months: string[];
    working_days: Record<string, number>;
    student_days: Record<string, number>;
  };
  erp_exam_snapshots: Array<{
    snapshot_key: string;
    title: string;
    subjects: Array<{
      id: string;
      label: string;
      max_marks: number;
      date: string;
    }>;
    marks: Record<string, string>;
  }>;
  sheets_by_page: Record<RegisterSheetPageType, StudentRegisterSheetEntry[]>;
  progress_notes: StudentProgressNoteItem[];
  register_summaries: Record<RegisterPageId, StudentRegisterSummaryItem>;
}

export function resolveRegisterPageFromTab(tabId: string): RegisterPageId | null {
  if (!tabId.startsWith("reg_")) return null;
  const candidate = tabId.slice(4) as RegisterPageId;
  return REGISTER_INDEX_PAGES.some((p) => p.id === candidate) ? candidate : null;
}

export async function getStudentRegisterRecords(
  studentId: string,
): Promise<StudentRegisterOverviewResponse> {
  return apiRequest<StudentRegisterOverviewResponse>(
    `/register/students/${encodeURIComponent(studentId)}`,
  );
}

export async function listRegisterSections(): Promise<RegisterSectionsListResponse> {
  return apiRequest<RegisterSectionsListResponse>("/register/sections");
}

export async function getSectionRegisterWorkspace(
  sectionId: string,
): Promise<RegisterWorkspaceResponse> {
  return apiRequest<RegisterWorkspaceResponse>(`/register/sections/${sectionId}/workspace`);
}

export async function saveRegisterSheet(
  sectionId: string,
  pageType: RegisterSheetPageType,
  sheetKey: string,
  payload: {
    title: string;
    sheet_date?: string | null;
    month_label?: string;
    columns_json: unknown[];
    entries_json: Record<string, unknown>;
    meta_json?: Record<string, unknown>;
  },
): Promise<RegisterSheetRecord> {
  return apiRequest<RegisterSheetRecord>(
    `/register/sections/${sectionId}/sheets/${pageType}/${encodeURIComponent(sheetKey)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteRegisterSheet(
  sectionId: string,
  pageType: RegisterSheetPageType,
  sheetKey: string,
): Promise<{ deleted: boolean; sheet_key: string }> {
  return apiRequest<{ deleted: boolean; sheet_key: string }>(
    `/register/sections/${sectionId}/sheets/${pageType}/${encodeURIComponent(sheetKey)}`,
    { method: "DELETE" },
  );
}

export interface RegisterSheetBackupItem {
  id: string;
  section_id: string;
  page_type: RegisterSheetPageType;
  sheet_key: string;
  title: string;
  reset_at: string;
  expires_at: string;
  reset_by_name?: string | null;
}

export async function resetRegisterSheet(
  sectionId: string,
  pageType: RegisterSheetPageType,
  sheetKey: string,
): Promise<{ reset: boolean; backup: RegisterSheetBackupItem }> {
  return apiRequest<{ reset: boolean; backup: RegisterSheetBackupItem }>(
    `/register/sections/${sectionId}/sheets/${pageType}/${encodeURIComponent(sheetKey)}/reset`,
    { method: "POST" },
  );
}

export async function listRegisterSheetBackups(
  sectionId: string,
): Promise<RegisterSheetBackupItem[]> {
  return apiRequest<RegisterSheetBackupItem[]>(`/register/sections/${sectionId}/backups`);
}

export async function restoreRegisterSheetBackup(
  sectionId: string,
  backupId: string,
): Promise<{ restored: boolean; page_type: RegisterSheetPageType; sheet_key: string }> {
  return apiRequest<{ restored: boolean; page_type: RegisterSheetPageType; sheet_key: string }>(
    `/register/sections/${sectionId}/backups/${encodeURIComponent(backupId)}/restore`,
    { method: "POST" },
  );
}

export interface SchoolAverageClassRow {
  section_id: string;
  section_label: string;
  sheet_title: string;
  avg_score: number;
  max_score: number;
  avg_pct: number;
  students_marked: number;
}

export interface SchoolAverageCategory {
  key: string;
  title: string;
  classes_filled: number;
  total_students_marked: number;
  whole_school_avg_pct: number | null;
  weighted_student_avg_pct: number | null;
  whole_school_avg_score: number | null;
  max_score: number | null;
  classes: SchoolAverageClassRow[];
}

export interface HappyCallingBreakdownItem {
  label: string;
  count: number;
  pct: number;
}

export interface HappyCallingClassRow {
  section_id: string;
  section_label: string;
  sheet_title: string;
  total_called: number;
  satisfied_pct: number;
  all_ok_pct: number;
  not_picked_pct: number;
  other_pct: number;
}

export interface AvailableSheetFilterOption {
  key: string;
  label: string;
}

export interface HappyCallingSummary {
  total_called: number;
  classes_filled: number;
  selected_sheet_key?: string;
  available_sheets?: AvailableSheetFilterOption[];
  breakdown: HappyCallingBreakdownItem[];
  classes: HappyCallingClassRow[];
}

export interface PtmClassRow {
  section_id: string;
  section_label: string;
  sheet_title: string;
  total_students: number;
  present: number;
  absent: number;
  present_pct: number;
  absent_pct: number;
  satisfied_pct: number;
  very_happy_pct: number;
  needs_study_pct: number;
}

export interface PtmSummary {
  total_students: number;
  present: number;
  absent: number;
  present_pct: number;
  absent_pct: number;
  total_feedback: number;
  classes_filled: number;
  selected_sheet_key?: string;
  available_sheets?: AvailableSheetFilterOption[];
  feedback_breakdown: HappyCallingBreakdownItem[];
  classes: PtmClassRow[];
}

export interface NotebookCheckingClassRow {
  section_label: string;
  subject_name: string;
  term: string;
  checked: number;
  not_checked: number;
  incomplete: number;
  absent: number;
  checked_pct: number;
  not_checked_pct: number;
  incomplete_pct: number;
}

export interface NotebookCheckingSummary {
  sheets_filled: number;
  total_checked_items: number;
  checked: number;
  not_checked: number;
  incomplete: number;
  absent: number;
  checked_pct: number;
  not_checked_pct: number;
  incomplete_pct: number;
  rows: NotebookCheckingClassRow[];
}

export interface SchoolAveragesResponse {
  session_name: string;
  categories: SchoolAverageCategory[];
  happy_calling?: HappyCallingSummary;
  ptm?: PtmSummary;
  notebook_checking?: NotebookCheckingSummary;
}

export async function getSchoolRegisterAverages(params?: {
  happy_calling_sheet_key?: string;
  ptm_sheet_key?: string;
}): Promise<SchoolAveragesResponse> {
  const qs = new URLSearchParams();
  if (params?.happy_calling_sheet_key && params.happy_calling_sheet_key !== "all") {
    qs.set("happy_calling_sheet_key", params.happy_calling_sheet_key);
  }
  if (params?.ptm_sheet_key && params.ptm_sheet_key !== "all") {
    qs.set("ptm_sheet_key", params.ptm_sheet_key);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest<SchoolAveragesResponse>(`/register/analytics/school-averages${suffix}`);
}

export async function listStudentProgressNotes(
  sectionId: string,
  studentId?: string,
): Promise<StudentProgressNoteItem[]> {
  const qs = studentId ? `?student_id=${encodeURIComponent(studentId)}` : "";
  return apiRequest<StudentProgressNoteItem[]>(
    `/register/sections/${sectionId}/progress-notes${qs}`,
  );
}

export async function createStudentProgressNote(
  sectionId: string,
  payload: {
    student_id: string;
    entry_date: string;
    tone: ProgressTone;
    highlights: string[];
    remarks: string;
  },
): Promise<StudentProgressNoteItem> {
  return apiRequest<StudentProgressNoteItem>(`/register/sections/${sectionId}/progress-notes`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteStudentProgressNote(
  sectionId: string,
  noteId: string,
): Promise<{ deleted: boolean; id: string }> {
  return apiRequest<{ deleted: boolean; id: string }>(
    `/register/sections/${sectionId}/progress-notes/${noteId}`,
    { method: "DELETE" },
  );
}
