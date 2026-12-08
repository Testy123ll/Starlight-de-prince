import type { StaffRole } from "@/types/database";

export function validatePaymentAgainstTotal(
  receiptTotalKobo: number,
  existingActivePaymentsKobo: number,
  newPaymentKobo: number
): { ok: boolean; error?: string } {
  if (newPaymentKobo <= 0) {
    return { ok: false, error: "Payment amount must be greater than zero." };
  }
  if (existingActivePaymentsKobo + newPaymentKobo > receiptTotalKobo) {
    return { ok: false, error: "Overpayment blocked: payment exceeds remaining balance." };
  }
  return { ok: true };
}

export function validateReleaseRequest(
  soldQty: number,
  alreadyReleasedQty: number,
  requestedReleaseQty: number,
  isPaidInFull: boolean,
  isCreditApproved: boolean
): { ok: boolean; error?: string } {
  if (!isPaidInFull && !isCreditApproved) {
    return {
      ok: false,
      error: "Release blocked until payment is confirmed in full or credit is approved.",
    };
  }
  if (requestedReleaseQty <= 0) {
    return { ok: false, error: "Release quantity must be greater than zero." };
  }
  if (alreadyReleasedQty + requestedReleaseQty > soldQty) {
    return { ok: false, error: "Double/over release blocked: exceeds uncollected quantity." };
  }
  return { ok: true };
}

export function validateSaleStock(
  onHand: number,
  soldNotCollected: number,
  requestedQty: number,
  role: StaffRole,
  managerOversellApproved: boolean
): { ok: boolean; available: number; error?: string } {
  const available = onHand - soldNotCollected;
  if (requestedQty <= available) {
    return { ok: true, available };
  }
  if (managerOversellApproved && (role === "manager" || role === "owner")) {
    return { ok: true, available };
  }
  return {
    ok: false,
    available,
    error: `Overselling blocked: only ${available} sheets available.`,
  };
}
