import { apiRequest } from "@/lib/api-client";

export interface FeeHeadItem {
  id: string;
  name: string;
  code: string;
  is_recurring: boolean;
}

export interface FeeClassOption {
  id: string;
  name: string;
  numeric_order: number;
}

export interface ClassFeeStructureItem {
  id: string;
  structure_id: string;
  academic_session_id: string;
  session_name: string;
  class_id: string;
  class_name: string;
  class_order: number;
  fee_head_id: string;
  fee_head_name: string;
  fee_head_code: string;
  student_type: string;
  medium: string;
  amount: string;
  total_fees_display: string;
  due_day: number;
  installment_label: string;
}

export interface InvoiceItem {
  id: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  subtotal: string;
  base_amount?: string;
  misc_amount?: string;
  concession_amount: string;
  net_amount: string;
  paid_amount: string;
  balance: string;
  particulars?: string;
  misc_particulars?: string;
  status: string;
}

export interface ReconciliationSummary {
  ledger_balanced: boolean;
  total_debits: string;
  total_credits: string;
  total_billed: string;
  total_collected: string;
  total_outstanding: string;
}

export async function listFeeHeads(): Promise<FeeHeadItem[]> {
  return apiRequest<FeeHeadItem[]>("/finance/fee-heads");
}

export async function listSchoolClassesForFees(): Promise<FeeClassOption[]> {
  return apiRequest<FeeClassOption[]>("/academics/classes");
}

export async function listClassFeeStructures(params?: {
  academic_session_id?: string;
  class_id?: string;
  student_type?: string;
  medium?: string;
}): Promise<ClassFeeStructureItem[]> {
  const sp = new URLSearchParams();
  if (params?.academic_session_id) sp.set("academic_session_id", params.academic_session_id);
  if (params?.class_id) sp.set("class_id", params.class_id);
  if (params?.student_type) sp.set("student_type", params.student_type);
  if (params?.medium) sp.set("medium", params.medium);
  const qs = sp.toString();
  return apiRequest<ClassFeeStructureItem[]>(
    `/finance/fee-structures${qs ? `?${qs}` : ""}`,
  );
}

export async function createClassFeeStructure(payload: {
  class_id: string;
  academic_session_id?: string | null;
  fee_head_id?: string | null;
  student_type: string;
  medium: string;
  amount: string | number;
  due_day?: number;
  installment_label?: string;
}): Promise<ClassFeeStructureItem> {
  return apiRequest<ClassFeeStructureItem>("/finance/fee-structures", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateClassFeeStructure(
  structureId: string,
  payload: {
    class_id?: string;
    fee_head_id?: string;
    student_type?: string;
    medium?: string;
    amount?: string | number;
    due_day?: number;
    installment_label?: string;
  },
): Promise<ClassFeeStructureItem> {
  return apiRequest<ClassFeeStructureItem>(`/finance/fee-structures/${structureId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteClassFeeStructure(
  structureId: string,
): Promise<{ message: string }> {
  return apiRequest<{ message: string }>(`/finance/fee-structures/${structureId}`, {
    method: "DELETE",
  });
}

export async function getReconciliationSummary(): Promise<ReconciliationSummary> {
  return apiRequest<ReconciliationSummary>("/finance/reconciliation");
}

export async function listStudentInvoices(studentId: string): Promise<InvoiceItem[]> {
  return apiRequest<InvoiceItem[]>(`/finance/students/${studentId}/invoices`);
}

export async function collectFeePayment(payload: {
  invoice_id: string;
  amount: string;
  payment_method: string;
  idempotency_key: string;
}): Promise<{ receipt_number: string; remaining_balance: string; idempotent_replay: boolean }> {
  return apiRequest("/finance/payments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function generateMonthlyPayroll(monthYear: string, workingDays = 22) {
  return apiRequest<
    Array<{
      staff_id: string;
      full_name: string;
      base_salary: string;
      present_days: number;
      deductions: string;
      net_pay: string;
    }>
  >("/finance/payroll/generate", {
    method: "POST",
    body: JSON.stringify({ month_year: monthYear, working_days: workingDays }),
  });
}
