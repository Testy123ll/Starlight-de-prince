import React, { useCallback, useEffect, useState } from "react";
import { Settings } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { CompanySettings } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { ErrorState, LoadingState } from "@/components/ui/StateViews";
import { BranchesPage } from "@/pages/BranchesPage";

export function AdminSettingsPanel() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [companyName, setCompanyName] = useState("Starlight De Prince");
  const [logoUrl, setLogoUrl] = useState("");
  const [receiptFooter, setReceiptFooter] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [heroTitle, setHeroTitle] = useState("");
  const [heroSubtitle, setHeroSubtitle] = useState("");

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: fetchErr } = await supabase
      .from("company_settings")
      .select("*")
      .eq("id", 1)
      .single();

    if (fetchErr) {
      setError(fetchErr.message);
      setLoading(false);
      return;
    }

    const row = data as CompanySettings;
    setCompanyName(row.company_name);
    setLogoUrl(row.logo_url);
    setReceiptFooter(row.receipt_footer);
    setContactEmail(row.contact_email);
    setContactPhone(row.contact_phone);
    setWhatsappNumber(row.whatsapp_number);
    setHeroTitle(row.hero_title);
    setHeroSubtitle(row.hero_subtitle);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setError(null);

    const { error: rpcErr } = await supabase.rpc("update_company_settings", {
      p_company_name: companyName,
      p_logo_url: logoUrl,
      p_receipt_footer: receiptFooter,
      p_contact_email: contactEmail,
      p_contact_phone: contactPhone,
      p_whatsapp_number: whatsappNumber,
      p_hero_title: heroTitle,
      p_hero_subtitle: heroSubtitle,
    });

    setSaving(false);
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    setSavedMsg("Company, receipt footer, and website settings saved.");
  };

  if (loading) return <LoadingState message="Loading company settings..." />;

  return (
    <div className="space-y-8">
      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <Settings className="h-5 w-5 text-[#7C3F1D]" />
          <h2 className="text-lg font-semibold text-[#181512]">
            Company, Receipt &amp; Website Settings (Owner Only)
          </h2>
        </div>

        {error ? <ErrorState message={error} onRetry={() => void loadSettings()} /> : null}
        {savedMsg ? (
          <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-sm font-medium text-[#166534]">
            {savedMsg}
          </div>
        ) : null}

        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Company Name"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            required
          />
          <Input
            label="Logo URL (Optional)"
            placeholder="https://..."
            value={logoUrl}
            onChange={(e) => setLogoUrl(e.target.value)}
          />
          <Input
            label="Public Contact Email"
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
          />
          <Input
            label="Public Contact Phone"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
          />
          <Input
            label="WhatsApp Number (digits only, e.g. 2348007827544)"
            value={whatsappNumber}
            onChange={(e) => setWhatsappNumber(e.target.value)}
          />
          <Input
            label="Receipt Footer Text"
            value={receiptFooter}
            onChange={(e) => setReceiptFooter(e.target.value)}
          />
          <div className="sm:col-span-2">
            <Input
              label="Storefront Home Page Headline"
              value={heroTitle}
              onChange={(e) => setHeroTitle(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="hero-sub" className="text-xs font-medium text-[#181512]">
              Storefront Home Page Subtitle
            </label>
            <textarea
              id="hero-sub"
              rows={3}
              value={heroSubtitle}
              onChange={(e) => setHeroSubtitle(e.target.value)}
              className="w-full rounded-[10px] border border-[#E5DFD7] bg-white p-3.5 text-sm text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#7C3F1D]"
            />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving Settings..." : "Save Company & Website Settings"}
            </Button>
          </div>
        </form>
      </Card>

      <BranchesPage />
    </div>
  );
}
