import React, { useCallback, useEffect, useState } from "react";
import { Building2, Plus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { canManageStaffAndBranches } from "@/lib/permissions";
import type { Branch } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

export function BranchesPage() {
  const { staff } = useAuth();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const isOwner = staff ? canManageStaffAndBranches(staff.role) : false;

  const fetchBranches = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: fetchErr } = await supabase
      .from("branches")
      .select("*")
      .order("name");
    if (fetchErr) {
      setError(fetchErr.message);
    } else {
      setBranches((data as Branch[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void fetchBranches();
  }, [fetchBranches]);

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setFormError(null);

    const cleanCode = code.trim().toUpperCase();
    const cleanName = name.trim();
    if (cleanCode.length < 2 || cleanCode.length > 16) {
      setFormError("Branch code must be between 2 and 16 characters.");
      return;
    }
    if (cleanName.length < 2) {
      setFormError("Branch name is required.");
      return;
    }

    setSaving(true);
    const { error: insertErr } = await supabase.from("branches").insert({
      code: cleanCode,
      name: cleanName,
      address: address.trim(),
      phone: phone.trim(),
      is_active: true,
    });
    setSaving(false);

    if (insertErr) {
      setFormError(insertErr.message);
      return;
    }

    setCode("");
    setName("");
    setAddress("");
    setPhone("");
    await fetchBranches();
  };

  const handleToggleActive = async (b: Branch) => {
    if (!isOwner) return;
    const { error: updErr } = await supabase
      .from("branches")
      .update({ is_active: !b.is_active })
      .eq("id", b.id);
    if (updErr) {
      setError(updErr.message);
    } else {
      await fetchBranches();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Branch Management</h1>
          <p className="text-sm text-[#575049]">
            {isOwner
              ? "Add and manage Starlight De Prince yards and depots."
              : "View Starlight De Prince branch locations (read-only)."}
          </p>
        </div>
        <StatusBadge
          label={`${branches.length} ${branches.length === 1 ? "Branch" : "Branches"}`}
          tone="accent"
        />
      </div>

      {isOwner ? (
        <Card>
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-[#181512]">
            <Plus className="h-4 w-4 text-[#7C3F1D]" />
            Add New Branch
          </h2>
          <form onSubmit={handleCreateBranch} className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Branch Code"
              placeholder="e.g. LEK"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={saving}
              required
            />
            <Input
              label="Branch Name"
              placeholder="e.g. Lekki Ajah Yard"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={saving}
              required
            />
            <Input
              label="Address"
              placeholder="Street address & city"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              disabled={saving}
            />
            <Input
              label="Phone"
              placeholder="0800-000-0000"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              disabled={saving}
            />
            {formError ? (
              <p className="text-sm font-medium text-[#991B1B] sm:col-span-2">{formError}</p>
            ) : null}
            <div className="sm:col-span-2">
              <Button type="submit" disabled={saving}>
                {saving ? "Creating Branch..." : "Create Branch"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {loading ? (
        <LoadingState message="Loading branches..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void fetchBranches()} />
      ) : branches.length === 0 ? (
        <EmptyState
          title="No branches found"
          description="Create your first Starlight De Prince branch above."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {branches.map((b) => (
            <Card key={b.id} className="flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-[#7C3F1D]" />
                    <span className="font-mono-tabular text-xs font-semibold text-[#7C3F1D]">
                      {b.code}
                    </span>
                  </div>
                  <StatusBadge
                    label={b.is_active ? "Active" : "Inactive"}
                    tone={b.is_active ? "success" : "neutral"}
                  />
                </div>
                <h3 className="text-base font-semibold text-[#181512]">{b.name}</h3>
                {b.address ? <p className="text-sm text-[#575049]">{b.address}</p> : null}
                {b.phone ? (
                  <p className="font-mono-tabular text-xs text-[#575049]">{b.phone}</p>
                ) : null}
              </div>

              {isOwner ? (
                <div className="border-t border-[#E5DFD7] pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleToggleActive(b)}
                  >
                    {b.is_active ? "Deactivate Branch" : "Activate Branch"}
                  </Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
