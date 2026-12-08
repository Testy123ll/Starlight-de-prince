import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, CreditCard, ShieldAlert, WifiOff, XCircle } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useOffline } from "@/context/OfflineContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo, nairaToKobo } from "@/lib/format";
import type { PaymentMethod, PaymentQueueRow, ReceiptSummary } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function PaymentQueuePage() {
  const { staff } = useAuth();
  const { online } = useOffline();
  const isLeadership = staff?.role === "owner" || staff?.role === "manager";

  const [payments, setPayments] = useState<PaymentQueueRow[]>([]);
  const [unpaidReceipts, setUnpaidReceipts] = useState<ReceiptSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Part-payment form state
  const [selectedReceiptId, setSelectedReceiptId] = useState("");
  const [partAmountNaira, setPartAmountNaira] = useState("");
  const [partMethod, setPartMethod] = useState<PaymentMethod>("transfer");
  const [partRef, setPartRef] = useState("");
  const [recordingPart, setRecordingPart] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [qRes, recRes] = await Promise.all([
      supabase.rpc("list_payment_queue", { p_branch_id: null }),
      supabase.rpc("list_receipts", { p_search: "", p_status: "", p_branch_id: null }),
    ]);

    if (qRes.error || recRes.error) {
      setError(qRes.error?.message ?? recRes.error?.message ?? "Failed to load queue");
      setLoading(false);
      return;
    }

    setPayments((qRes.data as PaymentQueueRow[]) ?? []);
    const allRecs = (recRes.data as ReceiptSummary[]) ?? [];
    const open = allRecs.filter(
      (r) => r.status !== "cancelled" && r.confirmed_paid_kobo < r.total_kobo
    );
    setUnpaidReceipts(open);
    setSelectedReceiptId((prev) => prev || open[0]?.id || "");
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleConfirm = async (paymentId: string) => {
    if (!online) {
      setFeedback({ type: "err", text: "Internet connection required to confirm payments." });
      return;
    }
    setFeedback(null);
    setActionBusy(paymentId);
    const { error: rpcErr } = await supabase.rpc("confirm_or_reject_payment", {
      p_payment_id: paymentId,
      p_action: "confirm",
      p_rejection_reason: "",
    });
    setActionBusy(null);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setFeedback({ type: "ok", text: "Payment confirmed and receipt balance updated." });
    await loadQueue();
  };

  const handleReject = async (paymentId: string) => {
    setFeedback(null);
    if (rejectReason.trim().length < 3) {
      setFeedback({ type: "err", text: "Enter a rejection reason (min 3 characters)." });
      return;
    }
    setActionBusy(paymentId);
    const { error: rpcErr } = await supabase.rpc("confirm_or_reject_payment", {
      p_payment_id: paymentId,
      p_action: "reject",
      p_rejection_reason: rejectReason.trim(),
    });
    setActionBusy(null);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setRejectingId(null);
    setRejectReason("");
    setFeedback({ type: "ok", text: "Payment marked as rejected." });
    await loadQueue();
  };

  const handleApproveCredit = async (receiptId: string) => {
    setFeedback(null);
    setActionBusy(receiptId);
    const { error: rpcErr } = await supabase.rpc("approve_credit_sale", {
      p_receipt_id: receiptId,
    });
    setActionBusy(null);
    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }
    setFeedback({ type: "ok", text: "Credit sale approved for goods release." });
    await loadQueue();
  };

  const handleRecordPartPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const nairaVal = Number(partAmountNaira);
    if (!selectedReceiptId || !Number.isFinite(nairaVal) || nairaVal <= 0) {
      setFeedback({ type: "err", text: "Select a receipt and enter a valid amount." });
      return;
    }

    setRecordingPart(true);
    const { error: rpcErr } = await supabase.rpc("record_part_payment", {
      p_receipt_id: selectedReceiptId,
      p_amount_kobo: nairaToKobo(nairaVal),
      p_method: partMethod,
      p_reference: partRef.trim(),
    });
    setRecordingPart(false);

    if (rpcErr) {
      setFeedback({ type: "err", text: rpcErr.message });
      return;
    }

    setPartAmountNaira("");
    setPartRef("");
    setFeedback({
      type: "ok",
      text: "Part payment recorded as Pending. Another staff member must confirm it.",
    });
    await loadQueue();
  };

  const pendingPayments = payments.filter((p) => p.status === "pending");
  const historyPayments = payments.filter((p) => p.status !== "pending");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Payment Confirmation Queue</h1>
          <p className="text-sm text-[#575049]">
            Verify bank transfers, POS, and cash before goods can be released. Self-created records cannot be confirmed.
          </p>
        </div>
        <StatusBadge label={`${pendingPayments.length} Pending`} tone="warning" />
      </div>

      {!online ? (
        <div className="flex items-center gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEE2E2] p-3.5 text-sm font-medium text-[#991B1B]">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>Internet connection required: payment confirmation and rejections are disabled offline.</span>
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
        <LoadingState message="Loading payment confirmation queue..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadQueue()} />
      ) : (
        <>
          {/* Pending Queue */}
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#181512]">Awaiting Confirmation</h2>
            {pendingPayments.length === 0 ? (
              <EmptyState
                title="No pending payments"
                description="All recorded payments have been confirmed or rejected."
              />
            ) : (
              pendingPayments.map((p) => (
                <Card key={p.payment_id} className="space-y-4">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                          {p.receipt_number}
                        </span>
                        <StatusBadge label="Awaiting confirmation" tone="warning" />
                        <StatusBadge label={p.method.toUpperCase()} tone="neutral" />
                      </div>
                      <div className="text-base font-semibold text-[#181512]">
                        {p.customer_name}
                      </div>
                      <div className="text-xs text-[#575049]">
                        {formatLagosDateTime(p.created_at)} • {p.branch_name} • Logged by{" "}
                        <strong>{p.created_by_name}</strong>
                        {p.reference ? ` • Ref: ${p.reference}` : ""}
                      </div>
                    </div>

                    <div className="text-left sm:text-right">
                      <div className="font-mono-tabular text-xl font-bold text-[#181512]">
                        {formatNairaFromKobo(p.amount_kobo)}
                      </div>
                      <div className="font-mono-tabular text-xs text-[#575049]">
                        Receipt Total: {formatNairaFromKobo(p.receipt_total_kobo)}
                      </div>
                    </div>
                  </div>

                  {!p.can_current_user_confirm ? (
                    <div className="flex items-center gap-2 rounded-lg bg-[#FEE2E2] p-3 text-xs font-medium text-[#991B1B]">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      <span>
                        Self-approval blocked: you recorded this payment, so another Accountant or Manager must confirm it.
                      </span>
                    </div>
                  ) : rejectingId === p.payment_id ? (
                    <div className="space-y-3 rounded-lg bg-[#FAF8F5] p-3">
                      <Input
                        label="Rejection Reason"
                        placeholder="e.g. Alert not received in bank"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={actionBusy === p.payment_id}
                          onClick={() => void handleReject(p.payment_id)}
                        >
                          Submit Rejection
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setRejectingId(null);
                            setRejectReason("");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Button
                        disabled={!online || actionBusy === p.payment_id}
                        onClick={() => void handleConfirm(p.payment_id)}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {actionBusy === p.payment_id ? "Confirming..." : "Confirm Payment Arrived"}
                      </Button>
                      <Button
                        variant="destructive"
                        disabled={!online || actionBusy === p.payment_id}
                        onClick={() => setRejectingId(p.payment_id)}
                      >
                        <XCircle className="h-4 w-4" />
                        Reject Payment
                      </Button>
                    </div>
                  )}
                </Card>
              ))
            )}
          </div>

          {/* Record Part Payment */}
          {unpaidReceipts.length > 0 ? (
            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-[#181512]">
                <CreditCard className="h-4 w-4 text-[#7C3F1D]" />
                Record Follow-Up Part Payment
              </h2>
              <form onSubmit={handleRecordPartPayment} className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <label htmlFor="part-rec" className="text-xs font-medium text-[#181512]">
                    Receipt with Outstanding Balance
                  </label>
                  <select
                    id="part-rec"
                    value={selectedReceiptId}
                    onChange={(e) => setSelectedReceiptId(e.target.value)}
                    className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                  >
                    {unpaidReceipts.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.receipt_number} — {r.customer_name} (Balance:{" "}
                        {formatNairaFromKobo(r.balance_kobo)})
                      </option>
                    ))}
                  </select>
                </div>

                <Input
                  label="Amount Paid (₦)"
                  type="number"
                  min="1"
                  value={partAmountNaira}
                  onChange={(e) => setPartAmountNaira(e.target.value)}
                  required
                />
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="part-method" className="text-xs font-medium text-[#181512]">
                    Method
                  </label>
                  <select
                    id="part-method"
                    value={partMethod}
                    onChange={(e) => setPartMethod(e.target.value as PaymentMethod)}
                    className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                  >
                    <option value="transfer">Bank Transfer</option>
                    <option value="cash">Cash</option>
                    <option value="pos">POS</option>
                  </select>
                </div>
                <Input
                  label="Bank / POS Reference"
                  value={partRef}
                  onChange={(e) => setPartRef(e.target.value)}
                  placeholder="Optional reference"
                />
                <div className="flex items-end">
                  <Button type="submit" disabled={recordingPart} className="w-full">
                    {recordingPart ? "Recording..." : "Record Part Payment"}
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}

          {/* Manager / Owner Credit Approvals */}
          {isLeadership && unpaidReceipts.some((r) => !r.is_credit_sale && r.customer_id) ? (
            <Card className="space-y-3">
              <h2 className="text-base font-semibold text-[#181512]">
                Manager / Owner Credit Sale Approvals
              </h2>
              <p className="text-xs text-[#575049]">
                Approving a credit sale lets the Storekeeper release boards before full payment is collected.
              </p>
              <div className="space-y-2">
                {unpaidReceipts
                  .filter((r) => !r.is_credit_sale && r.customer_id)
                  .map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-col justify-between gap-2 rounded-lg border border-[#E5DFD7] bg-[#FAF8F5] p-3 sm:flex-row sm:items-center"
                    >
                      <div>
                        <span className="font-mono-tabular text-xs font-bold text-[#7C3F1D]">
                          {r.receipt_number}
                        </span>{" "}
                        <span className="text-sm font-semibold text-[#181512]">
                          • {r.customer_name}
                        </span>
                        <div className="text-xs text-[#575049]">
                          Balance: {formatNairaFromKobo(r.balance_kobo)}
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={actionBusy === r.id}
                        onClick={() => void handleApproveCredit(r.id)}
                      >
                        Approve Credit Sale
                      </Button>
                    </div>
                  ))}
              </div>
            </Card>
          ) : null}

          {/* Recent Confirmed / Rejected */}
          {historyPayments.length > 0 ? (
            <div className="space-y-2.5">
              <h2 className="text-base font-semibold text-[#181512]">Recent Payment Decisions</h2>
              {historyPayments.slice(0, 10).map((p) => (
                <Card
                  key={p.payment_id}
                  className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular text-xs font-bold text-[#7C3F1D]">
                        {p.receipt_number}
                      </span>
                      <StatusBadge
                        label={p.status === "confirmed" ? "Confirmed" : "Rejected"}
                        tone={p.status === "confirmed" ? "success" : "danger"}
                      />
                    </div>
                    <div className="text-sm font-medium text-[#181512]">{p.customer_name}</div>
                    {p.rejection_reason ? (
                      <div className="text-xs text-[#991B1B]">Reason: {p.rejection_reason}</div>
                    ) : null}
                  </div>
                  <div className="font-mono-tabular text-base font-bold text-[#181512]">
                    {formatNairaFromKobo(p.amount_kobo)}
                  </div>
                </Card>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
