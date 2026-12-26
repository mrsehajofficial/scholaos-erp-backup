import { getSelectedSchoolId } from "@/lib/platform-school-context";
import type {
  AuthenticatedUser,
  HealthReadyResponse,
  LoginEventItem,
  ProblemDetails,
  TokenPairResponse,
  UserSessionItem,
} from "@/types/auth";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1";

export class ApiError extends Error {
  public readonly status: number;
  public readonly title: string;
  public readonly problem?: ProblemDetails;

  constructor(status: number, title: string, detail: string, problem?: ProblemDetails) {
    super(detail);
    this.status = status;
    this.title = title;
    this.problem = problem;
  }
}

export function getCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)scholaos_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function withCsrfHeader(headers: Headers, method?: string): void {
  const m = (method ?? "GET").toUpperCase();
  if (m === "POST" || m === "PUT" || m === "PATCH" || m === "DELETE") {
    const csrf = getCsrfToken();
    if (csrf && !headers.has("X-CSRF-Token")) {
      headers.set("X-CSRF-Token", csrf);
    }
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function refreshSessionCookie(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const headers = new Headers({ "Content-Type": "application/json" });
    withCsrfHeader(headers, "POST");
    const response = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({}),
    });
    return response.ok;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

async function parseError(response: Response): Promise<ApiError> {
  try {
    const problem = (await response.json()) as ProblemDetails;
    return new ApiError(
      response.status,
      problem.title || "Request Failed",
      problem.detail || response.statusText,
      problem
    );
  } catch {
    return new ApiError(response.status, "Request Failed", response.statusText);
  }
}

function withActiveSchoolHeader(headers: Headers): void {
  const selectedSchoolId = getSelectedSchoolId();
  if (selectedSchoolId && !headers.has("X-School-Id")) {
    headers.set("X-School-Id", selectedSchoolId);
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  options: { retryOnUnauthorized?: boolean } = { retryOnUnauthorized: true }
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  withCsrfHeader(headers, init.method);
  withActiveSchoolHeader(headers);

  let response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });

  if (response.status === 401 && options.retryOnUnauthorized) {
    const refreshed = await refreshSessionCookie();
    if (refreshed) {
      const retryHeaders = new Headers(init.headers);
      if (!retryHeaders.has("Content-Type") && init.body) {
        retryHeaders.set("Content-Type", "application/json");
      }
      withCsrfHeader(retryHeaders, init.method);
      withActiveSchoolHeader(retryHeaders);
      response = await fetch(`${API_BASE}${path}`, {
        ...init,
        credentials: "include",
        headers: retryHeaders,
      });
    }
  }

  if (!response.ok) {
    throw await parseError(response);
  }
  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export async function loginRequest(payload: {
  email: string;
  password: string;
  school_slug: string | null;
}): Promise<TokenPairResponse> {
  return apiRequest<TokenPairResponse>(
    "/auth/login",
    {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        client_type: "web",
        device_info: "School OS Web Portal",
      }),
    },
    { retryOnUnauthorized: false }
  );
}

export async function verifyMfaLoginRequest(
  challengeToken: string,
  code: string
): Promise<TokenPairResponse> {
  return apiRequest<TokenPairResponse>(
    "/auth/mfa/verify",
    {
      method: "POST",
      body: JSON.stringify({
        challenge_token: challengeToken,
        code: code.trim(),
        client_type: "web",
      }),
    },
    { retryOnUnauthorized: false }
  );
}

export async function fetchMeRequest(): Promise<AuthenticatedUser> {
  return apiRequest<AuthenticatedUser>("/auth/me");
}

export async function logoutRequest(): Promise<void> {
  await apiRequest<{ message: string }>(
    "/auth/logout",
    { method: "POST", body: JSON.stringify({}) },
    { retryOnUnauthorized: false }
  ).catch(() => undefined);
}

export async function logoutAllRequest(): Promise<void> {
  await apiRequest<{ message: string }>(
    "/auth/logout-all",
    { method: "POST" },
    { retryOnUnauthorized: false }
  );
}

export function listMySessions() {
  return apiRequest<UserSessionItem[]>("/auth/sessions");
}

export function revokeMySession(sessionId: string) {
  return apiRequest<{ message: string }>(`/auth/sessions/${sessionId}`, {
    method: "DELETE",
  });
}

export function listMyLoginHistory() {
  return apiRequest<LoginEventItem[]>("/auth/login-history");
}

export function setupMfa() {
  return apiRequest<{ secret: string; otpauth_uri: string; backup_codes: string[] }>(
    "/auth/mfa/setup",
    { method: "POST" }
  );
}

export function enableMfa(code: string) {
  return apiRequest<{ message: string }>("/auth/mfa/enable", {
    method: "POST",
    body: JSON.stringify({ code: code.trim() }),
  });
}

export function disableMfa(password: string, code: string) {
  return apiRequest<{ message: string }>("/auth/mfa/disable", {
    method: "POST",
    body: JSON.stringify({ password, code: code.trim() }),
  });
}

export function adminRevokeAllUserSessions(userId: string) {
  return apiRequest<{ message: string; revoked_count: number }>(
    `/users/${userId}/sessions/revoke-all`,
    { method: "POST" }
  );
}

export async function fetchReadinessRequest(): Promise<HealthReadyResponse> {
  return apiRequest<HealthReadyResponse>("/health/ready", {}, { retryOnUnauthorized: false });
}
