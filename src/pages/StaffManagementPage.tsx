import React, { useCallback, useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { canManageStaffAndBranches, ROLE_LABELS } from "@/lib/permissions";
import type { Branch, StaffMember, StaffRole } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

const ALL_ROLES: StaffRole[] = ["sales", "accountant", "storekeeper", "manager", "owner"];

export function StaffManagementPage() {
  const { staff: currentStaff } = useAuth();
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<StaffRole>("sales");
  const [branchId, setBranchId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isOwner = currentStaff ? canManageStaffAndBranches(currentStaff.role) : false;

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [{ data: sData, error: sErr }, { data: bData, error: bErr }] = await Promise.all([
      supabase
        .from("staff")
        .select("id, auth_user_id, full_name, email, phone, role, branch_id, is_active, created_at, updated_at")
        .order("created_at", { ascending: false }),
      supabase.from("branches").select("*").order("name"),
    ]);

    if (sErr || bErr) {
      setError(sErr?.message ?? bErr?.message ?? "Failed to load staff");
      setLoading(false);
      return;
    }

    const branchRows = (bData as Branch[]) ?? [];
    const branchMap = new Map(branchRows.map((b) => [b.id, b]));
    const rows = ((sData as StaffMember[]) ?? []).map((member) => ({
      ...member,
      branch: member.branch_id ? branchMap.get(member.branch_id) ?? null : null,
    }));

    setBranches(branchRows);
    setStaffList(rows);
    setBranchId((prev) => prev || branchRows[0]?.id || "");
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setFormError(null);
    setSuccessMsg(null);

    const requiresBranch = role !== "owner" && role !== "manager";
    if (requiresBranch && !branchId) {
      setFormError("Please select a branch for this staff role.");
      return;
    }

    setSubmitting(true);
    const { data, error: fnErr } = await supabase.functions.invoke("manage-staff", {
      method: "POST",
      body: {
        fullName,
        email,
        phone,
        password,
        role,
        branchId: branchId || null,
      },
    });
    setSubmitting(false);

    if (fnErr || data?.error) {
      setFormError(data?.error ?? fnErr?.message ?? "Failed to create staff account");
      return;
    }

    setFullName("");
    setEmail("");
    setPhone("");
    setPassword("");
    setSuccessMsg(`Created staff account for ${data?.staff?.full_name ?? email}.`);
    await loadData();
  };

  const handleToggleActive = async (member: StaffMember) => {
    if (!isOwner) return;
    setError(null);
    const { data, error: fnErr } = await supabase.functions.invoke("manage-staff", {
      method: "PATCH",
      body: {
        staffId: member.id,
        isActive: !member.is_active,
      },
    });
    if (fnErr || data?.error) {
      setError(data?.error ?? fnErr?.message ?? "Unable to update staff account");
      return;
    }
    await loadData();
  };

  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [editRole, setEditRole] = useState<StaffRole>("sales");
  const [editBranchId, setEditBranchId] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const openEditStaff = (member: StaffMember) => {
    setEditingStaff(member);
    setEditRole(member.role);
    setEditBranchId(member.branch_id ?? "");
    setResetPassword("");
    setFormError(null);
    setSuccessMsg(null);
  };

  const handleSaveStaffEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !editingStaff) return;
    setFormError(null);
    setSuccessMsg(null);

    const requiresBranch = editRole !== "owner" && editRole !== "manager";
    if (requiresBranch && !editBranchId) {
      setFormError("Please select a branch for this role.");
      return;
    }
    if (resetPassword && resetPassword.length < 8) {
      setFormError("New password must be at least 8 characters.");
      return;
    }

    setSavingEdit(true);
    const { data, error: fnErr } = await supabase.functions.invoke("manage-staff", {
      method: "PATCH",
      body: {
        staffId: editingStaff.id,
        role: editRole,
        branchId: editRole === "owner" || editRole === "manager" ? (editBranchId || null) : editBranchId,
        ...(resetPassword ? { resetPassword } : {}),
      },
    });
    setSavingEdit(false);

    if (fnErr || data?.error) {
      setFormError(data?.error ?? fnErr?.message ?? "Failed to update staff account");
      return;
    }

    setSuccessMsg(
      resetPassword
        ? `Updated role/branch and reset password for ${editingStaff.full_name}.`
        : `Updated role/branch for ${editingStaff.full_name}.`
    );
    setEditingStaff(null);
    setResetPassword("");
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Staff Management</h1>
          <p className="text-sm text-[#575049]">
            {isOwner
              ? "Create and manage private staff accounts and branch assignments."
              : "Staff directory (Manager read-only view)."}
          </p>
        </div>
        <StatusBadge label={`${staffList.length} Staff`} tone="accent" />
      </div>

      {isOwner ? (
        <Card>
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-[#181512]">
            <UserPlus className="h-4 w-4 text-[#7C3F1D]" />
            Create Staff Account
          </h2>
          <form onSubmit={handleCreateStaff} className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Full Name"
              placeholder="e.g. Adaobi Nwosu"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              disabled={submitting}
              required
            />
            <Input
              label="Email Address"
              type="email"
              placeholder="adaobi@starlightdeprince.ng"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              required
            />
            <Input
              label="Phone Number"
              placeholder="0803 000 0000"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              disabled={submitting}
            />
            <Input
              label="Initial Password (min 8 chars)"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              required
              minLength={8}
            />

            <div className="flex flex-col gap-1.5">
              <label htmlFor="staff-role" className="text-xs font-medium text-[#181512]">
                Role
              </label>
              <select
                id="staff-role"
                value={role}
                onChange={(e) => setRole(e.target.value as StaffRole)}
                disabled={submitting}
                className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px] text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#7C3F1D]"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="staff-branch" className="text-xs font-medium text-[#181512]">
                Assigned Branch {role === "owner" || role === "manager" ? "(Optional)" : "(Required)"}
              </label>
              <select
                id="staff-branch"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                disabled={submitting}
                className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px] text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#7C3F1D]"
              >
                {role === "owner" || role === "manager" ? (
                  <option value="">All Branches</option>
                ) : null}
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>

            {formError ? (
              <p className="text-sm font-medium text-[#991B1B] sm:col-span-2">{formError}</p>
            ) : null}
            {successMsg ? (
              <p className="text-sm font-medium text-[#166534] sm:col-span-2">{successMsg}</p>
            ) : null}

            <div className="sm:col-span-2">
              <Button type="submit" disabled={submitting}>
                {submitting ? "Creating Account..." : "Create Staff Account"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {loading ? (
        <LoadingState message="Loading staff directory..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadData()} />
      ) : staffList.length === 0 ? (
        <EmptyState
          title="No staff accounts found"
          description="Use the form above to add your first staff member."
        />
      ) : (
        <div className="space-y-3">
          {staffList.map((member) => (
            <Card
              key={member.id}
              className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold text-[#181512]">
                    {member.full_name}
                  </span>
                  <StatusBadge label={ROLE_LABELS[member.role]} tone="accent" />
                  <StatusBadge
                    label={member.is_active ? "Active" : "Disabled"}
                    tone={member.is_active ? "success" : "danger"}
                  />
                </div>
                <div className="text-sm text-[#575049]">
                  {member.email} {member.phone ? `• ${member.phone}` : ""}
                </div>
                <div className="text-xs text-[#857D74]">
                  Branch: {member.branch ? `${member.branch.name} (${member.branch.code})` : "All Branches"}
                </div>
              </div>

              {isOwner && member.id !== currentStaff?.id ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openEditStaff(member)}
                  >
                    Role / Branch / Reset
                  </Button>
                  <Button
                    variant={member.is_active ? "outline" : "secondary"}
                    size="sm"
                    onClick={() => void handleToggleActive(member)}
                  >
                    {member.is_active ? "Disable Account" : "Re-enable Account"}
                  </Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      {isOwner && editingStaff ? (
        <Card className="border-[#7C3F1D] bg-[#FAF8F5]">
          <form onSubmit={handleSaveStaffEdit} className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#181512]">
                Edit Staff Access: {editingStaff.full_name}
              </h3>
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditingStaff(null)}>
                Cancel
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-staff-role" className="text-xs font-medium text-[#181512]">
                  Role
                </label>
                <select
                  id="edit-staff-role"
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as StaffRole)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px] text-[#181512]"
                >
                  {ALL_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-staff-branch" className="text-xs font-medium text-[#181512]">
                  Branch
                </label>
                <select
                  id="edit-staff-branch"
                  value={editBranchId}
                  onChange={(e) => setEditBranchId(e.target.value)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px] text-[#181512]"
                >
                  {editRole === "owner" || editRole === "manager" ? (
                    <option value="">All Branches</option>
                  ) : null}
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label="Reset Password (optional, min 8 chars)"
                type="password"
                placeholder="Leave blank to keep current"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={savingEdit}>
              {savingEdit ? "Saving..." : "Save Role & Access"}
            </Button>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
