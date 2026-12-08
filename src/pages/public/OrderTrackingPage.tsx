import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { MapPin, PackageCheck, Phone, Search } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo } from "@/lib/format";
import { normalizeTrackingPhone } from "@/lib/publicApi";
import { usePageMeta } from "@/lib/seo";
import type { TrackedOrder } from "@/types/database";
import { PublicShell } from "@/components/layout/PublicShell";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

const ORDER_STATUS_TONE: Record<string, BadgeTone> = {
  pending_payment: "warning",
  paid: "success",
  cancelled: "danger",
  expired: "neutral",
};

const ORDER_STATUS_LABEL: Record<string, string> = {
  pending_payment: "Awaiting Payment",
  paid: "Payment Confirmed",
  cancelled: "Cancelled",
  expired: "Expired",
};

export function OrderTrackingPage() {
  usePageMeta(
    "Track Order",
    "Track your Starlight De Prince website order using your order reference and phone number."
  );

  const [searchParams] = useSearchParams();
  const [orderReference, setOrderReference] = useState(searchParams.get("ref") ?? "");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [order, setOrder] = useState<TrackedOrder | null>(null);

  async function handleTrack(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotFound(false);
    setOrder(null);

    if (!orderReference.trim()) {
      setError("Please enter your order reference.");
      return;
    }
    if (normalizeTrackingPhone(phone).length < 7) {
      setError("Please enter the phone number used when placing the order.");
      return;
    }

    setLoading(true);
    const { data, error: rpcErr } = await supabase.rpc("track_website_order", {
      p_order_reference: orderReference.trim(),
      p_phone: phone.trim(),
    });
    setLoading(false);

    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }

    if (!data) {
      setNotFound(true);
      return;
    }

    setOrder(data as TrackedOrder);
  }

  return (
    <PublicShell>
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 lg:px-10">
        <div className="space-y-2">
          <StatusBadge label="Customer Order Verification" tone="accent" />
          <h1 className="text-3xl font-bold text-[#181512]">Track Your Order</h1>
          <p className="text-sm text-[#575049]">
            For your privacy, both your order reference and phone number are required to view
            order details.
          </p>
        </div>

        <Card>
          <form onSubmit={handleTrack} className="grid gap-4 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-5">
              <Input
                label="Order Reference"
                placeholder="e.g. SDP-WEB-2026-00001"
                value={orderReference}
                onChange={(e) => setOrderReference(e.target.value)}
                required
              />
            </div>
            <div className="sm:col-span-5">
              <Input
                label="Phone Number"
                placeholder="e.g. 0803 123 4567"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={loading} className="w-full">
                <Search className="h-4 w-4" />
                {loading ? "..." : "Track"}
              </Button>
            </div>
          </form>

          {error ? (
            <p className="mt-3 text-sm font-medium text-[#991B1B]">{error}</p>
          ) : null}
          {notFound ? (
            <p className="mt-3 text-sm text-[#575049]">
              No matching order found. Confirm that both the order reference and phone number match
              your checkout details.
            </p>
          ) : null}
        </Card>

        {order ? (
          <Card className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5DFD7] pb-4">
              <div>
                <div className="font-mono text-lg font-bold text-[#181512]">
                  {order.order_reference}
                </div>
                <div className="text-xs text-[#575049]">
                  Placed {formatLagosDateTime(order.created_at)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={ORDER_STATUS_LABEL[order.status] ?? order.status}
                  tone={ORDER_STATUS_TONE[order.status] ?? "neutral"}
                />
                {order.receipt_status ? (
                  <StatusBadge
                    label={`Fulfillment: ${order.receipt_status.replace("_", " ")}`}
                    tone="info"
                  />
                ) : null}
              </div>
            </div>

            <div className="grid gap-4 rounded-xl bg-[#FAF8F5] p-4 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-xs font-medium text-[#575049]">Pickup Branch</div>
                <div className="font-semibold text-[#181512]">{order.branch_name}</div>
                <p className="flex items-start gap-1.5 text-xs text-[#575049]">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C3F1D]" />
                  <span>{order.branch_address}</span>
                </p>
                <p className="flex items-center gap-1.5 text-xs text-[#575049]">
                  <Phone className="h-3.5 w-3.5 shrink-0 text-[#7C3F1D]" />
                  <span>{order.branch_phone}</span>
                </p>
              </div>
              <div className="space-y-1 sm:text-right">
                <div className="text-xs font-medium text-[#575049]">Order Total</div>
                <div className="font-mono text-2xl font-bold text-[#7C3F1D]">
                  {formatNairaFromKobo(order.total_kobo)}
                </div>
                {order.receipt_number ? (
                  <p className="inline-flex items-center gap-1 text-xs font-medium text-[#166534]">
                    <PackageCheck className="h-3.5 w-3.5" />
                    Receipt: <span className="font-mono">{order.receipt_number}</span>
                  </p>
                ) : null}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-sm font-semibold text-[#181512]">Boards Ordered</h2>
              <div className="divide-y divide-[#E5DFD7] rounded-xl border border-[#E5DFD7]">
                {order.items.map((item) => (
                  <div
                    key={item.product_id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                  >
                    <div>
                      <div className="font-medium text-[#181512]">{item.name}</div>
                      <div className="font-mono text-xs text-[#575049]">
                        {item.sku} &middot; {item.quantity} &times;{" "}
                        {formatNairaFromKobo(item.unit_selling_price_kobo)}
                      </div>
                    </div>
                    <div className="font-mono font-semibold text-[#181512]">
                      {formatNairaFromKobo(item.line_total_kobo)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        ) : null}
      </div>
    </PublicShell>
  );
}
