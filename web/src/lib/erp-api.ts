import { apiRequest } from "@/lib/api-client";

export interface SchoolDashboardData {
  date: string;
  counts: {
    students: number;
    teachers: number;
    staff: number;
    pending_marks_submissions: number;
  };
  today_attendance: {
    present: number;
    absent: number;
    late: number;
    total_marked: number;
    rate_pct: number | null;
  };
  attendance_trend: Array<{
    date: string;
    present: number;
    absent: number;
    total: number;
  }>;
  recent_admissions: Array<{
    id: string;
    admission_no: string;
    full_name: string;
    admission_date: string;
    status: string;
  }>;
  upcoming_examinations: Array<{
    id: string;
    name: string;
    assessment_date: string;
    max_marks: string;
    status: string;
  }>;
  finance: {
    fee_collected: string | null;
    fee_outstanding: string | null;
  };
  recent_announcements: Array<{
    id: string;
    title: string;
    body: string;
    target_role: string;
    created_at: string;
  }>;
}

export interface Student360Profile {
  can_edit_profile?: boolean;
  student: {
    id: string;
    admission_no: string;
    full_name: string;
    father_name?: string | null;
    mother_name?: string | null;
    phone?: string | null;
    state?: string | null;
    city?: string | null;
    address?: string | null;
    category?: string | null;
    financial_status?: string | null;
    date_of_birth: string | null;
    gender: string | null;
    guardian_emergency_phone: string | null;
    admission_date: string;
    status: string;
    sibling_group_key?: string | null;
  };
  enrollments: Array<{
    id: string;
    session: string;
    section_label: string;
    roll_number: number | null;
    status: string;
  }>;
  parents: Array<{
    id: string;
    full_name: string;
    email: string;
    phone: string;
    relationship: string;
  }>;
  attendance: {
    total_records: number;
    present_count: number;
    attendance_pct: number | null;
  };
  attendance_details?: {
    total_records: number;
    present_count: number;
    late_count: number;
    absent_count: number;
    excused_count: number;
    half_day_count: number;
    effective_present_count: number;
    attendance_pct: number | null;
    homework_completed_count: number;
    homework_checked_count: number;
    homework_pct: number | null;
    book_completed_count: number;
    book_checked_count: number;
    book_pct: number | null;
    uniform_proper_count: number;
    uniform_checked_count: number;
    uniform_pct: number | null;
    monthly_trend: Array<{
      month: string;
      present_days: number;
      total_days: number;
      percentage: number;
    }>;
    recent_logs: Array<{
      id: string;
      date: string;
      status: string;
      homework_completed: boolean | null;
      book_completed: boolean | null;
      uniform_proper: boolean | null;
      uniform_remark: string | null;
      remarks: string | null;
    }>;
  };
  recent_marks: Array<{
    assessment: string;
    subject: string;
    marks_obtained: string | null;
    max_marks: string;
    status: string;
  }>;
  performance?: {
    overall_percentage: number | null;
    assessments_count: number;
    graded_count: number;
    subjects_evaluated: number;
    strongest_subject: string | null;
    focus_subject: string | null;
    subject_averages: Array<{
      subject: string;
      average_pct: number;
      assessments_count: number;
      highest_pct: number;
      lowest_pct: number;
    }>;
    exam_trend: Array<{
      label: string;
      date: string;
      percentage: number;
      subject: string;
      assessment: string;
    }>;
    assessments: Array<{
      assessment_id: string;
      assessment: string;
      category: string;
      date: string;
      subject: string;
      subject_code: string;
      marks_obtained: string | null;
      max_marks: string;
      passing_marks: string;
      percentage: number | null;
      passed: boolean | null;
      status: string;
      remarks: string | null;
    }>;
  };
  behaviour?: {
    can_record: boolean;
    baseline_score: number;
    current_score: number;
    net_delta: number;
    raw_growth_points: number;
    trend_direction: "improving" | "steady" | "declining";
    total_records: number;
    positive_count: number;
    concern_count: number;
    average_rating: number | null;
    trajectory: Array<{
      label: string;
      date: string;
      score: number;
      delta: number;
      evaluation_type: string;
      title: string;
    }>;
    category_summary: Array<{
      category: string;
      label: string;
      count: number;
      average_rating: number;
    }>;
    records: Array<{
      id: string;
      observed_date: string;
      category: string;
      category_label: string;
      evaluation_type: string;
      evaluation_label: string;
      rating: number;
      score_delta: number;
      score_after: number;
      title: string;
      remarks: string;
      recorded_by_name: string;
      recorded_by_user_id: string | null;
    }>;
  };
  invoices: Array<{
    id: string;
    invoice_number: string;
    due_date: string;
    net_amount: string;
    misc_amount?: string;
    paid_amount: string;
    balance: string;
    status: string;
  }>;
  finance_summary?: {
    total_billed: string;
    total_misc?: string;
    total_paid: string;
    total_outstanding: string;
  } | null;
  custom_fields?: Array<{
    field_id: string;
    field_key: string;
    label: string;
    value: string;
  }>;
  siblings?: Array<{
    id: string;
    admission_no: string;
    full_name: string;
    section_label: string | null;
    gender: string | null;
    phone: string | null;
    status: string;
    source: string;
  }>;
}

