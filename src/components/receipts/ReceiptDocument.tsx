import type { ReceiptDetail, ReceiptStatus } from "@/types/database";
import { formatLagosDateTime, formatNairaFromKobo } from "@/lib/format";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { cn } from "@/lib/utils";

export type PrintPaperSize = "a4" | "80mm" | "58mm";

export function getReceiptStatusBadge(status: ReceiptStatus): {
  label: string;
  tone: BadgeTone;
} {
  switch (status) {
    case "paid":
      return { label: "Paid & Confirmed", tone: "success" };
    case "released":
      return { label: "Released", tone: "success" };
    case "partially_released":
      return { label: "Partially Released", tone: "warning" };
    case "part_paid":
      return { label: "Part Paid", tone: "warning" };
    case "credit_approved":
      return { label: "Credit Approved", tone: "info" };
    case "cancelled":
      return { label: "Cancelled", tone: "danger" };
    case "awaiting_confirmation":
    default:
      return { label: "Awaiting confirmation", tone: "warning" };
  }
}

export function ReceiptDocument({
  receipt,
  paperSize = "a4",
  isOfflineCopy = false,
}: {
  receipt: ReceiptDetail;
  paperSize?: PrintPaperSize;
  isOfflineCopy?: boolean;
}) {
  const balanceKobo = Math.max(receipt.total_kobo - receipt.confirmed_paid_kobo, 0);
  const badge = isOfflineCopy
    ? { label: "Not yet synced", tone: "neutral" as BadgeTone }
    : getReceiptStatusBadge(receipt.status);
  const isThermal = paperSize === "80mm" || paperSize === "58mm";

  return (
    <div
      className={cn(
        "print-only-area mx-auto rounded-xl border border-[#CFC6BA] bg-white text-[#181512] shadow-sm",
        paperSize === "a4" && "print-paper-a4 w-full max-w-[680px] p-6 sm:p-8",
        paperSize === "80mm" && "print-paper-80mm w-full max-w-[320px] p-4 text-xs",
        paperSize === "58mm" && "print-paper-58mm w-full max-w-[240px] p-3 text-[11px]"
      )}
    >
      <div className={cn("border-b border-[#181512] pb-3", isThermal ? "text-center" : "flex items-start gap-3")}>
        <img
          src="/logo.jpg"
          alt="Starlight De Prince Nigeria Ltd."
          className={cn(
            "rounded-full border border-[#E5DFD7] object-cover",
            isThermal ? "mx-auto mb-1.5 h-11 w-11" : "h-14 w-14 shrink-0"
          )}
        />
        <div>
          <div className={cn("font-bold tracking-wide text-[#181512]", isThermal ? "text-sm" : "text-xl")}>
            STARLIGHT DE PRINCE NIGERIA LTD.
          </div>
          <div className="mt-0.5 text-xs text-[#575049]">
            Distributor of Local &amp; Imported Plywoods, Door &amp; Building Materials
          </div>
          <div className="text-xs text-[#575049]">
            {receipt.branch_name}
            {receipt.branch_phone ? ` • ${receipt.branch_phone}` : ""}
          </div>
          {receipt.branch_address ? (
            <div className="text-[11px] text-[#575049]">{receipt.branch_address}</div>
          ) : null}
        </div>
      </div>

      <div className="mt-3 space-y-1 border-b border-dashed border-[#CFC6BA] pb-3 font-mono-tabular text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold">
            {isOfflineCopy ? `TEMP REF: ${receipt.receipt_number}` : `RECEIPT: ${receipt.receipt_number}`}
          </span>
          <StatusBadge label={badge.label} tone={badge.tone} />
        </div>
        <div>Date: {formatLagosDateTime(receipt.created_at)}</div>
        <div>
          Customer: {receipt.customer_name}
          {receipt.customer_phone ? ` (${receipt.customer_phone})` : ""}
        </div>
        <div>Staff: {receipt.created_by_name}</div>
      </div>

      <div
        className={cn(
          "relative mt-3 overflow-hidden border-b border-dashed border-[#CFC6BA] pb-3 font-mono-tabular",
          isThermal ? "min-h-[110px]" : "min-h-[180px]"
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center select-none"
        >
          <img
            src="/logo.jpg"
            alt=""
            className={cn(
              "rounded-full object-cover opacity-[0.09]",
              isThermal ? "h-28 w-28" : "h-48 w-48"
            )}
          />
        </div>
        <div className="relative z-10 space-y-2">
          {receipt.items.map((item) => (
            <div key={item.id} className="flex items-start justify-between gap-2 text-xs">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[#181512]">
                  {item.product_name}
                  {item.selected_color ? ` (${item.selected_color})` : ""}
                </div>
                <div className="text-[11px] text-[#575049]">
                  {item.quantity} × {formatNairaFromKobo(item.unit_selling_price_kobo)} ({item.dimensions})
                </div>
              </div>
              <div className="shrink-0 font-semibold">
                {formatNairaFromKobo(item.line_total_kobo)}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 space-y-1.5 font-mono-tabular text-xs">
        <div className="flex justify-between font-bold text-sm">
          <span>TOTAL</span>
          <span>{formatNairaFromKobo(receipt.total_kobo)}</span>
        </div>
        <div className="flex justify-between text-[#166534]">
          <span>CONFIRMED PAID</span>
          <span>{formatNairaFromKobo(receipt.confirmed_paid_kobo)}</span>
        </div>
        {receipt.pending_payment_kobo > 0 ? (
          <div className="flex justify-between font-semibold text-[#92400E]">
            <span>AWAITING CONFIRMATION</span>
            <span>{formatNairaFromKobo(receipt.pending_payment_kobo)}</span>
          </div>
        ) : null}
        <div className="flex justify-between border-t border-[#E5DFD7] pt-1.5 font-bold text-[#991B1B]">
          <span>BALANCE DUE</span>
          <span>{formatNairaFromKobo(balanceKobo)}</span>
        </div>
      </div>

      {receipt.payments.some((p) => p.status === "confirmed" || p.status === "pending") ? (
        <div className="mt-2.5 border-t border-dashed border-[#CFC6BA] pt-2 font-mono-tabular text-[11px] text-[#575049]">
          <div className="mb-1 font-semibold uppercase text-[#181512]">Payments</div>
          <div className="space-y-0.5">
            {receipt.payments
              .filter((p) => p.status === "confirmed" || p.status === "pending")
              .map((p) => (
                <div key={p.id} className="flex justify-between gap-2">
                  <span>
                    {p.method === "transfer" ? "TRANSFER" : p.method.toUpperCase()}
                    {p.status === "pending" ? " (Pending)" : ""}
                    {p.reference ? ` • ${p.reference}` : ""}
                  </span>
                  <span className="font-semibold text-[#181512]">
                    {formatNairaFromKobo(p.amount_kobo)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      ) : null}

      {isOfflineCopy ? (
        <div className="mt-3 rounded bg-[#F1F5F9] p-2 font-mono-tabular text-[11px] font-semibold text-[#475569]">
          NOT YET SYNCED: Recorded offline. Official receipt number will be assigned when synced online.
        </div>
      ) : receipt.pending_payment_kobo > 0 ? (
        <div className="mt-3 rounded bg-[#FEF3C7] p-2 font-mono-tabular text-[11px] font-medium text-[#92400E]">
          Awaiting accountant confirmation. Unconfirmed payments do not count as paid or authorize goods release.
        </div>
      ) : null}

      <div className="mt-3 border-t border-[#E5DFD7] pt-2 text-center font-mono-tabular text-[10px] text-[#575049]">
        <div className="mb-1 text-[11px] font-bold uppercase text-[#181512]">
          Goods sold cannot be returned.
        </div>
        {isOfflineCopy
          ? "Offline temporary receipt • Starlight De Prince"
          : "System-generated receipt • Starlight De Prince"}
      </div>
    </div>
  );
}
