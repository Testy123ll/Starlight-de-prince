import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { useCart } from "@/context/CartContext";
import { formatNairaFromKobo } from "@/lib/format";
import { usePageMeta } from "@/lib/seo";
import type { PublicCatalog, PublicProduct } from "@/types/database";
import { PublicShell } from "@/components/layout/PublicShell";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function CataloguePage() {
  usePageMeta(
    "Board Catalogue — Plywood, MDF & HDF",
    "Browse local and imported plywood, MDF, and HDF boards by type, thickness, and sheet size."
  );

  const { addItem } = useCart();
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [thicknessFilter, setThicknessFilter] = useState("");
  const [sizeFilter, setSizeFilter] = useState("");
  const [originFilter, setOriginFilter] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error: rpcErr } = await supabase.rpc("get_public_catalog");
      if (!active) return;
      if (rpcErr || !data) {
        setError(rpcErr?.message ?? "Failed to load catalogue");
      } else {
        setProducts(((data as PublicCatalog).products ?? []) as PublicProduct[]);
      }
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const boardTypes = useMemo(
    () => [...new Set(products.map((p) => p.board_type))].sort(),
    [products]
  );
  const getThicknessLabel = (p: PublicProduct) =>
    (p.thickness ?? "").trim() || (p.thickness_mm ? `${p.thickness_mm}mm` : "");
  const getSizeLabel = (p: PublicProduct) =>
    (p.size ?? "").trim() || (p.length_mm && p.width_mm ? `${p.length_mm}x${p.width_mm}mm` : "");

  const thicknesses = useMemo(
    () => [...new Set(products.map(getThicknessLabel).filter(Boolean))].sort(),
    [products]
  );
  const sizes = useMemo(
    () => [...new Set(products.map(getSizeLabel).filter(Boolean))].sort(),
    [products]
  );

  const filtered = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q) && !p.brand.toLowerCase().includes(q)) {
      return false;
    }
    if (typeFilter && p.board_type !== typeFilter) return false;
    if (thicknessFilter && getThicknessLabel(p) !== thicknessFilter) return false;
    if (sizeFilter && getSizeLabel(p) !== sizeFilter) return false;
    if (originFilter && p.origin !== originFilter) return false;
    return true;
  });

  return (
    <PublicShell>
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-10">
        <div>
          <h1 className="text-2xl font-bold text-[#181512] sm:text-3xl">Board Catalogue</h1>
          <p className="text-sm text-[#575049]">
            Filter by board type, thickness, sheet dimensions, or origin (local / imported).
          </p>
        </div>

        <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Input
            placeholder="Search board or brand..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Filter by board type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
          >
            <option value="">All Types</option>
            {boardTypes.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <select
            aria-label="Filter by thickness"
            value={thicknessFilter}
            onChange={(e) => setThicknessFilter(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
          >
            <option value="">All Thicknesses</option>
            {thicknesses.map((th) => (
              <option key={th} value={th}>{th} mm</option>
            ))}
          </select>
          <select
            aria-label="Filter by size"
            value={sizeFilter}
            onChange={(e) => setSizeFilter(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
          >
            <option value="">All Sizes</option>
            {sizes.map((sz) => (
              <option key={sz} value={sz}>{sz} mm</option>
            ))}
          </select>
          <select
            aria-label="Filter by origin"
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
          >
            <option value="">Local &amp; Imported</option>
            <option value="local">Local</option>
            <option value="imported">Imported</option>
          </select>
        </Card>

        {loading ? (
          <LoadingState message="Loading board catalogue..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No boards match your filters"
            description="Clear one or more filters to view available products."
            actionLabel="Reset Filters"
            onAction={() => {
              setSearch("");
              setTypeFilter("");
              setThicknessFilter("");
              setSizeFilter("");
              setOriginFilter("");
            }}
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => (
              <Card key={p.id} className="flex flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  <Link
                    to={`/catalogue/${p.id}`}
                    className="flex h-36 w-full flex-col items-center justify-center rounded-lg bg-[#F3EFEA] px-3 text-center"
                  >
                    <span className="text-[11px] font-semibold text-[#857D74] uppercase">
                      Sample Photo Placeholder
                    </span>
                    <span className="mt-1 text-xs text-[#575049]">
                      {p.board_type}
                      {getThicknessLabel(p) ? ` • ${getThicknessLabel(p)}` : ""}
                    </span>
                  </Link>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      label={`${p.origin === "imported" ? "Imported" : "Local"}${p.grade ? ` • Grade ${p.grade}` : ""}`}
                      tone="accent"
                    />
                    <StatusBadge
                      label={p.total_available > 0 ? `${p.total_available} available` : "Out of stock"}
                      tone={p.total_available > 0 ? "success" : "danger"}
                    />
                  </div>
                  <Link to={`/catalogue/${p.id}`} className="block text-base font-semibold text-[#181512] hover:text-[#7C3F1D]">
                    {p.name}
                  </Link>
                  <p className="text-xs text-[#575049]">
                    {[getSizeLabel(p), getThicknessLabel(p), p.brand].filter(Boolean).join(" • ")}
                  </p>
                </div>

                <div className="flex items-center justify-between border-t border-[#E5DFD7] pt-3">
                  <span className="font-mono-tabular text-lg font-bold text-[#181512]">
                    {formatNairaFromKobo(p.selling_price_kobo)}
                  </span>
                  <Button
                    size="sm"
                    disabled={p.total_available <= 0}
                    onClick={() => addItem(p, 1)}
                  >
                    Order Now
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </PublicShell>
  );
}
