import React, { useCallback, useEffect, useState } from "react";
import { Ban, CheckCircle2, ClipboardCheck, RotateCcw, ShieldAlert, Wallet, WifiOff } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useOffline } from "@/context/OfflineContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo } from "@/lib/format";
import type {
  CancellationRow,
  ReceiptDetail,
  ReceiptSummary,
  RefundRow,
  RefundStatus,
} from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

function refundStatusBadge(status: RefundStatus): { label: string; tone: BadgeTone } {
  switch (status) {
    case "paid":
      return { label: "Paid", tone: "success" };
    case "approved":
      return { label: "Approved • Awaiting Payout", tone: "info" };
    case "inspected":
      return { label: "Inspected • Awaiting Approval", tone: "warning" };
    case "rejected":
      return { label: "Rejected", tone: "danger" };
    case "requested":
    default:
      return { label: "Requested • Awaiting Inspection", tone: "warning" };
  }
}

export function RefundsPage() {
  const { staff } = useAuth();
  const { online } = useOffline();
  const role = staff?.role;

  const canRequestRefund = role ? ["sales", "manager", "owner"].includes(role) : false;
  const canInspect = role ? ["storekeeper", "manager", "owner"].includes(role) : false;
  const canApprove = role ? ["manager", "owner"].includes(role) : false;
  const canPay = role ? ["accountant", "manager", "owner"].includes(role) : false;
  const canRequestCancel = role ? ["sales", "accountant", "manager", "owner"].includes(role) : false;

  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [cancellations, setCancellations] = useState<CancellationRow[]>([]);
  const [receipts, setReceipts] = useState<ReceiptSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Request Refund Form
  const [reqReceiptId, setReqReceiptId] = useState("");
  const [reqReceiptDetail, setReqReceiptDetail] = useState<ReceiptDetail | null>(null);
  const [reqQtyByItem, setReqQtyByItem] = useState<Record<string, number>>({});
  const [reqReason, setReqReason] = useState("");
  const [submittingRefund, setSubmittingRefund] = useState(false);

  // Request Cancellation Form
  const [cancelReceiptId, setCancelReceiptId] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [submittingCancel, setSubmittingCancel] = useState(false);

  // Inspection breakdown state: refundId -> { receipt_item_id: { good, damaged } }
  const [inspectState, setInspectState] = useState<
    Record<string, Record<string, { good: number; damaged: number }>>
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [wfRes, recRes] = await Promise.all([
      supabase.rpc("list_refunds_and_cancellations", { p_branch_id: null }),
      supabase.rpc("list_receipts", { p_search: "", p_status: "", p_branch_id: null }),
    ]);

    if (wfRes.error || recRes.error) {
      setError(wfRes.error?.message ?? recRes.error?.message ?? "Failed to load refunds");
      setLoading(false);
      return;
    }

    const wfData = wfRes.data as { refunds: RefundRow[]; cancellations: CancellationRow[] };
    const refundList = wfData.refunds ?? [];
    setRefunds(refundList);
    setCancellations(wfData.cancellations ?? []);

    // Initialize inspection defaults for requested refunds
    const nextInspect: Record<string, Record<string, { good: number; damaged: number }>> = {};
    for (const rf of refundList) {
      if (rf.status === "requested") {
        const map: Record<string, { good: number; damaged: number }> = {};
        for (const it of rf.items) {
          map[it.receipt_item_id] = { good: it.quantity_returned, damaged: 0 };
        }
        nextInspect[rf.id] = map;
      }
    }
    setInspectState(nextInspect);

    const activeRecs = ((recRes.data as ReceiptSummary[]) ?? []).filter(
      (r) => r.status !== "cancelled"
    );
    setReceipts(activeRecs);
    const refundableDefault = activeRecs.find((r) => r.confirmed_paid_kobo > 0)?.id ?? "";
    setReqReceiptId((prev) => prev || refundableDefault);
    const cancellableDefault = activeRecs.find((r) => r.confirmed_paid_kobo === 0)?.id ?? "";
    setCancelReceiptId((prev) => prev || cancellableDefault);

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    let active = true;
    async function loadSelectedDetail() {
      if (!reqReceiptId || !canRequestRefund) {
        setReqReceiptDetail(null);
        return;
      }
      const { data } = await supabase.rpc("get_receipt_detail", { p_receipt_id: reqReceiptId });
      if (!active || !data) return;
      const det = data as ReceiptDetail;
      setReqReceiptDetail(det);
      const qtyInit: Record<string, number> = {};
      for (const it of det.items) {
        qtyInit[it.id] = 0;
      }
      setReqQtyByItem(qtyInit);
    }
    void loadSelectedDetail();
    return () => {
      active = false;
    };
  }, [canRequestRefund, reqReceiptId]);

  const handleRequestRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!reqReceiptDetail) return;

    const items = reqReceiptDetail.items
      .map((it) => ({
        receipt_item_id: it.id,
        quantity: Number(reqQtyByItem[it.id] ?? 0),
      }))
      .filter((x) => x.quantity > 0);

    if (items.length === 0) {
      setFeedback({ type: "err", text: "Select at least 1 returned board quantity." });
      return;
    }

    setSubmittingRefund(true);
    const { data, error: rpcErr } = await supabase.rpc("request_refund", {
      p_receipt_id: reqReceiptDetail.id,
      p_reason: reqReason.trim(),
      p_items: items,
    });
    setSubmittingRefund(false);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }

    setReqReason("");
    setFeedback({
      type: "ok",
      text: `Refund Note ${data.refund_number} created and sent to Storekeeper for inspection.`,
    });
    await loadData();
  };

  const handleInspect = async (rf: RefundRow) => {
    setFeedback(null);
    const map = inspectState[rf.id] ?? {};
    const payload = rf.items.map((it) => ({
      receipt_item_id: it.receipt_item_id,
      good_qty: Number(map[it.receipt_item_id]?.good ?? 0),
      damaged_qty: Number(map[it.receipt_item_id]?.damaged ?? 0),
    }));

    setBusyId(rf.id);
    const { error: rpcErr } = await supabase.rpc("inspect_refund_goods", {
      p_refund_id: rf.id,
      p_inspections: payload,
    });
    setBusyId(null);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setFeedback({
      type: "ok",
      text: `Inspection saved on ${rf.refund_number}. Sent to Manager for approval.`,
    });
    await loadData();
  };

  const handleApproveReject = async (rf: RefundRow, action: "approve" | "reject") => {
    setFeedback(null);
    setBusyId(rf.id);
    const { error: rpcErr } = await supabase.rpc("approve_or_reject_refund", {
      p_refund_id: rf.id,
      p_action: action,
    });
    setBusyId(null);
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        action === "approve"
          ? `Refund ${rf.refund_number} approved. Good items returned to stock.`
          : `Refund ${rf.refund_number} rejected.`,
    });
    await loadData();
  };

  const handlePayRefund = async (rf: RefundRow) => {
    setFeedback(null);
    setBusyId(rf.id);
    const { error: rpcErr } = await supabase.rpc("pay_refund", { p_refund_id: rf.id });
    setBusyId(null);
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setFeedback({
      type: "ok",
      text: `Refund payout recorded on ${rf.refund_number}.`,
    });
    await loadData();
  };

  const handleRequestCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!cancelReceiptId) return;
    setSubmittingCancel(true);
    const { error: rpcErr } = await supabase.rpc("request_receipt_cancellation", {
      p_receipt_id: cancelReceiptId,
      p_reason: cancelReason.trim(),
    });
    setSubmittingCancel(false);
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setCancelReason("");
    setFeedback({
      type: "ok",
      text: "Cancellation request submitted for Manager/Owner approval.",
    });
    await loadData();
  };

  const handleReviewCancel = async (c: CancellationRow, action: "approve" | "reject") => {
    setFeedback(null);
    setBusyId(c.id);
    const { error: rpcErr } = await supabase.rpc("review_receipt_cancellation", {
      p_cancellation_id: c.id,
      p_action: action,
      p_notes: "",
    });
    setBusyId(null);
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        action === "approve"
          ? `Receipt ${c.receipt_number} cancelled.`
          : `Cancellation request rejected.`,
    });
    await loadData();
  };

  const refundableReceipts = receipts.filter((r) => r.confirmed_paid_kobo > 0);
  const cancellableReceipts = receipts.filter((r) => r.confirmed_paid_kobo === 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#181512]">Refunds &amp; Cancellations</h1>
        <p className="text-sm text-[#575049]">
          4-step refund workflow (Request → Storekeeper Inspect → Manager Approve → Accountant Pay) and approved cancellations.
        </p>
      </div>

      {!online ? (
        <div className="flex items-center gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] p-3.5 text-sm font-medium text-[#991B1B]">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>Internet connection required: refund requests, inspections, approvals, payouts, and cancellations require internet.</span>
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
        <LoadingState message="Loading refunds and cancellations..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadData()} />
      ) : (
        <>
          {/* Forms: Request Refund & Request Cancellation */}
          <div className="grid gap-5 lg:grid-cols-2">
            {canRequestRefund ? (
              <Card>
                <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-[#181512]">
                  <RotateCcw className="h-4 w-4 text-[#7C3F1D]" />
                  Request Refund (Creates Linked Refund Note)
                </h2>
                {refundableReceipts.length === 0 ? (
                  <p className="text-sm text-[#575049]">
                    No receipts with confirmed payments available for refund.
                  </p>
                ) : (
                  <form onSubmit={handleRequestRefund} className="space-y-3">
                    <select
                      aria-label="Select receipt to refund"
                      value={reqReceiptId}
                      onChange={(e) => setReqReceiptId(e.target.value)}
                      className="min-h-12 w-full rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                    >
                      {refundableReceipts.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.receipt_number} — {r.customer_name} (Paid{" "}
                          {formatNairaFromKobo(r.confirmed_paid_kobo)})
                        </option>
                      ))}
                    </select>

                    {reqReceiptDetail ? (
                      <div className="space-y-2 rounded-lg bg-[#FAF8F5] p-3">
                        {reqReceiptDetail.items.map((it) => (
                          <div key={it.id} className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-[#181512]">
                              {it.product_name} (Sold: {it.quantity})
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={it.quantity}
                              value={reqQtyByItem[it.id] ?? 0}
                              onChange={(e) =>
                                setReqQtyByItem((prev) => ({
                                  ...prev,
                                  [it.id]: Math.max(
                                    0,
                                    Math.min(it.quantity, Number(e.target.value) || 0)
                                  ),
                                }))
                              }
                              className="h-10 w-20 rounded-lg border border-[#CFC6BA] bg-white text-center font-mono-tabular font-semibold"
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <Input
                      label="Refund Reason"
                      placeholder="e.g. Wrong board thickness delivered"
                      value={reqReason}
                      onChange={(e) => setReqReason(e.target.value)}
                      required
                    />

                    <Button type="submit" disabled={!online || submittingRefund} className="w-full">
                      {submittingRefund ? "Submitting..." : "Submit Refund Request"}
                    </Button>
                  </form>
                )}
              </Card>
            ) : null}

            {canRequestCancel ? (
              <Card>
                <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-[#181512]">
                  <Ban className="h-4 w-4 text-[#991B1B]" />
                  Request Receipt Cancellation
                </h2>
                {cancellableReceipts.length === 0 ? (
                  <p className="text-sm text-[#575049]">
                    No unconfirmed/uncollected receipts eligible for cancellation.
                  </p>
                ) : (
                  <form onSubmit={handleRequestCancel} className="space-y-3">
                    <select
                      aria-label="Select receipt to cancel"
                      value={cancelReceiptId}
                      onChange={(e) => setCancelReceiptId(e.target.value)}
                      className="min-h-12 w-full rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                    >
                      {cancellableReceipts.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.receipt_number} — {r.customer_name} (
                          {formatNairaFromKobo(r.total_kobo)})
                        </option>
                      ))}
                    </select>
                    <Input
                      label="Cancellation Reason"
                      placeholder="e.g. Customer changed order before payment"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      required
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={!online || submittingCancel}
                      className="w-full"
                    >
                      {submittingCancel ? "Submitting..." : "Request Cancellation"}
                    </Button>
                  </form>
                )}
              </Card>
            ) : null}
          </div>

          {/* Refunds List */}
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#181512]">Refund Notes</h2>
            {refunds.length === 0 ? (
              <EmptyState title="No refund notes yet" description="Submitted refund requests appear here." />
            ) : (
              refunds.map((rf) => {
                const st = refundStatusBadge(rf.status);
                const map = inspectState[rf.id] ?? {};
                return (
                  <Card key={rf.id} className="space-y-3">
                    <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                            {rf.refund_number}
                          </span>
                          <span className="font-mono-tabular text-xs text-[#575049]">
                            (for {rf.receipt_number})
                          </span>
                          <StatusBadge label={st.label} tone={st.tone} />
                        </div>
                        <div className="text-sm font-semibold text-[#181512]">
                          {rf.customer_name} • Reason: {rf.reason}
                        </div>
                        <div className="text-xs text-[#575049]">
                          {formatLagosDateTime(rf.created_at)} • Requested by {rf.requested_by_name}
                          {rf.inspected_by_name ? ` • Inspected by ${rf.inspected_by_name}` : ""}
                          {rf.approved_by_name ? ` • Approved by ${rf.approved_by_name}` : ""}
                          {rf.paid_by_name ? ` • Paid by ${rf.paid_by_name}` : ""}
                        </div>
                      </div>
                      <div className="font-mono-tabular text-lg font-bold text-[#181512]">
                        {formatNairaFromKobo(rf.total_refund_kobo)}
                      </div>
                    </div>

                    {/* Items / Inspection inputs */}
                    <div className="space-y-2 rounded-lg bg-[#FAF8F5] p-3">
                      {rf.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex flex-col justify-between gap-2 text-xs sm:flex-row sm:items-center"
                        >
                          <div>
                            <span className="font-semibold text-[#181512]">{it.product_name}</span>{" "}
                            <span className="font-mono-tabular text-[#575049]">
                              ({it.quantity_returned} {rf.status === "requested" ? "returned" : it.condition})
                            </span>
                          </div>

                          {rf.status === "requested" && canInspect ? (
                            <div className="flex items-center gap-3">
                              <label className="flex items-center gap-1">
                                <span>Good:</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={it.quantity_returned}
                                  value={map[it.receipt_item_id]?.good ?? it.quantity_returned}
                                  onChange={(e) => {
                                    const g = Math.max(
                                      0,
                                      Math.min(it.quantity_returned, Number(e.target.value) || 0)
                                    );
                                    setInspectState((prev) => ({
                                      ...prev,
                                      [rf.id]: {
                                        ...(prev[rf.id] ?? {}),
                                        [it.receipt_item_id]: {
                                          good: g,
                                          damaged: it.quantity_returned - g,
                                        },
                                      },
                                    }));
                                  }}
                                  className="h-9 w-16 rounded border border-[#CFC6BA] bg-white text-center font-mono-tabular"
                                />
                              </label>
                              <label className="flex items-center gap-1">
                                <span>Damaged:</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={it.quantity_returned}
                                  value={map[it.receipt_item_id]?.damaged ?? 0}
                                  onChange={(e) => {
                                    const d = Math.max(
                                      0,
                                      Math.min(it.quantity_returned, Number(e.target.value) || 0)
                                    );
                                    setInspectState((prev) => ({
                                      ...prev,
                                      [rf.id]: {
                                        ...(prev[rf.id] ?? {}),
                                        [it.receipt_item_id]: {
                                          good: it.quantity_returned - d,
                                          damaged: d,
                                        },
                                      },
                                    }));
                                  }}
                                  className="h-9 w-16 rounded border border-[#CFC6BA] bg-white text-center font-mono-tabular"
                                />
                              </label>
                            </div>
                          ) : (
                            <StatusBadge
                              label={`${it.condition === "good" ? "Good (Restocked)" : "Damaged"} • ${formatNairaFromKobo(it.refund_amount_kobo)}`}
                              tone={it.condition === "good" ? "success" : "danger"}
                            />
                          )}
                        </div>
                      ))}
                    </div>

                    {rf.status === "requested" && canInspect ? (
                      <Button disabled={!online || busyId === rf.id} onClick={() => void handleInspect(rf)}>
                        <ClipboardCheck className="h-4 w-4" />
                        Save Storekeeper Inspection
                      </Button>
                    ) : null}

                    {rf.status === "inspected" && canApprove ? (
                      rf.can_approve ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Button
                            disabled={!online || busyId === rf.id}
                            onClick={() => void handleApproveReject(rf, "approve")}
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            Approve Refund
                          </Button>
                          <Button
                            variant="destructive"
                            disabled={!online || busyId === rf.id}
                            onClick={() => void handleApproveReject(rf, "reject")}
                          >
                            Reject Refund
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 rounded-lg bg-[#FEE2E2] p-3 text-xs font-medium text-[#991B1B]">
                          <ShieldAlert className="h-4 w-4 shrink-0" />
                          <span>Self-approval blocked: another Manager or Owner must approve this refund.</span>
                        </div>
                      )
                    ) : null}

                    {rf.status === "approved" && canPay ? (
                      <Button
                        variant="secondary"
                        disabled={!online || busyId === rf.id}
                        onClick={() => void handlePayRefund(rf)}
                      >
                        <Wallet className="h-4 w-4" />
                        Record Refund Payout ({formatNairaFromKobo(rf.total_refund_kobo)})
                      </Button>
                    ) : null}
                  </Card>
                );
              })
            )}
          </div>

          {/* Cancellations List */}
          {cancellations.length > 0 ? (
            <div className="space-y-3">
              <h2 className="text-base font-semibold text-[#181512]">Cancellation Requests</h2>
              {cancellations.map((c) => (
                <Card key={c.id} className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                        {c.receipt_number}
                      </span>
                      <StatusBadge
                        label={c.status}
                        tone={c.status === "approved" ? "danger" : c.status === "rejected" ? "neutral" : "warning"}
                      />
                    </div>
                    <div className="text-sm text-[#181512]">
                      {c.customer_name} • Reason: {c.reason}
                    </div>
                    <div className="text-xs text-[#575049]">
                      Requested by {c.requested_by_name}
                      {c.reviewed_by_name ? ` • Reviewed by ${c.reviewed_by_name}` : ""}
                    </div>
                  </div>

                  {c.status === "requested" && canApprove ? (
                    c.can_review ? (
                      <div className="flex gap-2">
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={busyId === c.id}
                          onClick={() => void handleReviewCancel(c, "approve")}
                        >
                          Approve Cancel
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyId === c.id}
                          onClick={() => void handleReviewCancel(c, "reject")}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <StatusBadge label="Self-review blocked" tone="danger" />
                    )
                  ) : null}
                </Card>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
