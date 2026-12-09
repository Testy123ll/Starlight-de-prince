import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, PackagePlus, Truck, XCircle } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo, nairaToKobo } from "@/lib/format";
import type {
  Branch,
  BranchStock,
  Product,
  StockAdjustmentRequestRow,
  StockCountRow,
  StockReceiptRow,
  Supplier,
} from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";
import { ProductsPage } from "@/pages/ProductsPage";
import { StockLedgerPage } from "@/pages/StockLedgerPage";

type InventorySubTab = "receive" | "adjustments" | "counts" | "low-stock" | "ledger" | "products";

const ADJ_TONE: Record<string, BadgeTone> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
};

export function AdminInventoryPanel() {
  const { staff } = useAuth();
  const isOwner = staff?.role === "owner";
  const isLeadership = staff?.role === "owner" || staff?.role === "manager";
  const [subTab, setSubTab] = useState<InventorySubTab>(isLeadership ? "products" : "receive");

  const [branches, setBranches] = useState<Branch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [branchId, setBranchId] = useState(staff?.branch_id ?? "");
  const [stockRows, setStockRows] = useState<BranchStock[]>([]);
  const [stockReceipts, setStockReceipts] = useState<StockReceiptRow[]>([]);
  const [adjRequests, setAdjRequests] = useState<StockAdjustmentRequestRow[]>([]);
  const [counts, setCounts] = useState<StockCountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Receive Stock form
  const [recProductId, setRecProductId] = useState("");
  const [recSupplierId, setRecSupplierId] = useState("");
  const [recQty, setRecQty] = useState("");
  const [recCostNaira, setRecCostNaira] = useState("");
  const [recRef, setRecRef] = useState("");
  const [recNotes, setRecNotes] = useState("");
  const [submittingReceive, setSubmittingReceive] = useState(false);

  // Supplier create form (Owner / Manager)
  const [supName, setSupName] = useState("");
  const [supContact, setSupContact] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [savingSup, setSavingSup] = useState(false);

  // Adjustment / Damage request form
  const [adjProductId, setAdjProductId] = useState("");
  const [adjType, setAdjType] = useState<"damage" | "adjustment">("damage");
  const [adjQty, setAdjQty] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [submittingAdj, setSubmittingAdj] = useState(false);

  // Stock count form
  const [cntProductId, setCntProductId] = useState("");
  const [cntShelfQty, setCntShelfQty] = useState("");
  const [cntNotes, setCntNotes] = useState("");
  const [cntAutoAdj, setCntAutoAdj] = useState(true);
  const [submittingCount, setSubmittingCount] = useState(false);

  const loadData = useCallback(
    async (activeBranchId?: string) => {
      if (!staff) return;
      setLoading(true);
      setError(null);

      const [brRes, prodRes, supRes] = await Promise.all([
        supabase.from("branches").select("*").eq("is_active", true).order("name"),
        supabase.from("products").select("*").eq("is_active", true).order("name"),
        supabase.from("suppliers").select("*").eq("is_active", true).order("name"),
      ]);

      if (brRes.error || prodRes.error || supRes.error) {
        setError(brRes.error?.message ?? prodRes.error?.message ?? supRes.error?.message ?? "Load failed");
        setLoading(false);
        return;
      }

      const brList = (brRes.data as Branch[]) ?? [];
      const resolvedBranch = activeBranchId || branchId || staff.branch_id || brList[0]?.id || "";
      setBranches(brList);
      setBranchId(resolvedBranch);

      const prodList = (prodRes.data as Product[]) ?? [];
      setProducts(prodList);
      setRecProductId((prev) => prev || prodList[0]?.id || "");
      setAdjProductId((prev) => prev || prodList[0]?.id || "");
      setCntProductId((prev) => prev || prodList[0]?.id || "");

      const supList = (supRes.data as Supplier[]) ?? [];
      setSuppliers(supList);
      setRecSupplierId((prev) => prev || supList[0]?.id || "");

      const [stkRes, adjRes, cntRes] = await Promise.all([
        supabase.rpc("get_branch_stock", { p_branch_id: resolvedBranch || null }),
        supabase.rpc("list_stock_adjustment_requests", { p_branch_id: resolvedBranch || null }),
        supabase.rpc("list_stock_counts", { p_branch_id: resolvedBranch || null }),
      ]);

      if (stkRes.error || adjRes.error || cntRes.error) {
        setError(stkRes.error?.message ?? adjRes.error?.message ?? cntRes.error?.message ?? "Load failed");
        setLoading(false);
        return;
      }

      setStockRows((stkRes.data as BranchStock[]) ?? []);
      setAdjRequests((adjRes.data as StockAdjustmentRequestRow[]) ?? []);
      setCounts((cntRes.data as StockCountRow[]) ?? []);

      if (isLeadership) {
        const srRes = await supabase.rpc("list_stock_receipts", {
          p_branch_id: resolvedBranch || null,
        });
        if (!srRes.error) {
          setStockReceipts((srRes.data as StockReceiptRow[]) ?? []);
        }
      }

      setLoading(false);
    },
    [branchId, isLeadership, staff]
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleReceiveStock = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const qty = Number.parseInt(recQty, 10);
    const costNaira = Number.parseFloat(recCostNaira || "0");
    if (!branchId || !recProductId || !Number.isInteger(qty) || qty <= 0) {
      setFeedback({ type: "err", text: "Select branch, product, and positive quantity." });
      return;
    }
    if (!Number.isFinite(costNaira) || costNaira < 0) {
      setFeedback({ type: "err", text: "Enter a valid non-negative unit cost." });
      return;
    }

    setSubmittingReceive(true);
    const { error: rpcErr } = await supabase.rpc("receive_stock_with_cost", {
      p_branch_id: branchId,
      p_product_id: recProductId,
      p_supplier_id: recSupplierId || null,
      p_quantity: qty,
      p_unit_cost_kobo: nairaToKobo(costNaira),
      p_reference: recRef,
      p_notes: recNotes,
    });
    setSubmittingReceive(false);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }

    // Clear unit cost immediately so Storekeepers do not see cost after saving
    setRecQty("");
    setRecCostNaira("");
    setRecRef("");
    setRecNotes("");
    setFeedback({
      type: "ok",
      text: `Stock receipt recorded (+${qty} sheets added to branch inventory).`,
    });
    await loadData(branchId);
  };

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLeadership || supName.trim().length < 2) return;
    setSavingSup(true);
    const { error: insErr } = await supabase.from("suppliers").insert({
      name: supName.trim(),
      contact_name: supContact.trim(),
      phone: supPhone.trim(),
      created_by: staff?.id ?? null,
    });
    setSavingSup(false);
    if (insErr) {
      setFeedback({ type: "err", text: insErr.message });
      return;
    }
    setSupName("");
    setSupContact("");
    setSupPhone("");
    await loadData(branchId);
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const rawQty = Number.parseInt(adjQty, 10);
    if (!Number.isInteger(rawQty) || rawQty === 0) {
      setFeedback({ type: "err", text: "Enter a non-zero quantity." });
      return;
    }
    const delta = adjType === "damage" ? -Math.abs(rawQty) : rawQty;
    setSubmittingAdj(true);
    const { error: rpcErr } = await supabase.rpc("request_stock_adjustment", {
      p_branch_id: branchId,
      p_product_id: adjProductId,
      p_movement_type: adjType,
      p_quantity_delta: delta,
      p_reason: adjReason,
    });
    setSubmittingAdj(false);
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setAdjQty("");
    setAdjReason("");
    setFeedback({
      type: "ok",
      text: "Adjustment/damage request submitted for Manager approval.",
    });
    await loadData(branchId);
  };

  const handleReviewAdjustment = async (id: string, action: "approve" | "reject") => {
    setFeedback(null);
    const { error: rpcErr } = await supabase.rpc("review_stock_adjustment", {
      p_request_id: id,
      p_action: action,
      p_notes: "",
    });
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setFeedback({ type: "ok", text: `Request ${action === "approve" ? "approved" : "rejected"}.` });
    await loadData(branchId);
  };

  const handleRecordCount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const shelfQty = Number.parseInt(cntShelfQty, 10);
    if (!Number.isInteger(shelfQty) || shelfQty < 0) {
      setFeedback({ type: "err", text: "Shelf quantity must be 0 or greater." });
      return;
    }
    setSubmittingCount(true);
    const { data, error: rpcErr } = await supabase.rpc("record_stock_count", {
      p_branch_id: branchId,
      p_product_id: cntProductId,
      p_shelf_qty: shelfQty,
      p_notes: cntNotes,
      p_create_adjustment_request: cntAutoAdj,
    });
    setSubmittingCount(false);
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    const res = data as { system_qty: number; shelf_qty: number; variance_qty: number; adjustment_request_id: string | null };
    setCntShelfQty("");
    setCntNotes("");
    setFeedback({
      type: "ok",
      text: `Stock count saved — System: ${res.system_qty}, Shelf: ${res.shelf_qty}, Variance: ${res.variance_qty > 0 ? `+${res.variance_qty}` : res.variance_qty}${res.adjustment_request_id ? " (approval request created)" : ""}.`,
    });
    await loadData(branchId);
  };

  const productMap = new Map(products.map((p) => [p.id, p]));
  const lowStockList = stockRows.filter((s) => {
    const prod = productMap.get(s.product_id);
    return prod ? s.available_stock <= prod.low_stock_level : false;
  });

  const tabs: Array<{ id: InventorySubTab; label: string }> = [
    ...(isLeadership ? [{ id: "products" as const, label: "Products, Prices & CSV" }] : []),
    { id: "receive", label: "Receive Stock & Suppliers" },
    { id: "adjustments", label: "Adjustments & Damage" },
    { id: "counts", label: "Stock Count" },
    { id: "low-stock", label: `Low Stock (${lowStockList.length})` },
    { id: "ledger", label: "Movement History" },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <Button
              key={t.id}
              size="sm"
              variant={subTab === t.id ? "primary" : "outline"}
              onClick={() => setSubTab(t.id)}
            >
              {t.label}
            </Button>
          ))}
        </div>

        {isLeadership && subTab !== "products" && subTab !== "ledger" ? (
          <select
            aria-label="Filter inventory branch"
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              void loadData(e.target.value);
            }}
            className="min-h-10 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm text-[#181512]"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {feedback ? (
        <div
          className={`rounded-xl border p-3 text-sm font-medium ${
            feedback.type === "ok"
              ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]"
              : "border-[#FECACA] bg-[#FEE2E2] text-[#991B1B]"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {subTab === "products" && isLeadership ? (
        <ProductsPage />
      ) : subTab === "ledger" ? (
        <StockLedgerPage />
      ) : loading ? (
        <LoadingState message="Loading inventory tools..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadData(branchId)} />
      ) : subTab === "receive" ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-[#181512]">
              <Truck className="h-5 w-5 text-[#7C3F1D]" />
              Receive Stock with Supplier &amp; Cost
            </h2>
            <p className="text-xs text-[#575049]">
              Storekeepers can enter supplier and invoice unit cost while receiving goods. Saved cost
              figures are visible only to Managers and the Owner.
            </p>
            <form onSubmit={handleReceiveStock} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[#181512]">Product</label>
                <select
                  value={recProductId}
                  onChange={(e) => setRecProductId(e.target.value)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[#181512]">Supplier</label>
                <select
                  value={recSupplierId}
                  onChange={(e) => setRecSupplierId(e.target.value)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                >
                  <option value="">Direct / Unspecified</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label="Quantity Received (sheets)"
                type="number"
                min={1}
                value={recQty}
                onChange={(e) => setRecQty(e.target.value)}
                required
              />
              <Input
                label="Unit Cost (₦)"
                type="number"
                min={0}
                step="0.01"
                placeholder="e.g. 11500"
                value={recCostNaira}
                onChange={(e) => setRecCostNaira(e.target.value)}
                required
              />
              <Input
                label="Waybill / Invoice Ref"
                placeholder="e.g. WB-2026-014"
                value={recRef}
                onChange={(e) => setRecRef(e.target.value)}
              />
              <Input
                label="Notes"
                placeholder="Delivery notes"
                value={recNotes}
                onChange={(e) => setRecNotes(e.target.value)}
              />
              <div className="sm:col-span-2 lg:col-span-3">
                <Button type="submit" disabled={submittingReceive}>
                  <PackagePlus className="h-4 w-4" />
                  {submittingReceive ? "Saving Receipt..." : "Save Stock Receipt"}
                </Button>
              </div>
            </form>
          </Card>

          {isLeadership ? (
            <>
              <Card className="space-y-4">
                <h3 className="text-base font-semibold text-[#181512]">Add Supplier</h3>
                <form onSubmit={handleCreateSupplier} className="grid gap-3 sm:grid-cols-4 sm:items-end">
                  <Input label="Supplier Name" value={supName} onChange={(e) => setSupName(e.target.value)} required />
                  <Input label="Contact Person" value={supContact} onChange={(e) => setSupContact(e.target.value)} />
                  <Input label="Phone" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} />
                  <Button type="submit" disabled={savingSup}>
                    {savingSup ? "Adding..." : "Add Supplier"}
                  </Button>
                </form>
              </Card>

              <Card className="space-y-3">
                <h3 className="text-base font-semibold text-[#181512]">
                  Recent Stock Receipts &amp; Unit Costs (Manager / Owner Only)
                </h3>
                {stockReceipts.length === 0 ? (
                  <EmptyState title="No stock receipts recorded yet" description="Use the form above when new boards arrive." />
                ) : (
                  <div className="space-y-2">
                    {stockReceipts.map((sr) => (
                      <div
                        key={sr.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5DFD7] p-3 text-sm"
                      >
                        <div>
                          <div className="font-semibold text-[#181512]">
                            {sr.product_name} (+{sr.quantity})
                          </div>
                          <div className="text-xs text-[#575049]">
                            {sr.supplier_name} &middot; {sr.branch_name} &middot; By {sr.received_by_name}
                            {sr.reference ? ` • Ref: ${sr.reference}` : ""}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono font-semibold text-[#166534]">
                            {formatNairaFromKobo(sr.unit_cost_kobo)} / sheet
                          </div>
                          <div className="text-xs text-[#857D74]">{formatLagosDateTime(sr.created_at)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </>
          ) : null}
        </div>
      ) : subTab === "adjustments" ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <h2 className="text-lg font-semibold text-[#181512]">
              Request Stock Adjustment or Damage Write-off
            </h2>
            <p className="text-xs text-[#575049]">
              Every adjustment or damage entry requires a reason and Manager/Owner approval (no
              self-approval).
            </p>
            <form onSubmit={handleSubmitAdjustment} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[#181512]">Product</label>
                <select
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[#181512]">Type</label>
                <select
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as "damage" | "adjustment")}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                >
                  <option value="damage">Damage (deducts stock)</option>
                  <option value="adjustment">Adjustment (+/-)</option>
                </select>
              </div>
              <Input
                label={adjType === "damage" ? "Damaged Qty" : "Delta (+/- sheets)"}
                type="number"
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                required
              />
              <Input
                label="Reason"
                placeholder="e.g. Water damage in bay 2"
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                required
              />
              <div className="sm:col-span-2 lg:col-span-4">
                <Button type="submit" disabled={submittingAdj}>
                  {submittingAdj ? "Submitting..." : "Submit for Manager Approval"}
                </Button>
              </div>
            </form>
          </Card>

          <div className="space-y-3">
            {adjRequests.length === 0 ? (
              <EmptyState title="No adjustment or damage requests" description="Requests submitted by Storekeepers or Managers will appear here." />
            ) : (
              adjRequests.map((req) => (
                <Card key={req.id} className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#181512]">{req.product_name}</span>
                      <StatusBadge label={req.movement_type.toUpperCase()} tone="accent" />
                      <StatusBadge
                        label={`${req.quantity_delta > 0 ? `+${req.quantity_delta}` : req.quantity_delta} sheets`}
                        tone="info"
                      />
                      <StatusBadge label={req.status} tone={ADJ_TONE[req.status] ?? "neutral"} />
                    </div>
                    <p className="text-xs text-[#575049]">Reason: {req.reason}</p>
                    <p className="text-xs text-[#857D74]">
                      {req.branch_name} &middot; Requested by {req.requested_by_name} &middot;{" "}
                      {formatLagosDateTime(req.created_at)}
                      {req.reviewed_by_name ? ` • Reviewed by ${req.reviewed_by_name}` : ""}
                    </p>
                  </div>
                  {req.can_review ? (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void handleReviewAdjustment(req.id, "approve")}>
                        <CheckCircle2 className="h-4 w-4" />
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => void handleReviewAdjustment(req.id, "reject")}
                      >
                        <XCircle className="h-4 w-4" />
                        Reject
                      </Button>
                    </div>
                  ) : null}
                </Card>
              ))
            )}
          </div>
        </div>
      ) : subTab === "counts" ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-[#181512]">
              <ClipboardCheck className="h-5 w-5 text-[#7C3F1D]" />
              Stock Count (System vs Shelf Quantity)
            </h2>
            <form onSubmit={handleRecordCount} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[#181512]">Product</label>
                <select
                  value={cntProductId}
                  onChange={(e) => setCntProductId(e.target.value)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                >
                  {products.map((p) => {
                    const sys = stockRows.find((s) => s.product_id === p.id)?.on_hand ?? 0;
                    return (
                      <option key={p.id} value={p.id}>
                        {p.name} (System: {sys})
                      </option>
                    );
                  })}
                </select>
              </div>
              <Input
                label="Physical Shelf Quantity"
                type="number"
                min={0}
                value={cntShelfQty}
                onChange={(e) => setCntShelfQty(e.target.value)}
                required
              />
              <Input
                label="Count Notes"
                placeholder="e.g. Monthly bay 1 audit"
                value={cntNotes}
                onChange={(e) => setCntNotes(e.target.value)}
              />
              <label className="flex items-center gap-2 text-xs font-medium text-[#181512] sm:col-span-2 lg:col-span-3">
                <input
                  type="checkbox"
                  checked={cntAutoAdj}
                  onChange={(e) => setCntAutoAdj(e.target.checked)}
                />
                Automatically create an adjustment approval request if shelf differs from system
              </label>
              <div className="sm:col-span-2 lg:col-span-3">
                <Button type="submit" disabled={submittingCount}>
                  {submittingCount ? "Saving Count..." : "Record Stock Count"}
                </Button>
              </div>
            </form>
          </Card>

          <div className="space-y-2">
            {counts.map((c) => (
              <Card key={c.id} className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#181512]">{c.product_name}</div>
                  <div className="text-xs text-[#575049]">
                    {c.branch_name} &middot; Counted by {c.counted_by_name} &middot;{" "}
                    {formatLagosDateTime(c.created_at)}
                  </div>
                  {c.notes ? <div className="text-xs text-[#857D74]">{c.notes}</div> : null}
                </div>
                <div className="flex items-center gap-2 font-mono text-xs">
                  <StatusBadge label={`System: ${c.system_qty}`} tone="neutral" />
                  <StatusBadge label={`Shelf: ${c.shelf_qty}`} tone="info" />
                  <StatusBadge
                    label={`Variance: ${c.variance_qty > 0 ? `+${c.variance_qty}` : c.variance_qty}`}
                    tone={c.variance_qty === 0 ? "success" : "warning"}
                  />
                </div>
              </Card>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {lowStockList.length === 0 ? (
            <EmptyState
              title="All stocked boards are healthy"
              description="No products are currently at or below their low-stock threshold in this branch."
            />
          ) : (
            lowStockList.map((s) => {
              const p = productMap.get(s.product_id);
              return (
                <Card key={`${s.branch_id}-${s.product_id}`} className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-[#92400E]" />
                      <span className="font-semibold text-[#181512]">{p?.name ?? s.product_id}</span>
                      <span className="font-mono text-xs text-[#575049]">{p?.sku}</span>
                    </div>
                    <p className="text-xs text-[#575049]">
                      Threshold: {p?.low_stock_level ?? 0} sheets &middot; Physical on-hand:{" "}
                      {s.on_hand} &middot; Uncollected: {s.sold_not_collected}
                    </p>
                  </div>
                  <StatusBadge label={`${s.available_stock} available`} tone="warning" />
                </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
