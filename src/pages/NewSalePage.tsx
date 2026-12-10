import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Share2,
  Trash2,
  UserPlus,
  WifiOff,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useOffline } from "@/context/OfflineContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo, nairaToKobo } from "@/lib/format";
import {
  generateTempOfflineRef,
  loadCatalogSnapshot,
  saveCatalogSnapshot,
  type OfflineSaleRecord,
  type OfflineSyncStatus,
} from "@/lib/offlineDb";
import { isNetworkInterruptionError } from "@/lib/offlineSync";
import { shareOrDownloadReceiptPdf } from "@/lib/receiptPdf";
import type {
  Branch,
  BranchStock,
  Customer,
  PaymentMethod,
  Product,
  ReceiptDetail,
} from "@/types/database";
import { ReceiptDocument, type PrintPaperSize } from "@/components/receipts/ReceiptDocument";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { ErrorState, LoadingState } from "@/components/ui/StateViews";

interface CartLine {
  lineKey: string;
  product: Product;
  quantity: number;
  selectedColor: string;
}

export function syncStatusBadge(status: OfflineSyncStatus): {
  label: string;
  tone: BadgeTone;
} {
  switch (status) {
    case "synced":
      return { label: "Synced", tone: "success" };
    case "syncing":
      return { label: "Syncing", tone: "info" };
    case "needs_review":
      return { label: "Needs review", tone: "danger" };
    case "not_synced":
    default:
      return { label: "Not synced", tone: "warning" };
  }
}

