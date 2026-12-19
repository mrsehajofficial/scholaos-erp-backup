import { apiRequest } from "@/lib/api-client";

export interface PlatformSchool {
  id: string;
  name: string;
  slug: string;
  code: string;
  status: "active" | "suspended" | "deactivated";
  currency_code: string;
  timezone: string;
  user_count: number;
  created_at: string;
}

export interface SchoolUserItem {
  id: string;
  school_id: string | null;
  email: string;
  full_name: string;
  phone: string | null;
  primary_role: string;
  roles: string[];
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface PermissionItem {
  id: string;
  code: string;
  domain: string;
  description: string;
  supports_scope: boolean;
}

export interface RoleItem {
  id: string;
  school_id: string | null;
  slug: string;
  name: string;
  description: string;
  workspace_type: string;
  is_system: boolean;
  is_active: boolean;
  permissions: string[];
}

export interface SchoolSettingsItem {
  school_id: string;
  school_name: string;
  slug: string;
  code: string;
  currency_code: string;
  timezone: string;
  attendance_mode: "daily" | "period" | "both";
}

export interface AuditLogItem {
  id: string;
  school_id: string | null;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  created_at: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export function listPlatformSchools() {
  return apiRequest<Paginated<PlatformSchool>>("/platform/schools?page=1&page_size=50");
}

export function createPlatformSchool(payload: {
  name: string;
  slug: string;
  code: string;
  currency_code: string;
  timezone: string;
  initial_admin?: { full_name: string; email: string; password: string };
  plan_code?: string;
  trial_days?: number;
}) {
  return apiRequest<PlatformSchool>("/platform/schools", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updatePlatformSchoolStatus(
  schoolId: string,
  status: "active" | "suspended" | "deactivated",
  reason?: string
) {
  return apiRequest<PlatformSchool>(`/platform/schools/${schoolId}/status`, {
    method: "POST",
    body: JSON.stringify({ status, reason }),
  });
}

export function listSchoolUsers() {
  return apiRequest<Paginated<SchoolUserItem>>("/users?page=1&page_size=100");
}

export function createSchoolUser(payload: {
  full_name: string;
  email: string;
  password: string;
  role_slug: string;
}) {
  return apiRequest<SchoolUserItem>("/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function toggleSchoolUserActive(userId: string, isActive: boolean) {
  return apiRequest<SchoolUserItem>(`/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ is_active: isActive }),
  });
}

export function deleteSchoolUser(userId: string) {
  return apiRequest<{ message: string }>(`/users/${userId}`, {
    method: "DELETE",
  });
}

export function toggleSchoolUserAdminRole(userId: string, makeAdmin: boolean) {
  return apiRequest<{ user_id: string; primary_role: string; is_admin: boolean }>(
    `/users/${userId}/admin-role`,
    {
      method: "POST",
      body: JSON.stringify({ make_admin: makeAdmin }),
    }
  );
}

export function listPermissionsCatalog() {
  return apiRequest<PermissionItem[]>("/rbac/permissions");
}

export function listSchoolRoles() {
  return apiRequest<RoleItem[]>("/rbac/roles");
}

export function createCustomRole(payload: {
  slug: string;
  name: string;
  description: string;
  workspace_type: string;
  permission_codes: string[];
}) {
  return apiRequest<RoleItem>("/rbac/roles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getSchoolSettings() {
  return apiRequest<SchoolSettingsItem>("/school/settings");
}

export function updateSchoolSettings(payload: {
  attendance_mode?: "daily" | "period" | "both";
  currency_code?: string;
  timezone?: string;
}) {
  return apiRequest<SchoolSettingsItem>("/school/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function listAuditLogs() {
  return apiRequest<Paginated<AuditLogItem>>("/audit?page=1&page_size=30");
}
