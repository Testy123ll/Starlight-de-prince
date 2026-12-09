import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Lock, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCart } from "@/context/CartContext";
import { formatNairaFromKobo } from "@/lib/format";
import { extractEdgeError, validateCheckoutInput } from "@/lib/publicApi";
import { usePageMeta } from "@/lib/seo";
import type { PublicBranch, PublicCatalog } from "@/types/database";
import { PublicShell } from "@/components/layout/PublicShell";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";

interface OrderResult {
  order_reference: string;
  total_kobo: number;
  paystack_reference: string;
  paystack_configured: boolean;
  authorization_url: string | null;
}

export function CartCheckoutPage({ mode }: { mode: "cart" | "checkout" }) {
  usePageMeta(
    mode === "cart" ? "Your Cart" : "Secure Checkout",
    "Review selected boards, confirm branch pickup stock, and pay online securely via Paystack."
  );

  const { items, totalCount, totalKobo, updateQty, removeItem, clearCart } = useCart();
  const [branches, setBranches] = useState<PublicBranch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [websiteHp, setWebsiteHp] = useState("");
  const mountedAtRef = useRef<number>(Date.now());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orderResult, setOrderResult] = useState<OrderResult | null>(null);

  useEffect(() => {
    let active = true;
    async function loadBranches() {
      const { data } = await supabase.rpc("get_public_catalog");
      if (!active || !data) return;
      const cat = data as PublicCatalog;
      setBranches(cat.branches ?? []);
      if (cat.branches?.[0]) {
        setBranchId((prev) => prev || cat.branches[0].id);
      }
    }
    void loadBranches();
    return () => {
      active = false;
    };
  }, []);

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const validationError = validateCheckoutInput({
      branchId,
      customerName,
      customerPhone,
      customerEmail,
      items,
    });
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    const elapsedMs = Date.now() - mountedAtRef.current;

    const { data, error: fnErr } = await supabase.functions.invoke("create-website-order", {
      body: {
        branchId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim(),
        items: items.map((i) => ({ product_id: i.product.id, quantity: i.quantity })),
        website_hp: websiteHp,
        elapsed_ms: elapsedMs,
      },
    });

    setSubmitting(false);

    if (fnErr || !data?.order_reference) {
      const msg = fnErr
        ? await extractEdgeError(fnErr, "Unable to place order. Please check stock and try again.")
        : "Unable to place order.";
      setError(msg);
      return;
    }

    const result = data as OrderResult;
    clearCart();
    setOrderResult(result);

    if (result.paystack_configured && result.authorization_url) {
      window.location.href = result.authorization_url;
    }
  }

  return (
    <PublicShell>
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-[#181512]">
              {mode === "cart" ? "Shopping Cart" : "Checkout"}
            </h1>
            <p className="text-sm text-[#575049]">
              Final Naira total is verified server-side against current branch pricing and stock.
            </p>
          </div>
          <Link to="/catalogue">
            <Button variant="outline">Continue Shopping</Button>
          </Link>
        </div>

        {orderResult ? (
          <Card className="space-y-4 border-[#BBF7D0] bg-[#F0FDF4]">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-[#166534]" />
              <div className="space-y-2">
                <h2 className="text-xl font-bold text-[#166534]">
                  Order Created: <span className="font-mono">{orderResult.order_reference}</span>
                </h2>
                <p className="text-sm text-[#181512]">
                  Verified Order Total:{" "}
                  <strong className="font-mono">
                    {formatNairaFromKobo(orderResult.total_kobo)}
                  </strong>
                </p>
                {orderResult.paystack_configured ? (
                  <p className="text-sm text-[#575049]">
                    Redirecting to Paystack payment gateway. If you are not redirected
                    automatically, click below.
                  </p>
                ) : (
                  <p className="text-sm text-[#575049]">
                    Your order has been reserved pending online payment verification. Keep your
                    order reference and phone number to track status anytime.
                  </p>
                )}
                <div className="flex flex-wrap gap-3 pt-2">
                  {orderResult.authorization_url ? (
                    <a href={orderResult.authorization_url}>
                      <Button>Proceed to Paystack Payment</Button>
                    </a>
                  ) : null}
                  <Link
                    to={`/track?ref=${encodeURIComponent(orderResult.order_reference)}`}
                  >
                    <Button variant="outline">Track Order Status</Button>
                  </Link>
                </div>
              </div>
            </div>
          </Card>
        ) : items.length === 0 ? (
          <Card className="flex flex-col items-center justify-center space-y-4 py-14 text-center">
            <ShoppingBag className="h-10 w-10 text-[#7C3F1D]" />
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-[#181512]">Your cart is empty</h2>
              <p className="text-sm text-[#575049]">
                Add plywood, MDF, or HDF sheets from the catalogue to start an order.
              </p>
            </div>
            <Link to="/catalogue">
              <Button>Explore Catalogue</Button>
            </Link>
          </Card>
        ) : (
          <div className="grid gap-8 lg:grid-cols-12">
            {/* Cart items */}
            <div className="space-y-3 lg:col-span-7">
              {items.map(({ product, quantity, selectedColor }) => {
                const branchStock = branchId ? (product.stock_by_branch[branchId] ?? 0) : null;
                return (
                  <Card key={`${product.id}-${selectedColor ?? ""}`} className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge
                            label={product.origin === "imported" ? "Imported" : "Local"}
                            tone={product.origin === "imported" ? "info" : "success"}
                          />
                          <span className="font-mono text-xs text-[#575049]">{product.sku}</span>
                        </div>
                        <Link
                          to={`/catalogue/${product.id}`}
                          className="mt-1 block text-base font-semibold text-[#181512] hover:text-[#7C3F1D]"
                        >
                          {product.name}
                        </Link>
                        <div className="text-xs text-[#575049]">
                          {[
                            product.thickness || (product.thickness_mm ? `${product.thickness_mm}mm` : ""),
                            product.size || (product.length_mm && product.width_mm ? `${product.length_mm}×${product.width_mm}mm` : ""),
                            selectedColor ? `Color: ${selectedColor}` : "",
                          ]
                            .filter(Boolean)
                            .join(" • ")}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-base font-bold text-[#181512]">
                          {formatNairaFromKobo(product.selling_price_kobo * quantity)}
                        </div>
                        <div className="font-mono text-xs text-[#575049]">
                          {formatNairaFromKobo(product.selling_price_kobo)} / sheet
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5DFD7] pt-3">
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Decrease quantity of ${product.name}`}
                          onClick={() => updateQty(product.id, quantity - 1, selectedColor ?? "")}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </Button>
                        <span className="min-w-8 text-center font-mono text-sm font-semibold">
                          {quantity}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Increase quantity of ${product.name}`}
                          onClick={() => updateQty(product.id, quantity + 1, selectedColor ?? "")}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                        {branchStock !== null ? (
                          <span
                            className={`ml-2 text-xs font-medium ${
                              quantity > branchStock ? "text-[#991B1B]" : "text-[#575049]"
                            }`}
                          >
                            {branchStock} available at selected branch
                          </span>
                        ) : null}
                      </div>

                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => removeItem(product.id, selectedColor ?? "")}
                        className="text-[#991B1B] hover:bg-[#FEE2E2] hover:text-[#991B1B]"
                      >
                        <Trash2 className="h-4 w-4" />
                        Remove
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>

            {/* Summary & Checkout Form */}
            <div className="lg:col-span-5">
              <Card className="space-y-5">
                <div className="space-y-2 border-b border-[#E5DFD7] pb-4">
                  <h2 className="text-lg font-semibold text-[#181512]">Order Summary</h2>
                  <div className="flex items-center justify-between text-sm text-[#575049]">
                    <span>Total Sheets</span>
                    <span className="font-mono font-semibold text-[#181512]">{totalCount}</span>
                  </div>
                  <div className="flex items-center justify-between text-base font-bold text-[#181512]">
                    <span>Estimated Total</span>
                    <span className="font-mono text-[#7C3F1D]">
                      {formatNairaFromKobo(totalKobo)}
                    </span>
                  </div>
                </div>

                {error ? (
                  <div className="rounded-xl border border-[#FECACA] bg-[#FEE2E2] p-3 text-sm text-[#991B1B]">
                    {error}
                  </div>
                ) : null}

                <form onSubmit={handleCheckout} className="space-y-4">
                  <div className="hidden" aria-hidden="true">
                    <label htmlFor="website_hp">Website</label>
                    <input
                      id="website_hp"
                      name="website_hp"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={websiteHp}
                      onChange={(e) => setWebsiteHp(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="checkout-branch" className="text-xs font-medium text-[#181512]">
                      Pickup Branch
                    </label>
                    <select
                      id="checkout-branch"
                      value={branchId}
                      onChange={(e) => setBranchId(e.target.value)}
                      required
                      className="min-h-12 w-full rounded-[10px] border border-[#E5DFD7] bg-white px-3.5 text-[15px] text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#7C3F1D]"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} — {b.address}
                        </option>
                      ))}
                    </select>
                  </div>

                  <Input
                    label="Full Name"
                    placeholder="e.g. Adebayo Ogunleye"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    required
                  />
                  <Input
                    label="Phone Number"
                    placeholder="e.g. 0803 123 4567"
                    helperText="Required together with your order reference to track status."
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    required
                  />
                  <Input
                    label="Email Address"
                    type="email"
                    placeholder="name@example.com"
                    helperText="Used for Paystack transaction verification."
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    required
                  />

                  <Button type="submit" disabled={submitting} className="w-full" size="lg">
                    <Lock className="h-4 w-4" />
                    {submitting
                      ? "Creating Order..."
                      : `Pay ${formatNairaFromKobo(totalKobo)} with Paystack`}
                  </Button>
                </form>
              </Card>
            </div>
          </div>
        )}
      </div>
    </PublicShell>
  );
}
