import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SuperAdminPortal } from "@/components/super-admin/SuperAdminPortal";
import { getRoleWorkspaceConfig } from "@/lib/roles";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "sa-1", primary_role: "super_admin", is_platform_admin: true },
  }),
}));

vi.mock("@/lib/phase2-api", () => ({
  listPlatformSchools: vi.fn().mockResolvedValue({
    items: [
      {
        id: "school-1",
        name: "Alpha International",
        slug: "alpha-intl",
        code: "ALP-01",
        status: "active",
        currency_code: "INR",
        timezone: "Asia/Kolkata",
        user_count: 14,
        created_at: "2026-01-01T00:00:00Z",
      },
    ],
  }),
  listAuditLogs: vi.fn().mockResolvedValue({ items: [] }),
  createPlatformSchool: vi.fn(),
  updatePlatformSchoolStatus: vi.fn(),
}));

vi.mock("@/lib/billing-api", () => ({
  getBillingOverview: vi.fn().mockResolvedValue({
    total_schools: 1,
    by_state: { active: 1 },
    mrr: "4999",
    arr: "59988",
    pending_invoices_total: "0",
    renewals_next_14_days: [],
    needs_attention: [],
  }),
}));

vi.mock("@/lib/support-access-api", () => ({
  listAllPlatformSupportGrants: vi.fn().mockResolvedValue({
    scopes_catalog: [
      {
        key: "students_read",
        category: "Students",
        label: "View Students",
        description: "View student directory.",
      },
    ],
    items: [],
  }),
  getSchoolSupportAccessForPlatform: vi.fn(),
  requestSchoolSupportAccess: vi.fn(),
  revokeSupportGrantAsPlatform: vi.fn(),
}));

vi.mock("@/components/billing/PlatformBillingPanel", () => ({
  PlatformBillingPanel: () => <div data-testid="platform-billing-panel">Billing Panel</div>,
}));

describe("Super Admin Privacy-First Panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hides private school tabs from super_admin by default", () => {
    const superAdmin = getRoleWorkspaceConfig("super_admin");
    const ids = superAdmin.navItems.map((n) => n.id);
    expect(ids).toEqual([
      "overview",
      "schools",
      "billing",
      "support_access",
      "security_forensics",
      "profile",
    ]);
    expect(ids).not.toContain("students");
    expect(ids).not.toContain("fees");
    expect(ids).not.toContain("registers");
  });

  it("renders Platform Overview with Privacy By Design badge and Locked school status", async () => {
    render(<SuperAdminPortal activeTab="overview" onNavigate={vi.fn()} />);
    expect(await screen.findByText("PRIVACY BY DESIGN")).toBeTruthy();
    expect(await screen.findByText("Alpha International")).toBeTruthy();
    expect(screen.getByText("Locked")).toBeTruthy();
  });

  it("renders Schools Directory with Request Access button when no grant exists", async () => {
    render(<SuperAdminPortal activeTab="schools" onNavigate={vi.fn()} />);
    expect(await screen.findByText("Alpha International")).toBeTruthy();
    expect(screen.getByText("Private (Locked)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Request Access" })).toBeTruthy();
  });
});
