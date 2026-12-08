import { describe, expect, it } from "vitest";
import { parseProductsCsv, SAMPLE_PRODUCT_CSV } from "../csv";
import { canAccessPath, getMenuForRole } from "../permissions";

describe("CSV product and opening stock import parser", () => {
  it("parses valid sample CSV rows into integer kobo and opening stock", () => {
    const result = parseProductsCsv(SAMPLE_PRODUCT_CSV);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      sku: "PLY-MAR-18",
      origin: "imported",
      selling_price_kobo: 4250000,
      cost_price_kobo: 3500000,
      opening_stock: 50,
    });
  });

  it("reports row-level validation errors on invalid origin or negative price", () => {
    const badCsv = `sku,name,board_type,length_mm,width_mm,thickness_mm,origin,selling_price_naira,opening_stock
BAD1,Test Board,Plywood,2440,1220,18,foreign,10000,5
BAD2,Test Board 2,Plywood,2440,1220,18,local,-500,5`;
    const result = parseProductsCsv(badCsv);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(2);
  });

  it("enforces missing required column error", () => {
    const result = parseProductsCsv("sku,name\nA1,Board");
    expect(result.errors[0]).toContain("Missing required CSV columns");
  });
});

describe("Stage 2 menu permissions", () => {
  it("allows Sales to access New Sale, Receipts, and Customers but not Products", () => {
    const salesPaths = getMenuForRole("sales").map((m) => m.path);
    expect(salesPaths).toContain("/sales/new");
    expect(salesPaths).toContain("/receipts");
    expect(salesPaths).toContain("/customers");
    expect(canAccessPath("sales", "/products")).toBe(false);
    expect(canAccessPath("owner", "/products")).toBe(true);
  });
});
