-- Starlight De Prince — Stage 7: Public Website Catalog, Quote Requests, Server Pricing, Paystack Finalization & Order Tracking

-- Allow website-sourced receipts without a staff creator
ALTER TABLE public.receipts ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.receipts DROP CONSTRAINT IF EXISTS receipts_staff_creator_required;
ALTER TABLE public.receipts ADD CONSTRAINT receipts_staff_creator_required
  CHECK (source = 'website' OR created_by IS NOT NULL);

-- Update list_receipts & get_receipt_detail to LEFT JOIN staff for website receipts
CREATE OR REPLACE FUNCTION public.list_receipts(
  p_search text DEFAULT '',
  p_status text DEFAULT '',
  p_branch_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  receipt_number text,
  branch_id uuid,
  branch_name text,
  customer_id uuid,
  customer_name text,
  customer_phone text,
  source public.sale_source,
  status public.receipt_status,
  total_kobo bigint,
  confirmed_paid_kobo bigint,
  pending_payment_kobo bigint,
  balance_kobo bigint,
  is_credit_sale boolean,
  created_by_name text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role;
  v_staff_branch uuid;
  v_search text := '%' || lower(trim(COALESCE(p_search, ''))) || '%';
BEGIN
  IF NOT (SELECT private.is_active_staff()) THEN
    RAISE EXCEPTION 'Forbidden: active staff account required';
  END IF;

  v_role := (SELECT private.current_staff_role());
  v_staff_branch := (SELECT private.current_staff_branch_id());

  RETURN QUERY
  SELECT
    r.id,
    r.receipt_number,
    r.branch_id,
    b.name AS branch_name,
    r.customer_id,
    COALESCE(c.full_name, 'Walk-in Customer') AS customer_name,
    COALESCE(c.phone, '') AS customer_phone,
    r.source,
    r.status,
    r.total_kobo,
    COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0)::bigint AS confirmed_paid_kobo,
    COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'pending'), 0)::bigint AS pending_payment_kobo,
    GREATEST(
      r.total_kobo - COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0),
      0
    )::bigint AS balance_kobo,
    r.is_credit_sale,
    COALESCE(s.full_name, 'Website Checkout') AS created_by_name,
    r.created_at
  FROM public.receipts r
  JOIN public.branches b ON b.id = r.branch_id
  LEFT JOIN public.staff s ON s.id = r.created_by
  LEFT JOIN public.customers c ON c.id = r.customer_id
  WHERE (
    v_role IN ('owner', 'manager')
    OR r.branch_id = v_staff_branch
  )
  AND (p_branch_id IS NULL OR v_role NOT IN ('owner', 'manager') OR r.branch_id = p_branch_id)
  AND (trim(COALESCE(p_status, '')) = '' OR r.status::text = trim(p_status))
  AND (
    trim(COALESCE(p_search, '')) = ''
    OR lower(r.receipt_number) LIKE v_search
    OR lower(COALESCE(c.full_name, 'walk-in customer')) LIKE v_search
    OR lower(COALESCE(c.phone, '')) LIKE v_search
  )
  ORDER BY r.created_at DESC
  LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_receipt_detail(p_receipt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role;
  v_staff_branch uuid;
  v_rec record;
  v_items jsonb;
  v_payments jsonb;
BEGIN
  IF NOT (SELECT private.is_active_staff()) THEN
    RAISE EXCEPTION 'Forbidden: active staff account required';
  END IF;

  v_role := (SELECT private.current_staff_role());
  v_staff_branch := (SELECT private.current_staff_branch_id());

  SELECT
    r.*,
    b.name AS branch_name,
    b.address AS branch_address,
    b.phone AS branch_phone,
    COALESCE(c.full_name, 'Walk-in Customer') AS customer_name,
    COALESCE(c.phone, '') AS customer_phone,
    COALESCE(s.full_name, 'Website Checkout') AS created_by_name
  INTO v_rec
  FROM public.receipts r
  JOIN public.branches b ON b.id = r.branch_id
  LEFT JOIN public.staff s ON s.id = r.created_by
  LEFT JOIN public.customers c ON c.id = r.customer_id
  WHERE r.id = p_receipt_id;

  IF v_rec.id IS NULL THEN
    RAISE EXCEPTION 'Receipt not found';
  END IF;

  IF v_role NOT IN ('owner', 'manager') AND v_rec.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: receipt belongs to another branch';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ri.id,
    'product_id', ri.product_id,
    'sku', p.sku,
    'product_name', p.name,
    'dimensions', p.length_mm || 'x' || p.width_mm || 'x' || p.thickness_mm || 'mm',
    'quantity', ri.quantity,
    'unit_selling_price_kobo', ri.unit_selling_price_kobo,
    'line_total_kobo', ri.line_total_kobo
  ) ORDER BY ri.created_at), '[]'::jsonb)
  INTO v_items
  FROM public.receipt_items ri
  JOIN public.products p ON p.id = ri.product_id
  WHERE ri.receipt_id = p_receipt_id;

  IF v_role = 'storekeeper' THEN
    v_payments := '[]'::jsonb;
  ELSE
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', py.id,
      'amount_kobo', py.amount_kobo,
      'method', py.method,
      'reference', py.reference,
      'status', py.status,
      'created_at', py.created_at,
      'confirmed_at', py.confirmed_at
    ) ORDER BY py.created_at), '[]'::jsonb)
    INTO v_payments
    FROM public.payments py
    WHERE py.receipt_id = p_receipt_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_rec.id,
    'receipt_number', v_rec.receipt_number,
    'branch_id', v_rec.branch_id,
    'branch_name', v_rec.branch_name,
    'branch_address', v_rec.branch_address,
    'branch_phone', v_rec.branch_phone,
    'customer_id', v_rec.customer_id,
    'customer_name', v_rec.customer_name,
    'customer_phone', v_rec.customer_phone,
    'source', v_rec.source,
    'status', v_rec.status,
    'total_kobo', v_rec.total_kobo,
    'is_credit_sale', v_rec.is_credit_sale,
    'created_by', v_rec.created_by,
    'created_by_name', v_rec.created_by_name,
    'created_at', v_rec.created_at,
    'items', v_items,
    'payments', v_payments,
    'confirmed_paid_kobo', COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = p_receipt_id AND py.status = 'confirmed'), 0),
    'pending_payment_kobo', COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = p_receipt_id AND py.status = 'pending'), 0)
  );
