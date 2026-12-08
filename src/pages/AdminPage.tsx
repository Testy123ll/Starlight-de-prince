import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { ROLE_LABELS } from "@/lib/permissions";
import type { StaffRole } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StaffManagementPage } from "@/pages/StaffManagementPage";
import { CustomersPage } from "@/pages/CustomersPage";
import { CustomerDebtsPage } from "@/pages/CustomerDebtsPage";
import { OwnerDashboardPage } from "@/pages/OwnerDashboardPage";
import { AuditLogPage } from "@/pages/AuditLogPage";
import { AdminInventoryPanel } from "@/pages/admin/AdminInventoryPanel";
import { AdminWebsitePanel } from "@/pages/admin/AdminWebsitePanel";
import { AdminSettingsPanel } from "@/pages/admin/AdminSettingsPanel";

type AdminSection = "inventory" | "staff" | "customers" | "website" | "settings" | "reports";

const SECTION_ROLES: Record<AdminSection, StaffRole[]> = {
  inventory: ["storekeeper", "accountant", "manager", "owner"],
  staff: ["owner"],
  customers: ["sales", "accountant", "manager", "owner"],
  website: ["manager", "owner"],
  settings: ["owner"],
  reports: ["manager", "owner"],
};

const SECTION_LABELS: Record<AdminSection, string> = {
  inventory: "Inventory",
  staff: "Staff",
  customers: "Customers",
  website: "Website",
  settings: "Settings",
  reports: "Reports & Audit",
};

export function AdminPage() {
  const { staff } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminSection>("inventory");
  const [customerMode, setCustomerMode] = useState<"directory" | "debts">("directory");
  const [reportMode, setReportMode] = useState<"reports" | "audit">("reports");

  if (!staff) return null;

  const allowedSections = (Object.keys(SECTION_ROLES) as AdminSection[]).filter((sec) =>
    SECTION_ROLES[sec].includes(staff.role)
  );

  const currentTab = allowedSections.includes(activeTab) ? activeTab : allowedSections[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-[#181512]">
            <ShieldCheck className="h-6 w-6 text-[#7C3F1D]" />
            Admin &amp; Management
          </h1>
          <p className="text-sm text-[#575049]">
            Unified management hub scoped strictly to your role ({ROLE_LABELS[staff.role]}).
          </p>
        </div>
        <StatusBadge label={`Role: ${ROLE_LABELS[staff.role]}`} tone="accent" />
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E5DFD7] pb-3">
        {allowedSections.map((sec) => (
          <Button
            key={sec}
            size="sm"
            variant={currentTab === sec ? "primary" : "outline"}
            onClick={() => setActiveTab(sec)}
          >
            {SECTION_LABELS[sec]}
          </Button>
        ))}
      </div>

      {currentTab === "inventory" ? (
        <AdminInventoryPanel />
      ) : currentTab === "staff" ? (
        <StaffManagementPage />
      ) : currentTab === "customers" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {["sales", "accountant", "manager", "owner"].includes(staff.role) ? (
              <Button
                size="sm"
                variant={customerMode === "directory" ? "secondary" : "outline"}
                onClick={() => setCustomerMode("directory")}
              >
                Customers &amp; Purchase History
              </Button>
            ) : null}
            {["accountant", "manager", "owner"].includes(staff.role) ? (
              <Button
                size="sm"
                variant={customerMode === "debts" ? "secondary" : "outline"}
                onClick={() => setCustomerMode("debts")}
              >
                Debts &amp; Payments
              </Button>
            ) : null}
          </div>
          {customerMode === "debts" || staff.role === "accountant" ? (
            <CustomerDebtsPage />
          ) : (
            <CustomersPage />
          )}
        </div>
      ) : currentTab === "website" ? (
        <AdminWebsitePanel
          onOpenSettings={staff.role === "owner" ? () => setActiveTab("settings") : undefined}
        />
      ) : currentTab === "settings" ? (
        <AdminSettingsPanel />
      ) : currentTab === "reports" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={reportMode === "reports" ? "secondary" : "outline"}
              onClick={() => setReportMode("reports")}
            >
              Dashboard &amp; CSV Reports
            </Button>
            <Button
              size="sm"
              variant={reportMode === "audit" ? "secondary" : "outline"}
              onClick={() => setReportMode("audit")}
            >
              Audit Log
            </Button>
          </div>
          {reportMode === "reports" ? <OwnerDashboardPage /> : <AuditLogPage />}
        </div>
      ) : null}
    </div>
  );
}
