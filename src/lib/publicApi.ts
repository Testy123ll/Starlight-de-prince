import type { CartItem } from "@/context/CartContext";
import type { PublicProduct } from "@/types/database";

export interface CheckoutValidationInput {
  branchId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  items: CartItem[];
}

export function calculateCartTotalKobo(items: Array<{ product: Pick<PublicProduct, "selling_price_kobo">; quantity: number }>): number {
  return items.reduce((sum, item) => sum + item.product.selling_price_kobo * item.quantity, 0);
}

export function validateCheckoutInput(input: CheckoutValidationInput): string | null {
  if (!input.branchId) return "Please select a pickup branch.";
  if (input.customerName.trim().length < 2) return "Please enter your full name.";
  if (input.customerPhone.replace(/\D/g, "").length < 7) {
    return "Please enter a valid Nigerian phone number.";
  }
  if (!input.customerEmail.includes("@")) {
    return "Please enter a valid email address for payment receipt.";
  }
  if (input.items.length === 0) return "Your cart is empty.";

  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      return `Invalid quantity for ${item.product.name}.`;
    }
    const available = item.product.stock_by_branch[input.branchId] ?? 0;
    if (item.quantity > available) {
      return `Only ${available} sheet(s) of ${item.product.name} available at the selected branch.`;
    }
  }

  return null;
}

export function normalizeTrackingPhone(phone: string): string {
  return phone.replace(/\D/g, "");
}

export function isSpamSubmission(honeypotValue: string, elapsedMs: number, minElapsedMs = 800): boolean {
  if (honeypotValue.trim() !== "") return true;
  if (elapsedMs < minElapsedMs) return true;
  return false;
}

export async function extractEdgeError(error: unknown, fallback: string): Promise<string> {
  if (!error || typeof error !== "object") return fallback;
  const errObj = error as { message?: string; context?: Response };
  if (errObj.context && typeof errObj.context.json === "function") {
    try {
      const payload = (await errObj.context.json()) as { error?: string };
      if (payload?.error) return payload.error;
    } catch {
      // fall through to message
    }
  }
  return errObj.message ?? fallback;
}
