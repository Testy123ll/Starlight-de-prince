import { useCallback, useEffect, useState } from "react";
import { Lock, Truck, WifiOff } from "lucide-react";
import { useOffline } from "@/context/OfflineContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime } from "@/lib/format";
import type { ReleaseQueueReceipt } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function GoodsReleasePage() {
  const { online } = useOffline();
  const [queue, setQueue] = useState<ReleaseQueueReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [releaseQuantities, setReleaseQuantities] = useState<Record<string, number>>({});
  const [notesByReceipt, setNotesByReceipt] = useState<Record<string, string>>({});
  const [releasingId, setReleasingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: rpcErr } = await supabase.rpc("list_release_queue", { p_branch_id: null });
    if (rpcErr) {
      setError(rpcErr.message);
      setLoading(false);
      return;
    }

    const list = (data as ReleaseQueueReceipt[]) ?? [];
    setQueue(list);

    const defaults: Record<string, number> = {};
    for (const r of list) {
      for (const item of r.items) {
        defaults[item.receipt_item_id] = item.remaining_qty;
      }
    }
    setReleaseQuantities(defaults);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleRelease = async (rec: ReleaseQueueReceipt) => {
    if (!online) {
      setFeedback({ type: "err", text: "Internet connection required to release goods." });
      return;
    }
    setFeedback(null);
    const payloadItems = rec.items
      .map((item) => ({
        receipt_item_id: item.receipt_item_id,
        quantity: Number(releaseQuantities[item.receipt_item_id] ?? 0),
      }))
      .filter((x) => x.quantity > 0);

    if (payloadItems.length === 0) {
      setFeedback({ type: "err", text: "Enter at least 1 sheet to release." });
      return;
    }

    setReleasingId(rec.receipt_id);
    const { data, error: rpcErr } = await supabase.rpc("release_goods", {
      p_receipt_id: rec.receipt_id,
      p_items: payloadItems,
      p_notes: notesByReceipt[rec.receipt_id] ?? "",
    });
    setReleasingId(null);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }

    setFeedback({
      type: "ok",
      text: `Released goods on ${rec.receipt_number} (${data.receipt_status.replace(/_/g, " ")}).`,
    });
    await loadQueue();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Goods Release</h1>
          <p className="text-sm text-[#575049]">
            Release full or partial quantities only after full payment confirmation or Manager credit approval.
          </p>
        </div>
        <StatusBadge label={`${queue.length} Open`} tone="accent" />
      </div>

      {!online ? (
        <div className="flex items-center gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] p-3.5 text-sm font-medium text-[#991B1B]">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>Internet connection required: goods release cannot run offline.</span>
        </div>
      ) : null}

      {feedback ? (
        <div
          role="alert"
          className={`rounded-xl border p-3.5 text-sm font-medium ${
            feedback.type === "ok"
              ? "border-[#86EFAC] bg-[#DCFCE7] text-[#166534]"
              : "border-[#FCA5A5] bg-[#FEE2E2] text-[#991B1B]"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {loading ? (
        <LoadingState message="Loading release queue..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadQueue()} />
      ) : queue.length === 0 ? (
        <EmptyState
          title="No goods awaiting release"
          description="Receipts ready for collection will appear here once created."
        />
      ) : (
        <div className="space-y-4">
          {queue.map((rec) => (
            <Card key={rec.receipt_id} className="space-y-4">
              <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                      {rec.receipt_number}
                    </span>
                    <StatusBadge
                      label={
                        rec.can_release
                          ? rec.is_credit_sale
                            ? "Credit Approved • Ready"
                            : "Paid & Confirmed • Ready"
                          : "Awaiting Payment Confirmation"
                      }
                      tone={rec.can_release ? (rec.is_credit_sale ? "info" : "success") : "warning"}
                    />
                  </div>
                  <div className="mt-1 text-base font-semibold text-[#181512]">
                    {rec.customer_name} {rec.customer_phone ? `• ${rec.customer_phone}` : ""}
                  </div>
                  <div className="text-xs text-[#575049]">
                    {formatLagosDateTime(rec.created_at)} • {rec.branch_name}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                {rec.items.map((item) => (
                  <div
                    key={item.receipt_item_id}
                    className="flex flex-col justify-between gap-2 rounded-lg bg-[#FAF8F5] p-3 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#181512]">{item.product_name}</div>
                      <div className="font-mono-tabular text-xs text-[#575049]">
                        {item.sold_qty} sold • {item.released_qty} collected •{" "}
                        <strong>{item.remaining_qty} remaining</strong>
                      </div>
                    </div>

                    {rec.can_release && item.remaining_qty > 0 ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[#575049]">Release now:</span>
                        <input
                          type="number"
                          min={0}
                          max={item.remaining_qty}
                          value={releaseQuantities[item.receipt_item_id] ?? 0}
                          onChange={(e) =>
                            setReleaseQuantities((prev) => ({
                              ...prev,
                              [item.receipt_item_id]: Math.max(
                                0,
                                Math.min(item.remaining_qty, Number(e.target.value) || 0)
                              ),
                            }))
                          }
                          aria-label={`Release quantity for ${item.product_name}`}
                          className="h-11 w-20 rounded-lg border border-[#CFC6BA] bg-white text-center font-mono-tabular text-sm font-bold"
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>

              {rec.can_release ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    placeholder="Release notes / driver plate (optional)"
                    value={notesByReceipt[rec.receipt_id] ?? ""}
                    onChange={(e) =>
                      setNotesByReceipt((prev) => ({
                        ...prev,
                        [rec.receipt_id]: e.target.value,
                      }))
                    }
                  />
                  <Button
                    disabled={!online || releasingId === rec.receipt_id}
                    onClick={() => void handleRelease(rec)}
                  >
                    <Truck className="h-4 w-4" />
                    {releasingId === rec.receipt_id ? "Releasing..." : "Release Selected Goods"}
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-lg bg-[#FEF3C7] p-3 text-xs font-medium text-[#92400E]">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>
                    Release locked until the Accountant confirms payment in full or a Manager approves a credit sale.
                  </span>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
