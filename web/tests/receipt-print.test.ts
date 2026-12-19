import { describe, expect, it } from "vitest";
import { buildLandscapeReceiptHtml, type PrintableReceiptData } from "@/lib/receipt-print";

const base: PrintableReceiptData = {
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
};

const LOGO = "data:image/png;base64,iVBORw0KGgo=";

describe("Dual-copy landscape fee receipt", () => {
  it("shows the school's own logo, name, address and footer on both STUDENT and SCHOOL copies", () => {
    const html = buildLandscapeReceiptHtml({
      ...base,
      schoolName: "Green Valley Public School",
      logoUrl: LOGO,
      schoolAddress: "12 Park Road, Rohtak",
      schoolPhone: "+91 98765 43210",
      receiptFooter: "Fees once paid are non-refundable.",
    });

    expect(html).toContain("STUDENT COPY");
    expect(html).toContain("SCHOOL COPY");
    expect(html.match(/<img class="logo" src="data:image\/png;base64,/g) ?? []).toHaveLength(2);
    // logo sits directly left of the school name on both copies
    expect(
      html.match(
        /<div class="brand">\s*<img class="logo"[^>]+>\s*<div class="brand-text">\s*<h1>Green Valley Public School<\/h1>/g,
      ) ?? [],
    ).toHaveLength(2);
    expect(html.match(/12 Park Road, Rohtak • \+91 98765 43210/g) ?? []).toHaveLength(2);
    expect(html.match(/Fees once paid are non-refundable\./g) ?? []).toHaveLength(2);
  });

  it("never leaks another school's identity: no logo tag and a neutral name when none is set", () => {
    const html = buildLandscapeReceiptHtml(base);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Cosmonaut");
    expect(html).toContain("<h1>School</h1>");
  });
});
