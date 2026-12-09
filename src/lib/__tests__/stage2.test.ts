import { describe, expect, it } from "vitest";
import { parseProductsCsv, SAMPLE_PRODUCT_CSV } from "../csv";
import { canAccessPath, getMenuForRole } from "../permissions";

describe("CSV product and opening stock import parser", () => {
  it("parses valid sample CSV rows into integer kobo, text thickness, and opening stock", () => {
    const result = parseProductsCsv(SAMPLE_PRODUCT_CSV);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({
      board_type: "MDF",
      thickness: "3/4 inch",
      selling_price_kobo: null,
      opening_stock: 0,
      show_on_website: false,
    });
    expect(result.rows[2]).toMatchObject({
      board_type: "Plywood",
      thickness: "1/2 inch",
      origin: "local",
      selling_price_kobo: 1850000,
      cost_price_kobo: 1500000,
      opening_stock: 40,
      show_on_website: true,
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
    expect(result.errors[0]).toContain("Missing required CSV column");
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
