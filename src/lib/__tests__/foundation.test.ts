import { describe, expect, it } from "vitest";
import { formatLagosDateTime, formatNairaFromKobo, nairaToKobo } from "../format";
import {
  canAccessPath,
  canApproveRefund,
  canConfirmPayment,
  canManageStaffAndBranches,
  canViewCostPrices,
  getMenuForRole,
} from "../permissions";

describe("Naira kobo & Africa/Lagos formatting", () => {
  it("formats integer kobo cleanly in Naira", () => {
    expect(formatNairaFromKobo(4250000)).toBe("₦42,500");
    expect(formatNairaFromKobo(0)).toBe("₦0");
    expect(formatNairaFromKobo(125050)).toBe("₦1,250.5");
  });

  it("rejects non-integer kobo values", () => {
    expect(() => formatNairaFromKobo(100.5)).toThrow();
  });

  it("converts Naira amounts accurately to integer kobo", () => {
    expect(nairaToKobo(42500)).toBe(4250000);
    expect(nairaToKobo(19.99)).toBe(1999);
    expect(() => nairaToKobo(-5)).toThrow();
  });

  it("formats timestamps in Africa/Lagos (WAT)", () => {
    const formatted = formatLagosDateTime("2026-12-08T19:00:00.000Z");
    expect(formatted).toContain("WAT");
    expect(formatted).toContain("20:00");
  });
});

describe("Role menu & permission isolation", () => {
  it("shows each role only its permitted menu routes", () => {
    const salesPaths = getMenuForRole("sales").map((m) => m.path);
    expect(salesPaths).toContain("/sales/new");
    expect(salesPaths).not.toContain("/payments");
    expect(salesPaths).not.toContain("/staff");
    expect(salesPaths).not.toContain("/branches");
    expect(salesPaths).not.toContain("/audit");

    const acctPaths = getMenuForRole("accountant").map((m) => m.path);
    expect(acctPaths).toContain("/payments");
    expect(acctPaths).toContain("/debts");
    expect(acctPaths).toContain("/sales/new");
    expect(acctPaths).toContain("/releases");
    expect(acctPaths).not.toContain("/staff");

    const storePaths = getMenuForRole("storekeeper").map((m) => m.path);
    expect(storePaths).toContain("/releases");
    expect(storePaths).toContain("/stock");
    expect(storePaths).not.toContain("/payments");
    expect(storePaths).not.toContain("/debts");
    expect(storePaths).not.toContain("/staff");

    const ownerPaths = getMenuForRole("owner").map((m) => m.path);
    expect(ownerPaths).toContain("/staff");
    expect(ownerPaths).toContain("/branches");
    expect(ownerPaths).toContain("/products");
    expect(ownerPaths).toContain("/audit");
  });

  it("blocks forbidden paths via canAccessPath", () => {
    expect(canAccessPath("sales", "/staff")).toBe(false);
    expect(canAccessPath("accountant", "/branches")).toBe(false);
    expect(canAccessPath("storekeeper", "/payments")).toBe(false);
    expect(canAccessPath("manager", "/products")).toBe(false);
    expect(canAccessPath("owner", "/staff")).toBe(true);
  });

  it("restricts cost prices and staff/branch mutations", () => {
    expect(canViewCostPrices("owner")).toBe(true);
    expect(canViewCostPrices("manager")).toBe(true);
    expect(canViewCostPrices("sales")).toBe(false);
    expect(canViewCostPrices("accountant")).toBe(false);
    expect(canViewCostPrices("storekeeper")).toBe(false);

    expect(canManageStaffAndBranches("owner")).toBe(true);
    expect(canManageStaffAndBranches("manager")).toBe(false);
    expect(canManageStaffAndBranches("sales")).toBe(false);
  });

  it("allows branch Accountant payment confirmation while blocking leadership self-approval and refund self-approval", () => {
    expect(canConfirmPayment("staff-1", "owner", "staff-1")).toBe(false);
    expect(canConfirmPayment("staff-1", "accountant", "staff-1")).toBe(true);
    expect(canConfirmPayment("staff-2", "accountant", "staff-1")).toBe(true);
    expect(canConfirmPayment("staff-2", "sales", "staff-1")).toBe(false);

    expect(canApproveRefund("staff-1", "owner", "staff-1")).toBe(false);
    expect(canApproveRefund("staff-1", "manager", "staff-1")).toBe(false);
    expect(canApproveRefund("staff-2", "manager", "staff-1")).toBe(true);
    expect(canApproveRefund("staff-2", "accountant", "staff-1")).toBe(false);
  });
});
