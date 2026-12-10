import React, { useMemo, useState } from "react";
import { CheckCircle2, CreditCard, Plus, Trash2, WifiOff, XCircle } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useOffline } from "@/context/OfflineContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo, nairaToKobo } from "@/lib/format";
import type { PaymentMethod, ReceiptDetail } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";

interface PaymentEntryRow {
  id: string;
  amountNaira: string;
  method: PaymentMethod;
  reference: string;
}

interface ReceiptPaymentPanelProps {
  receipt: ReceiptDetail;
  onReceiptUpdated: (updated: ReceiptDetail) => void;
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  transfer: "Bank Transfer",
  pos: "POS",
  paystack: "Paystack",
};

function makeEmptyRow(method: PaymentMethod = "cash", amountNaira = ""): PaymentEntryRow {
  return {
    id: crypto.randomUUID(),
    amountNaira,
    method,
    reference: "",
  };
}

export function ReceiptPaymentPanel({ receipt, onReceiptUpdated }: ReceiptPaymentPanelProps) {
  const { staff } = useAuth();
  const { online } = useOffline();

  const canConfirmPayments =
    staff?.role === "accountant" || staff?.role === "manager" || staff?.role === "owner";

  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [rows, setRows] = useState<PaymentEntryRow[]>([makeEmptyRow("cash")]);
  const [submittingNew, setSubmittingNew] = useState(false);

  const pendingPayments = useMemo(
    () => receipt.payments.filter((p) => p.status === "pending"),
    [receipt.payments]
  );
  const historyPayments = useMemo(
    () => receipt.payments.filter((p) => p.status !== "pending"),
    [receipt.payments]
  );

  const remainingPayableKobo = Math.max(
    receipt.total_kobo - receipt.confirmed_paid_kobo - receipt.pending_payment_kobo,
    0
  );
  const balanceDueKobo = Math.max(receipt.total_kobo - receipt.confirmed_paid_kobo, 0);

  const enteredTotalKobo = useMemo(
    () =>
      rows.reduce((sum, r) => {
        const val = Number(r.amountNaira);
        return sum + (Number.isFinite(val) && val > 0 ? nairaToKobo(val) : 0);
      }, 0),
    [rows]
  );

  const remainingAfterInputKobo = remainingPayableKobo - enteredTotalKobo;
  const overEntered = enteredTotalKobo > remainingPayableKobo;

  const refreshReceipt = async () => {
    const { data, error } = await supabase.rpc("get_receipt_detail", {
      p_receipt_id: receipt.id,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to reload receipt");
    }
    onReceiptUpdated(data as ReceiptDetail);
  };

  if (!canConfirmPayments) {
    return null;
  }

  const handleConfirmPending = async (paymentId: string) => {
    if (!online) {
      setFeedback({ type: "err", text: "Internet connection required to confirm payments." });
      return;
    }
    setFeedback(null);
    setBusyId(paymentId);
    const { error } = await supabase.rpc("confirm_or_reject_payment", {
      p_payment_id: paymentId,
      p_action: "confirm",
      p_rejection_reason: "",
    });
    if (error) {
      setBusyId(null);
      setFeedback({ type: "err", text: error.message });
      return;
    }
    try {
      await refreshReceipt();
      setFeedback({ type: "ok", text: "Payment confirmed on this receipt." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Confirmed, but failed to reload receipt.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmAllPending = async () => {
    if (!online) {
      setFeedback({ type: "err", text: "Internet connection required to confirm payments." });
      return;
    }
    setFeedback(null);
    setBusyId("all");
    for (const p of pendingPayments) {
      const { error } = await supabase.rpc("confirm_or_reject_payment", {
        p_payment_id: p.id,
        p_action: "confirm",
        p_rejection_reason: "",
      });
      if (error) {
        setBusyId(null);
        setFeedback({ type: "err", text: error.message });
        return;
      }
    }
    try {
      await refreshReceipt();
      setFeedback({
        type: "ok",
        text: `Confirmed ${pendingPayments.length} pending payment(s) on this receipt.`,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Confirmed, but failed to reload receipt.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectPending = async (paymentId: string) => {
    if (!online) {
      setFeedback({ type: "err", text: "Internet connection required to reject payments." });
      return;
    }
    if (rejectReason.trim().length < 3) {
      setFeedback({ type: "err", text: "Enter a rejection reason (min 3 characters)." });
      return;
    }
    setFeedback(null);
    setBusyId(paymentId);
    const { error } = await supabase.rpc("confirm_or_reject_payment", {
      p_payment_id: paymentId,
      p_action: "reject",
      p_rejection_reason: rejectReason.trim(),
    });
    if (error) {
      setBusyId(null);
      setFeedback({ type: "err", text: error.message });
      return;
    }
    setRejectingId(null);
    setRejectReason("");
    try {
      await refreshReceipt();
      setFeedback({ type: "ok", text: "Pending payment rejected." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Rejected, but failed to reload receipt.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handlePayAllFill = () => {
    const fullNaira = (remainingPayableKobo / 100).toString();
    setRows([makeEmptyRow(rows[0]?.method ?? "cash", fullNaira)]);
    setFeedback(null);
  };

  const handleAddRow = () => {
    const unallocatedKobo = Math.max(remainingPayableKobo - enteredTotalKobo, 0);
    const suggested = unallocatedKobo > 0 ? String(unallocatedKobo / 100) : "";
    const lastMethod = rows[rows.length - 1]?.method ?? "cash";
    const nextMethod: PaymentMethod = lastMethod === "cash" ? "pos" : "pos";
    setRows((prev) => [...prev, makeEmptyRow(nextMethod, suggested)]);
  };

  const updateRow = (id: string, patch: Partial<PaymentEntryRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const handleRecordAndConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!online) {
      setFeedback({ type: "err", text: "Internet connection required to confirm payments." });
      return;
    }

    const validRows = rows
      .map((r) => ({
        ...r,
        amountKobo: Number.isFinite(Number(r.amountNaira)) ? nairaToKobo(Number(r.amountNaira)) : 0,
      }))
      .filter((r) => r.amountKobo > 0);

    if (validRows.length === 0) {
      setFeedback({ type: "err", text: "Enter a valid payment amount greater than ₦0." });
      return;
    }

    const sumKobo = validRows.reduce((sum, r) => sum + r.amountKobo, 0);
    if (sumKobo > remainingPayableKobo) {
      setFeedback({
        type: "err",
        text: `Total entered (${formatNairaFromKobo(sumKobo)}) exceeds remaining payable balance (${formatNairaFromKobo(remainingPayableKobo)}).`,
      });
      return;
    }

    setSubmittingNew(true);
    try {
      for (const row of validRows) {
        const { data: recData, error: recErr } = await supabase.rpc("record_part_payment", {
          p_receipt_id: receipt.id,
          p_amount_kobo: row.amountKobo,
          p_method: row.method,
          p_reference: row.reference.trim(),
        });
        if (recErr || !recData?.payment_id) {
          throw new Error(recErr?.message ?? "Failed to record payment");
        }

        const { error: confErr } = await supabase.rpc("confirm_or_reject_payment", {
          p_payment_id: recData.payment_id as string,
          p_action: "confirm",
          p_rejection_reason: "",
        });
        if (confErr) {
          throw new Error(confErr.message);
        }
      }

      await refreshReceipt();
      setRows([makeEmptyRow("cash")]);
      setFeedback({
        type: "ok",
        text:
          validRows.length > 1
            ? `${validRows.length} payments (${formatNairaFromKobo(sumKobo)}) recorded and confirmed on this receipt.`
            : `Payment of ${formatNairaFromKobo(sumKobo)} recorded and confirmed on this receipt.`,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to record & confirm payment.",
      });
      try {
        await refreshReceipt();
      } catch {
        // ignore secondary reload error
      }
    } finally {
      setSubmittingNew(false);
    }
  };

  return (
    <Card className="no-print mx-auto max-w-[680px] space-y-4 border-[#CFC6BA]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DFD7] pb-3">
        <div className="flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-[#7C3F1D]" />
          <div>
            <h2 className="text-base font-bold text-[#181512]">Payment Confirmation</h2>
            <p className="text-xs text-[#575049]">
              Confirm full payment (All) or part payment (Reduce), or split across Cash, Transfer &amp; POS.
            </p>
          </div>
        </div>
        <div className="text-right font-mono-tabular">
          <div className="text-xs text-[#575049]">Balance Due</div>
          <div
            className={`text-sm font-bold ${
              balanceDueKobo === 0 ? "text-[#166534]" : "text-[#991B1B]"
            }`}
          >
            {balanceDueKobo === 0 ? "₦0 (Paid in Full)" : formatNairaFromKobo(balanceDueKobo)}
          </div>
        </div>
      </div>

      {!online ? (
        <div className="flex items-center gap-2 rounded-lg bg-[#FEF3C7] p-3 text-xs font-medium text-[#92400E]">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>Internet connection required to confirm or record payments on this receipt.</span>
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`rounded-lg px-3 py-2 text-sm font-medium ${
            feedback.type === "ok"
              ? "bg-[#DCFCE7] text-[#166534]"
              : "bg-[#FEE2E2] text-[#991B1B]"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {/* Pending payments awaiting confirmation */}
      {pendingPayments.length > 0 ? (
        <div className="space-y-2.5 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-[#92400E]">
              Pending Confirmation ({pendingPayments.length})
            </span>
            {pendingPayments.length > 1 ? (
              <Button
                size="sm"
                disabled={!online || busyId !== null}
                onClick={() => void handleConfirmAllPending()}
              >
                <CheckCircle2 className="h-4 w-4" />
                {busyId === "all"
                  ? "Confirming..."
                  : `Confirm All (${formatNairaFromKobo(
                      pendingPayments.reduce((s, p) => s + p.amount_kobo, 0)
                    )})`}
              </Button>
            ) : null}
          </div>

          <div className="space-y-2">
            {pendingPayments.map((p) => (
              <div
                key={p.id}
                className="flex flex-col gap-2 rounded-lg border border-[#E5DFD7] bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-base font-bold text-[#181512]">
                      {formatNairaFromKobo(p.amount_kobo)}
                    </span>
                    <StatusBadge label={METHOD_LABELS[p.method]} tone="accent" />
                    <StatusBadge label="Pending" tone="warning" />
                  </div>
                  <div className="text-xs text-[#575049]">
                    {formatLagosDateTime(p.created_at)}
                    {p.reference ? ` • Ref: ${p.reference}` : ""}
                  </div>
                </div>

                {rejectingId === p.id ? (
                  <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                    <Input
                      placeholder="Rejection reason..."
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      className="min-h-10 text-xs"
                    />
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busyId === p.id}
                      onClick={() => void handleRejectPending(p.id)}
                    >
                      Submit Reject
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setRejectingId(null);
                        setRejectReason("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      disabled={!online || busyId !== null}
                      onClick={() => void handleConfirmPending(p.id)}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {busyId === p.id ? "Confirming..." : "Confirm"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!online || busyId !== null}
                      onClick={() => {
                        setRejectingId(p.id);
                        setRejectReason("");
                      }}
                    >
                      <XCircle className="h-4 w-4" />
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Add & Confirm Payment(s) on this receipt */}
      {receipt.status !== "cancelled" && remainingPayableKobo > 0 ? (
        <form onSubmit={(e) => void handleRecordAndConfirm(e)} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#181512]">
                Record &amp; Confirm Payment
              </h3>
              <p className="text-xs text-[#575049]">
                Remaining unpaid balance:{" "}
                <strong className="font-mono-tabular text-[#181512]">
                  {formatNairaFromKobo(remainingPayableKobo)}
                </strong>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={handlePayAllFill}>
                Pay All ({formatNairaFromKobo(remainingPayableKobo)})
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={handleAddRow}>
                <Plus className="h-4 w-4" />
                Add Another Payment
              </Button>
            </div>
          </div>

          <div className="space-y-2.5">
            {rows.map((row, idx) => (
              <div
                key={row.id}
                className="grid gap-2 rounded-lg border border-[#E5DFD7] bg-[#FAF8F5] p-3 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-4">
                  <Input
                    label={`Payment ${rows.length > 1 ? `#${idx + 1} ` : ""}Amount (₦)`}
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={row.amountNaira}
                    onChange={(e) => updateRow(row.id, { amountNaira: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1.5 sm:col-span-3">
                  <label className="text-xs font-medium text-[#181512]">Method</label>
                  <select
                    aria-label={`Payment ${idx + 1} method`}
                    value={row.method}
                    onChange={(e) =>
                      updateRow(row.id, { method: e.target.value as PaymentMethod })
                    }
                    className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                  >
                    <option value="cash">Cash</option>
                    <option value="pos">POS</option>
                    <option value="transfer">Bank Transfer</option>
                  </select>
                </div>
                <div className={rows.length > 1 ? "sm:col-span-4" : "sm:col-span-5"}>
                  <Input
                    label="Reference (Optional)"
                    placeholder="POS slip / Transfer ref"
                    value={row.reference}
                    onChange={(e) => updateRow(row.id, { reference: e.target.value })}
                  />
                </div>
                {rows.length > 1 ? (
                  <div className="flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      aria-label={`Remove payment ${idx + 1}`}
                      onClick={() => removeRow(row.id)}
                      className="inline-flex min-h-12 w-full items-center justify-center rounded-lg border border-[#E5DFD7] bg-white px-2 text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F3EFEA] px-3 py-2 text-xs">
            <span className="text-[#575049]">
              Entering Now:{" "}
              <strong className="font-mono-tabular text-[#181512]">
                {formatNairaFromKobo(enteredTotalKobo)}
              </strong>
            </span>
            <span
              className={`font-mono-tabular font-semibold ${
                overEntered
                  ? "text-[#991B1B]"
                  : remainingAfterInputKobo === 0
                    ? "text-[#166534]"
                    : "text-[#92400E]"
              }`}
            >
              {overEntered
                ? "Exceeds remaining balance"
                : remainingAfterInputKobo === 0
                  ? "After this: Paid in Full (₦0 left)"
                  : `After this: ${formatNairaFromKobo(remainingAfterInputKobo)} left`}
            </span>
          </div>

          <Button
            type="submit"
            disabled={!online || submittingNew || enteredTotalKobo <= 0 || overEntered}
            className="w-full"
          >
            <CheckCircle2 className="h-4 w-4" />
            {submittingNew
              ? "Confirming Payment..."
              : rows.length > 1
                ? `Confirm ${rows.length} Payments (${formatNairaFromKobo(enteredTotalKobo)})`
                : `Confirm Payment (${formatNairaFromKobo(enteredTotalKobo)})`}
          </Button>
        </form>
      ) : null}

      {/* Payment History on this receipt */}
      {historyPayments.length > 0 ? (
        <div className="space-y-2 border-t border-[#E5DFD7] pt-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-[#575049]">
            Payments Recorded on This Receipt ({historyPayments.length})
          </div>
          <div className="space-y-1.5">
            {historyPayments.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#FAF8F5] px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-tabular font-bold text-[#181512]">
                    {formatNairaFromKobo(p.amount_kobo)}
                  </span>
                  <StatusBadge label={METHOD_LABELS[p.method]} tone="neutral" />
                  <StatusBadge
                    label={p.status === "confirmed" ? "Confirmed" : "Rejected"}
                    tone={p.status === "confirmed" ? "success" : "danger"}
                  />
                  {p.reference ? <span className="text-[#575049]">Ref: {p.reference}</span> : null}
                </div>
                <span className="text-[#857D74]">
                  {formatLagosDateTime(p.confirmed_at ?? p.created_at)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
