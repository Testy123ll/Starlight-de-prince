import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Building2, CheckCircle2, MapPin, Phone, ShieldCheck, Truck } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { usePageMeta } from "@/lib/seo";
import type { PublicBranch, PublicCatalog } from "@/types/database";
import { PublicShell, WHATSAPP_LINK } from "@/components/layout/PublicShell";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";

const PILLARS = [
  {
    icon: ShieldCheck,
    title: "Verified Sheet Specifications",
    text: "Every board is graded by core thickness, millimetre tolerance, and origin (Nigerian local or imported) before stocking.",
  },
  {
    icon: Building2,
    title: "Direct Wholesale & Retail Yards",
    text: "Supplying furniture makers, interior contractors, and construction sites with single sheets or full trailer loads.",
  },
  {
    icon: Truck,
    title: "Branch Pickup & Site Dispatch",
    text: "Check live branch stock before placing your order, pay online securely, and coordinate pickup or haulage.",
  },
];

export function AboutPage() {
  usePageMeta(
    "About Starlight De Prince",
    "Learn about Starlight De Prince, Nigeria's trusted distributor of local and imported plywood, marine boards, MDF, and HDF."
  );

  const [branches, setBranches] = useState<PublicBranch[]>([]);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data } = await supabase.rpc("get_public_catalog");
      if (!active || !data) return;
      const cat = data as PublicCatalog;
      setBranches(cat.branches ?? []);
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <PublicShell>
      <div className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:px-10 lg:py-12">
        <section className="rounded-2xl border border-[#E5DFD7] bg-white p-6 sm:p-10">
          <div className="max-w-3xl space-y-4">
            <StatusBadge label="About Starlight De Prince" tone="accent" />
            <h1 className="text-3xl font-bold tracking-tight text-[#181512] sm:text-4xl">
              Dependable Building Boards for Carpenters, Contractors &amp; Distributors
            </h1>
            <p className="text-base leading-relaxed text-[#575049]">
              Starlight De Prince is a dedicated Nigerian building materials merchant focused on
              wood panels — plywood, marine board, raw and laminated MDF, HDF, and flush door
              facings. We bridge local mills and international suppliers so trade buyers get
              consistent sheet grading, transparent pricing, and reliable branch availability.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link to="/catalogue">
                <Button>Browse Board Catalogue</Button>
              </Link>
              <Link to="/contact">
                <Button variant="outline">Request Bulk Quote</Button>
              </Link>
              <a href={WHATSAPP_LINK} target="_blank" rel="noreferrer">
                <Button variant="secondary">Chat on WhatsApp</Button>
              </a>
            </div>
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          {PILLARS.map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.title} className="space-y-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F7EDE6] text-[#7C3F1D]">
                  <Icon className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-[#181512]">{item.title}</h2>
                <p className="text-sm text-[#575049]">{item.text}</p>
              </Card>
            );
          })}
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold text-[#181512]">Our Active Branches</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {branches.map((branch) => (
              <Card key={branch.id} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold text-[#181512]">{branch.name}</h3>
                  <StatusBadge label={branch.code} tone="accent" />
                </div>
                <p className="flex items-start gap-2 text-sm text-[#575049]">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3F1D]" />
                  <span>{branch.address}</span>
                </p>
                <p className="flex items-center gap-2 text-sm text-[#575049]">
                  <Phone className="h-4 w-4 shrink-0 text-[#7C3F1D]" />
                  <a href={`tel:${branch.phone}`} className="font-medium text-[#181512] hover:underline">
                    {branch.phone}
                  </a>
                </p>
                <p className="flex items-center gap-2 pt-1 text-xs font-medium text-[#166534]">
                  <CheckCircle2 className="h-4 w-4" />
                  Pickup &amp; dispatch active Mon–Sat
                </p>
              </Card>
            ))}
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
