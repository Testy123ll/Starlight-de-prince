import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Printer, Search, Share2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo } from "@/lib/format";
import { shareOrDownloadReceiptPdf } from "@/lib/receiptPdf";
import type { ReceiptDetail, ReceiptSummary } from "@/types/database";
import {
  getReceiptStatusBadge,
  ReceiptDocument,
  type PrintPaperSize,
} from "@/components/receipts/ReceiptDocument";
import { ReceiptPaymentPanel } from "@/components/receipts/ReceiptPaymentPanel";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function ReceiptsPage() {
  const [receipts, setReceipts] = useState<ReceiptSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [selectedDetail, setSelectedDetail] = useState<ReceiptDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [paperSize, setPaperSize] = useState<PrintPaperSize>("a4");
  const [shareMsg, setShareMsg] = useState<string | null>(null);

  const loadReceipts = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: rpcErr } = await supabase.rpc("list_receipts", {
      p_search: search,
      p_status: statusFilter,
      p_branch_id: null,
    });
    if (rpcErr) {
      setError(rpcErr.message);
    } else {
      setReceipts((data as ReceiptSummary[]) ?? []);
    }
    setLoading(false);
  }, [search, statusFilter]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadReceipts();
    }, 180);
    return () => clearTimeout(t);
  }, [loadReceipts]);

  const handleOpenReceipt = async (id: string) => {
    setLoadingDetail(true);
    setShareMsg(null);
    const { data, error: detErr } = await supabase.rpc("get_receipt_detail", {
      p_receipt_id: id,
    });
    setLoadingDetail(false);
    if (detErr || !data) {
      setError(detErr?.message ?? "Failed to open receipt");
      return;
    }
    setSelectedDetail(data as ReceiptDetail);
  };

  const handleShare = async () => {
    if (!selectedDetail) return;
    const mode = await shareOrDownloadReceiptPdf(selectedDetail);
    setShareMsg(
      mode === "shared"
        ? "Receipt PDF shared."
        : `Downloaded ${selectedDetail.receipt_number}.pdf`
    );
  };

  if (loadingDetail) {
    return <LoadingState message="Opening receipt..." />;
  }

  if (selectedDetail) {
    return (
      <div className="space-y-5">
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" size="sm" onClick={() => setSelectedDetail(null)}>
            <ArrowLeft className="h-4 w-4" />
            Back to Receipts
          </Button>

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

        <ReceiptDocument receipt={selectedDetail} paperSize={paperSize} />

        <ReceiptPaymentPanel
          receipt={selectedDetail}
          onReceiptUpdated={(updated) => {
            setSelectedDetail(updated);
            setReceipts((prev) =>
              prev.map((r) =>
                r.id === updated.id
                  ? {
                      ...r,
                      status: updated.status,
                      confirmed_paid_kobo: updated.confirmed_paid_kobo,
                    }
                  : r
              )
            );
          }}
        />

        {shareMsg ? (
          <p className="no-print text-center text-sm font-medium text-[#166534]">{shareMsg}</p>
        ) : null}

        <div className="no-print mx-auto grid max-w-[680px] gap-3 sm:grid-cols-2">
          <Button onClick={() => window.print()}>
            <Printer className="h-4 w-4" />
            Reprint ({paperSize.toUpperCase()})
          </Button>
          <Button variant="secondary" onClick={() => void handleShare()}>
            <Share2 className="h-4 w-4" />
            Share PDF
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Receipts</h1>
          <p className="text-sm text-[#575049]">
            Open any receipt to confirm payments (full, part, or split Cash/Transfer/POS) and print in A4, 80mm, or 58mm.
          </p>
        </div>
        <StatusBadge label={`${receipts.length} Shown`} tone="accent" />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="relative sm:col-span-2">
          <Search className="pointer-events-none absolute left-3.5 top-4 h-4 w-4 text-[#857D74]" />
          <Input
            className="pl-10"
            placeholder="Search SDP-2026-00001, customer name, or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="awaiting_confirmation">Awaiting confirmation</option>
          <option value="part_paid">Part Paid</option>
          <option value="paid">Paid &amp; Confirmed</option>
          <option value="credit_approved">Credit Approved</option>
          <option value="released">Released</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {loading ? (
        <LoadingState message="Loading receipts..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadReceipts()} />
      ) : receipts.length === 0 ? (
        <EmptyState
          title="No receipts match your search"
          description="Create a new sale or clear your search filter."
          actionLabel={search || statusFilter ? "Clear Filters" : undefined}
          onAction={() => {
            setSearch("");
            setStatusFilter("");
          }}
        />
      ) : (
        <div className="space-y-3">
          {receipts.map((r) => {
            const badge = getReceiptStatusBadge(r.status);
            return (
              <Card
                key={r.id}
                className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                      {r.receipt_number}
                    </span>
                    <StatusBadge label={badge.label} tone={badge.tone} />
                  </div>
                  <div className="text-base font-semibold text-[#181512]">{r.customer_name}</div>
                  <div className="text-xs text-[#575049]">
                    {formatLagosDateTime(r.created_at)} • {r.branch_name} • By {r.created_by_name}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 sm:justify-end">
                  <div className="text-left sm:text-right">
                    <div className="font-mono-tabular text-lg font-bold text-[#181512]">
                      {formatNairaFromKobo(r.total_kobo)}
                    </div>
                    <div className="font-mono-tabular text-xs text-[#575049]">
                      Confirmed: {formatNairaFromKobo(r.confirmed_paid_kobo)}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleOpenReceipt(r.id)}
                  >
                    <Printer className="h-4 w-4" />
                    {r.status !== "cancelled" && r.confirmed_paid_kobo < r.total_kobo
                      ? "Open / Confirm"
                      : "Reprint"}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
