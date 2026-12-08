import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MessageSquareReply, ShoppingBag, XCircle } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo } from "@/lib/format";
import type { QuoteRequestRow, WebsiteOrderAdminRow } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

const ORDER_TONE: Record<string, BadgeTone> = {
  pending_payment: "warning",
  paid: "success",
  cancelled: "danger",
  expired: "neutral",
};

const QUOTE_TONE: Record<string, BadgeTone> = {
  new: "warning",
  contacted: "info",
  converted: "success",
  closed: "neutral",
};

export function AdminWebsitePanel({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const { staff } = useAuth();
  const isOwner = staff?.role === "owner";

  const [orders, setOrders] = useState<WebsiteOrderAdminRow[]>([]);
  const [quotes, setQuotes] = useState<QuoteRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [statusDrafts, setStatusDrafts] = useState<Record<string, string>>({});

  const loadWebsiteAdmin = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [ordRes, qtRes] = await Promise.all([
      supabase.rpc("list_website_orders", { p_branch_id: null, p_status: "" }),
      supabase.from("quote_requests").select("*").order("created_at", { ascending: false }).limit(100),
    ]);

    if (ordRes.error || qtRes.error) {
      setError(ordRes.error?.message ?? qtRes.error?.message ?? "Failed to load website admin data");
      setLoading(false);
      return;
    }

    setOrders((ordRes.data as WebsiteOrderAdminRow[]) ?? []);
    const qList = (qtRes.data as QuoteRequestRow[]) ?? [];
    setQuotes(qList);
    setReplyDrafts(Object.fromEntries(qList.map((q) => [q.id, q.admin_reply ?? ""])));
    setStatusDrafts(Object.fromEntries(qList.map((q) => [q.id, q.status])));
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadWebsiteAdmin();
  }, [loadWebsiteAdmin]);

  const handleOrderReview = async (orderId: string, action: "accept" | "reject") => {
    setFeedback(null);
    const { data, error: rpcErr } = await supabase.rpc("review_website_order", {
      p_order_id: orderId,
      p_action: action,
      p_notes: "",
    });
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    const res = data as { order_reference: string; receipt_number?: string };
    setFeedback(
      action === "accept"
        ? `Accepted order ${res.order_reference} (Receipt ${res.receipt_number ?? ""} created).`
        : `Rejected order ${res.order_reference}.`
    );
    await loadWebsiteAdmin();
  };

  const handleQuoteReply = async (e: React.FormEvent, quoteId: string) => {
    e.preventDefault();
    setFeedback(null);
    const { error: rpcErr } = await supabase.rpc("reply_quote_request", {
      p_quote_id: quoteId,
      p_status: statusDrafts[quoteId] ?? "contacted",
      p_reply: replyDrafts[quoteId] ?? "",
    });
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    setFeedback("Quote request updated.");
    await loadWebsiteAdmin();
  };

  if (loading) return <LoadingState message="Loading website orders & quote requests..." />;
  if (error) return <ErrorState message={error} onRetry={() => void loadWebsiteAdmin()} />;

  return (
    <div className="space-y-6">
      {isOwner && onOpenSettings ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 bg-[#FAF8F5]">
          <div>
            <div className="font-semibold text-[#181512]">Home Page Copy &amp; Contact Details</div>
            <p className="text-xs text-[#575049]">
              Edit public hero text, phone, email, and WhatsApp number in Owner Settings.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            Edit Website Text &amp; Contact
          </Button>
        </Card>
      ) : null}

      {feedback ? (
        <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-sm font-medium text-[#166534]">
          {feedback}
        </div>
      ) : null}

      {/* Website Orders */}
      <div className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-[#181512]">
          <ShoppingBag className="h-5 w-5 text-[#7C3F1D]" />
          Website Orders ({orders.length})
        </h2>
        {orders.length === 0 ? (
          <EmptyState title="No website orders yet" description="Orders placed on the public storefront will appear here." />
        ) : (
          orders.map((ord) => (
            <Card key={ord.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#181512]">{ord.order_reference}</span>
                    <StatusBadge label={ord.status} tone={ORDER_TONE[ord.status] ?? "neutral"} />
                    {ord.receipt_number ? (
                      <StatusBadge label={`Receipt: ${ord.receipt_number}`} tone="info" />
                    ) : null}
                  </div>
                  <div className="text-sm text-[#181512]">
                    {ord.customer_name} &middot; {ord.customer_phone}
                  </div>
                  <div className="text-xs text-[#575049]">
                    {ord.branch_name} &middot; {formatLagosDateTime(ord.created_at)}
                  </div>
                </div>
                <div className="font-mono text-lg font-bold text-[#7C3F1D]">
                  {formatNairaFromKobo(ord.total_kobo)}
                </div>
              </div>

              {ord.status === "pending_payment" ? (
                <div className="flex flex-wrap gap-2 border-t border-[#E5DFD7] pt-3">
                  <Button size="sm" onClick={() => void handleOrderReview(ord.id, "accept")}>
                    <CheckCircle2 className="h-4 w-4" />
                    Accept Order (Issue Receipt)
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => void handleOrderReview(ord.id, "reject")}>
                    <XCircle className="h-4 w-4" />
                    Reject Order
                  </Button>
                </div>
              ) : null}
            </Card>
          ))
        )}
      </div>

      {/* Quote Requests */}
      <div className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-[#181512]">
          <MessageSquareReply className="h-5 w-5 text-[#7C3F1D]" />
          Bulk Quote Requests ({quotes.length})
        </h2>
        {quotes.length === 0 ? (
          <EmptyState title="No quote requests" description="Customer bulk quote inquiries from /contact will appear here." />
        ) : (
          quotes.map((q) => (
            <Card key={q.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#181512]">{q.customer_name}</span>
                    <StatusBadge label={q.status} tone={QUOTE_TONE[q.status] ?? "neutral"} />
                  </div>
                  <div className="text-xs text-[#575049]">
                    {q.customer_phone} {q.customer_email ? `• ${q.customer_email}` : ""} &middot;{" "}
                    {formatLagosDateTime(q.created_at)}
                  </div>
                </div>
              </div>
              <p className="rounded-lg bg-[#FAF8F5] p-3 text-sm text-[#181512]">{q.message}</p>

              <form onSubmit={(e) => handleQuoteReply(e, q.id)} className="grid gap-3 sm:grid-cols-12 sm:items-end">
                <div className="sm:col-span-3">
                  <select
                    value={statusDrafts[q.id] ?? q.status}
                    onChange={(e) => setStatusDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                    className="min-h-12 w-full rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                  >
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="converted">Converted</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
                <div className="sm:col-span-7">
                  <Input
                    placeholder="Record sales reply or follow-up note..."
                    value={replyDrafts[q.id] ?? ""}
                    onChange={(e) => setReplyDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" size="sm" className="w-full">
                    Save Reply
                  </Button>
                </div>
              </form>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
