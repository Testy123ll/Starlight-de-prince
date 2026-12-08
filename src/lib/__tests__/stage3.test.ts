import { describe, expect, it } from "vitest";
import {
  validatePaymentAgainstTotal,
  validateReleaseRequest,
  validateSaleStock,
} from "../businessRules";
import { canConfirmPayment } from "../permissions";

describe("Stage 3 money, release, stock, and self-approval rules", () => {
  it("blocks overpayment above receipt total", () => {
    expect(validatePaymentAgainstTotal(450000, 300000, 150000)).toEqual({ ok: true });
    const over = validatePaymentAgainstTotal(450000, 300000, 200000);
    expect(over.ok).toBe(false);
    expect(over.error).toContain("Overpayment blocked");
  });

  it("blocks unpaid release and double release", () => {
    const unpaid = validateReleaseRequest(10, 0, 5, false, false);
    expect(unpaid.ok).toBe(false);

    expect(validateReleaseRequest(10, 0, 5, false, true)).toEqual({ ok: true });
    expect(validateReleaseRequest(10, 4, 6, true, false)).toEqual({ ok: true });

    const dbl = validateReleaseRequest(10, 10, 1, true, false);
    expect(dbl.ok).toBe(false);
    expect(dbl.error).toContain("Double/over release blocked");
  });

  it("blocks overselling based on on_hand minus sold_not_collected unless manager approves", () => {
    const blocked = validateSaleStock(100, 92, 10, "sales", false);
    expect(blocked.ok).toBe(false);
    expect(blocked.available).toBe(8);

    const salesOverrideAttempt = validateSaleStock(100, 92, 10, "sales", true);
    expect(salesOverrideAttempt.ok).toBe(false);

    const managerApproved = validateSaleStock(100, 92, 10, "manager", true);
    expect(managerApproved.ok).toBe(true);
  });

  it("allows unified branch Accountant payment confirmation while blocking Owner/Manager self-approval", () => {
    expect(canConfirmPayment("acct-1", "accountant", "acct-1")).toBe(true);
    expect(canConfirmPayment("owner-1", "owner", "owner-1")).toBe(false);
    expect(canConfirmPayment("acct-1", "accountant", "sales-1")).toBe(true);
  });
});
