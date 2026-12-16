import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AIAssistantWorkspace } from "@/components/ai/AIAssistantWorkspace";

const apiRequestMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

describe("AIAssistantWorkspace Quick Intelligence Queries transition", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it("immediately switches from Quick Intelligence Queries to user bubble + live thinking card while /ask is pending", async () => {
    let resolveAsk!: (val: unknown) => void;
    const pendingAsk = new Promise((res) => {
      resolveAsk = res;
    });

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      if (path === "/ai/conversations" && (!init || !init.method || init.method === "GET")) {
        return Promise.resolve([]);
      }
      if (path === "/ai/config") {
        return Promise.resolve({
          base_url: "https://morrowtest.wasmer.app/v1",
          model: "gemini-flash-lite",
          has_custom_key: false,
          can_manage: false,
        });
      }
      if (path === "/ai/conversations" && init?.method === "POST") {
        return Promise.resolve({
          id: "conv-new-1",
          role_slug: "teacher",
          title: "School Assistant Thread",
        });
      }
      if (path === "/ai/conversations/conv-new-1/messages") {
        // Server still has [] before /ask finishes — must NOT wipe optimistic UI!
        return Promise.resolve([]);
      }
      if (path === "/ai/conversations/conv-new-1/ask") {
        return pendingAsk;
      }
      return Promise.resolve({});
    });

    render(<AIAssistantWorkspace roleExperience="teacher" />);

    const cardBtn = await screen.findByText("My Section Pending Fee Report");
    expect(screen.getByText("Quick Intelligence Queries")).toBeInTheDocument();

    fireEvent.click(cardBtn);

    // Must immediately hide Quick Intelligence Queries & show user bubble + thinking state
    await waitFor(() => {
      expect(screen.queryByText("Quick Intelligence Queries")).not.toBeInTheDocument();
    });
    expect(
      screen.getByText(
        "Show the complete fee report for my Class Incharge section with student name, total fee, paid amount, and pending balance.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Understanding question & verifying role scope/i),
    ).toBeInTheDocument();

    // Even after microtasks settle (POST /ai/conversations resolved), optimistic view stays intact
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Quick Intelligence Queries")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Understanding question & verifying role scope/i),
    ).toBeInTheDocument();

    // Resolve /ask and verify final answer renders
    resolveAsk({
      conversation_id: "conv-new-1",
      answer: "**Pending Fee Report (1st - Uranus):** Kritika ₹29,800",
      provider: "openai_compatible",
      model: "gemini-flash-lite",
      prompt_tokens: 100,
      completion_tokens: 40,
      verified_sources: ["sql:round_1(29_rows)"],
      follow_ups: [],
    });

    expect(await screen.findByText(/Kritika ₹29,800/)).toBeInTheDocument();
  });
});