export function NewSalePage() {
  const { staff, branch: staffBranch } = useAuth();
  const {
    online,
    offlineSales,
    syncingNow,
    enqueueOfflineSale,
    syncNow,
    retryNeedsReviewSale,
  } = useOffline();
  const [searchParams] = useSearchParams();
  const isLeadership = staff?.role === "owner" || staff?.role === "manager";

  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [stockMap, setStockMap] = useState<Map<string, BranchStock>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [quickName, setQuickName] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [savingCustomer, setSavingCustomer] = useState(false);

  const [productQuery, setProductQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [amountPaidNaira, setAmountPaidNaira] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const [isCreditSale, setIsCreditSale] = useState(false);
  const [allowOversell, setAllowOversell] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [createdReceipt, setCreatedReceipt] = useState<ReceiptDetail | null>(null);
  const [createdIsOffline, setCreatedIsOffline] = useState(false);
  const [paperSize, setPaperSize] = useState<PrintPaperSize>("80mm");
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const loadInitialData = useCallback(async () => {
    if (!staff) return;
    setLoading(true);
    setError(null);

    if (!online) {
      const snap = await loadCatalogSnapshot();
      if (!snap) {
        setError("You are offline and no cached catalog was found. Connect once to load products.");
        setLoading(false);
        return;
      }
      setBranches(snap.branches);
      const activeBr = staff.branch_id || snap.branches[0]?.id || "";
      setBranchId((prev) => prev || activeBr);
      setProducts(snap.products);
      setCustomers(snap.customers);
      const m = new Map<string, BranchStock>();
      for (const s of snap.stock) m.set(s.product_id, s);
      setStockMap(m);
      setLoading(false);
      return;
    }

    const [brRes, prodRes, custRes] = await Promise.all([
      supabase.from("branches").select("*").eq("is_active", true).order("name"),
      supabase.from("products").select("*").eq("is_active", true).order("name"),
      supabase.from("customers").select("*").order("full_name"),
    ]);

    if (brRes.error || prodRes.error || custRes.error) {
      const snap = await loadCatalogSnapshot();
      if (snap) {
        setBranches(snap.branches);
        setBranchId((prev) => prev || staff.branch_id || snap.branches[0]?.id || "");
        setProducts(snap.products);
        setCustomers(snap.customers);
        const m = new Map<string, BranchStock>();
        for (const s of snap.stock) m.set(s.product_id, s);
        setStockMap(m);
        setLoading(false);
        return;
      }
      setError(
        brRes.error?.message ?? prodRes.error?.message ?? custRes.error?.message ?? "Load failed"
      );
      setLoading(false);
      return;
    }

    const brList = (brRes.data as Branch[]) ?? [];
    const prodList = (prodRes.data as Product[]) ?? [];
    const custList = (custRes.data as Customer[]) ?? [];

    setBranches(brList);
    const activeBr = staff.branch_id || brList[0]?.id || "";
    setBranchId((prev) => prev || activeBr);
    setProducts(prodList);
    setCustomers(custList);

    const qCust = searchParams.get("customerId");
    if (qCust) setSelectedCustomerId(qCust);
    setLoading(false);
  }, [online, searchParams, staff]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  const loadStockForBranch = useCallback(
    async (targetBr: string) => {
      if (!targetBr || !staff || !online) return;
      const { data } = await supabase.rpc("get_branch_stock", { p_branch_id: targetBr });
      const stockRows = (data as BranchStock[] | null) ?? [];
      const next = new Map<string, BranchStock>();
      for (const s of stockRows) {
        next.set(s.product_id, s);
      }
      setStockMap(next);

      if (products.length > 0) {
        await saveCatalogSnapshot({
          staff,
          branch: staffBranch,
          branches,
          products,
          customers,
          stock: stockRows,
          updatedAt: new Date().toISOString(),
        });
      }
    },
    [branches, customers, online, products, staff, staffBranch]
  );

  useEffect(() => {
    if (branchId && online) {
      void loadStockForBranch(branchId);
    }
  }, [branchId, loadStockForBranch, online]);

  const totalKobo = useMemo(
    () =>
      cart.reduce(
        (acc, line) => acc + (line.product.selling_price_kobo ?? 0) * line.quantity,
        0
      ),
    [cart]
  );

  const amountPaidKobo = useMemo(() => {
    const val = Number(amountPaidNaira || "0");
    if (!Number.isFinite(val) || val < 0) return 0;
    return nairaToKobo(val);
  }, [amountPaidNaira]);

  const oversellIssues = useMemo(() => {
    const qtyByProduct = new Map<string, number>();
    for (const line of cart) {
      qtyByProduct.set(line.product.id, (qtyByProduct.get(line.product.id) ?? 0) + line.quantity);
    }
    return cart.filter((line) => {
      const avail = stockMap.get(line.product.id)?.available_stock ?? 0;
      return (qtyByProduct.get(line.product.id) ?? 0) > avail;
    });
  }, [cart, stockMap]);

  const addProductToCart = (product: Product) => {
    setSubmitError(null);
    if (product.selling_price_kobo === null || product.selling_price_kobo <= 0) {
      setSubmitError(`"${product.name}" has no selling price set and cannot be sold yet.`);
      return;
    }
    const defaultColor = product.colors?.[0] ?? "";
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product.id === product.id);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...prev,
        { lineKey: crypto.randomUUID(), product, quantity: 1, selectedColor: defaultColor },
      ];
    });
  };

  const addAnotherColorLine = (product: Product) => {
    setSubmitError(null);
    setCart((prev) => {
      const usedColors = new Set(
        prev.filter((l) => l.product.id === product.id).map((l) => l.selectedColor)
      );
      const nextColor =
        (product.colors ?? []).find((c) => !usedColors.has(c)) ?? product.colors?.[0] ?? "";
      return [
        ...prev,
        { lineKey: crypto.randomUUID(), product, quantity: 1, selectedColor: nextColor },
      ];
    });
  };

  const updateLineColor = (lineKey: string, selectedColor: string) => {
    setCart((prev) =>
      prev.map((l) => (l.lineKey === lineKey ? { ...l, selectedColor } : l))
    );
  };

  const updateLineQty = (lineKey: string, nextQty: number) => {
    setSubmitError(null);
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((l) => l.lineKey !== lineKey));
      return;
    }
    setCart((prev) =>
      prev.map((l) => (l.lineKey === lineKey ? { ...l, quantity: nextQty } : l))
    );
  };

  const handleQuickCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staff || !branchId || !online) return;
    if (quickName.trim().length < 2 || quickPhone.trim().length < 7) {
      setSubmitError("Enter customer name and phone number.");
      return;
    }

    setSavingCustomer(true);
    const { data, error: insErr } = await supabase
      .from("customers")
      .insert({
        branch_id: branchId,
        full_name: quickName.trim(),
        phone: quickPhone.trim(),
        created_by: staff.id,
      })
      .select("*")
      .single();
    setSavingCustomer(false);

    if (insErr || !data) {
      setSubmitError(insErr?.message ?? "Failed to create customer");
      return;
    }

    const created = data as Customer;
    setCustomers((prev) => [created, ...prev]);
    setSelectedCustomerId(created.id);
    setQuickName("");
    setQuickPhone("");
    setShowQuickCustomer(false);
  };

  const recordLocallyOffline = async () => {
    if (!staff) return;
    const clientOfflineId = crypto.randomUUID();
    const tempRef = generateTempOfflineRef(clientOfflineId);
    const br = branches.find((b) => b.id === branchId) ?? staffBranch;
    const cust = customers.find((c) => c.id === selectedCustomerId);
    const nowIso = new Date().toISOString();

    const offlineRec: OfflineSaleRecord = {
      clientOfflineId,
      tempRef,
      branchId,
      branchName: br?.name ?? "Assigned Branch",
      branchAddress: br?.address ?? "",
      branchPhone: br?.phone ?? "",
      customerId: cust?.id ?? null,
      customerName: cust?.full_name ?? "Walk-in Customer",
      customerPhone: cust?.phone ?? "",
      createdByStaffId: staff.id,
      createdByName: staff.full_name,
      items: cart.map((l) => ({
        productId: l.product.id,
        sku: l.product.sku,
        productName: l.product.name,
        dimensions:
          [l.product.size, l.product.thickness].filter(Boolean).join(" ") ||
          (l.product.length_mm && l.product.width_mm
            ? `${l.product.length_mm}x${l.product.width_mm}x${l.product.thickness_mm ?? ""}mm`
            : ""),
        quantity: l.quantity,
        unitSellingPriceKobo: l.product.selling_price_kobo ?? 0,
      })),
      totalKobo,
      amountPaidKobo,
      paymentMethod,
      paymentReference: paymentReference.trim(),
      isCreditSale,
      syncStatus: "not_synced",
      createdAt: nowIso,
    };

    await enqueueOfflineSale(offlineRec);

    const offlineDetail: ReceiptDetail = {
      id: clientOfflineId,
      receipt_number: tempRef,
      branch_id: branchId,
      branch_name: offlineRec.branchName,
      branch_address: offlineRec.branchAddress,
      branch_phone: offlineRec.branchPhone,
      customer_id: offlineRec.customerId,
      customer_name: offlineRec.customerName,
      customer_phone: offlineRec.customerPhone,
      source: "staff",
      status: "awaiting_confirmation",
      total_kobo: totalKobo,
      is_credit_sale: isCreditSale,
      created_by: staff.id,
      created_by_name: staff.full_name,
      created_at: nowIso,
      items: offlineRec.items.map((it, idx) => ({
        id: `${clientOfflineId}-${idx}`,
        product_id: it.productId,
        sku: it.sku,
        product_name: it.productName,
        dimensions: it.dimensions,
        quantity: it.quantity,
        unit_selling_price_kobo: it.unitSellingPriceKobo,
        line_total_kobo: it.quantity * it.unitSellingPriceKobo,
      })),
      payments: [],
      confirmed_paid_kobo: 0,
      pending_payment_kobo: amountPaidKobo,
    };

    setCreatedIsOffline(true);
    setCreatedReceipt(offlineDetail);
  };

  const handleCreateReceipt = async () => {
    setSubmitError(null);
    if (!branchId) {
      setSubmitError("Select a branch first.");
      return;
    }
    if (cart.length === 0) {
      setSubmitError("Add at least one board to the sale.");
      return;
    }
    if (!selectedCustomerId) {
      setSubmitError("Customer name is required on every receipt. Select or Quick Add a customer.");
      return;
    }
    if (amountPaidKobo > totalKobo) {
      setSubmitError("Amount paid cannot exceed receipt total.");
      return;
    }
    if ((amountPaidKobo < totalKobo || isCreditSale) && !selectedCustomerId) {
      setSubmitError("Please select or register a customer for part payments or credit sales.");
      return;
    }
    if (oversellIssues.length > 0 && !(allowOversell && isLeadership)) {
      setSubmitError("Insufficient available stock. Reduce quantity or ask a Manager to approve.");
      return;
    }

    setSubmitting(true);
    if (!online) {
      await recordLocallyOffline();
      setSubmitting(false);
      return;
    }

    const clientOfflineId = crypto.randomUUID();
    try {
      const { data: created, error: rpcErr } = await supabase.rpc("create_staff_receipt", {
        p_branch_id: branchId,
        p_customer_id: selectedCustomerId || null,
        p_items: cart.map((l) => ({
          product_id: l.product.id,
          quantity: l.quantity,
          selected_color: l.selectedColor.trim(),
        })),
        p_amount_paid_kobo: amountPaidKobo,
        p_payment_method: paymentMethod,
        p_payment_reference: paymentReference.trim(),
        p_is_credit_sale: isCreditSale,
        p_allow_oversell: allowOversell,
        p_client_offline_id: clientOfflineId,
      });

      if (rpcErr) {
        if (isNetworkInterruptionError(rpcErr.message)) {
          await recordLocallyOffline();
          setSubmitting(false);
          return;
        }
        setSubmitting(false);
        setSubmitError(rpcErr.message);
        return;
      }

      if (!created?.receipt_id) {
        setSubmitting(false);
        setSubmitError("Failed to create receipt");
        return;
      }

      const { data: detail, error: detErr } = await supabase.rpc("get_receipt_detail", {
        p_receipt_id: created.receipt_id,
      });
      setSubmitting(false);

      if (detErr || !detail) {
        setSubmitError(detErr?.message ?? "Receipt created, but could not load receipt view.");
        return;
      }

      setCreatedIsOffline(false);
      setCreatedReceipt(detail as ReceiptDetail);
      await loadStockForBranch(branchId);
    } catch (err) {
      if (isNetworkInterruptionError(err)) {
        await recordLocallyOffline();
        setSubmitting(false);
        return;
      }
      setSubmitting(false);
      setSubmitError(err instanceof Error ? err.message : "Failed to create receipt");
    }
  };

  const handleDone = () => {
    setCreatedReceipt(null);
    setCreatedIsOffline(false);
    setCart([]);
    setAmountPaidNaira("");
    setPaymentReference("");
    setIsCreditSale(false);
    setAllowOversell(false);
    setShareFeedback(null);
    setSubmitError(null);
  };

  const handleShare = async () => {
    if (!createdReceipt) return;
    setShareFeedback(null);
    const mode = await shareOrDownloadReceiptPdf(createdReceipt);
    setShareFeedback(
      mode === "shared"
        ? "Receipt PDF shared."
        : `Downloaded ${createdReceipt.receipt_number}.pdf`
    );
  };

  if (loading) return <LoadingState message="Loading New Sale..." />;
  if (error) return <ErrorState message={error} onRetry={() => void loadInitialData()} />;

  if (createdReceipt) {
    return (
      <div className="space-y-5">
        <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            {createdIsOffline ? (
              <WifiOff className="h-6 w-6 text-[#92400E]" />
            ) : (
              <CheckCircle2 className="h-6 w-6 text-[#166534]" />
            )}
            <div>
              <h1 className="text-xl font-bold text-[#181512]">
                {createdIsOffline
                  ? `Saved Offline (${createdReceipt.receipt_number})`
                  : `Receipt ${createdReceipt.receipt_number} Created`}
              </h1>
              <p className="text-xs text-[#575049]">
                {createdIsOffline
                  ? "Printed as 'Not yet synced'. Official receipt number will be assigned when synced online."
                  : "Choose paper size to print, share as PDF, or tap Done for the next customer."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-[#E5DFD7] bg-white p-1">
            {(["a4", "80mm", "58mm"] as PrintPaperSize[]).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setPaperSize(sz)}
                className={`min-h-10 rounded-md px-3 text-xs font-semibold uppercase cursor-pointer ${
                  paperSize === sz
                    ? "bg-[#7C3F1D] text-white"
                    : "text-[#575049] hover:bg-[#F3EFEA]"
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>

        <ReceiptDocument
          receipt={createdReceipt}
          paperSize={paperSize}
          isOfflineCopy={createdIsOffline}
        />

        {shareFeedback ? (
          <p className="no-print text-center text-sm font-medium text-[#166534]">
            {shareFeedback}
          </p>
        ) : null}

        <div className="no-print mx-auto grid max-w-[680px] gap-3 sm:grid-cols-3">
          <Button onClick={() => window.print()} className="w-full">
            <Printer className="h-4 w-4" />
            Print ({paperSize.toUpperCase()})
          </Button>
          <Button variant="secondary" onClick={() => void handleShare()} className="w-full">
            <Share2 className="h-4 w-4" />
            Share PDF
          </Button>
          <Button variant="outline" onClick={handleDone} className="w-full">
            Done — Next Sale
          </Button>
        </div>
      </div>
    );
  }

  const branchCustomers = customers.filter((c) => c.branch_id === branchId);
  const filteredProducts = products.filter((p) => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.board_type.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">New Sale</h1>
          <p className="text-sm text-[#575049]">
            {online
              ? "Tap boards to add items, confirm totals, enter payment, and issue an instant receipt."
              : "Offline Mode: sales save locally to IndexedDB and sync automatically when internet returns."}
          </p>
        </div>
        {isLeadership ? (
          <select
            aria-label="Sale branch"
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

      {/* Offline Sync Queue Banner */}
      {offlineSales.length > 0 ? (
        <Card className="space-y-3 border-[#CFC6BA] bg-[#FAF8F5]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold text-[#181512]">
              Offline Sales Queue ({offlineSales.length})
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!online || syncingNow}
              onClick={() => void syncNow()}
            >
              <RefreshCw className={`h-4 w-4 ${syncingNow ? "animate-spin" : ""}`} />
              {syncingNow ? "Syncing..." : "Sync now"}
            </Button>
          </div>
          <div className="space-y-2">
            {offlineSales.slice(0, 5).map((rec) => {
              const st = syncStatusBadge(rec.syncStatus);
              return (
                <div
                  key={rec.clientOfflineId}
                  className="flex flex-col justify-between gap-2 rounded-lg border border-[#E5DFD7] bg-white p-3 text-xs sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular font-bold text-[#7C3F1D]">
                        {rec.serverReceiptNumber ?? rec.tempRef}
                      </span>
                      <StatusBadge label={st.label} tone={st.tone} />
                    </div>
                    <div className="mt-1 text-[#575049]">
                      {rec.customerName} • {formatNairaFromKobo(rec.totalKobo)} •{" "}
                      {formatLagosDateTime(rec.createdAt)}
                    </div>
                    {rec.syncError ? (
                      <div className="mt-1 font-medium text-[#991B1B]">{rec.syncError}</div>
                    ) : null}
                  </div>
                  {rec.syncStatus === "needs_review" ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!online}
                      onClick={() => void retryNeedsReviewSale(rec.clientOfflineId)}
                    >
                      Retry Sync
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="sale-customer" className="text-sm font-semibold text-[#181512]">
                Customer
              </label>
              {online ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowQuickCustomer((v) => !v)}
                >
                  <UserPlus className="h-4 w-4" />
                  {showQuickCustomer ? "Close" : "Quick Add"}
                </Button>
              ) : null}
            </div>

            <select
              id="sale-customer"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="min-h-12 w-full rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px]"
            >
              <option value="">Select customer (required on every receipt)...</option>
              {branchCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} — {c.phone}
                </option>
              ))}
            </select>

            {showQuickCustomer && online ? (
              <form
                onSubmit={handleQuickCreateCustomer}
                className="grid gap-3 rounded-lg bg-[#FAF8F5] p-3 sm:grid-cols-2"
              >
                <Input
                  placeholder="Customer name"
                  value={quickName}
                  onChange={(e) => setQuickName(e.target.value)}
                  required
                />
                <Input
                  placeholder="Phone (e.g. 0803...)"
                  value={quickPhone}
                  onChange={(e) => setQuickPhone(e.target.value)}
                  required
                />
                <div className="sm:col-span-2">
                  <Button type="submit" size="sm" disabled={savingCustomer}>
                    {savingCustomer ? "Adding..." : "Save & Select Customer"}
                  </Button>
                </div>
              </form>
            ) : null}
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-semibold text-[#181512]">Add Boards</h2>
            <Input
              placeholder="Search plywood, MDF, 18mm, SKU..."
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
            />
            <div className="grid gap-2.5 sm:grid-cols-2">
              {filteredProducts.map((p) => {
                const avail = stockMap.get(p.id)?.available_stock ?? 0;
                const inCartQty = cart
                  .filter((l) => l.product.id === p.id)
                  .reduce((sum, l) => sum + l.quantity, 0);
                const noPrice = p.selling_price_kobo === null || p.selling_price_kobo <= 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={noPrice}
                    onClick={() => addProductToCart(p)}
                    className={`flex min-h-20 flex-col justify-between rounded-xl border p-3 text-left transition-colors ${
                      noPrice
                        ? "border-[#E5DFD7] bg-[#F3EFEA] opacity-70 cursor-not-allowed"
                        : "border-[#E5DFD7] bg-[#FAF8F5] hover:border-[#7C3F1D] hover:bg-[#F7EDE6]/40 cursor-pointer"
                    }`}
                  >
                    <div className="flex w-full items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-[#181512]">{p.name}</span>
                      {inCartQty > 0 ? (
                        <StatusBadge label={`${inCartQty} added`} tone="accent" />
                      ) : noPrice ? (
                        <StatusBadge label="No price" tone="warning" />
                      ) : null}
                    </div>
                    <div className="mt-2 flex w-full items-center justify-between gap-2">
                      <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                        {noPrice ? "Price not set" : formatNairaFromKobo(p.selling_price_kobo!)}
                      </span>
                      <StatusBadge
                        label={`${avail} avail`}
                        tone={avail <= 0 ? "danger" : avail <= p.low_stock_level ? "warning" : "success"}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>
        </div>

        <div className="space-y-5 lg:col-span-5">
          <Card className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#181512]">
                Items ({cart.length})
              </h2>
              <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                {formatNairaFromKobo(totalKobo)}
              </span>
            </div>

            {cart.length === 0 ? (
              <p className="rounded-lg bg-[#FAF8F5] p-4 text-center text-sm text-[#575049]">
                Tap any board on the left to add it to this receipt.
              </p>
            ) : (
              <div className="space-y-2.5">
                {cart.map((line) => {
                  const avail = stockMap.get(line.product.id)?.available_stock ?? 0;
                  const totalForProd = cart
                    .filter((l) => l.product.id === line.product.id)
                    .reduce((s, l) => s + l.quantity, 0);
                  const over = totalForProd > avail;
                  return (
                    <div
                      key={line.lineKey}
                      className={`rounded-xl border p-3 ${
                        over ? "border-[#FCA5A5] bg-[#FEF2F2]" : "border-[#E5DFD7] bg-[#FAF8F5]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-[#181512]">
                            {line.product.name}
                          </div>
                          <div className="font-mono-tabular text-xs text-[#575049]">
                            {formatNairaFromKobo(line.product.selling_price_kobo ?? 0)} each • {avail} avail
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => updateLineQty(line.lineKey, 0)}
                          aria-label={`Remove ${line.product.name}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateLineQty(line.lineKey, line.quantity - 1)}
                            className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#CFC6BA] bg-white cursor-pointer"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            value={line.quantity}
                            onChange={(e) =>
                              updateLineQty(line.lineKey, Math.max(1, Number(e.target.value) || 1))
                            }
                            aria-label={`Quantity for ${line.product.name}`}
                            className="h-11 w-16 rounded-lg border border-[#E5DFD7] bg-white text-center font-mono-tabular text-sm font-semibold"
                          />
                          <button
                            type="button"
                            onClick={() => updateLineQty(line.lineKey, line.quantity + 1)}
                            className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#CFC6BA] bg-white cursor-pointer"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="font-mono-tabular text-sm font-bold text-[#181512]">
                          {formatNairaFromKobo((line.product.selling_price_kobo ?? 0) * line.quantity)}
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium text-[#575049]">Color:</span>
                        {line.product.colors && line.product.colors.length > 0 ? (
                          <select
                            aria-label={`Color for ${line.product.name}`}
                            value={
                              line.product.colors.includes(line.selectedColor)
                                ? line.selectedColor
                                : "__custom__"
                            }
                            onChange={(e) => {
                              if (e.target.value !== "__custom__") {
                                updateLineColor(line.lineKey, e.target.value);
                              } else {
                                updateLineColor(line.lineKey, "");
                              }
                            }}
                            className="min-h-10 rounded-lg border border-[#E5DFD7] bg-white px-2.5 text-xs font-medium text-[#181512]"
                          >
                            {line.product.colors.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                            <option value="__custom__">Type custom color...</option>
                          </select>
                        ) : null}
                        {!line.product.colors?.length ||
                        !line.product.colors.includes(line.selectedColor) ? (
                          <input
                            type="text"
                            placeholder="Type color (e.g. White)"
                            value={line.selectedColor}
                            onChange={(e) => updateLineColor(line.lineKey, e.target.value)}
                            aria-label={`Custom color for ${line.product.name}`}
                            className="min-h-10 flex-1 rounded-lg border border-[#E5DFD7] bg-white px-2.5 text-xs text-[#181512]"
                          />
                        ) : null}
                        <button
                          type="button"
                          onClick={() => addAnotherColorLine(line.product)}
                          className="ml-auto rounded-lg border border-[#CFC6BA] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#7C3F1D] hover:bg-[#F7EDE6] cursor-pointer"
                        >
                          + Add another color
                        </button>
                      </div>

                      {over ? (
                        <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[#991B1B]">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Exceeds last known available stock ({avail}).</span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {oversellIssues.length > 0 && isLeadership && online ? (
              <label className="flex items-center gap-2 rounded-lg bg-[#FEF3C7] p-3 text-xs font-medium text-[#92400E] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowOversell}
                  onChange={(e) => setAllowOversell(e.target.checked)}
                />
                <span>Manager/Owner override: allow overselling above available stock</span>
              </label>
            ) : null}

            <div className="space-y-3 border-t border-[#E5DFD7] pt-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-[#575049]">Receipt Total</span>
                <span className="font-mono-tabular text-xl font-bold text-[#181512]">
                  {formatNairaFromKobo(totalKobo)}
                </span>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Amount Paid Now (₦)"
                    type="number"
                    min="0"
                    placeholder="0"
                    value={amountPaidNaira}
                    onChange={(e) => setAmountPaidNaira(e.target.value)}
                  />
                </div>
                <Button
                  variant="secondary"
                  onClick={() => setAmountPaidNaira(String(totalKobo / 100))}
                  disabled={totalKobo === 0}
                >
                  Pay Full
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="pay-method" className="text-xs font-medium text-[#181512]">
                    Payment Method
                  </label>
                  <select
                    id="pay-method"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                  >
                    <option value="cash">Cash</option>
                    <option value="transfer">Bank Transfer</option>
                    <option value="pos">POS</option>
                  </select>
                </div>
                <Input
                  label="Payment Ref (Optional)"
                  placeholder="e.g. ZN-8841209"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                />
              </div>

              {isLeadership ? (
                <label className="flex items-center gap-2 rounded-lg bg-[#DBEAFE] p-3 text-xs font-medium text-[#1E40AF] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isCreditSale}
                    onChange={(e) => setIsCreditSale(e.target.checked)}
                  />
                  <span>Approve as Credit Sale (allows release before full payment)</span>
                </label>
              ) : null}

              {submitError ? (
                <div role="alert" className="rounded-lg bg-[#FEE2E2] p-3 text-sm font-medium text-[#991B1B]">
                  {submitError}
                </div>
              ) : null}

              <Button
                className="w-full"
                size="lg"
                onClick={() => void handleCreateReceipt()}
                disabled={submitting || cart.length === 0}
              >
                {submitting
                  ? "Saving..."
                  : online
                    ? "Create Receipt"
                    : "Save Sale Offline"}
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
