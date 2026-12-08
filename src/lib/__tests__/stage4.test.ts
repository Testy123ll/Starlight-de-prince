import { describe, expect, it } from "vitest";
import { canApproveRefund } from "../permissions";

function validateRefundQuantityAndAmount(
  collectedQty: number,
  alreadyRefundedQty: number,
  requestedQty: number,
  confirmedPaidKobo: number,
  alreadyRefundedKobo: number,
  requestedKobo: number
): { ok: boolean; error?: string } {
  if (requestedQty <= 0) {
    return { ok: false, error: "Returned quantity must be positive." };
  }
  if (alreadyRefundedQty + requestedQty > collectedQty) {
    return { ok: false, error: "Over-refund blocked: exceeds collected quantity." };
  }
  if (alreadyRefundedKobo + requestedKobo > confirmedPaidKobo) {
    return { ok: false, error: "Refund cap exceeded: exceeds confirmed paid amount." };
  }
  return { ok: true };
}

describe("Stage 4 refund and cancellation rules", () => {
  it("allows full and partial refunds within collected qty and confirmed payment", () => {
    expect(validateRefundQuantityAndAmount(4, 0, 4, 17000000, 0, 17000000)).toEqual({ ok: true });
    expect(validateRefundQuantityAndAmount(4, 0, 1, 17000000, 0, 4250000)).toEqual({ ok: true });
    expect(validateRefundQuantityAndAmount(4, 1, 2, 17000000, 4250000, 8500000)).toEqual({ ok: true });
  });

  it("blocks attempting to refund twice beyond collected qty or confirmed payment", () => {
    const doubleQty = validateRefundQuantityAndAmount(2, 2, 1, 8500000, 8500000, 4250000);
    expect(doubleQty.ok).toBe(false);
    expect(doubleQty.error).toContain("Over-refund blocked");

    const overCash = validateRefundQuantityAndAmount(4, 0, 3, 5000000, 0, 12750000);
    expect(overCash.ok).toBe(false);
    expect(overCash.error).toContain("Refund cap exceeded");
  });

  it("blocks self-approval of refund requests including Owner", () => {
    expect(canApproveRefund("mgr-1", "manager", "mgr-1")).toBe(false);
    expect(canApproveRefund("own-1", "owner", "own-1")).toBe(false);
    expect(canApproveRefund("mgr-1", "manager", "sales-1")).toBe(true);
  });
});
