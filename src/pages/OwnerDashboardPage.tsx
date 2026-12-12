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

interface SalesBreakdownReport {
  start_date: string;
  end_date: string;
  daily_summary: Array<{
    sale_date: string;
    receipts_count: number;
    boards_sold: number;
    revenue_kobo: number;
    cost_kobo: number;
    profit_kobo: number;
  }>;
  staff_sales: Array<{
    staff_id: string;
    staff_name: string;
    staff_role: string;
    receipts_count: number;
    boards_sold: number;
    revenue_kobo: number;
    profit_kobo: number;
  }>;
  board_type_summary: Array<{
    board_type: string;
    boards_sold: number;
    revenue_kobo: number;
    cost_kobo: number;
    profit_kobo: number;
  }>;
  staff_daily_goods: Array<{
    sale_date: string;
    staff_name: string;
    board_type: string;
    product_name: string;
    boards_sold: number;
    revenue_kobo: number;
    profit_kobo: number;
  }>;
}

function getLagosTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function getLagosMonthStartIso(todayIso: string): string {
  return `${todayIso.slice(0, 7)}-01`;
}

function getIsoDaysAgo(todayIso: string, days: number): string {
  const dt = new Date(`${todayIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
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
  const [breakdown, setBreakdown] = useState<SalesBreakdownReport | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [stockByProduct, setStockByProduct] = useState<Record<string, number>>({});
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [addStockDrafts, setAddStockDrafts] = useState<Record<string, string>>({});
  const [publishDrafts, setPublishDrafts] = useState<Record<string, boolean>>({});
  const [savingPriceId, setSavingPriceId] = useState<string | null>(null);
  const [priceMsg, setPriceMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [brRes, mRes, prodRes, bdRes, stockRes] = await Promise.all([
      supabase.from("branches").select("*").eq("is_active", true).order("name"),
      supabase.rpc("get_owner_dashboard_metrics", {
        p_branch_id: branchId || null,
        p_start_date: startDate || todayIso,
        p_end_date: endDate || todayIso,
      }),
      isOwner
        ? supabase.from("products").select("*").eq("is_active", true).order("board_type").order("name")
        : Promise.resolve({ data: [], error: null }),
      supabase.rpc("get_sales_breakdown_report", {
        p_branch_id: branchId || null,
        p_start_date: startDate || todayIso,
        p_end_date: endDate || todayIso,
      }),
      isOwner
        ? supabase.rpc("get_branch_stock", { p_branch_id: branchId || null })
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (brRes.error || mRes.error) {
      setError(brRes.error?.message ?? mRes.error?.message ?? "Failed to load dashboard");
      setLoading(false);
      return;
    }

    setBranches((brRes.data as Branch[]) ?? []);
    setMetrics(mRes.data as DashboardMetrics);
    if (!bdRes.error && bdRes.data) {
      setBreakdown(bdRes.data as SalesBreakdownReport);
    } else {
      setBreakdown(null);
    }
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
      setPublishDrafts(
        Object.fromEntries(pList.map((p) => [p.id, Boolean(p.show_on_website)]))
      );
      setAddStockDrafts({});
    }
    if (!stockRes.error && Array.isArray(stockRes.data)) {
      const totals: Record<string, number> = {};
      for (const row of stockRes.data as Array<{ product_id: string; available_stock: number }>) {
        totals[row.product_id] = (totals[row.product_id] ?? 0) + Number(row.available_stock || 0);
      }
      setStockByProduct(totals);
    }
    setLoading(false);
  }, [branchId, endDate, isOwner, startDate, todayIso]);

  const handleSaveDashboardPrice = async (p: Product) => {
    setPriceMsg(null);
    setError(null);
    const raw = (priceDrafts[p.id] ?? "").trim();
    const kobo = raw === "" ? null : nairaToKobo(Number(raw));
    const addQtyRaw = (addStockDrafts[p.id] ?? "").trim();
    const addQty = addQtyRaw === "" ? 0 : Math.round(Number(addQtyRaw));
    const wantPublished = Boolean(publishDrafts[p.id]);
    const targetBranch = branchId || branches[0]?.id || null;

    if (wantPublished && (kobo === null || kobo <= 0)) {
      setError(`Enter a selling price for "${p.name}" before marking it available.`);
      return;
    }
    if (addQty < 0 || !Number.isFinite(addQty)) {
      setError("Add Stock quantity must be a positive whole number.");
      return;
    }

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
      p_show_on_website: Boolean(wantPublished && kobo !== null && kobo > 0),
      p_details_confirmed: true,
      p_opening_stock: 0,
      p_branch_id: null,
    });
    if (rpcErr) {
      setSavingPriceId(null);
      setError(rpcErr.message);
      return;
    }

    if (addQty > 0 && targetBranch) {
      const { error: stErr } = await supabase.rpc("receive_stock_with_cost", {
        p_branch_id: targetBranch,
        p_product_id: p.id,
        p_supplier_id: null,
        p_quantity: addQty,
        p_unit_cost_kobo: 0,
        p_reference: "OWNER-QUICK-STOCK",
        p_notes: "Stock added from Owner Dashboard",
      });
      if (stErr) {
        setSavingPriceId(null);
        setError(`Price updated, but adding stock failed: ${stErr.message}`);
        await loadDashboard();
        return;
      }
    }

    setSavingPriceId(null);
    setPriceMsg(
      addQty > 0
        ? `Saved ${p.name} (+${addQty} stock added).`
        : `Saved ${p.name}.`
    );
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

  const handleExportBreakdownCsv = () => {
    if (!breakdown) return;
    const lines = [
      "Date,Staff,Board Type,Product,Boards Sold,Revenue (NGN),Profit (NGN)",
      ...breakdown.staff_daily_goods.map((r) =>
        [
          r.sale_date,
          `"${r.staff_name.replace(/"/g, '""')}"`,
          `"${r.board_type.replace(/"/g, '""')}"`,
          `"${r.product_name.replace(/"/g, '""')}"`,
          r.boards_sold,
          (r.revenue_kobo / 100).toFixed(2),
          (r.profit_kobo / 100).toFixed(2),
        ].join(",")
      ),
    ];
    downloadCsvFile(
      `starlight-daily-staff-profit-${startDate}-to-${endDate}.csv`,
      lines.join("\n")
    );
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

      {/* Filters & Quick Presets */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#575049]">Quick view:</span>
          <Button
            size="sm"
            variant={startDate === todayIso && endDate === todayIso ? "primary" : "secondary"}
            onClick={() => {
              setStartDate(todayIso);
              setEndDate(todayIso);
            }}
          >
            Today (Daily)
          </Button>
          <Button
            size="sm"
            variant={
              startDate === getLagosMonthStartIso(todayIso) && endDate === todayIso
                ? "primary"
                : "secondary"
            }
            onClick={() => {
              setStartDate(getLagosMonthStartIso(todayIso));
              setEndDate(todayIso);
            }}
          >
            This Month (Monthly)
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setStartDate(getIsoDaysAgo(todayIso, 29));
              setEndDate(todayIso);
            }}
          >
            Last 30 Days
          </Button>
          {breakdown && breakdown.staff_daily_goods.length > 0 ? (
            <Button size="sm" variant="secondary" onClick={handleExportBreakdownCsv}>
              <Download className="h-3.5 w-3.5" />
              Export Daily &amp; Staff CSV
            </Button>
          ) : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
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
        </div>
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

          {/* Daily & Monthly Profit, Staff Sales & Board Types */}
          {breakdown ? (
            <div className="space-y-5">
              <div className="grid gap-5 lg:grid-cols-2">
                {/* Goods Sold by Each Staff Member */}
                <Card className="space-y-3">
                  <h2 className="text-base font-semibold text-[#181512]">
                    Goods Sold by Each Person (Staff)
                  </h2>
                  {breakdown.staff_sales.length === 0 ? (
                    <p className="text-sm text-[#575049]">No sales recorded in this period.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E5DFD7] text-left text-[#575049]">
                            <th className="py-1.5 pr-2">Staff</th>
                            <th className="py-1.5 pr-2">Receipts</th>
                            <th className="py-1.5 pr-2">Boards</th>
                            <th className="py-1.5 pr-2 text-right">Sales</th>
                            <th className="py-1.5 text-right">Profit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {breakdown.staff_sales.map((s) => (
                            <tr key={s.staff_id} className="border-b border-[#F3EFEA]">
                              <td className="py-2 pr-2 font-semibold text-[#181512]">
                                {s.staff_name}
                              </td>
                              <td className="py-2 pr-2 font-mono-tabular">{s.receipts_count}</td>
                              <td className="py-2 pr-2 font-mono-tabular font-semibold">
                                {s.boards_sold}
                              </td>
                              <td className="py-2 pr-2 text-right font-mono-tabular font-semibold">
                                {formatNairaFromKobo(s.revenue_kobo)}
                              </td>
                              <td className="py-2 text-right font-mono-tabular font-semibold text-[#166534]">
                                {formatNairaFromKobo(s.profit_kobo)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                {/* Boards Sold by Type (MDF, HDF, Plywood, etc.) */}
                <Card className="space-y-3">
                  <h2 className="text-base font-semibold text-[#181512]">
                    Boards Sold by Type (MDF, HDF, Plywood…)
                  </h2>
                  {breakdown.board_type_summary.length === 0 ? (
                    <p className="text-sm text-[#575049]">No boards sold in this period.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E5DFD7] text-left text-[#575049]">
                            <th className="py-1.5 pr-2">Board Type</th>
                            <th className="py-1.5 pr-2">Boards Sold</th>
                            <th className="py-1.5 pr-2 text-right">Sales</th>
                            <th className="py-1.5 text-right">Profit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {breakdown.board_type_summary.map((bt) => (
                            <tr key={bt.board_type} className="border-b border-[#F3EFEA]">
                              <td className="py-2 pr-2 font-semibold text-[#181512]">
                                {bt.board_type}
                              </td>
                              <td className="py-2 pr-2 font-mono-tabular font-semibold">
                                {bt.boards_sold}
                              </td>
                              <td className="py-2 pr-2 text-right font-mono-tabular font-semibold">
                                {formatNairaFromKobo(bt.revenue_kobo)}
                              </td>
                              <td className="py-2 text-right font-mono-tabular font-semibold text-[#166534]">
                                {formatNairaFromKobo(bt.profit_kobo)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </div>

              {/* Daily Profit & Boards Sold */}
              <Card className="space-y-3">
                <h2 className="text-base font-semibold text-[#181512]">
                  Daily Profit &amp; Boards Sold
                </h2>
                {breakdown.daily_summary.length === 0 ? (
                  <p className="text-sm text-[#575049]">No daily sales recorded in this range.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E5DFD7] text-left text-[#575049]">
                          <th className="py-1.5 pr-2">Date</th>
                          <th className="py-1.5 pr-2">Receipts</th>
                          <th className="py-1.5 pr-2">Boards Sold</th>
                          <th className="py-1.5 pr-2 text-right">Revenue</th>
                          <th className="py-1.5 pr-2 text-right">Cost</th>
                          <th className="py-1.5 text-right">Profit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {breakdown.daily_summary.map((d) => (
                          <tr key={d.sale_date} className="border-b border-[#F3EFEA]">
                            <td className="py-2 pr-2 font-mono-tabular font-semibold text-[#181512]">
                              {d.sale_date}
                            </td>
                            <td className="py-2 pr-2 font-mono-tabular">{d.receipts_count}</td>
                            <td className="py-2 pr-2 font-mono-tabular font-semibold">
                              {d.boards_sold}
                            </td>
                            <td className="py-2 pr-2 text-right font-mono-tabular">
                              {formatNairaFromKobo(d.revenue_kobo)}
                            </td>
                            <td className="py-2 pr-2 text-right font-mono-tabular text-[#575049]">
                              {formatNairaFromKobo(d.cost_kobo)}
                            </td>
                            <td className="py-2 text-right font-mono-tabular font-bold text-[#166534]">
                              {formatNairaFromKobo(d.profit_kobo)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              {/* Daily Goods Sold Per Person & Product */}
              <Card className="space-y-3">
                <h2 className="text-base font-semibold text-[#181512]">
                  Daily Goods Sold (By Person &amp; Product)
                </h2>
                {breakdown.staff_daily_goods.length === 0 ? (
                  <p className="text-sm text-[#575049]">No goods sold in this range.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E5DFD7] text-left text-[#575049]">
                          <th className="py-1.5 pr-2">Date</th>
                          <th className="py-1.5 pr-2">Staff</th>
                          <th className="py-1.5 pr-2">Board Type</th>
                          <th className="py-1.5 pr-2">Product</th>
                          <th className="py-1.5 pr-2">Boards</th>
                          <th className="py-1.5 pr-2 text-right">Sales</th>
                          <th className="py-1.5 text-right">Profit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {breakdown.staff_daily_goods.map((row, idx) => (
                          <tr key={`${row.sale_date}-${row.staff_name}-${row.product_name}-${idx}`} className="border-b border-[#F3EFEA]">
                            <td className="py-2 pr-2 font-mono-tabular">{row.sale_date}</td>
                            <td className="py-2 pr-2 font-semibold text-[#181512]">
                              {row.staff_name}
                            </td>
                            <td className="py-2 pr-2">{row.board_type}</td>
                            <td className="py-2 pr-2">{row.product_name}</td>
                            <td className="py-2 pr-2 font-mono-tabular font-semibold">
                              {row.boards_sold}
                            </td>
                            <td className="py-2 pr-2 text-right font-mono-tabular">
                              {formatNairaFromKobo(row.revenue_kobo)}
                            </td>
                            <td className="py-2 text-right font-mono-tabular font-semibold text-[#166534]">
                              {formatNairaFromKobo(row.profit_kobo)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          ) : null}

          {isOwner && products.length > 0 ? (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#181512]">
                    Quick Price, Stock &amp; Availability Editor (Owner Only)
                  </h2>
                  <p className="text-xs text-[#575049]">
                    Update selling prices, add stock quantity, and mark products available on the website.
                  </p>
                </div>
                {priceMsg ? (
                  <StatusBadge label={priceMsg} tone="success" />
                ) : null}
              </div>

              <div className="divide-y divide-[#E5DFD7]">
                {products.map((p) => {
                  const stockQty = stockByProduct[p.id] ?? 0;
                  return (
                    <div
                      key={p.id}
                      className="flex flex-col justify-between gap-3 py-3 lg:flex-row lg:items-center"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#181512]">{p.name}</span>
                          <StatusBadge
                            label={stockQty > 0 ? `${stockQty} in stock` : "0 — Out of stock"}
                            tone={stockQty > 0 ? "success" : "warning"}
                          />
                        </div>
                        <div className="text-xs text-[#575049]">
                          {p.board_type}
                          {p.variant ? ` • ${p.variant}` : ""}
                          {p.thickness ? ` • ${p.thickness}` : ""}
                          {p.colors && p.colors.length > 0 ? ` • Colors: ${p.colors.join(", ")}` : ""}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          placeholder="Price (₦)"
                          value={priceDrafts[p.id] ?? ""}
                          onChange={(e) =>
                            setPriceDrafts((d) => ({ ...d, [p.id]: e.target.value }))
                          }
                          className="h-10 w-32 rounded-lg border border-[#E5DFD7] bg-white px-3 font-mono-tabular text-sm"
                        />
                        <input
                          type="number"
                          min={0}
                          placeholder="+Add Stock"
                          value={addStockDrafts[p.id] ?? ""}
                          onChange={(e) =>
                            setAddStockDrafts((d) => ({ ...d, [p.id]: e.target.value }))
                          }
                          className="h-10 w-28 rounded-lg border border-[#E5DFD7] bg-white px-3 font-mono-tabular text-sm"
                        />
                        <label className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#E5DFD7] bg-[#FAF8F5] px-2.5 text-xs font-medium text-[#181512] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(publishDrafts[p.id])}
                            onChange={(e) =>
                              setPublishDrafts((d) => ({ ...d, [p.id]: e.target.checked }))
                            }
                          />
                          Available
                        </label>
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
                  );
                })}
              </div>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
