-- Starlight De Prince — Stage 2: Products, CSV Import, Stock Calculation & Atomic Receipt Creation

-- 1. Live branch stock calculation from movements ledger & uncollected receipt items
CREATE OR REPLACE FUNCTION public.get_branch_stock(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  branch_id uuid,
  product_id uuid,
  on_hand integer,
  sold_not_collected integer,
  available_stock integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role;
  v_staff_branch uuid;
  v_target_branch uuid;
BEGIN
  IF NOT (SELECT private.is_active_staff()) THEN
    RAISE EXCEPTION 'Forbidden: active staff account required';
  END IF;

  v_role := (SELECT private.current_staff_role());
  v_staff_branch := (SELECT private.current_staff_branch_id());

  IF v_role IN ('owner', 'manager') THEN
    v_target_branch := p_branch_id;
  ELSE
    v_target_branch := v_staff_branch;
  END IF;

  RETURN QUERY
  WITH branches_scope AS (
    SELECT b.id
    FROM public.branches b
    WHERE b.is_active = true
      AND (v_target_branch IS NULL OR b.id = v_target_branch)
  ),
  movements AS (
    SELECT sm.branch_id, sm.product_id, COALESCE(SUM(sm.quantity_delta), 0)::integer AS qty_on_hand
    FROM public.stock_movements sm
    JOIN branches_scope bs ON bs.id = sm.branch_id
    GROUP BY sm.branch_id, sm.product_id
  ),
  released_per_item AS (
    SELECT ci.receipt_item_id, COALESCE(SUM(ci.quantity_released), 0)::integer AS qty_released
    FROM public.collection_items ci
    GROUP BY ci.receipt_item_id
  ),
  uncollected AS (
    SELECT
      r.branch_id,
      ri.product_id,
      COALESCE(SUM(GREATEST(ri.quantity - COALESCE(rpi.qty_released, 0), 0)), 0)::integer AS qty_uncollected
    FROM public.receipt_items ri
    JOIN public.receipts r ON r.id = ri.receipt_id
    JOIN branches_scope bs ON bs.id = r.branch_id
    LEFT JOIN released_per_item rpi ON rpi.receipt_item_id = ri.id
    WHERE r.status <> 'cancelled'
    GROUP BY r.branch_id, ri.product_id
  )
  SELECT
    bs.id AS branch_id,
    p.id AS product_id,
    COALESCE(m.qty_on_hand, 0) AS on_hand,
    COALESCE(u.qty_uncollected, 0) AS sold_not_collected,
    (COALESCE(m.qty_on_hand, 0) - COALESCE(u.qty_uncollected, 0))::integer AS available_stock
  FROM branches_scope bs
  CROSS JOIN public.products p
  LEFT JOIN movements m ON m.branch_id = bs.id AND m.product_id = p.id
  LEFT JOIN uncollected u ON u.branch_id = bs.id AND u.product_id = p.id
  WHERE p.is_active = true;
END;
$$;

REVOKE ALL ON FUNCTION public.get_branch_stock(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_branch_stock(uuid) TO authenticated;

-- 2. Owner-only product + cost price upsert (with optional opening stock movement)
CREATE OR REPLACE FUNCTION public.upsert_product_with_cost(
  p_product_id uuid DEFAULT NULL,
  p_sku text DEFAULT '',
  p_name text DEFAULT '',
  p_board_type text DEFAULT '',
  p_brand text DEFAULT '',
  p_length_mm integer DEFAULT 2440,
  p_width_mm integer DEFAULT 1220,
  p_thickness_mm numeric DEFAULT 18,
  p_grade text DEFAULT 'A',
  p_origin public.product_origin DEFAULT 'local',
  p_selling_price_kobo bigint DEFAULT 0,
  p_cost_price_kobo bigint DEFAULT 0,
  p_low_stock_level integer DEFAULT 10,
  p_image_url text DEFAULT '',
  p_is_active boolean DEFAULT true,
  p_opening_stock integer DEFAULT 0,
  p_branch_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid;
  v_role public.staff_role;
  v_product_id uuid;
  v_clean_sku text := upper(trim(p_sku));
BEGIN
  v_role := (SELECT private.current_staff_role());
  v_staff_id := (SELECT private.current_staff_id());

  IF v_role IS DISTINCT FROM 'owner' OR v_staff_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: only active Owners can create or update products and prices';
  END IF;

  IF char_length(v_clean_sku) < 2 THEN
    RAISE EXCEPTION 'SKU must be at least 2 characters';
  END IF;
  IF char_length(trim(p_name)) < 2 THEN
    RAISE EXCEPTION 'Product name is required';
  END IF;
  IF p_selling_price_kobo < 0 OR p_cost_price_kobo < 0 THEN
    RAISE EXCEPTION 'Prices cannot be negative';
  END IF;

  IF p_product_id IS NULL THEN
    INSERT INTO public.products (
      sku, name, board_type, brand, length_mm, width_mm, thickness_mm,
      grade, origin, selling_price_kobo, low_stock_level, image_url, is_active
    ) VALUES (
      v_clean_sku, trim(p_name), trim(p_board_type), trim(p_brand),
      p_length_mm, p_width_mm, p_thickness_mm, trim(p_grade), p_origin,
      p_selling_price_kobo, p_low_stock_level, trim(p_image_url), p_is_active
    )
    RETURNING id INTO v_product_id;

    INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
    VALUES (v_product_id, p_cost_price_kobo, v_staff_id);

    IF p_opening_stock > 0 THEN
      IF p_branch_id IS NULL THEN
        RAISE EXCEPTION 'Branch is required when recording opening stock';
      END IF;
      INSERT INTO public.stock_movements (
        branch_id, product_id, movement_type, quantity_delta, reference_type, reason, created_by
      ) VALUES (
        p_branch_id, v_product_id, 'opening', p_opening_stock, 'product_create', 'Opening stock on product creation', v_staff_id
      );
    END IF;
  ELSE
    UPDATE public.products
    SET
      sku = v_clean_sku,
      name = trim(p_name),
      board_type = trim(p_board_type),
      brand = trim(p_brand),
      length_mm = p_length_mm,
      width_mm = p_width_mm,
      thickness_mm = p_thickness_mm,
      grade = trim(p_grade),
      origin = p_origin,
      selling_price_kobo = p_selling_price_kobo,
      low_stock_level = p_low_stock_level,
      image_url = CASE WHEN trim(p_image_url) <> '' THEN trim(p_image_url) ELSE image_url END,
      is_active = p_is_active
    WHERE id = p_product_id
    RETURNING id INTO v_product_id;

    IF v_product_id IS NULL THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
    VALUES (v_product_id, p_cost_price_kobo, v_staff_id)
    ON CONFLICT (product_id) DO UPDATE
    SET cost_price_kobo = EXCLUDED.cost_price_kobo,
        updated_by = EXCLUDED.updated_by;
  END IF;

  RETURN v_product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_product_with_cost(
  uuid, text, text, text, text, integer, integer, numeric, text, public.product_origin, bigint, bigint, integer, text, boolean, integer, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_product_with_cost(
  uuid, text, text, text, text, integer, integer, numeric, text, public.product_origin, bigint, bigint, integer, text, boolean, integer, uuid
) TO authenticated;

-- 3. Owner-only CSV Import for products + opening stock
CREATE OR REPLACE FUNCTION public.import_products_csv(
  p_branch_id uuid,
  p_rows jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid;
  v_role public.staff_role;
  v_row jsonb;
  v_sku text;
  v_product_id uuid;
  v_origin public.product_origin;
  v_opening integer;
  v_imported integer := 0;
  v_stock_added integer := 0;
BEGIN
  v_role := (SELECT private.current_staff_role());
  v_staff_id := (SELECT private.current_staff_id());

  IF v_role IS DISTINCT FROM 'owner' OR v_staff_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: only active Owners can import products';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'CSV rows array cannot be empty';
  END IF;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_sku := upper(trim(COALESCE(v_row->>'sku', '')));
    IF char_length(v_sku) < 2 THEN
      RAISE EXCEPTION 'Invalid SKU in CSV row: %', v_row;
    END IF;

    v_origin := CASE
      WHEN lower(trim(COALESCE(v_row->>'origin', 'local'))) = 'imported' THEN 'imported'::public.product_origin
      ELSE 'local'::public.product_origin
    END;

    INSERT INTO public.products (
      sku, name, board_type, brand, length_mm, width_mm, thickness_mm,
      grade, origin, selling_price_kobo, low_stock_level, is_active
    ) VALUES (
      v_sku,
      trim(v_row->>'name'),
      trim(v_row->>'board_type'),
      trim(COALESCE(v_row->>'brand', '')),
      (v_row->>'length_mm')::integer,
      (v_row->>'width_mm')::integer,
      (v_row->>'thickness_mm')::numeric,
      trim(COALESCE(NULLIF(v_row->>'grade', ''), 'A')),
      v_origin,
      (v_row->>'selling_price_kobo')::bigint,
      COALESCE((v_row->>'low_stock_level')::integer, 10),
      true
    )
    ON CONFLICT (sku) DO UPDATE SET
      name = EXCLUDED.name,
      board_type = EXCLUDED.board_type,
      brand = EXCLUDED.brand,
      length_mm = EXCLUDED.length_mm,
      width_mm = EXCLUDED.width_mm,
      thickness_mm = EXCLUDED.thickness_mm,
      grade = EXCLUDED.grade,
      origin = EXCLUDED.origin,
      selling_price_kobo = EXCLUDED.selling_price_kobo,
      low_stock_level = EXCLUDED.low_stock_level
    RETURNING id INTO v_product_id;

    INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
    VALUES (v_product_id, COALESCE((v_row->>'cost_price_kobo')::bigint, 0), v_staff_id)
    ON CONFLICT (product_id) DO UPDATE SET
      cost_price_kobo = EXCLUDED.cost_price_kobo,
      updated_by = EXCLUDED.updated_by;

    v_opening := COALESCE((v_row->>'opening_stock')::integer, 0);
    IF v_opening > 0 THEN
      IF p_branch_id IS NULL THEN
        RAISE EXCEPTION 'Select a target branch for CSV opening stock';
      END IF;
      INSERT INTO public.stock_movements (
        branch_id, product_id, movement_type, quantity_delta, reference_type, reason, created_by
      ) VALUES (
        p_branch_id, v_product_id, 'opening', v_opening, 'csv_import', 'CSV import opening stock', v_staff_id
      );
      v_stock_added := v_stock_added + v_opening;
    END IF;

    v_imported := v_imported + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'products_processed', v_imported,
    'opening_units_added', v_stock_added
  );
END;
$$;

REVOKE ALL ON FUNCTION public.import_products_csv(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_products_csv(uuid, jsonb) TO authenticated;

-- 4. Atomic Staff Receipt Creation (server pricing, stock reservation check, sequential number)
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

  IF v_staff_id IS NULL OR v_role NOT IN ('sales', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Sales, Manager, or Owner can create receipts';
  END IF;

  IF v_role = 'sales' AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: Sales staff can only create receipts in their assigned branch';
  END IF;

  -- Idempotency check for retries / offline sync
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

  -- Aggregate quantities per product and lock deterministically to prevent oversell races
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
    branch_id,
    customer_id,
    source,
    status,
    total_kobo,
    is_credit_sale,
    credit_approved_by,
    credit_approved_at,
    client_offline_id,
    created_by
  ) VALUES (
    p_branch_id,
    p_customer_id,
    'staff',
    v_receipt_status,
    v_total_kobo,
    p_is_credit_sale,
    CASE WHEN p_is_credit_sale THEN v_staff_id ELSE NULL END,
    CASE WHEN p_is_credit_sale THEN now() ELSE NULL END,
    p_client_offline_id,
    v_staff_id
  )
  RETURNING * INTO v_receipt;

  INSERT INTO public.receipt_items (receipt_id, product_id, quantity, unit_selling_price_kobo)
  SELECT
    v_receipt.id,
    agg.product_id,
    agg.qty,
    p.selling_price_kobo
  FROM (
    SELECT
      (elem->>'product_id')::uuid AS product_id,
      SUM((elem->>'quantity')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid
  ) agg
  JOIN public.products p ON p.id = agg.product_id;

  IF p_amount_paid_kobo > 0 THEN
    INSERT INTO public.payments (
      receipt_id,
      branch_id,
      amount_kobo,
      method,
      reference,
      status,
      created_by
    ) VALUES (
      v_receipt.id,
      p_branch_id,
      p_amount_paid_kobo,
      p_payment_method,
      trim(COALESCE(p_payment_reference, '')),
      'pending',
      v_staff_id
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

REVOKE ALL ON FUNCTION public.create_staff_receipt(
  uuid, uuid, jsonb, bigint, public.payment_method, text, boolean, boolean, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_staff_receipt(
  uuid, uuid, jsonb, bigint, public.payment_method, text, boolean, boolean, uuid
) TO authenticated;

-- 5. Searchable Receipt List & Detailed Receipt View (respects branch & role boundaries)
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
    s.full_name AS created_by_name,
    r.created_at
  FROM public.receipts r
  JOIN public.branches b ON b.id = r.branch_id
  JOIN public.staff s ON s.id = r.created_by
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

REVOKE ALL ON FUNCTION public.list_receipts(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_receipts(text, text, uuid) TO authenticated;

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
    s.full_name AS created_by_name
  INTO v_rec
  FROM public.receipts r
  JOIN public.branches b ON b.id = r.branch_id
  JOIN public.staff s ON s.id = r.created_by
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

REVOKE ALL ON FUNCTION public.get_receipt_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_receipt_detail(uuid) TO authenticated;
