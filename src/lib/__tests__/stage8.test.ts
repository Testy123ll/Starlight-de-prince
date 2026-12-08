import { describe, expect, it } from "vitest";
import { canAccessPath, canManageStaffAndBranches, canViewCostPrices } from "../permissions";

describe("Stage 8 Admin Area Role Isolation", () => {
  it("grants /admin entry to staff roles while isolating Owner-only privileges", () => {
    expect(canAccessPath("owner", "/admin")).toBe(true);
    expect(canAccessPath("manager", "/admin")).toBe(true);
    expect(canAccessPath("storekeeper", "/admin")).toBe(true);
    expect(canManageStaffAndBranches("owner")).toBe(true);
    expect(canManageStaffAndBranches("manager")).toBe(false);
    expect(canManageStaffAndBranches("storekeeper")).toBe(false);
  });

  it("restricts cost prices and profit visibility strictly to Owner and Manager", () => {
    expect(canViewCostPrices("owner")).toBe(true);
    expect(canViewCostPrices("manager")).toBe(true);
    expect(canViewCostPrices("storekeeper")).toBe(false);
    expect(canViewCostPrices("sales")).toBe(false);
    expect(canViewCostPrices("accountant")).toBe(false);
  });
});
