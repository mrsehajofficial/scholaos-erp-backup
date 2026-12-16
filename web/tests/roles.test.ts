import { describe, expect, it } from "vitest";
import { ROLE_WORKSPACE_REGISTRY, getRoleWorkspaceConfig } from "@/lib/roles";

describe("Distinct Role Workspace Registry", () => {
  it("gives every built-in role a unique route slug and strict role-based navigation", () => {
    const roles = Object.keys(ROLE_WORKSPACE_REGISTRY);
    const routes = new Set(roles.map((r) => ROLE_WORKSPACE_REGISTRY[r].routeSlug));
    expect(routes.size).toBe(roles.length);

    const studentNav = getRoleWorkspaceConfig("student").navItems.map((i) => i.id);
    expect(studentNav).toEqual([
      "dashboard",
      "ai_assistant",
      "my_attendance",
      "behaviour",
      "my_schedule",
      "my_performance",
      "my_fees",
      "academics",
      "homework",
      "syllabus",
      "notifications",
      "profile",
    ]);
    expect(studentNav).not.toContain("staff");
    expect(studentNav).not.toContain("hiring");

    const teacherNav = getRoleWorkspaceConfig("teacher").navItems.map((i) => i.id);
    expect(teacherNav).toEqual([
      "dashboard",
      "ai_assistant",
      "my_students",
      "behaviour",
      "my_attendance",
      "my_schedule",
      "registers",
      "academics",
      "homework",
      "syllabus",
      "examination",
      "fees",
      "my_performance",
      "notifications",
      "profile",
    ]);
    expect(teacherNav).not.toContain("salary");
    expect(teacherNav).not.toContain("users");

    const adminNav = getRoleWorkspaceConfig("school_admin").navItems.map((i) => i.id);
    expect(adminNav).toHaveLength(23);
    expect(adminNav).not.toContain("security_forensics");
    expect(adminNav).toContain("ai_assistant");
    expect(adminNav).toContain("approvals");
    expect(adminNav).toContain("registers");
    expect(adminNav).toContain("homework");
    expect(adminNav).toContain("syllabus");
    expect(adminNav).toContain("behaviour");
    expect(adminNav).toContain("staff");
    expect(adminNav).toContain("promote_students");
    expect(adminNav).toContain("hiring");
    expect(adminNav).toContain("settings");

    const superAdminNav = getRoleWorkspaceConfig("super_admin").navItems.map((i) => i.id);
    expect(superAdminNav).toHaveLength(24);
    expect(superAdminNav).toContain("ai_assistant");
    expect(superAdminNav).toContain("approvals");
    expect(superAdminNav).toContain("security_forensics");
    expect(superAdminNav).toContain("registers");
    expect(superAdminNav).toContain("homework");
    expect(superAdminNav).toContain("behaviour");
  });
});
