import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DailyHomeworkSection } from "@/components/academics/DailyHomeworkSection";

const apiRequestMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

describe("DailyHomeworkSection single-subject drafts -> combined WhatsApp send", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("selects one subject at a time, steps through drafts, and combines all filled subjects into one WhatsApp send", async () => {
    let dispatchedBody: Record<string, unknown> | null = null;

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      if (path.startsWith("/academics/homework/daily-tracker")) {
        return Promise.resolve({
          target_date: "2026-12-16",
          school_timezone: "Asia/Kolkata",
          school_local_time: "13:15",
          school_local_time_label: "01:15 PM",
          daily_cutoff_time: "14:30",
          daily_cutoff_label: "02:30 PM",
          is_past_cutoff: false,
          can_post_homework: true,
          can_manage_settings: false,
          summary: {
            total_subjects: 2,
            sent_count: 0,
            missing_count: 2,
            overdue_count: 0,
            completion_pct: 0,
          },
          whatsapp_config: {
            enabled: true,
            is_configured: true,
            provider: "meta_cloud",
            meta_phone_number_id: "12345",
            has_meta_access_token: true,
            meta_api_version: "v21.0",
            webhook_url: "",
            has_webhook_api_key: false,
            daily_cutoff_time: "14:30",
            daily_cutoff_label: "02:30 PM",
            auto_deadline_check_enabled: true,
            skip_sundays: true,
            admin_whatsapp_phone: "9812351611",
            default_country_code: "91",
            last_cutoff_checked_date: null,
            last_cutoff_checked_at: null,
          },
          subject_statuses: [
            {
              class_subject_id: "cs-eng-1",
              class_id: "c1",
              class_name: "1st",
              section_id: "s1",
              section_name: "Uranus",
              section_label: "1st - Uranus",
              subject_id: "sub1",
              subject_name: "English",
              subject_code: "ENG",
              teacher_id: "t1",
              teacher_staff_id: "stf1",
              teacher_name: "Gurpreet Kaur",
              teacher_phone: "",
              has_teacher_whatsapp: false,
              student_count: 29,
              student_whatsapp_count: 29,
              sent_today: false,
              is_overdue: false,
              alerted_today: false,
              today_entries: [],
            },
            {
              class_subject_id: "cs-math-1",
              class_id: "c1",
              class_name: "1st",
              section_id: "s1",
              section_name: "Uranus",
              section_label: "1st - Uranus",
              subject_id: "sub2",
              subject_name: "Math",
              subject_code: "MTH",
              teacher_id: "t1",
              teacher_staff_id: "stf1",
              teacher_name: "Gurpreet Kaur",
              teacher_phone: "",
              has_teacher_whatsapp: false,
              student_count: 29,
              student_whatsapp_count: 29,
              sent_today: false,
              is_overdue: false,
              alerted_today: false,
              today_entries: [],
            },
          ],
          recent_homework: [],
          dispatch_logs: [],
        });
      }
      if (path === "/academics/homework/dispatch" && init?.body) {
        dispatchedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve({
          posted_count: 2,
          combined_sections_count: 1,
          whatsapp_summary: {
            is_configured: true,
            combined_messages_count: 1,
            total_recipients: 29,
            sent_count: 29,
            queued_count: 0,
            status: "sent",
          },
        });
      }
      return Promise.resolve({});
    });

    render(<DailyHomeworkSection roleMode="teacher" />);
    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(2);
    // Only first subject selected at once
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveAttribute("aria-checked", "false");

    // Fill English
    fireEvent.change(screen.getByPlaceholderText(/English Chapter 4/i), {
      target: { value: "Poem 3 Reading" },
    });
    fireEvent.change(screen.getByPlaceholderText(/Write today's English homework/i), {
      target: { value: "Read page 18 aloud." },
    });

    // Step to Math via guided button (selects ONLY Math now)
    fireEvent.click(screen.getByRole("button", { name: /Save & Fill Math/i }));
    expect(radios[0]).toHaveAttribute("aria-checked", "false");
    expect(radios[1]).toHaveAttribute("aria-checked", "true");

    // Fill Math
    fireEvent.change(screen.getByPlaceholderText(/Math Chapter 4/i), {
      target: { value: "Addition Ex 4.2" },
    });
    fireEvent.change(screen.getByPlaceholderText(/Write today's Math homework/i), {
      target: { value: "Solve Q1 to Q10." },
    });

    // Live combined preview shows both subjects combined together
    expect(screen.getByText(/\*Subjects Included:\* 2/i)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Combine & Send 2 Filled Subject\(s\) \(ERP \+ WhatsApp\)/i,
      }),
    );

    await waitFor(() => {
      expect(dispatchedBody).not.toBeNull();
    });
    expect(dispatchedBody).toMatchObject({
      send_whatsapp: true,
      entries: [
        {
          class_subject_id: "cs-eng-1",
          title: "Poem 3 Reading",
          instructions: "Read page 18 aloud.",
        },
        {
          class_subject_id: "cs-math-1",
          title: "Addition Ex 4.2",
          instructions: "Solve Q1 to Q10.",
        },
      ],
    });
    expect(
      await screen.findByText(/Combined into 1 unified WhatsApp message\(s\)/i),
    ).toBeInTheDocument();
  });
});