export interface ClassItem {
  id: string;
  name: string;
  numeric_order: number;
}

export interface SubjectItem {
  id: string;
  name: string;
  code: string;
  subject_type?: string;
}

export interface StaffItem {
  id: string;
  employee_code: string;
  full_name: string;
  department: string;
  designation: string;
  teacher_id: string | null;
}

export interface AllocationItem {
  id: string;
  section_id?: string;
  section_label: string;
  subject_id: string;
  subject_name: string;
  teacher_id: string;
  teacher_name: string;
  weekly_periods: number;
}

export async function getSchoolDashboard(targetDate?: string): Promise<SchoolDashboardData> {
  const q = targetDate ? `?target_date=${encodeURIComponent(targetDate)}` : "";
  return apiRequest<SchoolDashboardData>(`/school/dashboard${q}`);
}

export async function getStudentProfile(studentId: string): Promise<Student360Profile> {
  return apiRequest<Student360Profile>(`/academics/students/${studentId}/profile`);
}

export async function admitStudent(payload: {
  admission_no: string;
  full_name: string;
  admission_date: string;
  date_of_birth?: string | null;
  gender?: string | null;
  guardian_emergency_phone?: string | null;
  academic_session_id?: string | null;
  section_id?: string | null;
  roll_number?: number | null;
}) {
  return apiRequest("/academics/students", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateStudent(
  studentId: string,
  payload: {
    admission_no?: string;
    full_name?: string;
    father_name?: string | null;
    mother_name?: string | null;
    phone?: string | null;
    state?: string | null;
    city?: string | null;
    address?: string | null;
    category?: string | null;
    financial_status?: string | null;
    date_of_birth?: string | null;
    admission_date?: string | null;
    gender?: string | null;
    guardian_emergency_phone?: string | null;
    status?: "active" | "transferred" | "withdrawn" | "archived";
  },
) {
  return apiRequest(`/academics/students/${studentId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function enrollOrPromoteStudent(
  studentId: string,
  payload: { academic_session_id: string; section_id: string; roll_number?: number | null },
) {
  return apiRequest(`/academics/students/${studentId}/enroll`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteStudent(studentId: string): Promise<{ message: string }> {
  return apiRequest(`/academics/students/${studentId}`, {
    method: "DELETE",
  });
}

export interface StudentBulkImportPayload {
  csv_text?: string;
  content?: string;
  xlsx_base64?: string;
  file_format?: "csv" | "xlsx" | "json";
  mode?: "upsert" | "create_only";
  overwrite_blanks?: boolean;
  academic_session_id?: string | null;
  section_id?: string | null;
}

export interface StudentBulkImportResult {
  created_count: number;
  updated_count?: number;
  total_processed?: number;
  classes_created?: number;
  sections_created?: number;
  error_count: number;
  errors: Array<{ row: number; error: string }>;
}

export async function importStudentsCsv(
  payload: StudentBulkImportPayload,
): Promise<StudentBulkImportResult> {
  return apiRequest("/academics/students/import-csv", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface SiblingStudentRow {
  sr_no: number;
  id: string;
  admission_no: string;
  full_name: string;
  father_name: string;
  mother_name: string;
  class_name: string;
  section_name: string;
  section_label: string;
  roll_number: number | null;
  gender: string;
  category: string;
  financial_status: string;
  status: string;
  phone: string;
  group_key: string;
  source: "verified" | "auto_detected";
  sibling_count: number;
}

export interface SiblingFamilyGroup {
  group_key: string;
  source: "verified" | "auto_detected";
  father_name: string;
  mother_name: string;
  phone: string;
  member_count: number;
  members: Array<Omit<SiblingStudentRow, "sr_no" | "group_key" | "source" | "sibling_count">>;
}

export interface StudentSiblingsResponse {
  mode: "auto" | "verified_only" | "all";
  effective_source: "verified" | "auto_detected" | "mixed" | "none";
  total_sibling_students: number;
  total_families: number;
  verified_students_count: number;
  verified_families_count: number;
  auto_detected_students_count: number;
  auto_detected_families_count: number;
  three_plus_families_count: number;
  families: SiblingFamilyGroup[];
  students: SiblingStudentRow[];
}

export async function getStudentSiblings(
  mode: "auto" | "verified_only" | "all" = "auto",
): Promise<StudentSiblingsResponse> {
  return apiRequest<StudentSiblingsResponse>(
    `/academics/students/siblings?mode=${encodeURIComponent(mode)}`,
  );
}

export async function importStudentSiblings(
  payload: StudentBulkImportPayload,
): Promise<StudentBulkImportResult> {
  return apiRequest<StudentBulkImportResult>("/academics/students/siblings/import", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function linkStudentSiblings(
  studentIds: string[],
): Promise<{ group_key: string; linked_count: number; message: string }> {
  return apiRequest("/academics/students/siblings/link", {
    method: "POST",
    body: JSON.stringify({ student_ids: studentIds }),
  });
}

export async function unlinkStudentSibling(
  studentId: string,
): Promise<{ message: string }> {
  return apiRequest(`/academics/students/${studentId}/siblings/unlink`, {
    method: "POST",
  });
}

export async function createAcademicSession(payload: {
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
}) {
  return apiRequest("/academics/sessions", { method: "POST", body: JSON.stringify(payload) });
}

export async function listClasses(): Promise<ClassItem[]> {
  return apiRequest<ClassItem[]>("/academics/classes");
}

export async function createClass(payload: { name: string; numeric_order: number }): Promise<ClassItem> {
  return apiRequest<ClassItem>("/academics/classes", { method: "POST", body: JSON.stringify(payload) });
}

export async function createSection(payload: {
  class_id: string;
  name: string;
  class_teacher_id?: string | null;
}) {
  return apiRequest("/academics/sections", { method: "POST", body: JSON.stringify(payload) });
}

export async function listSubjects(): Promise<SubjectItem[]> {
  return apiRequest<SubjectItem[]>("/academics/subjects");
}

export async function createSubject(payload: {
  name: string;
  code?: string | null;
  subject_type?: "core" | "elective" | "lab" | "co_curricular";
}): Promise<SubjectItem> {
  return apiRequest<SubjectItem>("/academics/subjects", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteSubject(subjectId: string): Promise<{ message: string }> {
  return apiRequest<{ message: string }>(`/academics/subjects/${subjectId}`, {
    method: "DELETE",
  });
}

export async function listStaff(): Promise<StaffItem[]> {
  return apiRequest<StaffItem[]>("/academics/staff");
}

export async function createStaff(payload: {
  employee_code: string;
  full_name: string;
  email?: string;
  password?: string;
  department: string;
  designation: string;
  joining_date: string;
  is_teacher: boolean;
}) {
  return apiRequest("/academics/staff", { method: "POST", body: JSON.stringify(payload) });
}

export async function listAllocations(): Promise<AllocationItem[]> {
  return apiRequest<AllocationItem[]>("/academics/allocations");
}

export async function createAllocation(payload: {
  academic_session_id: string;
  section_id: string;
  subject_id: string;
  teacher_id: string;
  weekly_periods: number;
}) {
  return apiRequest("/academics/allocations", { method: "POST", body: JSON.stringify(payload) });
}

export async function updateAllocation(
  allocationId: string,
  payload: { subject_id?: string; teacher_id?: string; weekly_periods?: number },
): Promise<AllocationItem> {
  return apiRequest<AllocationItem>(`/academics/allocations/${allocationId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteAllocation(allocationId: string): Promise<{ deleted: boolean }> {
  return apiRequest<{ deleted: boolean }>(`/academics/allocations/${allocationId}`, {
    method: "DELETE",
  });
}
