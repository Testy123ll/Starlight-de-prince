-- Starlight De Prince — Foundation Schema (Stage 1)
-- Currency: Integer Naira kobo (bigint)
-- Timezone: Africa/Lagos (stored as timestamptz UTC, displayed in Africa/Lagos)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Private schema for internal RLS helpers & audit triggers (not exposed via Data API)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;

-- Domain Enums
DO $$ BEGIN
  CREATE TYPE public.staff_role AS ENUM ('sales', 'accountant', 'storekeeper', 'manager', 'owner');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.product_origin AS ENUM ('local', 'imported');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.sale_source AS ENUM ('staff', 'website');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.receipt_status AS ENUM (
    'draft',
    'awaiting_confirmation',
    'part_paid',
    'paid',
    'credit_approved',
    'partially_released',
    'released',
    'cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_method AS ENUM ('cash', 'transfer', 'pos', 'paystack');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_status AS ENUM ('pending', 'confirmed', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.refund_status AS ENUM ('requested', 'inspected', 'approved', 'rejected', 'paid');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.return_condition AS ENUM ('good', 'damaged');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.stock_movement_type AS ENUM (
    'opening',
    'purchase',
    'collection',
    'return',
    'adjustment',
    'damage'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.website_order_status AS ENUM (
    'pending_payment',
    'paid',
    'accepted',
    'cancelled',
    'quote_requested'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Shared updated_at trigger
CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- 1. Branches
CREATE TABLE IF NOT EXISTS public.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (char_length(trim(code)) BETWEEN 2 AND 16),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
  address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_branches_updated_at
  BEFORE UPDATE ON public.branches
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 2. Staff (no public signup; linked to auth.users)
CREATE TABLE IF NOT EXISTS public.staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 120),
  email text NOT NULL UNIQUE CHECK (position('@' IN email) > 1),
  phone text NOT NULL DEFAULT '',
  role public.staff_role NOT NULL,
  branch_id uuid REFERENCES public.branches(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_branch_required_for_branch_roles
    CHECK (role IN ('owner', 'manager') OR branch_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_staff_auth_user_id ON public.staff (auth_user_id);
CREATE INDEX IF NOT EXISTS idx_staff_branch_id ON public.staff (branch_id);
CREATE INDEX IF NOT EXISTS idx_staff_role_active ON public.staff (role, is_active);

CREATE TRIGGER trg_staff_updated_at
  BEFORE UPDATE ON public.staff
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 3. Customers
CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 120),
  phone text NOT NULL CHECK (char_length(trim(phone)) >= 7),
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_branch_id ON public.customers (branch_id);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers (phone);

CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 4. Products (selling price visible to staff; cost price isolated in product_costs)
CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE CHECK (char_length(trim(sku)) BETWEEN 2 AND 40),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 160),
  board_type text NOT NULL CHECK (char_length(trim(board_type)) >= 2),
  brand text NOT NULL DEFAULT '',
  length_mm integer NOT NULL CHECK (length_mm > 0),
  width_mm integer NOT NULL CHECK (width_mm > 0),
  thickness_mm numeric(6,2) NOT NULL CHECK (thickness_mm > 0),
  grade text NOT NULL DEFAULT 'A',
  origin public.product_origin NOT NULL DEFAULT 'local',
  selling_price_kobo bigint NOT NULL CHECK (selling_price_kobo >= 0),
  low_stock_level integer NOT NULL DEFAULT 10 CHECK (low_stock_level >= 0),
  image_url text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_products_type_origin ON public.products (board_type, origin, is_active);

CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- Cost prices strictly isolated to Owner & Manager via RLS
CREATE TABLE IF NOT EXISTS public.product_costs (
  product_id uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  cost_price_kobo bigint NOT NULL CHECK (cost_price_kobo >= 0),
  updated_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_product_costs_updated_at
  BEFORE UPDATE ON public.product_costs
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 5. Receipts & Sequential Numbering
CREATE SEQUENCE IF NOT EXISTS public.receipt_number_seq START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS public.receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number text NOT NULL UNIQUE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  source public.sale_source NOT NULL DEFAULT 'staff',
  status public.receipt_status NOT NULL DEFAULT 'awaiting_confirmation',
  total_kobo bigint NOT NULL DEFAULT 0 CHECK (total_kobo >= 0),
  is_credit_sale boolean NOT NULL DEFAULT false,
  credit_approved_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  credit_approved_at timestamptz,
  cancel_reason text NOT NULL DEFAULT '',
  cancelled_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  cancelled_at timestamptz,
  client_offline_id uuid UNIQUE,
  needs_review boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_receipts_branch_created ON public.receipts (branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_customer_id ON public.receipts (customer_id);
CREATE INDEX IF NOT EXISTS idx_receipts_status ON public.receipts (status);

CREATE OR REPLACE FUNCTION private.assign_receipt_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  seq_val bigint;
  lagos_year text;
BEGIN
  seq_val := nextval('public.receipt_number_seq');
  lagos_year := to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY');
  NEW.receipt_number := 'SDP-' || lagos_year || '-' || lpad(seq_val::text, 5, '0');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_receipts_assign_number
  BEFORE INSERT ON public.receipts
  FOR EACH ROW EXECUTE FUNCTION private.assign_receipt_number();

CREATE TRIGGER trg_receipts_updated_at
  BEFORE UPDATE ON public.receipts
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 6. Receipt Items (snapshot price at time of sale)
CREATE TABLE IF NOT EXISTS public.receipt_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.receipts(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_selling_price_kobo bigint NOT NULL CHECK (unit_selling_price_kobo >= 0),
  line_total_kobo bigint GENERATED ALWAYS AS (quantity::bigint * unit_selling_price_kobo) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt_id ON public.receipt_items (receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_items_product_id ON public.receipt_items (product_id);

-- 7. Payments (strict self-confirmation block)
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.receipts(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  method public.payment_method NOT NULL,
  reference text NOT NULL DEFAULT '',
  status public.payment_status NOT NULL DEFAULT 'pending',
  rejection_reason text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  confirmed_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payments_no_self_confirm CHECK (
    confirmed_by IS NULL OR created_by IS NULL OR confirmed_by IS DISTINCT FROM created_by
  )
);

CREATE INDEX IF NOT EXISTS idx_payments_receipt_id ON public.payments (receipt_id);
CREATE INDEX IF NOT EXISTS idx_payments_branch_status ON public.payments (branch_id, status);

-- 8. Collections & Collection Items (goods release)
CREATE TABLE IF NOT EXISTS public.collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.receipts(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  released_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_collections_receipt_id ON public.collections (receipt_id);
CREATE INDEX IF NOT EXISTS idx_collections_branch_id ON public.collections (branch_id);

CREATE TABLE IF NOT EXISTS public.collection_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES public.collections(id) ON DELETE RESTRICT,
  receipt_item_id uuid NOT NULL REFERENCES public.receipt_items(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity_released integer NOT NULL CHECK (quantity_released > 0)
);

CREATE INDEX IF NOT EXISTS idx_collection_items_collection_id ON public.collection_items (collection_id);
CREATE INDEX IF NOT EXISTS idx_collection_items_receipt_item_id ON public.collection_items (receipt_item_id);

-- 9. Refunds & Refund Items (linked refund note, no self-approval)
CREATE SEQUENCE IF NOT EXISTS public.refund_number_seq START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS public.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_number text NOT NULL UNIQUE,
  receipt_id uuid NOT NULL REFERENCES public.receipts(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  status public.refund_status NOT NULL DEFAULT 'requested',
  total_refund_kobo bigint NOT NULL DEFAULT 0 CHECK (total_refund_kobo >= 0),
  requested_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  inspected_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  inspected_at timestamptz,
  approved_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  paid_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT refunds_no_self_approve CHECK (
    approved_by IS NULL OR approved_by IS DISTINCT FROM requested_by
  )
);

CREATE INDEX IF NOT EXISTS idx_refunds_receipt_id ON public.refunds (receipt_id);
CREATE INDEX IF NOT EXISTS idx_refunds_branch_status ON public.refunds (branch_id, status);

CREATE OR REPLACE FUNCTION private.assign_refund_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  seq_val bigint;
  lagos_year text;
BEGIN
  seq_val := nextval('public.refund_number_seq');
  lagos_year := to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY');
  NEW.refund_number := 'RFN-' || lagos_year || '-' || lpad(seq_val::text, 5, '0');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_refunds_assign_number
  BEFORE INSERT ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION private.assign_refund_number();

CREATE TRIGGER trg_refunds_updated_at
  BEFORE UPDATE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TABLE IF NOT EXISTS public.refund_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_id uuid NOT NULL REFERENCES public.refunds(id) ON DELETE RESTRICT,
  receipt_item_id uuid NOT NULL REFERENCES public.receipt_items(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity_returned integer NOT NULL CHECK (quantity_returned > 0),
  condition public.return_condition NOT NULL,
  refund_amount_kobo bigint NOT NULL CHECK (refund_amount_kobo >= 0)
);

CREATE INDEX IF NOT EXISTS idx_refund_items_refund_id ON public.refund_items (refund_id);

-- 10. Stock Movements Ledger (append-only)
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  movement_type public.stock_movement_type NOT NULL,
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  reference_type text NOT NULL DEFAULT '',
  reference_id uuid,
  reason text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_branch_product ON public.stock_movements (branch_id, product_id, created_at DESC);

-- 11. Website Orders
CREATE SEQUENCE IF NOT EXISTS public.website_order_seq START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS public.website_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_reference text NOT NULL UNIQUE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  customer_name text NOT NULL CHECK (char_length(trim(customer_name)) >= 2),
  customer_phone text NOT NULL CHECK (char_length(trim(customer_phone)) >= 7),
  customer_email text NOT NULL DEFAULT '',
  items_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_kobo bigint NOT NULL DEFAULT 0 CHECK (total_kobo >= 0),
  status public.website_order_status NOT NULL DEFAULT 'pending_payment',
  paystack_reference text UNIQUE,
  receipt_id uuid REFERENCES public.receipts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_orders_branch_status ON public.website_orders (branch_id, status);
CREATE INDEX IF NOT EXISTS idx_website_orders_phone ON public.website_orders (customer_phone);

CREATE OR REPLACE FUNCTION private.assign_website_order_ref()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  seq_val bigint;
  lagos_year text;
BEGIN
  seq_val := nextval('public.website_order_seq');
  lagos_year := to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY');
  NEW.order_reference := 'SDP-WEB-' || lagos_year || '-' || lpad(seq_val::text, 5, '0');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_website_orders_assign_ref
  BEFORE INSERT ON public.website_orders
  FOR EACH ROW EXECUTE FUNCTION private.assign_website_order_ref();

CREATE TRIGGER trg_website_orders_updated_at
  BEFORE UPDATE ON public.website_orders
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 12. Immutable Audit Log
CREATE TABLE IF NOT EXISTS public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_staff_id uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  actor_auth_id uuid,
  actor_role text NOT NULL DEFAULT 'system',
  branch_id uuid REFERENCES public.branches(id) ON DELETE RESTRICT,
  action text NOT NULL,
  entity_table text NOT NULL,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON public.audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON public.audit_log (entity_table, entity_id);

CREATE OR REPLACE FUNCTION private.block_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Records in % are immutable and cannot be modified or deleted', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER trg_audit_log_immutable
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION private.block_mutation();

CREATE TRIGGER trg_stock_movements_immutable
  BEFORE UPDATE OR DELETE ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION private.block_mutation();
