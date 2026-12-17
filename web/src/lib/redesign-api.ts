import { apiRequest } from "@/lib/api-client";

export interface DesignationItem {
  id: string;
  name: string;
  category: "teacher" | "non_teacher";
  is_active: boolean;
  staff_count: number;
}

export interface ProfileFieldItem {
  id: string;
  entity_type: "teacher" | "student";
  field_key: string;
  label: string;
  field_type: "text" | "number" | "date" | "select" | "boolean" | "textarea";
  options?: string[] | null;
  display_order: number;
  is_required: boolean;
  is_visible: boolean;
  is_archived: boolean;
}

export interface MyProfileResponse {
  role: string;
  school_name: string;
  user: { id: string; full_name: string; email: string };
  staff?: {
    id: string;
    teacher_id: string | null;
    employee_code: string;
    full_name: string;
    email: string;
    phone: string | null;
    gender: string | null;
    state: string | null;
    city: string | null;
    address: string | null;
    category: string | null;
    financial_status: string | null;
    department: string;
    designation: string;
    designation_id: string | null;
    qualification: string | null;
    specialization: string | null;
    classes_taught: string[];
    subjects_taught: string[];
    class_incharge: string[];
    joining_date: string;
    employment_status: string;
  } | null;
  student?: {
    id: string;
    admission_no: string;
    full_name: string;
    father_name: string | null;
    phone: string | null;
    state: string | null;
    city: string | null;
    address: string | null;
    category: string | null;
    date_of_birth: string | null;
    gender: string | null;
    admission_date: string;
    class_name: string | null;
    section_name: string | null;
    roll_number: number | null;
    class_incharge: string | null;
    total_fees: string;
    fees_paid: string;
    pending_fees: string;
  } | null;
  custom_fields: Array<{
    id: string;
    field_key: string;
    label: string;
    field_type: string;
    value: string | null;
  }>;
}

export interface PerformanceExplorerResponse {
  category: "unit_test" | "weekly_test" | "semester" | "overall";
  marked_dates: string[];
  assessments: Array<{
    id: string;
    name: string;
    date: string;
    type_code: string;
    type_name: string;
    class_label: string;
    subject: string;
    max_marks: number;
  }>;
  rows: Array<{
    mark_id: string;
    assessment_id: string;
    assessment_name: string;
    assessment_type: string;
    assessment_type_code: string;
    assessment_date: string;
    student_id: string;
    student_name: string;
    admission_no: string;
    class_name: string;
    section_name: string;
    class_label: string;
    subject_id: string;
    subject_name: string;
    status: string;
    max_marks: number;
    obtained_marks: number | null;
    percentage: number | null;
    grade: string | null;
  }>;
  summary: {
    total_mm: number;
    total_om: number;
    percentage: number | null;
    grade: string | null;
    eligible_count: number;
    highest_pct?: number | null;
    lowest_pct?: number | null;
  };
  subject_averages: Array<{
    subject: string;
    average_pct: number;
    average_marks: number;
    eligible_count: number;
  }>;
  class_averages: Array<{
    class_label: string;
    average_pct: number;
    average_marks: number;
    eligible_count: number;
  }>;
  trend: Array<{
    assessment_id: string;
    name: string;
    date: string;
    type: string;
    subject: string;
    average_pct: number;
    eligible_count: number;
  }>;
}

export function listDesignations() {
  return apiRequest<DesignationItem[]>("/academics/designations");
}

