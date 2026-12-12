import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { UserPlus, ShoppingBag } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import type { Branch, Customer } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function CustomersPage() {
  const { staff } = useAuth();
  const navigate = useNavigate();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [branchId, setBranchId] = useState("");
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const isLeadership = staff?.role === "owner" || staff?.role === "manager";

  const loadData = useCallback(async () => {
    if (!staff) return;
    setLoading(true);
    setError(null);

    const [custRes, brRes] = await Promise.all([
      supabase.from("customers").select("*").order("created_at", { ascending: false }),
      supabase.from("branches").select("*").eq("is_active", true).order("name"),
    ]);

    if (custRes.error || brRes.error) {
      setError(custRes.error?.message ?? brRes.error?.message ?? "Failed to load customers");
      setLoading(false);
      return;
    }

    const brList = (brRes.data as Branch[]) ?? [];
    setBranches(brList);
    setBranchId((prev) => prev || staff.branch_id || brList[0]?.id || "");
    setCustomers((custRes.data as Customer[]) ?? []);
    setLoading(false);
  }, [staff]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staff) return;
    setFormErr(null);

    const targetBranch = isLeadership ? branchId : staff.branch_id;
    if (!targetBranch) {
      setFormErr("Branch is required.");
      return;
    }
    if (fullName.trim().length < 2) {
      setFormErr("Customer name is required.");
      return;
    }
    if (phone.trim().length > 0 && phone.trim().length < 7) {
      setFormErr("Enter a valid phone number or leave it blank.");
      return;
    }

    setSaving(true);
    const { error: insErr } = await supabase.from("customers").insert({
      branch_id: targetBranch,
      full_name: fullName.trim(),
      phone: phone.trim(),
      email: email.trim(),
      address: address.trim(),
      notes: notes.trim(),
      created_by: staff.id,
    });
    setSaving(false);

    if (insErr) {
      setFormErr(insErr.message);
      return;
    }

    setFullName("");
    setPhone("");
    setEmail("");
    setAddress("");
    setNotes("");
    await loadData();
  };

  const filtered = customers.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.full_name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      c.address.toLowerCase().includes(q)
    );
  });

  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Customer Records</h1>
          <p className="text-sm text-[#575049]">
            Add contractors, carpenters, and trade buyers. Required for part payments and credit sales.
          </p>
        </div>
        <StatusBadge label={`${customers.length} Customers`} tone="accent" />
      </div>

      <Card>
        <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-[#181512]">
          <UserPlus className="h-4 w-4 text-[#7C3F1D]" />
          Register Customer
        </h2>
        <form onSubmit={handleCreateCustomer} className="grid gap-4 sm:grid-cols-2">
          <Input label="Customer Name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Chinedu Okafor" required />
          <Input label="Phone Number (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 412 8890" />
          <Input label="Email (Optional)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="customer@example.com" />
          <Input label="Address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Yard / workshop address" />
          {isLeadership ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="cust-branch" className="text-xs font-medium text-[#181512]">Branch</label>
              <select
                id="cust-branch"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px]"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          ) : null}
          <Input label="Notes (Optional)" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Trade buyer / delivery instructions" />
          {formErr ? <p className="text-sm font-medium text-[#991B1B] sm:col-span-2">{formErr}</p> : null}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save Customer"}
            </Button>
          </div>
        </form>
      </Card>

      <Input
        placeholder="Search customer by name, phone, or address..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {loading ? (
        <LoadingState message="Loading customers..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadData()} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No customers found" description="Register a customer above or adjust your search." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {filtered.map((c) => (
            <Card key={c.id} className="flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-[#181512]">{c.full_name}</h3>
                  <StatusBadge label={branchNameMap.get(c.branch_id) ?? "Branch"} tone="neutral" />
                </div>
                <p className="font-mono-tabular text-sm font-medium text-[#7C3F1D]">{c.phone}</p>
                {c.address ? <p className="text-xs text-[#575049]">{c.address}</p> : null}
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate(`/sales/new?customerId=${c.id}`)}
              >
                <ShoppingBag className="h-4 w-4" />
                Start Sale for Customer
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
