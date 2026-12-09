import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Building2, ShieldCheck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { formatNairaFromKobo } from "@/lib/format";
import {
  canViewCostPrices,
  getMenuForRole,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from "@/lib/permissions";
import type { Product } from "@/types/database";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

interface ProductWithCost extends Product {
  cost_price_kobo?: number | null;
}

export function RoleHomePage() {
  const { staff, branch } = useAuth();
  const [products, setProducts] = useState<ProductWithCost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadCatalogPreview() {
      if (!staff) return;
      setLoading(true);
      setError(null);

      const { data: prodRows, error: prodErr } = await supabase
        .from("products")
        .select("*")
        .eq("is_active", true)
        .order("name")
        .limit(6);

      if (!active) return;
      if (prodErr) {
        setError(prodErr.message);
        setLoading(false);
        return;
      }

      const costMap = new Map<string, number>();
      if (canViewCostPrices(staff.role)) {
        const { data: costRows } = await supabase
          .from("product_costs")
          .select("product_id, cost_price_kobo");
        for (const c of costRows ?? []) {
          costMap.set(c.product_id, c.cost_price_kobo);
        }
      }

      if (!active) return;
      setProducts(
        ((prodRows ?? []) as Product[]).map((p) => ({
          ...p,
          cost_price_kobo: costMap.get(p.id) ?? null,
        }))
      );
      setLoading(false);
    }

    void loadCatalogPreview();
    return () => {
      active = false;
    };
  }, [staff]);

  if (!staff) return null;

  const menu = getMenuForRole(staff.role).filter((m) => m.path !== "/overview");
  const showCosts = canViewCostPrices(staff.role);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">
            Welcome, {staff.full_name}
          </h1>
          <p className="mt-1 text-sm text-[#575049]">{ROLE_DESCRIPTIONS[staff.role]}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge label={`Role: ${ROLE_LABELS[staff.role]}`} tone="accent" />
          <StatusBadge
            label={branch ? branch.name : "All Branches"}
            tone="info"
          />
        </div>
      </div>

      {/* Quick Actions for Role */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {menu.map((item) => (
          <Link key={item.id} to={item.path} className="group block">
            <Card className="flex h-full items-center justify-between gap-3 transition-colors group-hover:border-[#7C3F1D]">
              <div>
                <div className="text-base font-semibold text-[#181512]">{item.label}</div>
                <div className="mt-1 text-xs text-[#575049]">
                  {item.stageReady ? "Active in Stage 1" : "Scheduled for next stage"}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge
                  label={item.stageReady ? "Live" : "Next"}
                  tone={item.stageReady ? "success" : "neutral"}
                />
                <ArrowRight className="h-4 w-4 text-[#7C3F1D]" />
              </div>
            </Card>
          </Link>
        ))}
      </div>

      {/* Security & Branch Context Banner */}
      <Card className="flex flex-col gap-3 bg-[#F7EDE6]/50 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3F1D]" />
          <div className="text-sm text-[#181512]">
            <span className="font-semibold">Role &amp; RLS Isolation Active:</span>{" "}
            {showCosts
              ? "As Owner/Manager, cost prices and cross-branch records are unlocked."
              : "Cost prices, audit logs, other staff accounts, and other branches are hidden by PostgreSQL Row Level Security."}
          </div>
        </div>
        {branch ? (
          <div className="flex items-center gap-2 text-xs font-medium text-[#575049]">
            <Building2 className="h-4 w-4 text-[#7C3F1D]" />
            <span>{branch.code}</span>
          </div>
        ) : null}
      </Card>

      {/* Sample Boards Preview (proves cost price isolation per role) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[#181512]">
            Sample Product Catalogue (Stage 1 Seed)
          </h2>
          <span className="text-xs text-[#575049]">
            {showCosts ? "Selling + Cost visible" : "Selling price only"}
          </span>
        </div>

        {loading ? (
          <LoadingState message="Loading sample board catalogue..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : products.length === 0 ? (
          <EmptyState
            title="No sample boards seeded"
            description="Run the seed migration to populate sample plywood, MDF, and HDF products."
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {products.map((p) => (
              <Card key={p.id} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-xs font-medium text-[#7C3F1D]">
                    {p.sku}
                  </span>
                  <StatusBadge
                    label={`${p.origin === "imported" ? "Imported" : "Local"} • Grade ${p.grade}`}
                    tone="accent"
                  />
                </div>
                <div className="text-base font-semibold text-[#181512]">{p.name}</div>
                <div className="text-xs text-[#575049]">
                  {[
                    p.size || (p.length_mm && p.width_mm ? `${p.length_mm} × ${p.width_mm} mm` : ""),
                    p.thickness || (p.thickness_mm ? `${p.thickness_mm} mm` : ""),
                  ]
                    .filter(Boolean)
                    .join(" • ") || p.board_type}
                </div>
                <div className="flex items-baseline justify-between border-t border-[#E5DFD7] pt-2.5">
                  <div>
                    <div className="text-[11px] text-[#575049]">Selling Price</div>
                    <div className="font-mono-tabular text-lg font-bold text-[#181512]">
                      {p.selling_price_kobo !== null
                        ? formatNairaFromKobo(p.selling_price_kobo)
                        : "Price not set"}
                    </div>
                  </div>
                  {showCosts && p.cost_price_kobo != null ? (
                    <div className="text-right">
                      <div className="text-[11px] text-[#575049]">Cost (Protected)</div>
                      <div className="font-mono-tabular text-sm font-semibold text-[#166534]">
                        {formatNairaFromKobo(p.cost_price_kobo)}
                      </div>
                    </div>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
