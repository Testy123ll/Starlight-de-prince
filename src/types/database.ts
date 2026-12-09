export type StaffRole = "sales" | "accountant" | "storekeeper" | "manager" | "owner";

export type ReceiptStatus =
  | "draft"
  | "awaiting_confirmation"
  | "part_paid"
  | "paid"
  | "credit_approved"
  | "partially_released"
  | "released"
  | "cancelled";

export type PaymentMethod = "cash" | "transfer" | "pos" | "paystack";
export type PaymentStatus = "pending" | "confirmed" | "rejected";
export type RefundStatus = "requested" | "inspected" | "approved" | "rejected" | "paid";
export type ReturnCondition = "good" | "damaged";
export type StockMovementType =
  | "opening"
  | "purchase"
  | "collection"
  | "return"
  | "adjustment"
  | "damage";

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string;
  phone: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface StaffMember {
  id: string;
  auth_user_id: string | null;
  full_name: string;
  email: string;
  phone: string;
  role: StaffRole;
  branch_id: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  branch?: Branch | null;
}

export interface Customer {
  id: string;
  branch_id: string;
  full_name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  board_type: string;
  variant?: string;
  thickness?: string;
  size?: string;
  details_confirmed?: boolean;
  brand: string;
  length_mm: number | null;
  width_mm: number | null;
  thickness_mm: number | null;
  grade: string;
  origin: "local" | "imported";
  colors?: string[];
  selling_price_kobo: number | null;
  low_stock_level: number;
  image_url: string;
  is_active: boolean;
  show_on_website?: boolean;
}

export interface BranchStock {
  branch_id: string;
  product_id: string;
  on_hand: number;
  sold_not_collected: number;
  available_stock: number;
}

export interface ReceiptSummary {
  id: string;
  receipt_number: string;
  branch_id: string;
  branch_name: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  source: "staff" | "website";
  status: ReceiptStatus;
  total_kobo: number;
  confirmed_paid_kobo: number;
  pending_payment_kobo: number;
  balance_kobo: number;
  is_credit_sale: boolean;
  created_by_name: string;
  created_at: string;
}

export interface ReceiptItemDetail {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  dimensions: string;
  selected_color?: string;
  quantity: number;
  unit_selling_price_kobo: number;
  line_total_kobo: number;
}

export interface PaymentDetail {
  id: string;
  amount_kobo: number;
  method: PaymentMethod;
  reference: string;
  status: PaymentStatus;
  created_at: string;
  confirmed_at: string | null;
}

export interface ReceiptDetail {
  id: string;
  receipt_number: string;
  branch_id: string;
  branch_name: string;
  branch_address: string;
  branch_phone: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  source: "staff" | "website";
  status: ReceiptStatus;
  total_kobo: number;
  is_credit_sale: boolean;
  created_by: string;
  created_by_name: string;
  created_at: string;
  items: ReceiptItemDetail[];
  payments: PaymentDetail[];
  confirmed_paid_kobo: number;
  pending_payment_kobo: number;
}

export interface PaymentQueueRow {
  payment_id: string;
  receipt_id: string;
  receipt_number: string;
  branch_id: string;
  branch_name: string;
  customer_name: string;
  amount_kobo: number;
  receipt_total_kobo: number;
  confirmed_paid_kobo: number;
  method: PaymentMethod;
  reference: string;
  status: PaymentStatus;
  rejection_reason: string;
  created_by: string | null;
  created_by_name: string;
  can_current_user_confirm: boolean;
  created_at: string;
  confirmed_at: string | null;
}

export interface ReleaseQueueItem {
  receipt_item_id: string;
  product_id: string;
  sku: string;
  product_name: string;
  sold_qty: number;
  released_qty: number;
  remaining_qty: number;
}

export interface ReleaseQueueReceipt {
  receipt_id: string;
  receipt_number: string;
  branch_id: string;
  branch_name: string;
  customer_name: string;
  customer_phone: string;
  status: ReceiptStatus;
  total_kobo: number;
  confirmed_paid_kobo: number;
  is_credit_sale: boolean;
  can_release: boolean;
  created_at: string;
  items: ReleaseQueueItem[];
}

export interface StockMovementRow {
  id: string;
  branch_id: string;
  branch_name: string;
  product_id: string;
  sku: string;
  product_name: string;
  movement_type: StockMovementType;
  quantity_delta: number;
  reason: string;
  created_by_name: string;
  created_at: string;
}

