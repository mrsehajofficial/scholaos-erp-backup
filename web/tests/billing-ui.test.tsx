import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
let mockUser: Record<string, unknown> = {
  id: "u1",
  school_id: "s1",
  is_platform_admin: false,
  primary_role: "school_admin",
};

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: mockUser, loading: false, refreshUser: vi.fn() }),
}));

import { OnboardingChecklist } from "@/components/admin/OnboardingChecklist";
import { SubscriptionCard } from "@/components/admin/SubscriptionCard";
import { PlatformBillingPanel } from "@/components/billing/PlatformBillingPanel";
import { SubscriptionBanner } from "@/components/billing/SubscriptionBanner";

const growth = {
  id: "p2",
  code: "growth",
  name: "Growth",
  monthly_price_inr: "5999.00",
  max_students: 800,
  features: ["registers", "syllabus"],
  is_active: true,
};

const mySub = {
  has_subscription: true,
  state: "grace",
  plan: growth,
  addons: [],
  monthly_amount: "5999.00",
  period_end: "2026-12-10",
  trial_ends_at: null,
  features: ["registers"],
  feature_labels: { registers: "Registers", transport: "Transport management" },
  usage: { students: 412, max_students: 800 },
  banner: { level: "warning", message: "Payment overdue. Please pay by 2026-12-17." },
  invoices: [
    {
      id: "i1",
      invoice_no: "INV-2026-00001",
      description: "Subscription",
      period_start: "2026-11-10",
      period_end: "2026-12-10",
      amount: "5999.00",
      gst_rate: "18.00",
      gst_amount: "1079.82",
      total: "7078.82",
      status: "pending",
      due_date: "2026-12-17",
      paid_at: null,
      payment_method: "",
      payment_reference: "",
    },
  ],
};

describe("billing UI", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    mockUser = {
      id: "u1",
      school_id: "s1",
      is_platform_admin: false,
      primary_role: "school_admin",
    };
  });

  it("shows the overdue warning banner to a school user, but nothing for the platform admin", async () => {
    apiRequestMock.mockResolvedValue(mySub);
    const { unmount } = render(<SubscriptionBanner />);
    expect(await screen.findByText(/Payment overdue/)).toBeInTheDocument();
    unmount();

    apiRequestMock.mockClear();
    mockUser = { id: "sa", school_id: null, is_platform_admin: true, primary_role: "super_admin" };
    render(<SubscriptionBanner />);
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("shows the plan, student usage, feature availability and invoices on the settings card", async () => {
    apiRequestMock.mockResolvedValue(mySub);
    render(<SubscriptionCard />);
    expect(await screen.findByText("Growth")).toBeInTheDocument();
    expect(screen.getByText("412 / 800")).toBeInTheDocument();
    expect(screen.getByText(/Transport management — not in plan/)).toBeInTheDocument();
    expect(screen.getByText("INV-2026-00001")).toBeInTheDocument();
    expect(screen.getByText("Payment due")).toBeInTheDocument();
  });

  it("walks the admin through onboarding steps and hides itself at 100%", async () => {
    const onNavigate = vi.fn();
    apiRequestMock.mockResolvedValue({
      steps: [
        { id: "profile", title: "Add school logo", hint: "h", done: true, count: null, tab: "settings" },
        { id: "students", title: "Import students", hint: "h", done: false, count: 0, tab: "students" },
      ],
      completed: 1,
      total: 2,
      percent: 50,
      next_step: "students",
    });
    const { unmount } = render(<OnboardingChecklist onNavigate={onNavigate} />);
    expect(await screen.findByText("50%")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Import students"));
    expect(onNavigate).toHaveBeenCalledWith("students");
    unmount();

    apiRequestMock.mockResolvedValue({ steps: [], completed: 2, total: 2, percent: 100, next_step: null });
    const { container } = render(<OnboardingChecklist onNavigate={onNavigate} />);
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledTimes(2));
    expect(container).toBeEmptyDOMElement();
  });

  it("lets the platform admin change a school's plan and record a payment", async () => {
    const calls: Array<{ path: string; method?: string; body: unknown }> = [];
    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      calls.push({ path, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path === "/platform/billing/overview")
        return Promise.resolve({
          total_schools: 1,
          by_state: { active: 1 },
          mrr: "5999.00",
          arr: "71988.00",
          pending_invoices_total: "7078.82",
          renewals_next_14_days: [],
          needs_attention: [],
        });
      if (path === "/platform/billing/schools")
        return Promise.resolve({
          schools: [
            {
              school_id: "s1",
              name: "Green Valley",
              slug: "greenvalley",
              school_status: "active",
              students: 412,
              has_subscription: true,
              plan: growth,
              state: "active",
              status: "active",
              period_end: "2027-01-10",
              trial_ends_at: null,
              addons: [],
              mrr: "5999.00",
              billing_email: "",
            },
          ],
        });
      if (path === "/platform/billing/plans")
        return Promise.resolve({
          plans: [growth, { ...growth, id: "p3", code: "scale", name: "Scale", monthly_price_inr: "9999.00" }],
          features: { registers: "Registers", transport: "Transport management" },
          addon_prices: { transport: 499 },
        });
      if (path === "/platform/billing/schools/s1/invoices")
        return Promise.resolve({
          invoices: [mySub.invoices[0]],
        });
      return Promise.resolve({ ok: true });
    });

    render(<PlatformBillingPanel />);
    expect(await screen.findByText("Green Valley")).toBeInTheDocument();
    expect(screen.getAllByText(/₹5,999/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    fireEvent.change(await screen.findByLabelText("Plan"), { target: { value: "scale" } });
    fireEvent.change(screen.getByLabelText(/Extend paid period/), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Subscription/i }));
    await waitFor(() => {
      const put = calls.find((c) => c.method === "PUT");
      expect(put?.path).toBe("/platform/billing/schools/s1/subscription");
      expect(put?.body).toMatchObject({ plan_code: "scale", extend_months: 3 });
    });

    fireEvent.change(await screen.findByLabelText(/Payment reference/), {
      target: { value: "UTR998" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Mark Paid/i }));
    await waitFor(() => {
      const paid = calls.find((c) => c.path === "/platform/billing/invoices/i1/mark-paid");
      expect(paid?.body).toMatchObject({ reference: "UTR998" });
    });
  });
});
