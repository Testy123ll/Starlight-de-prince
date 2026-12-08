import { describe, expect, it } from "vitest";
import {
  calculateCartTotalKobo,
  isSpamSubmission,
  normalizeTrackingPhone,
  validateCheckoutInput,
} from "../publicApi";
import type { PublicProduct } from "@/types/database";

const SAMPLE_PRODUCT: PublicProduct = {
  id: "prod-1",
  sku: "PLY-18-IMP",
  name: "18mm Marine Plywood",
  board_type: "plywood",
  brand: "Starlight",
  length_mm: 2440,
  width_mm: 1220,
  thickness_mm: 18,
  grade: "Marine A/B",
  origin: "imported",
  selling_price_kobo: 3_500_000,
  total_available: 25,
  stock_by_branch: {
    "branch-ikj": 15,
    "branch-abj": 10,
  },
};

describe("Stage 7 Public Storefront Logic", () => {
  it("calculates cart totals in integer kobo without floating point drift", () => {
    const total = calculateCartTotalKobo([
      { product: SAMPLE_PRODUCT, quantity: 3 },
      {
        product: { ...SAMPLE_PRODUCT, id: "prod-2", selling_price_kobo: 1_250_000 },
        quantity: 2,
      },
    ]);
    expect(total).toBe(13_000_000);
    expect(Number.isSafeInteger(total)).toBe(true);
  });

  it("blocks checkout when requested sheets exceed selected branch available stock", () => {
    const err = validateCheckoutInput({
      branchId: "branch-abj",
      customerName: "Chidi Okeke",
      customerPhone: "08031234567",
      customerEmail: "chidi@example.com",
      items: [{ product: SAMPLE_PRODUCT, quantity: 12 }],
    });
    expect(err).toContain("Only 10 sheet(s)");

    const ok = validateCheckoutInput({
      branchId: "branch-ikj",
      customerName: "Chidi Okeke",
      customerPhone: "08031234567",
      customerEmail: "chidi@example.com",
      items: [{ product: SAMPLE_PRODUCT, quantity: 12 }],
    });
    expect(ok).toBeNull();
  });

  it("normalizes Nigerian phone inputs for tracking validation", () => {
    expect(normalizeTrackingPhone("+234 803-123-4567")).toBe("2348031234567");
    expect(normalizeTrackingPhone("0803 123 4567")).toBe("08031234567");
  });

  it("flags honeypot-filled or impossibly fast submissions as spam", () => {
    expect(isSpamSubmission("bot-value", 5000)).toBe(true);
    expect(isSpamSubmission("", 250, 800)).toBe(true);
    expect(isSpamSubmission("", 3500, 800)).toBe(false);
  });
});