export interface CustomerDebtRow {
  receipt_id: string;
  receipt_number: string;
  branch_id: string;
  branch_name: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  total_kobo: number;
  confirmed_paid_kobo: number;
  paid_refund_kobo: number;
  debt_kobo: number;
  is_credit_sale: boolean;
  status: ReceiptStatus;
  created_at: string;
}

export interface RefundItemRow {
  id: string;
  receipt_item_id: string;
  product_id: string;
  product_name: string;
  quantity_returned: number;
  condition: ReturnCondition;
  refund_amount_kobo: number;
}

export interface RefundRow {
  id: string;
  refund_number: string;
  receipt_id: string;
  receipt_number: string;
  branch_id: string;
  branch_name: string;
  customer_name: string;
  reason: string;
  status: RefundStatus;
  total_refund_kobo: number;
  requested_by: string;
  requested_by_name: string;
  inspected_by_name: string | null;
  approved_by_name: string | null;
  paid_by_name: string | null;
  can_approve: boolean;
  created_at: string;
  items: RefundItemRow[];
}

export interface CancellationRow {
  id: string;
  receipt_id: string;
  receipt_number: string;
  branch_id: string;
  branch_name: string;
  customer_name: string;
  total_kobo: number;
  reason: string;
  status: "requested" | "approved" | "rejected";
  requested_by: string;
  requested_by_name: string;
  reviewed_by_name: string | null;
  can_review: boolean;
  created_at: string;
}

export interface PublicBranch {
  id: string;
  code: string;
  name: string;
  address: string;
  phone: string;
}

export interface PublicProduct {
  id: string;
  sku: string;
  name: string;
  board_type: string;
  variant?: string;
  thickness?: string;
  size?: string;
  brand: string;
  length_mm: number | null;
  width_mm: number | null;
  thickness_mm: number | null;
  grade: string;
  origin: "local" | "imported";
  colors?: string[];
  selling_price_kobo: number;
  total_available: number;
  stock_by_branch: Record<string, number>;
}

export interface PublicCatalog {
  branches: PublicBranch[];
  products: PublicProduct[];
}

export interface TrackedOrder {
  order_reference: string;
  status: string;
  total_kobo: number;
  items: Array<{
    product_id: string;
    sku: string;
    name: string;
    quantity: number;
    unit_selling_price_kobo: number;
    line_total_kobo: number;
  }>;
  branch_name: string;
  branch_address: string;
  branch_phone: string;
  receipt_number: string | null;
  receipt_status: ReceiptStatus | null;
  created_at: string;
}

export interface Supplier {
  id: string;
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  is_active: boolean;
  created_at: string;
}

export interface StockReceiptRow {
  id: string;
  branch_id: string;
  branch_name: string;
  product_id: string;
  sku: string;
  product_name: string;
  supplier_name: string;
  quantity: number;
  unit_cost_kobo: number;
  reference: string;
  notes: string;
  received_by_name: string;
  created_at: string;
}

export interface StockAdjustmentRequestRow {
  id: string;
  branch_id: string;
  branch_name: string;
  product_id: string;
  sku: string;
  product_name: string;
  movement_type: StockMovementType;
  quantity_delta: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_by: string;
  requested_by_name: string;
  reviewed_by_name: string | null;
  review_notes: string;
  can_review: boolean;
  created_at: string;
}

export interface StockCountRow {
  id: string;
  branch_id: string;
  branch_name: string;
  product_id: string;
  sku: string;
  product_name: string;
  system_qty: number;
  shelf_qty: number;
  variance_qty: number;
  notes: string;
  counted_by_name: string;
  adjustment_request_id: string | null;
  created_at: string;
}

export interface WebsiteOrderAdminRow {
  id: string;
  order_reference: string;
  branch_id: string;
  branch_name: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  items_snapshot: TrackedOrder["items"];
  total_kobo: number;
  status: "pending_payment" | "paid" | "cancelled" | "expired";
  receipt_id: string | null;
  receipt_number: string | null;
  created_at: string;
}

export interface QuoteRequestRow {
  id: string;
  branch_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  message: string;
  items_json: unknown[];
  status: "new" | "contacted" | "converted" | "closed";
  admin_reply: string;
  replied_at: string | null;
  created_at: string;
}

export interface PublicSiteSettings {
  company_name: string;
  logo_url: string;
  contact_email: string;
  contact_phone: string;
  whatsapp_number: string;
  hero_title: string;
  hero_subtitle: string;
}

export interface CompanySettings extends PublicSiteSettings {
  id: number;
  receipt_footer: string;
  updated_at: string;
}
