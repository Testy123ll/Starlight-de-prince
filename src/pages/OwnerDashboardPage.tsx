import { useCallback, useEffect, useState } from "react";
import { Download, Save } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { formatNairaFromKobo, nairaToKobo } from "@/lib/format";
import { buildSalesReportCsv, downloadCsvFile, type ReportExportRow } from "@/lib/reportCsv";
import type { Branch, Product } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

interface DashboardMetrics {
  start_date: string;
  end_date: string;
  sales_kobo: number;
  sales_count: number;
  money_confirmed_kobo: number;
  awaiting_confirmation_kobo: number;
  awaiting_confirmation_count: number;
  goods_awaiting_collection_count: number;
  goods_awaiting_collection_units: number;
  total_debts_kobo: number;
  refunds_kobo: number;
  refunds_count: number;
  estimated_gross_profit_kobo: number;
  low_stock_items: Array<{
    branch_id: string;
    branch_name: string;
    product_id: string;
    sku: string;
    name: string;
    available_stock: number;
    low_stock_level: number;
  }>;
  best_selling_products: Array<{
    product_id: string;
    sku: string;
    name: string;
    units_sold: number;
    revenue_kobo: number;
    profit_kobo: number;
  }>;
  report_rows: ReportExportRow[];
}

function getLagosTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function OwnerDashboardPage() {
  const { staff } = useAuth();
  const isOwner = staff?.role === "owner";
  const todayIso = getLagosTodayIso();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [savingPriceId, setSavingPriceId] = useState<string | null>(null);
  const [priceMsg, setPriceMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [brRes, mRes, prodRes] = await Promise.all([
      supabase.from("branches").select("*").eq("is_active", true).order("name"),
      supabase.rpc("get_owner_dashboard_metrics", {
        p_branch_id: branchId || null,
        p_start_date: startDate || todayIso,
        p_end_date: endDate || todayIso,
      }),
      isOwner
        ? supabase.from("products").select("*").eq("is_active", true).order("board_type").order("name")
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (brRes.error || mRes.error) {
      setError(brRes.error?.message ?? mRes.error?.message ?? "Failed to load dashboard");
      setLoading(false);
      return;
    }

    setBranches((brRes.data as Branch[]) ?? []);
    setMetrics(mRes.data as DashboardMetrics);
    if (!prodRes.error && Array.isArray(prodRes.data)) {
      const pList = prodRes.data as Product[];
      setProducts(pList);
      setPriceDrafts(
        Object.fromEntries(
          pList.map((p) => [
            p.id,
            p.selling_price_kobo !== null ? String(p.selling_price_kobo / 100) : "",
          ])
        )
      );
    }
    setLoading(false);
  }, [branchId, endDate, isOwner, startDate, todayIso]);

  const handleSaveDashboardPrice = async (p: Product) => {
    setPriceMsg(null);
    const raw = (priceDrafts[p.id] ?? "").trim();
    const kobo = raw === "" ? null : nairaToKobo(Number(raw));
    setSavingPriceId(p.id);
    const { error: rpcErr } = await supabase.rpc("upsert_product_catalog_v2", {
      p_product_id: p.id,
      p_sku: p.sku,
      p_name: p.name,
      p_board_type: p.board_type,
      p_variant: p.variant ?? "",
      p_thickness: p.thickness ?? "",
      p_size: p.size ?? "",
      p_origin: p.origin,
      p_selling_price_kobo: kobo,
      p_cost_price_kobo: null,
      p_low_stock_level: p.low_stock_level ?? 0,
      p_image_url: "",
      p_show_on_website: Boolean(p.show_on_website && kobo !== null && kobo > 0),
      p_details_confirmed: p.details_confirmed ?? true,
      p_opening_stock: 0,
      p_branch_id: null,
    });
    setSavingPriceId(null);
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    setPriceMsg(`Updated price for ${p.name}.`);
    await loadDashboard();
  };

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleExportCsv = () => {
    if (!metrics) return;
    const csv = buildSalesReportCsv(metrics.report_rows ?? []);
    downloadCsvFile(`starlight-de-prince-report-${startDate}-to-${endDate}.csv`, csv);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Owner Dashboard &amp; Reports</h1>
          <p className="text-sm text-[#575049]">
            Live sales, confirmed cash, pending confirmations, uncollected goods, stock alerts, debts, and profits.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={handleExportCsv}
          disabled={!metrics || metrics.report_rows.length === 0}
        >
          <Download className="h-4 w-4" />
          Export CSV ({metrics?.report_rows.length ?? 0})
        </Button>
      </div>

      {/* Filters */}
      <Card className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="dash-branch" className="text-xs font-medium text-[#181512]">
            Branch Filter
          </label>
          <select
            id="dash-branch"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
          >
            <option value="">All Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <Input
          label="From Date (WAT)"
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />
        <Input
          label="To Date (WAT)"
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
        />
      </Card>

      {loading ? (
        <LoadingState message="Computing dashboard metrics..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadDashboard()} />
      ) : !metrics ? (
        <EmptyState title="No metrics available" description="Adjust filters to load report data." />
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">Sales ({metrics.sales_count} receipts)</div>
              <div className="font-mono-tabular text-2xl font-bold text-[#181512]">
                {formatNairaFromKobo(metrics.sales_kobo)}
              </div>
            </Card>
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">Money Confirmed</div>
              <div className="font-mono-tabular text-2xl font-bold text-[#166534]">
                {formatNairaFromKobo(metrics.money_confirmed_kobo)}
              </div>
            </Card>
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">
                Awaiting Confirmation ({metrics.awaiting_confirmation_count})
              </div>
              <div className="font-mono-tabular text-2xl font-bold text-[#92400E]">
                {formatNairaFromKobo(metrics.awaiting_confirmation_kobo)}
              </div>
            </Card>
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">Total Customer Debts</div>
              <div className="font-mono-tabular text-2xl font-bold text-[#991B1B]">
                {formatNairaFromKobo(metrics.total_debts_kobo)}
              </div>
            </Card>
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">Goods Awaiting Collection</div>
              <div className="font-mono-tabular text-xl font-bold text-[#7C3F1D]">
                {metrics.goods_awaiting_collection_count} receipts ({metrics.goods_awaiting_collection_units} units)
              </div>
            </Card>
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">Low Stock Alerts</div>
              <div className="font-mono-tabular text-xl font-bold text-[#92400E]">
                {metrics.low_stock_items.length} SKUs
              </div>
            </Card>
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">
                Refunds ({metrics.refunds_count})
              </div>
              <div className="font-mono-tabular text-xl font-bold text-[#575049]">
                {formatNairaFromKobo(metrics.refunds_kobo)}
              </div>
            </Card>
            <Card className="space-y-1">
              <div className="text-xs font-medium text-[#575049]">Est. Gross Profit</div>
              <div className="font-mono-tabular text-xl font-bold text-[#166534]">
                {formatNairaFromKobo(metrics.estimated_gross_profit_kobo)}
              </div>
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Best-Selling Products */}
            <Card className="space-y-3">
              <h2 className="text-base font-semibold text-[#181512]">Best-Selling Products</h2>
              {metrics.best_selling_products.length === 0 ? (
                <p className="text-sm text-[#575049]">No sales recorded in this date range.</p>
              ) : (
                <div className="space-y-2">
                  {metrics.best_selling_products.map((p) => (
                    <div
                      key={p.product_id}
                      className="flex items-center justify-between gap-3 rounded-lg bg-[#FAF8F5] p-3 text-sm"
                    >
                      <div>
                        <div className="font-semibold text-[#181512]">{p.name}</div>
                        <div className="font-mono-tabular text-xs text-[#575049]">
                          {p.sku} • {p.units_sold} sheets sold
                        </div>
                      </div>
                      <div className="text-right font-mono-tabular">
                        <div className="font-bold text-[#181512]">
                          {formatNairaFromKobo(p.revenue_kobo)}
                        </div>
                        <div className="text-xs text-[#166534]">
                          Profit {formatNairaFromKobo(p.profit_kobo)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Low Stock Alerts */}
            <Card className="space-y-3">
              <h2 className="text-base font-semibold text-[#181512]">Low Stock Alerts</h2>
              {metrics.low_stock_items.length === 0 ? (
                <p className="text-sm text-[#166534]">All products are above low-stock levels.</p>
              ) : (
                <div className="space-y-2">
                  {metrics.low_stock_items.map((item) => (
                    <div
                      key={`${item.branch_id}-${item.product_id}`}
                      className="flex items-center justify-between gap-3 rounded-lg bg-[#FEF3C7]/60 p-3 text-sm"
                    >
                      <div>
                        <div className="font-semibold text-[#181512]">{item.name}</div>
                        <div className="text-xs text-[#575049]">
                          {item.branch_name} • Min alert: {item.low_stock_level}
                        </div>
                      </div>
                      <StatusBadge label={`${item.available_stock} left`} tone="warning" />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {isOwner && products.length > 0 ? (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#181512]">
                    Quick Price Editor (Owner Only)
                  </h2>
                  <p className="text-xs text-[#575049]">
                    Update selling prices directly from the Owner Dashboard.
                  </p>
                </div>
                {priceMsg ? (
                  <StatusBadge label={priceMsg} tone="success" />
                ) : null}
              </div>

              <div className="divide-y divide-[#E5DFD7]">
                {products.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="font-semibold text-[#181512]">{p.name}</div>
                      <div className="text-xs text-[#575049]">
                        {p.board_type}
                        {p.variant ? ` • ${p.variant}` : ""}
                        {p.thickness ? ` • ${p.thickness}` : ""}
                        {p.colors && p.colors.length > 0 ? ` • Colors: ${p.colors.join(", ")}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        placeholder="Price (₦)"
                        value={priceDrafts[p.id] ?? ""}
                        onChange={(e) =>
                          setPriceDrafts((d) => ({ ...d, [p.id]: e.target.value }))
                        }
                        className="h-10 w-36 rounded-lg border border-[#E5DFD7] bg-white px-3 font-mono-tabular text-sm"
                      />
                      <Button
                        size="sm"
                        disabled={savingPriceId === p.id}
                        onClick={() => void handleSaveDashboardPrice(p)}
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingPriceId === p.id ? "Saving..." : "Save"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
