import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Minus, Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCart } from "@/context/CartContext";
import { formatNairaFromKobo } from "@/lib/format";
import { usePageMeta } from "@/lib/seo";
import type { PublicBranch, PublicCatalog, PublicProduct } from "@/types/database";
import { PublicShell } from "@/components/layout/PublicShell";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ErrorState, LoadingState } from "@/components/ui/StateViews";

export function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addItem } = useCart();

  const [product, setProduct] = useState<PublicProduct | null>(null);
  const [branches, setBranches] = useState<PublicBranch[]>([]);
  const [qty, setQty] = useState(1);
  const [selectedColor, setSelectedColor] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  usePageMeta(
    product?.name ?? "Board Details",
    product
      ? `${product.name} from Starlight De Prince.`
      : "Board specifications and availability at Starlight De Prince."
  );

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error: rpcErr } = await supabase.rpc("get_public_catalog");
      if (!active) return;
      if (rpcErr || !data) {
        setError(rpcErr?.message ?? "Failed to load product");
      } else {
        const cat = data as PublicCatalog;
        setBranches(cat.branches ?? []);
        const found = (cat.products ?? []).find((p) => p.id === id) ?? null;
        if (!found) setError("Product not found");
        setProduct(found);
        setSelectedColor(found?.colors?.[0] ?? "");
      }
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [id]);

  return (
    <PublicShell>
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-10">
        <Link to="/catalogue">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-4 w-4" />
            Back to Catalogue
          </Button>
        </Link>

        {loading ? (
          <LoadingState message="Loading product details..." />
        ) : error || !product ? (
          <ErrorState message={error ?? "Product not found"} />
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#CFC6BA] bg-[#F3EFEA] p-6 text-center lg:col-span-6">
              <span className="text-xs font-semibold tracking-wider text-[#857D74] uppercase">
                Sample Product Photo Placeholder
              </span>
              <p className="mt-2 text-sm text-[#575049]">{product.name}</p>
            </div>

            <Card className="space-y-4 p-6 lg:col-span-6">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={`${product.origin === "imported" ? "Imported" : "Local"} • Grade ${product.grade}`}
                  tone="accent"
                />
                <StatusBadge
                  label={
                    product.total_available > 0
                      ? `${product.total_available} available`
                      : "Out of stock"
                  }
                  tone={product.total_available > 0 ? "success" : "danger"}
                />
              </div>

              <h1 className="text-2xl font-bold text-[#181512]">{product.name}</h1>
              <div className="font-mono-tabular text-2xl font-bold text-[#7C3F1D]">
                {formatNairaFromKobo(product.selling_price_kobo)} per sheet
              </div>

              <div className="space-y-1.5 border-y border-[#E5DFD7] py-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#575049]">Board Type</span>
                  <span className="font-semibold">{product.board_type}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#575049]">Size</span>
                  <span className="font-mono-tabular font-semibold">
                    {product.size || (product.length_mm && product.width_mm ? `${product.length_mm} × ${product.width_mm} mm` : "Standard")}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#575049]">Thickness</span>
                  <span className="font-mono-tabular font-semibold">
                    {product.thickness || (product.thickness_mm ? `${product.thickness_mm} mm` : "—")}
                  </span>
                </div>
                {branches.map((b) => (
                  <div key={b.id} className="flex justify-between text-xs">
                    <span className="text-[#575049]">{b.name}</span>
                    <span className="font-mono-tabular font-semibold">
                      {product.stock_by_branch?.[b.id] ?? 0} sheets
                    </span>
                  </div>
                ))}
              </div>

              {product.colors && product.colors.length > 0 ? (
                <div className="space-y-1.5">
                  <label htmlFor="detail-color" className="text-sm font-semibold text-[#181512]">
                    Select Color
                  </label>
                  <select
                    id="detail-color"
                    value={selectedColor}
                    onChange={(e) => setSelectedColor(e.target.value)}
                    className="min-h-11 w-full rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
                  >
                    {product.colors.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Quantity</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#CFC6BA] bg-white cursor-pointer"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    value={qty}
                    onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
                    className="h-11 w-16 rounded-lg border border-[#E5DFD7] text-center font-mono-tabular font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setQty((q) => q + 1)}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#CFC6BA] bg-white cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Button
                  disabled={product.total_available <= 0}
                  onClick={() => {
                    addItem(product, qty, selectedColor);
                    navigate("/cart");
                  }}
                >
                  Order Now ({formatNairaFromKobo(product.selling_price_kobo * qty)})
                </Button>
                <Link to="/contact">
                  <Button variant="secondary" className="w-full">
                    Request Bulk Quote
                  </Button>
                </Link>
              </div>
            </Card>
          </div>
        )}
      </div>
    </PublicShell>
  );
}
