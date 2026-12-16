import { describe, expect, it } from "vitest";
import { buildLandscapeReceiptHtml } from "@/lib/receipt-print";

describe("Dual-copy landscape fee receipt", () => {
  it("renders the school logo to the left of the school name on both STUDENT COPY and SCHOOL COPY", () => {
    const html = buildLandscapeReceiptHtml({
      receiptNumber: "RCP-TEST-001",
      sessionName: "2026-27",
      paidAt: "2026-12-16T07:00:00Z",
      studentName: "Chetnay",
      admissionNo: "5083",
      fatherName: "Rajbir",
      address: "Darba Kalan",
      className: "1st",
      sectionName: "Neptune",
      paymentMode: "Cash",
      totalFee: "₹25,000",
      totalPaid: "₹10,000",
      pendingFee: "₹15,000",
      amountLabel: "Amount Paid",
      amountFormatted: "₹10,000",
    });

    expect(html).toContain("STUDENT COPY");
    expect(html).toContain("SCHOOL COPY");

    const logoMatches = html.match(/<img class="logo" src="data:image\/jpeg;base64,/g) ?? [];
    expect(logoMatches).toHaveLength(2);

    // Ensure logo appears directly inside .brand before <h1>Cosmonaut International School</h1> on both copies
    const brandMatches =
      html.match(
        /<div class="brand">\s*<img class="logo"[^>]+>\s*<div class="brand-text">\s*<h1>Cosmonaut International School<\/h1>/g,
      ) ?? [];
    expect(brandMatches).toHaveLength(2);
  });
});
