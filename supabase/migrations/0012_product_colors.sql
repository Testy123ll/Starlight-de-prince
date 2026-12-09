-- Starlight De Prince — Stage 10: Product Color Options & Accountant/Storefront Color Selection

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS colors text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.receipt_items
  ADD COLUMN IF NOT EXISTS selected_color text NOT NULL DEFAULT '';

-- Owner-only color options setter
CREATE OR REPLACE FUNCTION public.set_product_colors(
  p_product_id uuid,
  p_colors text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_clean text[];
BEGIN
  IF v_staff_id IS NULL OR v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Forbidden: only active Owners can manage product colors';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT trim(c)) FILTER (WHERE trim(c) <> ''), '{}'::text[])
    INTO v_clean
  FROM unnest(COALESCE(p_colors, '{}'::text[])) AS c;

  UPDATE public.products
  SET colors = v_clean
  WHERE id = p_product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_product_colors(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_product_colors(uuid, text[]) TO authenticated;

-- Include colors in public catalog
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
    WHERE p.is_active = true AND p.show_on_website = true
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
        'colors', p.colors,
        'selling_price_kobo', p.selling_price_kobo,
        'total_available', COALESCE(ps.total_available, 0),
        'stock_by_branch', COALESCE(ps.by_branch, '{}'::jsonb)
      ) ORDER BY p.name)
      FROM public.products p
      LEFT JOIN prod_stock ps ON ps.product_id = p.id
      WHERE p.is_active = true AND p.show_on_website = true
    ), '[]'::jsonb)
  );
$$;

