import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, MapPin, MessageCircle, Phone } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { extractEdgeError } from "@/lib/publicApi";
import { usePageMeta } from "@/lib/seo";
import type { PublicBranch, PublicCatalog } from "@/types/database";
import { PublicShell, WHATSAPP_LINK } from "@/components/layout/PublicShell";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";

export function ContactPage() {
  usePageMeta(
    "Contact & Bulk Quotes",
    "Request bulk plywood, MDF, and HDF container or project quotes, or reach Starlight De Prince sales via WhatsApp."
  );

  const [branches, setBranches] = useState<PublicBranch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [message, setMessage] = useState("");
  const [companyFax, setCompanyFax] = useState("");
  const mountedAtRef = useRef<number>(Date.now());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quoteId, setQuoteId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data } = await supabase.rpc("get_public_catalog");
      if (!active || !data) return;
      const cat = data as PublicCatalog;
      setBranches(cat.branches ?? []);
      if (cat.branches?.[0]) {
        setBranchId(cat.branches[0].id);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setQuoteId(null);

    if (customerName.trim().length < 2) {
      setError("Please enter your full name or company name.");
      return;
    }
    if (customerPhone.replace(/\D/g, "").length < 7) {
      setError("Please enter a valid phone number so our sales desk can call you.");
      return;
    }
    if (message.trim().length < 5) {
      setError("Please describe the board types, thicknesses, and quantities you need.");
      return;
    }

    setSubmitting(true);
    const elapsedMs = Date.now() - mountedAtRef.current;

    const { data, error: fnErr } = await supabase.functions.invoke("submit-quote", {
      body: {
        branchId: branchId || null,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim(),
        message: message.trim(),
        items: [],
        company_fax: companyFax,
        elapsed_ms: elapsedMs,
      },
    });

    setSubmitting(false);

    if (fnErr || !data?.ok) {
      const msg = fnErr
        ? await extractEdgeError(fnErr, "Could not send quote request. Please try again.")
        : "Could not send quote request. Please try again.";
      setError(msg);
      return;
    }

    setQuoteId(String(data.quote_id));
    setCustomerName("");
    setCustomerPhone("");
    setCustomerEmail("");
    setMessage("");
  }

  return (
    <PublicShell>
      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-10">
        <div className="space-y-2">
          <StatusBadge label="Sales & Bulk Desk" tone="accent" />
          <h1 className="text-3xl font-bold text-[#181512]">Contact &amp; Bulk Quote Request</h1>
          <p className="max-w-2xl text-sm text-[#575049]">
            Ordering for a construction site, furniture workshop, or retail restock? Send us your
            board breakdown for contractor pricing or chat with our sales team immediately on
            WhatsApp.
          </p>
        </div>

        <div className="grid gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <Card className="space-y-4 bg-[#F7EDE6] border-[#E8D5C5]">
              <h2 className="text-lg font-semibold text-[#181512]">Instant WhatsApp Sales</h2>
              <p className="text-sm text-[#575049]">
                Need fast pricing or haulage confirmation today? Message our sales desk directly.
              </p>
              <a href={WHATSAPP_LINK} target="_blank" rel="noreferrer" className="block">
                <Button className="w-full">
                  <MessageCircle className="h-4 w-4" />
                  Chat with Sales on WhatsApp
                </Button>
              </a>
            </Card>

            <Card className="space-y-4">
              <h2 className="text-lg font-semibold text-[#181512]">Branch Sales Desks</h2>
              <div className="space-y-4">
                {branches.map((branch) => (
                  <div
                    key={branch.id}
                    className="space-y-1 border-b border-[#E5DFD7] pb-3 last:border-b-0 last:pb-0"
                  >
                    <div className="font-semibold text-[#181512]">{branch.name}</div>
                    <p className="flex items-start gap-2 text-xs text-[#575049]">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C3F1D]" />
                      <span>{branch.address}</span>
                    </p>
                    <p className="flex items-center gap-2 text-xs text-[#181512]">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-[#7C3F1D]" />
                      <a href={`tel:${branch.phone}`} className="font-medium hover:underline">
                        {branch.phone}
                      </a>
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="lg:col-span-7">
            <Card className="space-y-5">
              <div>
                <h2 className="text-xl font-semibold text-[#181512]">Request a Bulk Quote</h2>
                <p className="text-xs text-[#575049]">
                  Include board type (plywood, MDF, HDF, marine), thickness (mm), and sheet count.
                </p>
              </div>

              {quoteId ? (
                <div className="flex items-start gap-3 rounded-xl border border-[#BBF7D0] bg-[#DCFCE7] p-4 text-sm text-[#166534]">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <div className="font-semibold">Quote request received!</div>
                    <p className="mt-0.5 text-xs">
                      Reference ID: <span className="font-mono font-semibold">{quoteId}</span>. Our
                      branch sales manager will contact you shortly.
                    </p>
                  </div>
                </div>
              ) : null}

              {error ? (
                <div className="rounded-xl border border-[#FECACA] bg-[#FEE2E2] p-3 text-sm text-[#991B1B]">
                  {error}
                </div>
              ) : null}

              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Spam honeypot field — never visible to real visitors */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="company_fax">Company Fax</label>
                  <input
                    id="company_fax"
                    name="company_fax"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={companyFax}
                    onChange={(e) => setCompanyFax(e.target.value)}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Full Name / Business Name"
                    placeholder="e.g. Chidi Furnitures Ltd"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    required
                  />
                  <Input
                    label="Phone Number (WhatsApp preferred)"
                    placeholder="e.g. 0803 123 4567"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    required
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Email Address (Optional)"
                    type="email"
                    placeholder="orders@company.com"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                  />
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="quote-branch" className="text-xs font-medium text-[#181512]">
                      Preferred Pickup / Dispatch Branch
                    </label>
                    <select
                      id="quote-branch"
                      value={branchId}
                      onChange={(e) => setBranchId(e.target.value)}
                      className="min-h-12 w-full rounded-[10px] border border-[#E5DFD7] bg-white px-3.5 text-[15px] text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#7C3F1D]"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="quote-message" className="text-xs font-medium text-[#181512]">
                    Board List &amp; Delivery Notes
                  </label>
                  <textarea
                    id="quote-message"
                    rows={5}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="e.g. 80 sheets of 18mm Imported Marine Plywood, 40 sheets of 18mm White Gloss MDF. Delivery to Lekki Phase 1."
                    required
                    className="w-full rounded-[10px] border border-[#E5DFD7] bg-white p-3.5 text-[15px] text-[#181512] placeholder:text-[#857D74] focus:outline-none focus:ring-2 focus:ring-[#7C3F1D]"
                  />
                </div>

                <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                  {submitting ? "Sending Request..." : "Submit Bulk Quote Request"}
                </Button>
              </form>
            </Card>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
