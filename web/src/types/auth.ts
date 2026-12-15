export interface SchoolSummary {
  id: string;
  name: string;
  slug: string;
  code: string;
  status: string;
  currency_code: string;
  timezone: string;
  branding_json: Record<string, unknown>;
}

export interface RoleWorkspaceMeta {
  role: string;
  display_name: string;
  workspace_route: string;
  accent_token: string;
  headline: string;
  navigation_modules: string[];
}

export interface AuthenticatedUser {
  id: string;
  school_id: string | null;
  email: string;
  full_name: string;
  primary_role: string;
  is_platform_admin: boolean;
  is_active: boolean;
  last_login_at: string | null;
  school: SchoolSummary | null;
  workspace: RoleWorkspaceMeta;
  permissions?: string[];
}

export interface TokenPairResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  session_id?: string | null;
  mfa_required?: boolean;
  challenge_token?: string | null;
  user?: AuthenticatedUser | null;
}

export interface UserSessionItem {
  id: string;
  user_id: string;
  client_type: string;
  device_info: string | null;
  origin_ip: string | null;
  last_ip: string | null;
  ip_change_count: number;
  risk_level: string;
  mfa_verified: boolean;
  next_daily_refresh_at: string | null;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
  created_at: string;
}

export interface LoginEventItem {
  id: string;
  email: string;
  outcome: string;
  ip_address: string | null;
  user_agent: string | null;
  session_id: string | null;
  risk_flags: string[];
  created_at: string;
}

export interface ProblemDetails {
  type?: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  request_id?: string;
  errors?: Array<{ loc?: unknown[]; msg: string; type?: string }>;
}

export interface HealthReadyResponse {
  status: "ready" | "degraded";
  checks: {
    postgres: string;
    redis: string;
  };
}
