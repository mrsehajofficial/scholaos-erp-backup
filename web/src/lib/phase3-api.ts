import { apiRequest } from "@/lib/api-client";

export interface AcademicSessionItem {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
}

export interface SectionItem {
  id: string;
  class_id: string;
  class_name: string;
  name: string;
  capacity: number;
}

export interface AllocationItem {
  id: string;
  academic_session_id: string;
  section_id: string;
  section_label: string;
  subject_id: string;
  subject_name: string;
  teacher_id: string;
  teacher_name: string;
  weekly_periods: number;
}

export interface StudentItem {
  id: string;
  user_id: string | null;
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
  gender?: string | null;
  guardian_emergency_phone?: string | null;
  status: string;
  section_id: string | null;
  section_label: string | null;
  roll_number: number | null;
}

export interface RosterStudentItem {
  student_id: string;
  admission_no: string;
  full_name: string;
  father_name?: string | null;
  guardian_name?: string | null;
  phone?: string | null;
  roll_number: number | null;
}

export interface AttendanceRecordItem {
  id: string;
  student_id: string;
  student_name: string;
  admission_no: string;
  section_id: string;
  class_subject_id: string | null;
  attendance_date: string;
  status: "present" | "absent" | "late" | "excused" | "half_day";
  remarks: string | null;
  homework_completed?: boolean | null;
  book_completed?: boolean | null;
  uniform_proper?: boolean | null;
  uniform_remark?: string | null;
  sync_version: number;
}

export interface StudentAttendanceSummary {
  student_id: string;
  total_records: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  half_day: number;
  attendance_percentage: number | null;
  records: AttendanceRecordItem[];
}

export interface StaffAttendanceItem {
  id: string;
  staff_id: string;
  employee_code: string;
  full_name: string;
  designation: string;
  attendance_date: string;
  status: string;
  remarks: string | null;
}

export interface HomeworkItem {
  id: string;
  class_subject_id: string;
  subject_name: string;
  section_label: string;
  title: string;
  instructions: string;
  due_date: string;
}

export function listAcademicSessions() {
  return apiRequest<AcademicSessionItem[]>("/academics/sessions");
}

export function listSections(includeAll = false) {
  const qs = includeAll ? "?include_all=true" : "";
  return apiRequest<SectionItem[]>(`/academics/sections${qs}`);
}

export function listAllocations() {
  return apiRequest<AllocationItem[]>("/academics/allocations");
}

export function listStudents(sectionId?: string, includeAll = false) {
  const params = new URLSearchParams();
  if (sectionId) params.set("section_id", sectionId);
  if (includeAll) params.set("include_all", "true");
  const qs = params.toString() ? `?${params.toString()}` : "";
  return apiRequest<StudentItem[]>(`/academics/students${qs}`);
}

export function listLinkedChildren() {
  return apiRequest<StudentItem[]>("/academics/parents/me/children");
}

export function listHomework() {
  return apiRequest<HomeworkItem[]>("/academics/homework");
}

export interface AttendanceTodayInfo {
  today: string;
  timezone: string;
}

export function getAttendanceToday() {
  return apiRequest<AttendanceTodayInfo>("/attendance/today");
}

export function getSectionRoster(sectionId: string) {
  return apiRequest<RosterStudentItem[]>(`/attendance/students/section-roster/${sectionId}`);
}

export function getClassAttendance(sectionId: string, attendanceDate?: string) {
  const qs = attendanceDate ? `?attendance_date=${encodeURIComponent(attendanceDate)}` : "";
  return apiRequest<AttendanceRecordItem[]>(`/attendance/students/class/${sectionId}${qs}`);
}

export interface AttendanceDraftEntry {
  student_id: string;
  status: string;
  remarks?: string | null;
  homework_completed?: boolean | null;
  book_completed?: boolean | null;
  uniform_proper?: boolean | null;
  uniform_remark?: string | null;
}

export interface AttendanceDraftResponse {
  section_id: string;
  attendance_date: string;
  saved_at?: string | null;
  saved_by_name?: string | null;
  entries: AttendanceDraftEntry[];
}

export function getStudentAttendanceDraft(sectionId: string) {
  return apiRequest<AttendanceDraftResponse>(
    `/attendance/students/draft?section_id=${encodeURIComponent(sectionId)}`,
  );
}

export function saveStudentAttendanceDraft(payload: {
  academic_session_id: string;
  section_id: string;
  attendance_date?: string;
  entries: AttendanceDraftEntry[];
}) {
  return apiRequest<AttendanceDraftResponse>("/attendance/students/draft", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function markStudentAttendance(payload: {
  academic_session_id: string;
  section_id: string;
  attendance_date?: string;
  entries: Array<{
    student_id: string;
    status: string;
    remarks?: string | null;
    homework_completed?: boolean | null;
    book_completed?: boolean | null;
    uniform_proper?: boolean | null;
    uniform_remark?: string | null;
  }>;
}) {
  return apiRequest<AttendanceRecordItem[]>("/attendance/students/mark", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getStudentAttendanceSummary(studentId: string) {
  return apiRequest<StudentAttendanceSummary>(`/attendance/students/${studentId}`);
}

export function listMyOrSchoolStaffAttendance() {
  return apiRequest<StaffAttendanceItem[]>("/attendance/staff");
}
