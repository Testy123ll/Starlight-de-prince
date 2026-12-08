import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime, formatNairaFromKobo } from "@/lib/format";
import type { CustomerDebtRow } from "@/types/database";
import { getReceiptStatusBadge } from "@/components/receipts/ReceiptDocument";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function CustomerDebtsPage() {
  const [debts, setDebts] = useState<CustomerDebtRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDebts = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: rpcErr } = await supabase.rpc("list_customer_debts", { p_branch_id: null });
    if (rpcErr) {
      setError(rpcErr.message);
    } else {
      setDebts((data as CustomerDebtRow[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadDebts();
  }, [loadDebts]);

  const totalDebtKobo = useMemo(
    () => debts.reduce((sum, row) => sum + Number(row.debt_kobo), 0),
    [debts]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Customer Debts</h1>
          <p className="text-sm text-[#575049]">
            Calculated live from receipts, confirmed payments, and paid refunds.
          </p>
        </div>
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-2 text-right">
          <div className="text-[11px] font-medium text-[#991B1B] uppercase">Total Outstanding</div>
          <div className="font-mono-tabular text-xl font-bold text-[#991B1B]">
            {formatNairaFromKobo(totalDebtKobo)}
          </div>
        </div>
      </div>

      {loading ? (
        <LoadingState message="Calculating customer debts..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadDebts()} />
      ) : debts.length === 0 ? (
        <EmptyState
          title="No outstanding customer debts"
          description="All active receipts are confirmed paid in full."
        />
      ) : (
        <div className="space-y-3">
          {debts.map((d) => {
            const badge = getReceiptStatusBadge(d.status);
            return (
              <Card
                key={d.receipt_id}
                className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-sm font-bold text-[#7C3F1D]">
                      {d.receipt_number}
                    </span>
                    <StatusBadge label={badge.label} tone={badge.tone} />
                  </div>
                  <div className="text-base font-semibold text-[#181512]">
                    {d.customer_name} {d.customer_phone ? `• ${d.customer_phone}` : ""}
                  </div>
                  <div className="text-xs text-[#575049]">
                    {formatLagosDateTime(d.created_at)} • {d.branch_name}
                  </div>
                </div>

                <div className="text-left sm:text-right font-mono-tabular">
                  <div className="text-lg font-bold text-[#991B1B]">
                    Debt: {formatNairaFromKobo(d.debt_kobo)}
                  </div>
                  <div className="text-xs text-[#575049]">
                    Total {formatNairaFromKobo(d.total_kobo)} • Paid{" "}
                    {formatNairaFromKobo(d.confirmed_paid_kobo)}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
