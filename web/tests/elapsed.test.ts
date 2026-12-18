import { describe, expect, it } from "vitest";
import { complaintElapsedMs, formatElapsed } from "@/lib/elapsed";

describe("formatElapsed", () => {
  it("shows seconds, minutes and hours below one day", () => {
    expect(formatElapsed(45_000)).toBe("45 sec");
    expect(formatElapsed(12 * 60_000 + 30_000)).toBe("12 min 30 sec");
    expect(formatElapsed(5 * 60_000)).toBe("5 min");
    expect(formatElapsed(3 * 3_600_000 + 12 * 60_000)).toBe("3 hrs 12 min");
    expect(formatElapsed(3_600_000)).toBe("1 hr");
  });

  it("shows days (with leftover hours) from one day onward", () => {
    expect(formatElapsed(86_400_000)).toBe("1 day");
    expect(formatElapsed(2 * 86_400_000 + 5 * 3_600_000)).toBe("2 days 5 hrs");
    expect(formatElapsed(8 * 86_400_000)).toBe("8 days");
  });

  it("never goes negative", () => {
    expect(formatElapsed(-5000)).toBe("0 sec");
  });
});

describe("complaintElapsedMs", () => {
  it("measures a same-day complaint from the exact registration time", () => {
    const created = new Date(2026, 11, 18, 9, 0, 0);
    const now = new Date(2026, 11, 18, 11, 30, 0).getTime();
    const ms = complaintElapsedMs(
      { complaint_date: "2026-12-18", created_at: created.toISOString() },
      now,
    );
    expect(formatElapsed(ms)).toBe("2 hrs 30 min");
  });

  it("measures a back-dated complaint from the start of its date", () => {
    const created = new Date(2026, 11, 18, 9, 0, 0);
    const now = new Date(2026, 11, 18, 11, 0, 0).getTime();
    const ms = complaintElapsedMs(
      { complaint_date: "2026-12-16", created_at: created.toISOString() },
      now,
    );
    expect(formatElapsed(ms)).toBe("2 days 11 hrs");
  });

  it("stops the clock at the closing time", () => {
    const created = new Date(2026, 11, 18, 9, 0, 0);
    const closed = new Date(2026, 11, 18, 9, 45, 0);
    const ms = complaintElapsedMs(
      {
        complaint_date: "2026-12-18",
        created_at: created.toISOString(),
        closed_at: closed.toISOString(),
      },
      Date.now(),
    );
    expect(formatElapsed(ms)).toBe("45 min");
  });
});
