import { describe, expect, it } from "vitest";
import { buildSalesReportCsv } from "../reportCsv";
import { canAccessPath } from "../permissions";

describe("Stage 5 reports CSV export and access control", () => {
  it("formats report rows into valid escaped CSV with Naira totals", () => {
    const csv = buildSalesReportCsv([
      {
        receipt_number: "SDP-2026-00001",
        created_at: "2026-12-08T19:00:00.000Z",
        branch_name: "Ikeja Main Yard",
        customer_name: 'Okafor, "Chinedu"',
        status: "paid",
        total_kobo: 4250000,
        confirmed_paid_kobo: 4250000,
        balance_kobo: 0,
        created_by_name: "Adaobi Nwosu",
      },
    ]);

    expect(csv).toContain("Receipt Number,Date (WAT),Branch");
    expect(csv).toContain("SDP-2026-00001");
    expect(csv).toContain('"Okafor, ""Chinedu"""');
    expect(csv).toContain("42500.00,42500.00,0.00");
  });

  it("restricts dashboard and audit log routes strictly to Owner and Manager", () => {
    expect(canAccessPath("owner", "/dashboard")).toBe(true);
    expect(canAccessPath("manager", "/dashboard")).toBe(true);
    expect(canAccessPath("owner", "/audit")).toBe(true);
    expect(canAccessPath("manager", "/audit")).toBe(true);

    expect(canAccessPath("sales", "/dashboard")).toBe(false);
    expect(canAccessPath("accountant", "/dashboard")).toBe(false);
    expect(canAccessPath("storekeeper", "/audit")).toBe(false);
  });
});
