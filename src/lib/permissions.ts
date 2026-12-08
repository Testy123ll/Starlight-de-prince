import type { StaffRole } from "@/types/database";

export interface NavItem {
  id: string;
  label: string;
  path: string;
  roles: StaffRole[];
  stageReady: boolean;
  mobilePriority?: boolean;
}

export const ROLE_LABELS: Record<StaffRole, string> = {
  sales: "Sales",
  accountant: "Accountant",
  storekeeper: "Storekeeper",
  manager: "Manager",
  owner: "Owner",
};

export const ROLE_DESCRIPTIONS: Record<StaffRole, string> = {
  sales: "Record sales receipts and customers, and submit refund requests.",
  accountant: "Create sales receipts, confirm payments, release/receive stock, and view customer debts for your branch.",
  storekeeper: "Release paid or credit-approved goods, receive stock, and inspect returns.",
  manager: "Approve refunds, credit sales, cancellations, stock adjustments, and view reports.",
  owner: "Full visibility across all branches, staff accounts, branch setup, prices, and approvals.",
};

export const NAV_ITEMS: NavItem[] = [
  {
    id: "overview",
    label: "Overview",
    path: "/overview",
    roles: ["sales", "accountant", "storekeeper", "manager", "owner"],
    stageReady: true,
    mobilePriority: true,
  },
  {
    id: "dashboard",
    label: "Dashboard & Reports",
    path: "/dashboard",
    roles: ["manager", "owner"],
    stageReady: true,
    mobilePriority: true,
  },
  {
    id: "new-sale",
    label: "New Sale",
    path: "/sales/new",
    roles: ["sales", "accountant", "manager", "owner"],
    stageReady: true,
    mobilePriority: true,
  },
  {
    id: "receipts",
    label: "Receipts",
    path: "/receipts",
    roles: ["sales", "accountant", "manager", "owner"],
    stageReady: true,
    mobilePriority: true,
  },
  {
    id: "customers",
    label: "Customers",
    path: "/customers",
    roles: ["sales", "accountant", "manager", "owner"],
    stageReady: true,
    mobilePriority: true,
  },
  {
    id: "payment-queue",
    label: "Payment Queue",
    path: "/payments",
    roles: ["accountant", "manager", "owner"],
    stageReady: true,
    mobilePriority: true,
  },
  {
    id: "goods-release",
    label: "Goods Release",
    path: "/releases",
    roles: ["storekeeper", "accountant", "manager", "owner"],
    stageReady: true,
    mobilePriority: true,
  },
  {
    id: "stock",
    label: "Stock & Ledger",
    path: "/stock",
    roles: ["storekeeper", "sales", "accountant", "manager", "owner"],
    stageReady: true,
  },
  {
    id: "refunds",
    label: "Refunds",
    path: "/refunds",
    roles: ["sales", "accountant", "storekeeper", "manager", "owner"],
    stageReady: true,
  },
  {
    id: "debts",
    label: "Customer Debts",
    path: "/debts",
    roles: ["accountant", "manager", "owner"],
    stageReady: true,
  },
  {
    id: "products",
    label: "Products & Prices",
    path: "/products",
    roles: ["owner"],
    stageReady: true,
  },
  {
    id: "staff",
    label: "Staff Management",
    path: "/staff",
    roles: ["owner", "manager"],
    stageReady: true,
  },
  {
    id: "branches",
    label: "Branches",
    path: "/branches",
    roles: ["owner", "manager"],
    stageReady: true,
  },
  {
    id: "audit",
    label: "Audit Log",
    path: "/audit",
    roles: ["manager", "owner"],
    stageReady: true,
  },
  {
    id: "admin",
    label: "Admin Area",
    path: "/admin",
    roles: ["sales", "accountant", "storekeeper", "manager", "owner"],
    stageReady: true,
  },
];

export function getMenuForRole(role: StaffRole): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

export function canAccessPath(role: StaffRole, path: string): boolean {
  return NAV_ITEMS.some((item) => item.path === path && item.roles.includes(role));
}

export function canManageStaffAndBranches(role: StaffRole): boolean {
  return role === "owner";
}

export function canViewCostPrices(role: StaffRole): boolean {
  return role === "owner" || role === "manager";
}

export function canConfirmPayment(
  actorStaffId: string,
  actorRole: StaffRole,
  paymentCreatedBy: string | null
): boolean {
  if (!["accountant", "manager", "owner"].includes(actorRole)) return false;
  if (actorRole === "accountant") return true;
  if (paymentCreatedBy && paymentCreatedBy === actorStaffId) return false;
  return true;
}

export function canApproveRefund(
  actorStaffId: string,
  actorRole: StaffRole,
  refundRequestedBy: string
): boolean {
  if (!["manager", "owner"].includes(actorRole)) return false;
  if (refundRequestedBy === actorStaffId) return false;
  return true;
}
