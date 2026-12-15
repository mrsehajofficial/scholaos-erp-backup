import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

const loginMock = vi.fn().mockResolvedValue({
  user: null,
  mfaRequired: true,
  challengeToken: "chal-123",
});
const verifyMfaMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: null,
    loading: false,
    login: loginMock,
    verifyMfa: verifyMfaMock,
    logout: vi.fn(),
    refreshUser: vi.fn(),
  }),
}));

import { LoginForm } from "@/components/auth/login-form";

describe("LoginForm", () => {
  it("hides any Super/Platform Admin toggle, validates fields, and renders MFA step when required", async () => {
    render(<LoginForm />);

    expect(screen.queryByText(/Platform Admin/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Super Admin/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Sign in to workspace/i }));
    expect(
      await screen.findByText(/Enter a valid institutional email address/i),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Password must be at least 6 characters/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: "admin@school.edu" },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: "StrongPass#2026!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Sign in to workspace/i }));

    expect(await screen.findByText(/Two-Factor Authentication Required/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Authenticator \/ Backup Code/i)).toBeInTheDocument();
  });
});