-- Save selected_color in create_staff_receipt
CREATE OR REPLACE FUNCTION public.create_staff_receipt(
  p_branch_id uuid,
  p_customer_id uuid DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_amount_paid_kobo bigint DEFAULT 0,
  p_payment_method public.payment_method DEFAULT 'cash',
  p_payment_reference text DEFAULT '',
  p_is_credit_sale boolean DEFAULT false,
  p_allow_oversell boolean DEFAULT false,
  p_client_offline_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid;
  v_role public.staff_role;
  v_staff_branch uuid;
  v_existing_receipt public.receipts%ROWTYPE;
  v_receipt public.receipts%ROWTYPE;
  v_item record;
  v_prod record;
  v_on_hand integer;
  v_uncollected integer;
  v_available integer;
  v_total_kobo bigint := 0;
  v_receipt_status public.receipt_status;
BEGIN
  v_role := (SELECT private.current_staff_role());
  v_staff_id := (SELECT private.current_staff_id());
  v_staff_branch := (SELECT private.current_staff_branch_id());

  IF v_staff_id IS NULL OR v_role NOT IN ('sales', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Sales, Accountant, Manager, or Owner can create receipts';
  END IF;

  IF v_role IN ('sales', 'accountant') AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: staff can only create receipts in their assigned branch';
  END IF;

  IF p_client_offline_id IS NOT NULL THEN
    SELECT * INTO v_existing_receipt
    FROM public.receipts
    WHERE client_offline_id = p_client_offline_id;

    IF v_existing_receipt.id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'receipt_id', v_existing_receipt.id,
        'receipt_number', v_existing_receipt.receipt_number,
        'status', v_existing_receipt.status,
        'total_kobo', v_existing_receipt.total_kobo,
        'deduplicated', true
      );
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one item is required to create a receipt';
  END IF;

  IF p_amount_paid_kobo < 0 THEN
    RAISE EXCEPTION 'Amount paid cannot be negative';
  END IF;

  IF p_is_credit_sale AND v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Only a Manager or Owner can approve a credit sale';
  END IF;

  FOR v_item IN
    SELECT
      (elem->>'product_id')::uuid AS product_id,
      SUM((elem->>'quantity')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid
    ORDER BY (elem->>'product_id')::uuid
  LOOP
    IF v_item.qty IS NULL OR v_item.qty <= 0 THEN
      RAISE EXCEPTION 'Item quantity must be greater than zero';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(p_branch_id::text || ':' || v_item.product_id::text));

    SELECT id, name, selling_price_kobo, is_active
      INTO v_prod
    FROM public.products
    WHERE id = v_item.product_id;

    IF v_prod.id IS NULL OR NOT v_prod.is_active THEN
      RAISE EXCEPTION 'Product % is unavailable or inactive', v_item.product_id;
    END IF;

    SELECT COALESCE(SUM(sm.quantity_delta), 0)::integer
      INTO v_on_hand
    FROM public.stock_movements sm
    WHERE sm.branch_id = p_branch_id AND sm.product_id = v_item.product_id;

    SELECT COALESCE(SUM(GREATEST(ri.quantity - COALESCE(col.qty_rel, 0), 0)), 0)::integer
      INTO v_uncollected
    FROM public.receipt_items ri
    JOIN public.receipts r ON r.id = ri.receipt_id
    LEFT JOIN (
      SELECT ci.receipt_item_id, SUM(ci.quantity_released)::integer AS qty_rel
      FROM public.collection_items ci
      GROUP BY ci.receipt_item_id
    ) col ON col.receipt_item_id = ri.id
    WHERE r.branch_id = p_branch_id
      AND r.status <> 'cancelled'
      AND ri.product_id = v_item.product_id;

    v_available := v_on_hand - v_uncollected;

    IF v_item.qty > v_available THEN
      IF NOT (p_allow_oversell AND v_role IN ('manager', 'owner')) THEN
        RAISE EXCEPTION 'Insufficient available stock for %: available %, requested %',
          v_prod.name, v_available, v_item.qty;
      END IF;
    END IF;

    v_total_kobo := v_total_kobo + (v_item.qty::bigint * v_prod.selling_price_kobo);
  END LOOP;

  IF p_amount_paid_kobo > v_total_kobo THEN
    RAISE EXCEPTION 'Amount paid (%) cannot exceed receipt total (%)', p_amount_paid_kobo, v_total_kobo;
  END IF;

  IF (p_amount_paid_kobo < v_total_kobo OR p_is_credit_sale) AND p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer record is required for part payments or credit sales';
  END IF;

  v_receipt_status := CASE
    WHEN p_is_credit_sale THEN 'credit_approved'::public.receipt_status
    ELSE 'awaiting_confirmation'::public.receipt_status
  END;

  INSERT INTO public.receipts (
    branch_id, customer_id, source, status, total_kobo, is_credit_sale,
    credit_approved_by, credit_approved_at, client_offline_id, created_by
  ) VALUES (
    p_branch_id, p_customer_id, 'staff', v_receipt_status, v_total_kobo, p_is_credit_sale,
    CASE WHEN p_is_credit_sale THEN v_staff_id ELSE NULL END,
    CASE WHEN p_is_credit_sale THEN now() ELSE NULL END,
    p_client_offline_id, v_staff_id
  )
  RETURNING * INTO v_receipt;

  INSERT INTO public.receipt_items (receipt_id, product_id, quantity, unit_selling_price_kobo, selected_color)
  SELECT v_receipt.id, agg.product_id, agg.qty, p.selling_price_kobo, agg.selected_color
  FROM (
    SELECT
      (elem->>'product_id')::uuid AS product_id,
      trim(COALESCE(elem->>'selected_color', '')) AS selected_color,
      SUM((elem->>'quantity')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid, trim(COALESCE(elem->>'selected_color', ''))
  ) agg
  JOIN public.products p ON p.id = agg.product_id;

  IF p_amount_paid_kobo > 0 THEN
    INSERT INTO public.payments (
      receipt_id, branch_id, amount_kobo, method, reference, status, created_by
    ) VALUES (
      v_receipt.id, p_branch_id, p_amount_paid_kobo, p_payment_method, trim(COALESCE(p_payment_reference, '')), 'pending', v_staff_id
    );
  END IF;

  RETURN jsonb_build_object(
    'receipt_id', v_receipt.id,
    'receipt_number', v_receipt.receipt_number,
    'status', v_receipt.status,
    'total_kobo', v_receipt.total_kobo,
    'pending_payment_kobo', p_amount_paid_kobo,
    'confirmed_paid_kobo', 0,
    'balance_kobo', v_receipt.total_kobo,
    'created_at', v_receipt.created_at
  );
END;
$$;

-- Include selected_color in get_receipt_detail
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
    'selected_color', ri.selected_color,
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