END;
$$;

-- Quote requests table (RLS: never readable by anon/visitors; leadership & branch sales read only)
CREATE TABLE IF NOT EXISTS public.quote_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid REFERENCES public.branches(id) ON DELETE RESTRICT,
  customer_name text NOT NULL CHECK (char_length(trim(customer_name)) >= 2),
  customer_phone text NOT NULL CHECK (char_length(trim(customer_phone)) >= 7),
  customer_email text NOT NULL DEFAULT '',
  message text NOT NULL DEFAULT '',
  items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'converted', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_quote_requests_created_at ON public.quote_requests (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quote_requests_phone_created ON public.quote_requests (customer_phone, created_at DESC);

ALTER TABLE public.quote_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_requests FROM PUBLIC, anon;
GRANT SELECT, UPDATE ON public.quote_requests TO authenticated;

CREATE POLICY quote_requests_select_staff ON public.quote_requests
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) = 'sales'
      AND (branch_id IS NULL OR branch_id = (SELECT private.current_staff_branch_id()))
    )
  );

-- Safe Public Catalog RPC (exposes ONLY active products, selling prices, branches, and aggregate stock — NEVER cost prices or staff!)
CREATE OR REPLACE FUNCTION public.get_public_catalog()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH branch_list AS (
    SELECT b.id, b.code, b.name, b.address, b.phone
    FROM public.branches b
    WHERE b.is_active = true
    ORDER BY b.name
  ),
  on_hand AS (
    SELECT sm.branch_id, sm.product_id, COALESCE(SUM(sm.quantity_delta), 0)::integer AS qty
    FROM public.stock_movements sm
    GROUP BY sm.branch_id, sm.product_id
  ),
  uncollected AS (
    SELECT
      r.branch_id,
      ri.product_id,
      COALESCE(SUM(GREATEST(ri.quantity - COALESCE(col.qty_rel, 0), 0)), 0)::integer AS qty
    FROM public.receipt_items ri
    JOIN public.receipts r ON r.id = ri.receipt_id
    LEFT JOIN (
      SELECT ci.receipt_item_id, SUM(ci.quantity_released)::integer AS qty_rel
      FROM public.collection_items ci
      GROUP BY ci.receipt_item_id
    ) col ON col.receipt_item_id = ri.id
    WHERE r.status <> 'cancelled'
    GROUP BY r.branch_id, ri.product_id
  ),
  prod_stock AS (
    SELECT
      p.id AS product_id,
      COALESCE(SUM(GREATEST(COALESCE(oh.qty, 0) - COALESCE(uc.qty, 0), 0)), 0)::integer AS total_available,
      jsonb_object_agg(
        bl.id::text,
        GREATEST(COALESCE(oh.qty, 0) - COALESCE(uc.qty, 0), 0)
      ) AS by_branch
    FROM public.products p
    CROSS JOIN branch_list bl
    LEFT JOIN on_hand oh ON oh.branch_id = bl.id AND oh.product_id = p.id
    LEFT JOIN uncollected uc ON uc.branch_id = bl.id AND uc.product_id = p.id
    WHERE p.is_active = true
    GROUP BY p.id
  )
  SELECT jsonb_build_object(
    'branches', COALESCE((SELECT jsonb_agg(to_jsonb(bl)) FROM branch_list bl), '[]'::jsonb),
    'products', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'sku', p.sku,
        'name', p.name,
        'board_type', p.board_type,
        'brand', p.brand,
        'length_mm', p.length_mm,
        'width_mm', p.width_mm,
        'thickness_mm', p.thickness_mm,
        'grade', p.grade,
        'origin', p.origin,
        'selling_price_kobo', p.selling_price_kobo,
        'total_available', COALESCE(ps.total_available, 0),
        'stock_by_branch', COALESCE(ps.by_branch, '{}'::jsonb)
      ) ORDER BY p.name)
      FROM public.products p
      LEFT JOIN prod_stock ps ON ps.product_id = p.id
      WHERE p.is_active = true
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_catalog() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_catalog() TO anon, authenticated;