export function createDesignation(payload: { name: string; category: "teacher" | "non_teacher" }) {
  return apiRequest<DesignationItem>("/academics/designations", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteDesignation(id: string) {
  return apiRequest<void>(`/academics/designations/${id}`, { method: "DELETE" });
}

export function listProfileFields(entityType?: "teacher" | "student", includeArchived = false) {
  const qs = new URLSearchParams();
  if (entityType) qs.set("entity_type", entityType);
  if (includeArchived) qs.set("include_archived", "true");
  return apiRequest<ProfileFieldItem[]>(`/academics/profile-fields?${qs.toString()}`);
}

export function createProfileField(payload: {
  entity_type: "teacher" | "student";
  label: string;
  field_type: "text" | "number" | "date" | "select" | "boolean" | "textarea";
  display_order?: number;
  is_required?: boolean;
  is_visible?: boolean;
}) {
  return apiRequest<ProfileFieldItem>("/academics/profile-fields", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateProfileField(
  id: string,
  payload: Partial<{
    label: string;
    field_type: string;
    display_order: number;
    is_required: boolean;
    is_visible: boolean;
    is_archived: boolean;
  }>
) {
  return apiRequest<ProfileFieldItem>(`/academics/profile-fields/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function archiveProfileField(id: string) {
  return apiRequest<void>(`/academics/profile-fields/${id}`, { method: "DELETE" });
}

export function getMyProfile() {
  return apiRequest<MyProfileResponse>("/academics/me/profile");
}

export interface StaffBulkImportPayload {
  csv_text?: string;
  content?: string;
  xlsx_base64?: string;
  file_format?: "csv" | "xlsx" | "json";
  mode?: "upsert" | "create_only";
  staff_category?: "teacher" | "non_teacher";
  dry_run?: boolean;
  overwrite_blanks?: boolean;
  academic_session_id?: string | null;
}

export interface StaffBulkImportResult {
  dry_run: boolean;
  mode?: string;
  created_count: number;
  updated_count?: number;
  valid_count: number;
  subjects_created?: number;
  sections_assigned?: number;
  allocations_upserted?: number;
  error_count: number;
  preview: Array<Record<string, string | number>>;
  errors: Array<{ row: number; error: string }>;
}

export function bulkImportStaff(payload: StaffBulkImportPayload) {
  return apiRequest<StaffBulkImportResult>("/academics/staff/import-csv", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function importStaffCsv(csvText: string, dryRun = false) {
  return bulkImportStaff({ csv_text: csvText, dry_run: dryRun, mode: "upsert" });
}

export function updateStaffMember(id: string, payload: Record<string, unknown>) {
  return apiRequest<unknown>(`/academics/staff/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteStaffMember(id: string) {
  return apiRequest<{ message: string }>(`/academics/staff/${id}`, {
    method: "DELETE",
  });
}

export function bulkPromoteStudents(payload: {
  student_ids: string[];
  academic_session_id: string;
  target_section_id: string;
}) {
  return apiRequest<{ promoted_count: number }>("/academics/students/promote", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getPerformanceExplorer(params: {
  category: "unit_test" | "weekly_test" | "semester" | "overall";
  academic_session_id?: string;
  assessment_date?: string;
  assessment_id?: string;
  section_id?: string;
  subject_id?: string;
  student_id?: string;
  teacher_id?: string;
}) {
  const qs = new URLSearchParams();
  qs.set("category", params.category);
  if (params.academic_session_id) qs.set("academic_session_id", params.academic_session_id);
  if (params.assessment_date) qs.set("assessment_date", params.assessment_date);
  if (params.assessment_id) qs.set("assessment_id", params.assessment_id);
  if (params.section_id) qs.set("section_id", params.section_id);
  if (params.subject_id) qs.set("subject_id", params.subject_id);
  if (params.student_id) qs.set("student_id", params.student_id);
  if (params.teacher_id) qs.set("teacher_id", params.teacher_id);
  return apiRequest<PerformanceExplorerResponse>(`/analytics/performance/explorer?${qs.toString()}`);
}

export function listSchoolInvoices() {
  return apiRequest<
    Array<{
      id: string;
      invoice_number: string;
      student_id: string;
      student_name: string;
      guardian_name?: string;
      father_name?: string;
      admission_no: string;
      issue_date?: string;
      due_date: string;
      gross_amount: string;
      base_amount?: string;
      discount_amount: string;
      misc_amount?: string;
      particulars?: string;
      base_particulars?: string;
      misc_particulars?: string;
      concession_reason?: string;
      net_amount: string;
      paid_amount: string;
      balance: string;
      status: string;
    }>
  >("/finance/invoices");
}

export function listSchoolPayments() {
  return apiRequest<
    Array<{
      id: string;
      invoice_id?: string;
      student_id?: string;
      receipt_number: string;
      invoice_number: string;
      student_name: string;
      guardian_name?: string;
      father_name?: string;
      amount: string;
      misc_amount?: string;
      invoice_misc_amount?: string;
      particulars?: string;
      custom_particulars?: string;
      reference_no?: string;
      method: string;
      status?: string;
      paid_at: string;
    }>
  >("/finance/payments");
}

export function updateSchoolInvoiceEntry(
  invoiceId: string,
  payload: {
    entry_date?: string;
    invoice_number?: string;
    base_amount?: string | number;
    base_particulars?: string;
    misc_amount?: string | number;
    misc_particulars?: string;
    concession_amount?: string | number;
    concession_reason?: string;
  },
) {
  return apiRequest<Record<string, unknown>>(
    `/finance/invoices/${encodeURIComponent(invoiceId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function deleteSchoolInvoiceEntry(invoiceId: string, cascadePayments = false) {
  const qs = cascadePayments ? "?cascade_payments=true" : "";
  return apiRequest<Record<string, unknown>>(
    `/finance/invoices/${encodeURIComponent(invoiceId)}${qs}`,
    {
      method: "DELETE",
    },
  );
}

export function updateSchoolPaymentEntry(
  paymentId: string,
  payload: {
    paid_date?: string;
    receipt_number?: string;
    particulars?: string;
    payment_method?: string;
    reference_no?: string;
    amount?: string | number;
    misc_amount?: string | number;
  },
) {
  return apiRequest<Record<string, unknown>>(
    `/finance/payments/${encodeURIComponent(paymentId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function deleteSchoolPaymentEntry(paymentId: string) {
  return apiRequest<Record<string, unknown>>(
    `/finance/payments/${encodeURIComponent(paymentId)}`,
    {
      method: "DELETE",
    },
  );
}

export interface TransportBusItem {
  id: string;
  bus_number: string;
  registration_no: string;
  driver_name: string;
  driver_phone: string;
  conductor_name: string;
  conductor_phone: string;
  capacity: number;
  fuel_type: string;
  insurance_expiry: string | null;
  fitness_expiry: string | null;
  status: "active" | "maintenance" | "inactive";
  notes: string;
  assigned_routes: string[];
  allocated_students_count: number;
  available_seats: number;
  monthly_revenue: string;
}

export interface TransportRouteItem {
  id: string;
  bus_id?: string | null;
  bus_number?: string;
  route_code: string;
  route_name: string;
  start_point?: string;
  end_point?: string;
  vehicle_number: string;
  driver_name: string;
  driver_phone?: string;
  capacity: number;
  monthly_fee: string;
  status?: string;
  stops_count?: number;
  allocated_students_count?: number;
}

export interface TransportStopChargeItem {
  id: string;
  route_id: string;
  route_code: string;
  route_name: string;
  location_name: string;
  distance_km: string | null;
  monthly_charge: string;
  pickup_time: string;
  drop_time: string;
  allocated_students_count: number;
}

export interface TransportScheduleRecord {
  id: string;
  record_type: "trip_schedule" | "maintenance";
  bus_id: string | null;
  bus_label: string;
  route_id: string | null;
  route_label: string;
  shift_label: string;
  departure_time: string;
  arrival_time: string;
  maintenance_type: string;
  scheduled_date: string | null;
  cost: string;
  status: string;
  notes: string;
}

export interface TransportAllocationRecord {
  id: string;
  student_id: string;
  admission_no: string;
  student_name: string;
  father_name: string;
  phone: string;
  class_name: string;
  section_name: string;
  section_label: string;
  route_id: string;
  route_code: string;
  route_name: string;
  vehicle_number: string;
  driver_name: string;
  stop_id: string | null;
  pickup_stop: string;
  monthly_fee: string;
  is_active: boolean;
}

export function listTransportRoutes() {
  return apiRequest<TransportRouteItem[]>("/operations/transport/routes");
}

export function listTransportBuses() {
  return apiRequest<TransportBusItem[]>("/operations/transport/buses");
}

export function listTransportCharges() {
  return apiRequest<TransportStopChargeItem[]>("/operations/transport/charges");
}

export function listTransportSchedules() {
  return apiRequest<TransportScheduleRecord[]>("/operations/transport/schedules");
}

export function listTransportAllocations() {
  return apiRequest<TransportAllocationRecord[]>("/operations/transport/allocations");
}

export function listHiringPostings() {
  return apiRequest<
    Array<{
      id: string;
      title: string;
      department: string;
      designation_name: string;
      positions_count: number;
      status: string;
      notes: string;
      created_at: string;
    }>
  >("/operations/hiring");
}

export function createHiringPosting(payload: {
  title: string;
  department: string;
  designation_name: string;
  positions_count: number;
  notes: string;
}) {
  return apiRequest<unknown>("/operations/hiring", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function listGalleryItems() {
  return apiRequest<
    Array<{
      id: string;
      title: string;
      category: string;
      event_date: string;
      image_url: string;
      description: string;
    }>
  >("/operations/gallery");
}

export function createGalleryItem(payload: {
  title: string;
  category: string;
  event_date: string;
  image_url: string;
  description: string;
}) {
  return apiRequest<unknown>("/operations/gallery", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteGalleryItem(id: string) {
  return apiRequest<void>(`/operations/gallery/${id}`, { method: "DELETE" });
}

export interface InchargeFeeReportSection {
  section_id: string;
  label: string;
}

export interface InchargeFeeReportRow {
  student_id: string;
  admission_no: string;
  student_name: string;
  guardian_name?: string;
  father_name?: string;
  mother_name?: string;
  section_id: string;
  section_label: string;
  total_amount: string;
  paid_amount: string;
  balance: string;
}

export interface InchargeFeeReportResponse {
  sections: InchargeFeeReportSection[];
  rows: InchargeFeeReportRow[];
}

export function getTeacherInchargeFeeReport() {
  return apiRequest<InchargeFeeReportResponse>("/finance/incharge-fee-report");
}
