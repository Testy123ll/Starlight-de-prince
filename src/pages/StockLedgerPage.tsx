import React, { useCallback, useEffect, useState } from "react";
import { ArrowDownToLine, ClipboardEdit } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime } from "@/lib/format";
import type {
  Branch,
  BranchStock,
  Product,
  StockMovementRow,
  StockMovementType,
} from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function StockLedgerPage() {
  const { staff } = useAuth();
  const isLeadership = staff?.role === "owner" || staff?.role === "manager";
  const canRecord = staff ? ["storekeeper", "accountant", "manager", "owner"].includes(staff.role) : false;

  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [stock, setStock] = useState<BranchStock[]>([]);
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Movement form state
  const [productId, setProductId] = useState("");
  const [moveType, setMoveType] = useState<StockMovementType>("purchase");
  const [qtyInput, setQtyInput] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadStockAndLedger = useCallback(
    async (selectedBranch: string) => {
      if (!staff) return;
      setLoading(true);
      setError(null);

      const [brRes, prodRes] = await Promise.all([
        supabase.from("branches").select("*").eq("is_active", true).order("name"),
        supabase.from("products").select("*").eq("is_active", true).order("name"),
      ]);

      if (brRes.error || prodRes.error) {
        setError(brRes.error?.message ?? prodRes.error?.message ?? "Failed to load stock");
        setLoading(false);
        return;
      }

      const brList = (brRes.data as Branch[]) ?? [];
      const activeBranch = selectedBranch || staff.branch_id || brList[0]?.id || "";
      setBranches(brList);
      setBranchId(activeBranch);

      const prodList = (prodRes.data as Product[]) ?? [];
      setProducts(prodList);
      setProductId((prev) => prev || prodList[0]?.id || "");

      const [stkRes, movRes] = await Promise.all([
        supabase.rpc("get_branch_stock", { p_branch_id: activeBranch || null }),
        supabase.rpc("list_stock_movements", {
          p_branch_id: activeBranch || null,
          p_product_id: null,
        }),
      ]);

      if (stkRes.error || movRes.error) {
        setError(stkRes.error?.message ?? movRes.error?.message ?? "Failed to load ledger");
        setLoading(false);
        return;
      }

      setStock((stkRes.data as BranchStock[]) ?? []);
      setMovements((movRes.data as StockMovementRow[]) ?? []);
      setLoading(false);
    },
    [staff]
  );

  useEffect(() => {
    void loadStockAndLedger(branchId);
  }, [branchId, loadStockAndLedger]);

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const parsedQty = Number(qtyInput);
    if (!branchId || !productId || !Number.isInteger(parsedQty) || parsedQty === 0) {
      setFeedback({ type: "err", text: "Enter a non-zero whole quantity." });
      return;
    }

    const delta = moveType === "damage" ? -Math.abs(parsedQty) : parsedQty;
    setSubmitting(true);
    const { error: rpcErr } = await supabase.rpc("record_stock_movement", {
      p_branch_id: branchId,
      p_product_id: productId,
      p_movement_type: moveType,
      p_quantity_delta: delta,
      p_reason: reason.trim(),
    });
    setSubmitting(false);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }

    setQtyInput("");
    setReason("");
    setFeedback({ type: "ok", text: "Stock movement appended to ledger." });
    await loadStockAndLedger(branchId);
  };

  const productMap = new Map(products.map((p) => [p.id, p]));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Stock &amp; Movements Ledger</h1>
          <p className="text-sm text-[#575049]">
            Available stock = on hand minus sold-not-collected. Every change is appended to the ledger.
          </p>
        </div>
        {isLeadership ? (
          <select
            aria-label="Stock branch filter"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm font-semibold"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        ) : null}
      </div>

      {canRecord ? (
        <Card>
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-[#181512]">
            {moveType === "purchase" ? (
              <ArrowDownToLine className="h-4 w-4 text-[#7C3F1D]" />
            ) : (
              <ClipboardEdit className="h-4 w-4 text-[#7C3F1D]" />
            )}
            Receive Stock, Damage, or Adjustment
          </h2>
          <form onSubmit={handleRecordMovement} className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="stk-prod" className="text-xs font-medium text-[#181512]">Board</label>
              <select
                id="stk-prod"
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="stk-type" className="text-xs font-medium text-[#181512]">
                Movement Type
              </label>
              <select
                id="stk-type"
                value={moveType}
                onChange={(e) => setMoveType(e.target.value as StockMovementType)}
                className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
              >
                <option value="purchase">Receive Stock (Purchase +)</option>
                <option value="damage">Record Damaged Stock (−)</option>
                {isLeadership ? (
                  <option value="adjustment">Manager Adjustment (+ or −)</option>
                ) : null}
              </select>
            </div>

            <Input
              label={
                moveType === "adjustment"
                  ? "Quantity Change (positive or negative)"
                  : "Quantity (Sheets)"
              }
              type="number"
              value={qtyInput}
              onChange={(e) => setQtyInput(e.target.value)}
              placeholder={moveType === "adjustment" ? "e.g. -2 or 5" : "e.g. 50"}
              required
            />

            <Input
              label="Reason / Waybill No."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Waybill #WB-402 or Rain damage"
              required
            />

            {feedback ? (
              <p
                className={`text-sm font-medium sm:col-span-2 ${
                  feedback.type === "ok" ? "text-[#166534]" : "text-[#991B1B]"
                }`}
              >
                {feedback.text}
              </p>
            ) : null}

            <div className="sm:col-span-2">
              <Button type="submit" disabled={submitting}>
                {submitting ? "Recording..." : "Append Movement"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {loading ? (
        <LoadingState message="Calculating branch stock..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadStockAndLedger(branchId)} />
      ) : (
        <>
          {/* Live Stock Table */}
          <Card className="overflow-x-auto p-0">
            <div className="border-b border-[#E5DFD7] px-4 py-3 text-sm font-semibold text-[#181512]">
              Live Stock Position
            </div>
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="bg-[#F3EFEA] text-xs font-medium text-[#575049] uppercase">
                <tr>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Board</th>
                  <th className="px-4 py-3 text-right">On Hand</th>
                  <th className="px-4 py-3 text-right">Sold Not Collected</th>
                  <th className="px-4 py-3 text-right">Available</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD7]">
                {stock.map((s) => {
                  const prod = productMap.get(s.product_id);
                  if (!prod) return null;
                  const low = s.available_stock <= prod.low_stock_level;
                  return (
                    <tr key={s.product_id} className="bg-white">
                      <td className="px-4 py-3 font-mono-tabular text-xs font-semibold text-[#7C3F1D]">
                        {prod.sku}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#181512]">{prod.name}</td>
                      <td className="px-4 py-3 text-right font-mono-tabular">{s.on_hand}</td>
                      <td className="px-4 py-3 text-right font-mono-tabular text-[#92400E]">
                        {s.sold_not_collected}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <StatusBadge
                          label={`${s.available_stock}`}
                          tone={low ? "warning" : "success"}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          {/* Movements History */}
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#181512]">Movements Ledger</h2>
            {movements.length === 0 ? (
              <EmptyState title="No movements recorded" description="Stock movements appear here." />
            ) : (
              <div className="space-y-2">
                {movements.slice(0, 40).map((m) => (
                  <Card
                    key={m.id}
                    className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge label={m.movement_type.toUpperCase()} tone="accent" />
                        <span className="text-sm font-semibold text-[#181512]">
                          {m.product_name}
                        </span>
                      </div>
                      <div className="text-xs text-[#575049]">
                        {formatLagosDateTime(m.created_at)} • {m.created_by_name}
                        {m.reason ? ` • ${m.reason}` : ""}
                      </div>
                    </div>
                    <div
                      className={`font-mono-tabular text-base font-bold ${
                        m.quantity_delta > 0 ? "text-[#166534]" : "text-[#991B1B]"
                      }`}
                    >
                      {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