-- Safe Public Order Tracking RPC (requires BOTH exact order_reference AND matching phone digits!)
CREATE OR REPLACE FUNCTION public.track_website_order(
  p_order_reference text,
  p_phone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ref text := upper(trim(COALESCE(p_order_reference, '')));
  v_digits text := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  v_order record;
BEGIN
  IF char_length(v_ref) < 6 OR char_length(v_digits) < 7 THEN
    RETURN NULL;
  END IF;

  SELECT
    wo.order_reference,
    wo.status,
    wo.total_kobo,
    wo.items_snapshot,
    wo.created_at,
    b.name AS branch_name,
    b.address AS branch_address,
    b.phone AS branch_phone,
    r.receipt_number,
    r.status AS receipt_status
  INTO v_order
  FROM public.website_orders wo
  JOIN public.branches b ON b.id = wo.branch_id
  LEFT JOIN public.receipts r ON r.id = wo.receipt_id
  WHERE upper(wo.order_reference) = v_ref
    AND right(regexp_replace(wo.customer_phone, '\D', '', 'g'), 10) = right(v_digits, 10)
  LIMIT 1;

  IF v_order.order_reference IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'order_reference', v_order.order_reference,
    'status', v_order.status,
    'total_kobo', v_order.total_kobo,
    'items', v_order.items_snapshot,
    'branch_name', v_order.branch_name,
    'branch_address', v_order.branch_address,
    'branch_phone', v_order.branch_phone,
    'receipt_number', v_order.receipt_number,
    'receipt_status', v_order.receipt_status,
    'created_at', v_order.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.track_website_order(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_website_order(text, text) TO anon, authenticated;

-- Internal atomic finalization called ONLY by verified Paystack webhook (service_role)
CREATE OR REPLACE FUNCTION private.finalize_website_order_payment(
  p_paystack_reference text,
  p_paid_amount_kobo bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.website_orders%ROWTYPE;
  v_customer_id uuid;
  v_receipt public.receipts%ROWTYPE;
  v_item jsonb;
BEGIN
  SELECT * INTO v_order
  FROM public.website_orders
  WHERE paystack_reference = p_paystack_reference
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Website order not found for reference %', p_paystack_reference;
  END IF;

  -- Idempotency for repeated Paystack webhooks
  IF v_order.status = 'paid' AND v_order.receipt_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'already_processed', true,
      'order_reference', v_order.order_reference,
      'receipt_id', v_order.receipt_id
    );
  END IF;

  IF p_paid_amount_kobo <> v_order.total_kobo THEN
    RAISE EXCEPTION 'Amount mismatch: expected %, received %', v_order.total_kobo, p_paid_amount_kobo;
  END IF;

  SELECT id INTO v_customer_id
  FROM public.customers
  WHERE branch_id = v_order.branch_id
    AND right(regexp_replace(phone, '\D', '', 'g'), 10) = right(regexp_replace(v_order.customer_phone, '\D', '', 'g'), 10)
  LIMIT 1;

  IF v_customer_id IS NULL THEN
    INSERT INTO public.customers (branch_id, full_name, phone, email, notes)
    VALUES (v_order.branch_id, v_order.customer_name, v_order.customer_phone, v_order.customer_email, 'Website customer')
    RETURNING id INTO v_customer_id;
  END IF;

  INSERT INTO public.receipts (
    branch_id, customer_id, source, status, total_kobo, is_credit_sale, created_by
  ) VALUES (
    v_order.branch_id, v_customer_id, 'website', 'paid', v_order.total_kobo, false, NULL
  )
  RETURNING * INTO v_receipt;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_order.items_snapshot)
  LOOP
    INSERT INTO public.receipt_items (
      receipt_id, product_id, quantity, unit_selling_price_kobo
    ) VALUES (
      v_receipt.id,
      (v_item->>'product_id')::uuid,
      (v_item->>'quantity')::integer,
      (v_item->>'unit_selling_price_kobo')::bigint
    );
  END LOOP;

  INSERT INTO public.payments (
    receipt_id, branch_id, amount_kobo, method, reference, status, created_by, confirmed_at
  ) VALUES (
    v_receipt.id, v_order.branch_id, v_order.total_kobo, 'paystack', p_paystack_reference, 'confirmed', NULL, now()
  );

  UPDATE public.website_orders
  SET status = 'paid',
      receipt_id = v_receipt.id
  WHERE id = v_order.id;

  RETURN jsonb_build_object(
    'already_processed', false,
    'order_reference', v_order.order_reference,
    'receipt_id', v_receipt.id,
    'receipt_number', v_receipt.receipt_number
  );
END;
$$;

REVOKE ALL ON FUNCTION private.finalize_website_order_payment(text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.finalize_website_order_payment(text, bigint) TO service_role;

-- Public-schema wrapper restricted exclusively to service_role (Edge Function paystack-webhook)
CREATE OR REPLACE FUNCTION public.finalize_website_order_payment(
  p_paystack_reference text,
  p_paid_amount_kobo bigint
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.finalize_website_order_payment(p_paystack_reference, p_paid_amount_kobo);
$$;

REVOKE ALL ON FUNCTION public.finalize_website_order_payment(text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_website_order_payment(text, bigint) TO service_role;
