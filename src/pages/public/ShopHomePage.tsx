import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, MessageCircle, ShieldCheck, Truck } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCart } from "@/context/CartContext";
import { formatNairaFromKobo } from "@/lib/format";
import { usePageMeta } from "@/lib/seo";
import type { PublicCatalog, PublicProduct, PublicSiteSettings } from "@/types/database";
import { PublicShell, WHATSAPP_LINK } from "@/components/layout/PublicShell";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ErrorState, LoadingState } from "@/components/ui/StateViews";

export function ShopHomePage() {
  usePageMeta(
    "Quality Plywood, MDF & HDF Boards in Nigeria",
    "Order local and imported plywood, marine boards, MDF, and HDF sheets directly from Starlight De Prince."
  );

  const { addItem } = useCart();
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [siteSettings, setSiteSettings] = useState<PublicSiteSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const [{ data, error: rpcErr }, { data: settingsData }] = await Promise.all([
        supabase.rpc("get_public_catalog"),
        supabase.rpc("get_public_site_settings"),
      ]);
      if (!active) return;
      if (rpcErr || !data) {
        setError(rpcErr?.message ?? "Failed to load featured boards");
      } else {
        const cat = data as PublicCatalog;
        setProducts((cat.products ?? []).slice(0, 6));
      }
      if (settingsData) {
        setSiteSettings(settingsData as PublicSiteSettings);
      }
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <PublicShell>
      <div className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
        {/* Hero */}
        <section className="grid items-center gap-8 rounded-2xl border border-[#E5DFD7] bg-white p-6 shadow-sm sm:p-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <StatusBadge label="Wholesale & Retail Boards • Nigeria" tone="accent" />
            <h1 className="text-3xl font-bold tracking-tight text-[#181512] sm:text-5xl">
              {siteSettings?.hero_title || "Trusted Plywood, MDF & HDF Boards Delivered Fast"}
            </h1>
            <p className="max-w-2xl text-base text-[#575049]">
              {siteSettings?.hero_subtitle ||
                "Order local and imported marine plywood, laminated MDF, and hardwood sheets directly from Starlight De Prince yards with live stock availability and secure Paystack checkout."}
            </p>
            <div className="flex flex-wrap gap-3">
              <Link to="/catalogue">
                <Button size="lg">
                  Order Now
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link to="/contact">
                <Button variant="outline" size="lg">
                  Request Bulk Quote
                </Button>
              </Link>
              <a href={WHATSAPP_LINK} target="_blank" rel="noreferrer">
                <Button variant="secondary" size="lg">
                  <MessageCircle className="h-4 w-4" />
                  WhatsApp Sales
                </Button>
              </a>
            </div>
          </div>

          <div className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-[#CFC6BA] bg-[#F3EFEA] p-6 text-center lg:col-span-5">
            <span className="text-xs font-semibold tracking-wider text-[#857D74] uppercase">
              Company Photo Placeholder
            </span>
            <p className="mt-2 text-sm font-medium text-[#575049]">
              Starlight De Prince Warehouse &amp; Stacked Board Yard (Sample Placeholder)
            </p>
          </div>
        </section>

        {/* Value Highlights */}
        <section className="grid gap-4 sm:grid-cols-3">
          <Card className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3F1D]" />
            <div>
              <h2 className="text-sm font-semibold text-[#181512]">Verified Live Stock</h2>
              <p className="mt-1 text-xs text-[#575049]">
                See real branch availability before ordering or paying.
              </p>
            </div>
          </Card>
          <Card className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3F1D]" />
            <div>
              <h2 className="text-sm font-semibold text-[#181512]">Secure Paystack Checkout</h2>
              <p className="mt-1 text-xs text-[#575049]">
                Server-calculated Naira totals with instant order tracking reference.
              </p>
            </div>
          </Card>
          <Card className="flex items-start gap-3">
            <Truck className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3F1D]" />
            <div>
              <h2 className="text-sm font-semibold text-[#181512]">Fast Yard Pickup</h2>
              <p className="mt-1 text-xs text-[#575049]">
                Ikeja Main Yard &amp; Abuja Depot stocked with local and imported boards.
              </p>
            </div>
          </Card>
        </section>

        {/* Featured Products */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xl font-bold text-[#181512]">Popular Boards</h2>
            <Link to="/catalogue" className="text-sm font-semibold text-[#7C3F1D] hover:underline">
              View full catalogue →
            </Link>
          </div>

          {loading ? (
            <LoadingState message="Loading boards..." />
          ) : error ? (
            <ErrorState message={error} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((p) => (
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
                        {(p.thickness || (p.thickness_mm ? `${p.thickness_mm}mm` : ""))
                          ? ` • ${p.thickness || `${p.thickness_mm}mm`}`
                          : ""}
                      </span>
                    </Link>

                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        label={`${p.origin === "imported" ? "Imported" : "Local"}${p.grade ? ` • Grade ${p.grade}` : ""}`}
                        tone="accent"
                      />
                      <StatusBadge
                        label={p.total_available > 0 ? `${p.total_available} in stock` : "Out of stock"}
                        tone={p.total_available > 0 ? "success" : "danger"}
                      />
                    </div>

                    <Link to={`/catalogue/${p.id}`} className="block text-base font-semibold text-[#181512] hover:text-[#7C3F1D]">
                      {p.name}
                    </Link>
                    <p className="text-xs text-[#575049]">
                      {[
                        p.size || (p.length_mm && p.width_mm ? `${p.length_mm} × ${p.width_mm} mm` : ""),
                        p.thickness || (p.thickness_mm ? `${p.thickness_mm} mm` : ""),
                      ]
                        .filter(Boolean)
                        .join(" • ")}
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
        </section>
      </div>
    </PublicShell>
  );
}
