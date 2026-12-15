import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, getCsrfToken } from "@/lib/api-client";

describe("API Client HttpOnly cookie refresh & CSRF", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(document, "cookie", {
      writable: true,
      value: "scholaos_csrf=nonce123.sig456",
    });
  });

  it("extracts CSRF token from cookie, sends credentials:include, and refreshes on 401", async () => {
    expect(getCsrfToken()).toBe("nonce123.sig456");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ title: "Token Expired", status: 401, detail: "Expired" }),
          { status: 401, headers: { "Content-Type": "application/problem+json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "",
            refresh_token: "",
            token_type: "bearer",
            expires_in: 900,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );

    const data = await apiRequest<{ ok: boolean }>("/auth/sessions", {
      method: "POST",
      body: JSON.stringify({ test: true }),
    });
    expect(data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const firstInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(firstInit.credentials).toBe("include");
    expect((firstInit.headers as Headers).get("X-CSRF-Token")).toBe("nonce123.sig456");
  });
});
