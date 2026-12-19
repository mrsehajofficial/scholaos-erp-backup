import { apiRequest } from "@/lib/api-client";

export type SubscriptionState = "trial" | "active" | "grace" | "read_only" | "suspended";

export interface BillingPlan {
  id: string;
  code: string;
  name: string;
  monthly_price_inr: string;
  max_students: number;
  features: string[];
  is_active: boolean;
}

export interface BillingInvoice {
  id: string;
  invoice_no: string;
  description: string;
  period_start: string | null;
  period_end: string | null;
  amount: string;
  gst_rate: string;
  gst_amount: string;
  total: string;
  status: "pending" | "paid" | "void";
  due_date: string | null;
  paid_at: string | null;
  payment_method: string;
  payment_reference: string;
}

export interface MySubscription {
  has_subscription: boolean;
  state: SubscriptionState;
  status?: string;
  plan: BillingPlan | null;
  addons?: string[];
  monthly_amount?: string;
  trial_ends_at?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  grace_days?: number;
  features: string[];
  feature_labels: Record<string, string>;
  usage: { students: number; max_students: number | null };
  banner: { level: "info" | "warning" | "danger"; message: string } | null;
  invoices: BillingInvoice[];
}

export interface PlatformBillingSchool {
  school_id: string;
  name: string;
  slug: string;
  school_status: string;
  students: number;
  has_subscription: boolean;
  plan: BillingPlan | null;
  state: SubscriptionState | "legacy";
  status: string | null;
  period_end: string | null;
  trial_ends_at: string | null;
  addons: string[];
  mrr: string;
  billing_email: string;
}

export interface BillingOverview {
  total_schools: number;
  by_state: Record<string, number>;
  mrr: string;
  arr: string;
  pending_invoices_total: string;
  renewals_next_14_days: Array<{ school: string; period_end: string }>;
  needs_attention: Array<{ school: string; state: string; period_end: string | null }>;
}

export const getMySubscription = () => apiRequest<MySubscription>("/billing/subscription");

export const getBillingPlans = () =>
  apiRequest<{
    plans: BillingPlan[];
    features: Record<string, string>;
    addon_prices: Record<string, number>;
  }>("/platform/billing/plans");

export const updateBillingPlan = (
  id: string,
  body: Partial<{
    name: string;
    monthly_price_inr: string;
    max_students: number;
    features: string[];
    is_active: boolean;
  }>,
) =>
  apiRequest<BillingPlan>(`/platform/billing/plans/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });

export const getBillingOverview = () => apiRequest<BillingOverview>("/platform/billing/overview");

export const getBillingSchools = () =>
  apiRequest<{ schools: PlatformBillingSchool[] }>("/platform/billing/schools");

export const setSchoolSubscription = (
  schoolId: string,
  body: Partial<{
    plan_code: string;
    status: string;
    trial_days: number;
    extend_months: number;
    grace_days: number;
    addons: string[];
    billing_email: string;
    gstin: string;
  }>,
) =>
  apiRequest<{ ok: boolean }>(`/platform/billing/schools/${schoolId}/subscription`, {
    method: "PUT",
    body: JSON.stringify(body),
  });

export const getSchoolInvoices = (schoolId: string) =>
  apiRequest<{ invoices: BillingInvoice[] }>(`/platform/billing/schools/${schoolId}/invoices`);

export const createSchoolInvoice = (
  schoolId: string,
  body: { months: number; description?: string },
) =>
  apiRequest<BillingInvoice>(`/platform/billing/schools/${schoolId}/invoices`, {
    method: "POST",
    body: JSON.stringify(body),
  });

export const markInvoicePaid = (invoiceId: string, method: string, reference: string) =>
  apiRequest<BillingInvoice>(`/platform/billing/invoices/${invoiceId}/mark-paid`, {
    method: "POST",
    body: JSON.stringify({ method, reference }),
  });

export const formatInrAmount = (v: string | number): string =>
  `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export interface OnboardingStep {
  id: string;
  title: string;
  hint: string;
  done: boolean;
  count: number | null;
  tab: string;
}

export interface OnboardingChecklistData {
  steps: OnboardingStep[];
  completed: number;
  total: number;
  percent: number;
  next_step: string | null;
}

export const getOnboardingChecklist = () =>
  apiRequest<OnboardingChecklistData>("/school/onboarding");

/** Download every record the school owns (students, staff, fees) as a ZIP of CSV files. */
export async function downloadSchoolExport(): Promise<void> {
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1";
  const res = await fetch(`${baseUrl}/school/export`, { credentials: "include" });
  if (!res.ok) throw new Error(`Export failed (${res.status}).`);
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = disposition.match(/filename="([^"]+)"/);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = match?.[1] ?? "school-data-export.zip";
  a.click();
  URL.revokeObjectURL(url);
}
