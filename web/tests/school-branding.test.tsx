import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
const refreshUserMock = vi.fn();
const loginMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  ApiError: class ApiError extends Error {},
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      primary_role: "school_admin",
      school: {
        id: "s1",
        name: "Green Valley Public School",
        slug: "greenvalley",
        code: "GV",
        status: "active",
        currency_code: "INR",
        timezone: "Asia/Kolkata",
        branding_json: { address: "12 Park Road", phone: "98765" },
      },
    },
    loading: false,
    login: loginMock,
    verifyMfa: vi.fn(),
    logout: vi.fn(),
    refreshUser: refreshUserMock,
  }),
}));

import { SchoolBrandingCard } from "@/components/admin/SchoolBrandingCard";
import { LoginForm } from "@/components/auth/login-form";

describe("School branding & multi-school sign-in", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    refreshUserMock.mockReset();
    loginMock.mockReset();
  });

  it("admin edits the school profile and saves it with the school's own details", async () => {
    apiRequestMock.mockResolvedValue({ school_name: "Green Valley Public School" });
    render(<SchoolBrandingCard />);

    expect(screen.getByDisplayValue("12 Park Road")).toBeInTheDocument();
    expect(screen.getByText("greenvalley")).toBeInTheDocument(); // school code shown
    fireEvent.change(screen.getByLabelText("Receipt Footer Note"), {
      target: { value: "Fees are non-refundable." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save School Profile/i }));

    await waitFor(() => expect(refreshUserMock).toHaveBeenCalled());
    const [path, init] = apiRequestMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/school/branding");
    expect(init.method).toBe("PUT");
    const body = JSON.parse(String(init.body));
    expect(body.school_name).toBe("Green Valley Public School");
    expect(body.address).toBe("12 Park Road");
    expect(body.receipt_footer).toBe("Fees are non-refundable.");
  });

  it("lets a user type a school code and sends it with the sign-in", async () => {
    loginMock.mockResolvedValue({ user: null, mfaRequired: true, challengeToken: "c1" });
    render(<LoginForm />);

    fireEvent.click(screen.getByRole("button", { name: /I have a school code/i }));
    fireEvent.change(screen.getByLabelText("School Code"), { target: { value: " GreenValley " } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: "head@greenvalley.edu" },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: "StrongPass#2026!" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign in to workspace/i }));

    await waitFor(() => expect(loginMock).toHaveBeenCalled());
    expect(loginMock.mock.calls[0][0].schoolSlug).toBe("greenvalley");
  });
});
