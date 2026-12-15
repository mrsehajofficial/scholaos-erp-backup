import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { SchoolAdminWorkspace } from "@/components/workspaces/school-admin-workspace";
import { SuperAdminWorkspace } from "@/components/workspaces/super-admin-workspace";

vi.mock("@/lib/phase2-api", () => ({
  listPlatformSchools: vi.fn().mockResolvedValue({
    items: [
      {
        id: "s-1",
        name: "Greenfield International Academy [DEMO]",
        slug: "greenfield-demo",
        code: "GFIA-DEMO",
        status: "active",
        currency_code: "INR",
        timezone: "Asia/Kolkata",
        user_count: 9,
        created_at: "2026-12-10T00:00:00Z",
      },
    ],
    total: 1,
    page: 1,
    page_size: 50,
  }),
  createPlatformSchool: vi.fn(),
  updatePlatformSchoolStatus: vi.fn(),
  listAuditLogs: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 30 }),
  listSchoolUsers: vi.fn().mockResolvedValue({
    items: [
      {
        id: "u-1",
        school_id: "s-1",
        email: "teacher@greenfield.demo",
        full_name: "Ananya Sharma",
        phone: null,
        primary_role: "teacher",
        roles: ["teacher"],
        is_active: true,
        last_login_at: null,
        created_at: "2026-12-10T00:00:00Z",
      },
    ],
    total: 1,
    page: 1,
    page_size: 50,
  }),
  createSchoolUser: vi.fn(),
  toggleSchoolUserActive: vi.fn(),
  deleteSchoolUser: vi.fn(),
  toggleSchoolUserAdminRole: vi.fn(),
  listPermissionsCatalog: vi.fn().mockResolvedValue([
    {
      id: "p-1",
      code: "attendance.student.view",
      domain: "attendance",
      description: "View student attendance",
      supports_scope: true,
    },
    {
      id: "p-2",
      code: "platform.schools.manage",
      domain: "platform",
      description: "Platform only",
      supports_scope: false,
    },
  ]),
  listSchoolRoles: vi.fn().mockResolvedValue([
    {
      id: "r-1",
      school_id: null,
      slug: "teacher",
      name: "Subject Teacher",
      description: "Teacher",
      workspace_type: "teacher",
      is_system: true,
      is_active: true,
      permissions: ["attendance.student.mark"],
    },
  ]),
  createCustomRole: vi.fn(),
  getSchoolSettings: vi.fn().mockResolvedValue({
    school_id: "s-1",
    school_name: "Greenfield",
    slug: "greenfield-demo",
    code: "GFIA-DEMO",
    currency_code: "INR",
    timezone: "Asia/Kolkata",
    attendance_mode: "both",
  }),
  updateSchoolSettings: vi.fn(),
}));

vi.mock("@/lib/erp-api", () => ({
  getSchoolDashboard: vi.fn().mockResolvedValue({
    date: "2026-12-10",
    counts: { students: 2, teachers: 1, staff: 1, pending_marks_submissions: 0 },
    today_attendance: { present: 2, absent: 0, late: 0, total_marked: 2, rate_pct: 100 },
    attendance_trend: [],
    recent_admissions: [],
    upcoming_examinations: [],
    finance: { fee_collected: "0.00", fee_outstanding: "0.00" },
    recent_announcements: [],
  }),
}));

describe("Phase 2 Live Role Workspaces", () => {
  it("renders SuperAdminWorkspace with school tenant registry", async () => {
    render(<SuperAdminWorkspace />);
    expect(
      await screen.findByText(/Greenfield International Academy/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create School Tenant/i })).toBeInTheDocument();
  });

  it("renders SchoolAdminWorkspace and hides platform permissions in custom role builder", async () => {
    render(<SchoolAdminWorkspace />);
    expect(await screen.findByText(/School Operations Overview/i)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Users \(1\)/i }));
    expect(await screen.findByText("Ananya Sharma")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Roles & RBAC/i }));
    await waitFor(() => {
      expect(screen.getByText(/Create Custom School Role/i)).toBeInTheDocument();
    });
    expect(screen.getByText("attendance.student.view")).toBeInTheDocument();
    expect(screen.queryByText("platform.schools.manage")).not.toBeInTheDocument();
  });
});
