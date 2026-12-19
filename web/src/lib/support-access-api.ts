import { apiRequest } from "@/lib/api-client";

export interface SupportAccessScopeItem {
  key: string;
  category: string;
  label: string;
  description: string;
}

export interface SupportAccessGrantItem {
  id: string;
  school_id: string;
  school_name: string;
  school_slug: string;
  scopes: string[];
  effective_scopes: string[];
  status: "pending" | "active" | "rejected" | "revoked" | "expired";
  reason: string;
  admin_note: string;
  duration_hours: number;
  requested_by_email: string | null;
  granted_by_email: string | null;
  revoked_by_email: string | null;
  approved_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface PlatformSupportAccessListResponse {
  scopes_catalog: SupportAccessScopeItem[];
  items: SupportAccessGrantItem[];
}

export interface PlatformSchoolSupportAccessResponse {
  school_id: string;
  school_name: string;
  school_slug: string;
  active_scopes: string[];
  scopes_catalog: SupportAccessScopeItem[];
  items: SupportAccessGrantItem[];
}

export interface SchoolSupportAccessResponse {
  active_scopes: string[];
  scopes_catalog: SupportAccessScopeItem[];
  items: SupportAccessGrantItem[];
}

// --- Platform Super Admin ---

export const listAllPlatformSupportGrants = (statusFilter?: string) =>
  apiRequest<PlatformSupportAccessListResponse>(
    statusFilter
      ? `/platform/support-access?status=${encodeURIComponent(statusFilter)}`
      : "/platform/support-access",
  );

export const getSchoolSupportAccessForPlatform = (schoolId: string) =>
  apiRequest<PlatformSchoolSupportAccessResponse>(
    `/platform/support-access/schools/${encodeURIComponent(schoolId)}`,
  );

export const requestSchoolSupportAccess = (
  schoolId: string,
  payload: { scopes: string[]; duration_hours: number; reason: string },
) =>
  apiRequest<SupportAccessGrantItem>(
    `/platform/support-access/schools/${encodeURIComponent(schoolId)}/request`,
    { method: "POST", body: JSON.stringify(payload) },
  );

export const revokeSupportGrantAsPlatform = (grantId: string, note = "") =>
  apiRequest<SupportAccessGrantItem>(
    `/platform/support-access/${encodeURIComponent(grantId)}/revoke`,
    { method: "POST", body: JSON.stringify({ note }) },
  );

// --- School Admin ---

export const getMySchoolSupportAccess = () =>
  apiRequest<SchoolSupportAccessResponse>("/school/support-access");

export const grantSupportAccessAsSchoolAdmin = (payload: {
  scopes: string[];
  duration_hours: number;
  reason: string;
}) =>
  apiRequest<SupportAccessGrantItem>("/school/support-access/grant", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const approveSupportRequestAsSchoolAdmin = (
  grantId: string,
  payload: { scopes?: string[]; duration_hours?: number; admin_note?: string },
) =>
  apiRequest<SupportAccessGrantItem>(
    `/school/support-access/${encodeURIComponent(grantId)}/approve`,
    { method: "POST", body: JSON.stringify(payload) },
  );

export const rejectSupportRequestAsSchoolAdmin = (grantId: string, note = "") =>
  apiRequest<SupportAccessGrantItem>(
    `/school/support-access/${encodeURIComponent(grantId)}/reject`,
    { method: "POST", body: JSON.stringify({ note }) },
  );

export const revokeSupportGrantAsSchoolAdmin = (grantId: string, note = "") =>
  apiRequest<SupportAccessGrantItem>(
    `/school/support-access/${encodeURIComponent(grantId)}/revoke`,
    { method: "POST", body: JSON.stringify({ note }) },
  );
