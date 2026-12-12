-- Starlight De Prince — Stage 11: Real Product Catalog (text thickness, variant, nullable size/price, unique key)

-- 1. Schema updates on products & product_costs
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS variant text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS thickness text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS size text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS details_confirmed boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_on_website boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS colors text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.products
  ALTER COLUMN length_mm DROP NOT NULL,
  ALTER COLUMN width_mm DROP NOT NULL,
  ALTER COLUMN thickness_mm DROP NOT NULL,
  ALTER COLUMN selling_price_kobo DROP NOT NULL,
  ALTER COLUMN grade SET DEFAULT '',
  ALTER COLUMN low_stock_level SET DEFAULT 0,
  ALTER COLUMN show_on_website SET DEFAULT false;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_length_mm_check;
ALTER TABLE public.products ADD CONSTRAINT products_length_mm_check CHECK (length_mm IS NULL OR length_mm > 0);
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_width_mm_check;
ALTER TABLE public.products ADD CONSTRAINT products_width_mm_check CHECK (width_mm IS NULL OR width_mm > 0);
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_thickness_mm_check;
ALTER TABLE public.products ADD CONSTRAINT products_thickness_mm_check CHECK (thickness_mm IS NULL OR thickness_mm > 0);
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_selling_price_kobo_check;
ALTER TABLE public.products ADD CONSTRAINT products_selling_price_kobo_check CHECK (selling_price_kobo IS NULL OR selling_price_kobo >= 0);

ALTER TABLE public.product_costs
  ALTER COLUMN cost_price_kobo DROP NOT NULL;
ALTER TABLE public.product_costs DROP CONSTRAINT IF EXISTS product_costs_cost_price_kobo_check;
ALTER TABLE public.product_costs ADD CONSTRAINT product_costs_cost_price_kobo_check CHECK (cost_price_kobo IS NULL OR cost_price_kobo >= 0);

-- Unique key on (board_type, variant, thickness, size) — idempotent
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_products_type_variant_thickness_size'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT uq_products_type_variant_thickness_size
      UNIQUE (board_type, variant, thickness, size);
  END IF;
END $$;

-- 2. Seed the 11 Starlight De Prince products idempotently (no invented prices, stock, brands, or sizes)
INSERT INTO public.products (
  sku, name, board_type, variant, thickness, size, details_confirmed,
  brand, length_mm, width_mm, thickness_mm, grade, origin,
  selling_price_kobo, low_stock_level, show_on_website, is_active
) VALUES
  ('MDF-34IN', 'MDF 3/4 inch',      'MDF',       '',         '3/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('MDF-BASE', 'MDF',               'MDF',       '',         '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('MDF-HG',   'MDF H/G',           'MDF',       'H/G',      '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-STR',  'HDF straight',      'HDF',       'straight', '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-BLK',  'HDF block',         'HDF',       'block',    '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-34IN', 'HDF 3/4 inch',      'HDF',       '',         '3/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-HG',   'HDF H/G',           'HDF',       'H/G',      '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('PLY-12IN', 'Plywood 1/2 inch',  'Plywood',   '',         '1/2 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('PLY-34IN', 'Plywood 3/4 inch',  'Plywood',   '',         '3/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('BKB-14IN', 'Backboard 1/4 inch','Backboard', '',         '1/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('BKB-5MM',  'Backboard 5mm',     'Backboard', '',         '5mm',      '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true)
ON CONFLICT (board_type, variant, thickness, size) DO NOTHING;

-- 3. Website visibility: never publish a product without a selling price
CREATE OR REPLACE FUNCTION public.set_product_website_visibility(
  p_product_id uuid,
  p_show_on_website boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_price bigint;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only active Owners or Managers can change product website visibility';
  END IF;

  SELECT selling_price_kobo INTO v_price FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found';
  END IF;

  IF p_show_on_website AND (v_price IS NULL OR v_price <= 0) THEN
    RAISE EXCEPTION 'Cannot publish product on the website until a selling price is entered';
  END IF;

  UPDATE public.products
  SET show_on_website = p_show_on_website
  WHERE id = p_product_id;
END;
$$;

-- 4. Public catalog: only published products WITH a positive selling price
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
      AND p.show_on_website = true
      AND p.selling_price_kobo IS NOT NULL
      AND p.selling_price_kobo > 0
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
        'variant', p.variant,
        'thickness', p.thickness,
        'size', p.size,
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
      WHERE p.is_active = true
        AND p.show_on_website = true
        AND p.selling_price_kobo IS NOT NULL
        AND p.selling_price_kobo > 0
    ), '[]'::jsonb)
  );
$$;

-- 5. Fast product create/update (Owner or Manager) supporting text thickness, variant, size, nullable price
CREATE OR REPLACE FUNCTION public.upsert_product_catalog_v2(
  p_product_id uuid DEFAULT NULL,
  p_sku text DEFAULT '',
  p_name text DEFAULT '',
  p_board_type text DEFAULT '',
  p_variant text DEFAULT '',
  p_thickness text DEFAULT '',
  p_size text DEFAULT '',
  p_origin public.product_origin DEFAULT 'local',
  p_selling_price_kobo bigint DEFAULT NULL,
  p_cost_price_kobo bigint DEFAULT NULL,
  p_low_stock_level integer DEFAULT 0,
  p_image_url text DEFAULT '',
  p_show_on_website boolean DEFAULT false,
  p_details_confirmed boolean DEFAULT true,
  p_opening_stock integer DEFAULT 0,
  p_branch_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_product_id uuid;
  v_type text := trim(COALESCE(p_board_type, ''));
  v_variant text := trim(COALESCE(p_variant, ''));
  v_thickness text := trim(COALESCE(p_thickness, ''));
  v_size text := trim(COALESCE(p_size, ''));
  v_name text := trim(COALESCE(p_name, ''));
  v_sku text := upper(trim(COALESCE(p_sku, '')));
  v_publish boolean := COALESCE(p_show_on_website, false);
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only active Owners or Managers can manage catalog products';
  END IF;

  IF char_length(v_type) < 2 THEN
    RAISE EXCEPTION 'Board type is required';
  END IF;

  IF v_name = '' THEN
    v_name := trim(v_type || CASE WHEN v_variant <> '' THEN ' ' || v_variant ELSE '' END || CASE WHEN v_thickness <> '' THEN ' ' || v_thickness ELSE '' END);
  END IF;

  IF v_sku = '' THEN
    v_sku := upper(regexp_replace(v_type || '-' || COALESCE(NULLIF(v_variant, ''), 'STD') || '-' || COALESCE(NULLIF(v_thickness, ''), 'TBD') || '-' || substr(gen_random_uuid()::text, 1, 4), '[^A-Za-z0-9-]+', '', 'g'));
    v_sku := left(v_sku, 40);
  END IF;

  IF p_selling_price_kobo IS NOT NULL AND p_selling_price_kobo < 0 THEN
    RAISE EXCEPTION 'Selling price cannot be negative';
  END IF;
  IF p_cost_price_kobo IS NOT NULL AND p_cost_price_kobo < 0 THEN
    RAISE EXCEPTION 'Cost price cannot be negative';
  END IF;
  IF v_publish AND (p_selling_price_kobo IS NULL OR p_selling_price_kobo <= 0) THEN
    v_publish := false;
  END IF;

  IF p_product_id IS NULL THEN
    INSERT INTO public.products (
      sku, name, board_type, variant, thickness, size, details_confirmed,
      brand, length_mm, width_mm, thickness_mm, grade, origin,
      selling_price_kobo, low_stock_level, image_url, show_on_website, is_active
    ) VALUES (
      v_sku, v_name, v_type, v_variant, v_thickness, v_size, (v_thickness <> '' AND p_details_confirmed),
      '', NULL, NULL, NULL, '', p_origin,
      p_selling_price_kobo, GREATEST(COALESCE(p_low_stock_level, 0), 0), trim(COALESCE(p_image_url, '')), v_publish, true
    )
    ON CONFLICT (board_type, variant, thickness, size) DO UPDATE SET
      name = EXCLUDED.name,
      origin = EXCLUDED.origin,
      selling_price_kobo = COALESCE(EXCLUDED.selling_price_kobo, public.products.selling_price_kobo),
      low_stock_level = EXCLUDED.low_stock_level,
      show_on_website = CASE WHEN COALESCE(EXCLUDED.selling_price_kobo, public.products.selling_price_kobo) > 0 THEN EXCLUDED.show_on_website ELSE false END,
      details_confirmed = (EXCLUDED.thickness <> '' AND p_details_confirmed)
    RETURNING id INTO v_product_id;

    IF p_cost_price_kobo IS NOT NULL THEN
      INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
      VALUES (v_product_id, p_cost_price_kobo, v_staff_id)
      ON CONFLICT (product_id) DO UPDATE SET
        cost_price_kobo = EXCLUDED.cost_price_kobo,
        updated_by = EXCLUDED.updated_by;
    END IF;

    IF COALESCE(p_opening_stock, 0) > 0 THEN
      IF p_branch_id IS NULL THEN
        RAISE EXCEPTION 'Branch is required when recording opening stock';
      END IF;
      INSERT INTO public.stock_movements (
        branch_id, product_id, movement_type, quantity_delta, reference_type, reason, created_by
      ) VALUES (
        p_branch_id, v_product_id, 'opening', p_opening_stock, 'product_create', 'Opening stock on product setup', v_staff_id
      );
    END IF;
  ELSE
    UPDATE public.products
    SET
      sku = v_sku,
      name = v_name,
      board_type = v_type,
      variant = v_variant,
      thickness = v_thickness,
      size = v_size,
      details_confirmed = (v_thickness <> '' AND p_details_confirmed),
      origin = p_origin,
      selling_price_kobo = p_selling_price_kobo,
      low_stock_level = GREATEST(COALESCE(p_low_stock_level, 0), 0),
      image_url = CASE WHEN trim(COALESCE(p_image_url, '')) <> '' THEN trim(p_image_url) ELSE image_url END,
      show_on_website = v_publish
    WHERE id = p_product_id
    RETURNING id INTO v_product_id;

    IF v_product_id IS NULL THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    IF p_cost_price_kobo IS NOT NULL THEN
      INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
      VALUES (v_product_id, p_cost_price_kobo, v_staff_id)
      ON CONFLICT (product_id) DO UPDATE SET
        cost_price_kobo = EXCLUDED.cost_price_kobo,
        updated_by = EXCLUDED.updated_by;
    END IF;
  END IF;

  RETURN v_product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_product_catalog_v2(
  uuid, text, text, text, text, text, text, public.product_origin, bigint, bigint, integer, text, boolean, boolean, integer, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_product_catalog_v2(
  uuid, text, text, text, text, text, text, public.product_origin, bigint, bigint, integer, text, boolean, boolean, integer, uuid
) TO authenticated;

-- 6. CSV Import v2 (Owner or Manager, supports type/variant/thickness/size/nullable prices + opening stock ledger)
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
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_row jsonb;
  v_sku text;
  v_type text;
  v_variant text;
  v_thickness text;
  v_size text;
  v_name text;
  v_product_id uuid;
  v_origin public.product_origin;
  v_selling bigint;
  v_cost bigint;
  v_opening integer;
  v_imported integer := 0;
  v_stock_added integer := 0;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only active Owners or Managers can import products';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'CSV rows array cannot be empty';
  END IF;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_type := trim(COALESCE(v_row->>'board_type', v_row->>'type', ''));
    IF char_length(v_type) < 2 THEN
      RAISE EXCEPTION 'Invalid board_type in CSV row: %', v_row;
    END IF;
    v_variant := trim(COALESCE(v_row->>'variant', ''));
    v_thickness := trim(COALESCE(v_row->>'thickness', ''));
    v_size := trim(COALESCE(v_row->>'size', ''));
    v_name := trim(COALESCE(NULLIF(v_row->>'name', ''), v_type || CASE WHEN v_variant <> '' THEN ' ' || v_variant ELSE '' END || CASE WHEN v_thickness <> '' THEN ' ' || v_thickness ELSE '' END));
    v_sku := upper(trim(COALESCE(NULLIF(v_row->>'sku', ''), regexp_replace(v_type || '-' || COALESCE(NULLIF(v_variant, ''), 'STD') || '-' || COALESCE(NULLIF(v_thickness, ''), 'TBD') || '-' || substr(gen_random_uuid()::text, 1, 4), '[^A-Za-z0-9-]+', '', 'g'))));
    v_sku := left(v_sku, 40);

    v_origin := CASE
      WHEN lower(trim(COALESCE(v_row->>'origin', 'local'))) = 'imported' THEN 'imported'::public.product_origin
      ELSE 'local'::public.product_origin
    END;

    v_selling := CASE WHEN NULLIF(trim(COALESCE(v_row->>'selling_price_kobo', '')), '') IS NULL THEN NULL ELSE (v_row->>'selling_price_kobo')::bigint END;
    v_cost := CASE WHEN NULLIF(trim(COALESCE(v_row->>'cost_price_kobo', '')), '') IS NULL THEN NULL ELSE (v_row->>'cost_price_kobo')::bigint END;

    INSERT INTO public.products (
      sku, name, board_type, variant, thickness, size, details_confirmed,
      brand, length_mm, width_mm, thickness_mm, grade, origin,
      selling_price_kobo, low_stock_level, show_on_website, is_active
    ) VALUES (
      v_sku, v_name, v_type, v_variant, v_thickness, v_size, (v_thickness <> ''),
      trim(COALESCE(v_row->>'brand', '')), NULL, NULL, NULL, '', v_origin,
      v_selling, COALESCE((v_row->>'low_stock_level')::integer, 0),
      (v_selling IS NOT NULL AND v_selling > 0 AND COALESCE((v_row->>'show_on_website')::boolean, false)),
      true
    )
    ON CONFLICT (board_type, variant, thickness, size) DO UPDATE SET
      name = EXCLUDED.name,
      origin = EXCLUDED.origin,
      selling_price_kobo = COALESCE(EXCLUDED.selling_price_kobo, public.products.selling_price_kobo),
      low_stock_level = EXCLUDED.low_stock_level,
      details_confirmed = (EXCLUDED.thickness <> '')
    RETURNING id INTO v_product_id;

    IF v_cost IS NOT NULL THEN
      INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
      VALUES (v_product_id, v_cost, v_staff_id)
      ON CONFLICT (product_id) DO UPDATE SET
        cost_price_kobo = EXCLUDED.cost_price_kobo,
        updated_by = EXCLUDED.updated_by;
    END IF;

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

-- 7. Block selling any product with NULL or zero selling_price_kobo in create_staff_receipt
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

    IF v_prod.selling_price_kobo IS NULL OR v_prod.selling_price_kobo <= 0 THEN
      RAISE EXCEPTION 'Product "%" has no selling price set and cannot be sold yet', v_prod.name;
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

-- 8. Safe dimensions string in get_receipt_detail when size/thickness_mm are NULL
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
    'dimensions', COALESCE(NULLIF(trim(p.size || ' ' || p.thickness), ''), COALESCE(p.length_mm::text || 'x' || p.width_mm::text || 'x' || p.thickness_mm::text || 'mm', '')),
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
-- Starlight De Prince — Stage 11: Real Product Catalog (text thickness, variant, nullable size/price, unique key)

-- 1. Schema updates on products & product_costs
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS variant text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS thickness text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS size text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS details_confirmed boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_on_website boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS colors text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.products
  ALTER COLUMN length_mm DROP NOT NULL,
  ALTER COLUMN width_mm DROP NOT NULL,
  ALTER COLUMN thickness_mm DROP NOT NULL,
  ALTER COLUMN selling_price_kobo DROP NOT NULL,
  ALTER COLUMN grade SET DEFAULT '',
  ALTER COLUMN low_stock_level SET DEFAULT 0,
  ALTER COLUMN show_on_website SET DEFAULT false;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_length_mm_check;
ALTER TABLE public.products ADD CONSTRAINT products_length_mm_check CHECK (length_mm IS NULL OR length_mm > 0);
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_width_mm_check;
ALTER TABLE public.products ADD CONSTRAINT products_width_mm_check CHECK (width_mm IS NULL OR width_mm > 0);
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_thickness_mm_check;
ALTER TABLE public.products ADD CONSTRAINT products_thickness_mm_check CHECK (thickness_mm IS NULL OR thickness_mm > 0);
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_selling_price_kobo_check;
ALTER TABLE public.products ADD CONSTRAINT products_selling_price_kobo_check CHECK (selling_price_kobo IS NULL OR selling_price_kobo >= 0);

ALTER TABLE public.product_costs
  ALTER COLUMN cost_price_kobo DROP NOT NULL;
ALTER TABLE public.product_costs DROP CONSTRAINT IF EXISTS product_costs_cost_price_kobo_check;
ALTER TABLE public.product_costs ADD CONSTRAINT product_costs_cost_price_kobo_check CHECK (cost_price_kobo IS NULL OR cost_price_kobo >= 0);

-- Unique key on (board_type, variant, thickness, size) — idempotent
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_products_type_variant_thickness_size'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT uq_products_type_variant_thickness_size
      UNIQUE (board_type, variant, thickness, size);
  END IF;
END $$;

-- 2. Seed the 11 Starlight De Prince products idempotently (no invented prices, stock, brands, or sizes)
INSERT INTO public.products (
  sku, name, board_type, variant, thickness, size, details_confirmed,
  brand, length_mm, width_mm, thickness_mm, grade, origin,
  selling_price_kobo, low_stock_level, show_on_website, is_active
) VALUES
  ('MDF-34IN', 'MDF 3/4 inch',      'MDF',       '',         '3/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('MDF-BASE', 'MDF',               'MDF',       '',         '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('MDF-HG',   'MDF H/G',           'MDF',       'H/G',      '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-STR',  'HDF straight',      'HDF',       'straight', '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-BLK',  'HDF block',         'HDF',       'block',    '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-34IN', 'HDF 3/4 inch',      'HDF',       '',         '3/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('HDF-HG',   'HDF H/G',           'HDF',       'H/G',      '',         '', false, '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('PLY-12IN', 'Plywood 1/2 inch',  'Plywood',   '',         '1/2 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('PLY-34IN', 'Plywood 3/4 inch',  'Plywood',   '',         '3/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('BKB-14IN', 'Backboard 1/4 inch','Backboard', '',         '1/4 inch', '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true),
  ('BKB-5MM',  'Backboard 5mm',     'Backboard', '',         '5mm',      '', true,  '', NULL, NULL, NULL, '', 'local', NULL, 0, false, true)
ON CONFLICT (board_type, variant, thickness, size) DO NOTHING;

-- 3. Website visibility: never publish a product without a selling price
CREATE OR REPLACE FUNCTION public.set_product_website_visibility(
  p_product_id uuid,
  p_show_on_website boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_price bigint;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only active Owners or Managers can change product website visibility';
  END IF;

  SELECT selling_price_kobo INTO v_price FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found';
  END IF;

  IF p_show_on_website AND (v_price IS NULL OR v_price <= 0) THEN
    RAISE EXCEPTION 'Cannot publish product on the website until a selling price is entered';
  END IF;

  UPDATE public.products
  SET show_on_website = p_show_on_website
  WHERE id = p_product_id;
END;
$$;

-- 4. Public catalog: only published products WITH a positive selling price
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
      AND p.show_on_website = true
      AND p.selling_price_kobo IS NOT NULL
      AND p.selling_price_kobo > 0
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
        'variant', p.variant,
        'thickness', p.thickness,
        'size', p.size,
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
      WHERE p.is_active = true
        AND p.show_on_website = true
        AND p.selling_price_kobo IS NOT NULL
        AND p.selling_price_kobo > 0
    ), '[]'::jsonb)
  );
$$;

-- 5. Fast product create/update (Owner or Manager) supporting text thickness, variant, size, nullable price
CREATE OR REPLACE FUNCTION public.upsert_product_catalog_v2(
  p_product_id uuid DEFAULT NULL,
  p_sku text DEFAULT '',
  p_name text DEFAULT '',
  p_board_type text DEFAULT '',
  p_variant text DEFAULT '',
  p_thickness text DEFAULT '',
  p_size text DEFAULT '',
  p_origin public.product_origin DEFAULT 'local',
  p_selling_price_kobo bigint DEFAULT NULL,
  p_cost_price_kobo bigint DEFAULT NULL,
  p_low_stock_level integer DEFAULT 0,
  p_image_url text DEFAULT '',
  p_show_on_website boolean DEFAULT false,
  p_details_confirmed boolean DEFAULT true,
  p_opening_stock integer DEFAULT 0,
  p_branch_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_product_id uuid;
  v_type text := trim(COALESCE(p_board_type, ''));
  v_variant text := trim(COALESCE(p_variant, ''));
  v_thickness text := trim(COALESCE(p_thickness, ''));
  v_size text := trim(COALESCE(p_size, ''));
  v_name text := trim(COALESCE(p_name, ''));
  v_sku text := upper(trim(COALESCE(p_sku, '')));
  v_publish boolean := COALESCE(p_show_on_website, false);
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only active Owners or Managers can manage catalog products';
  END IF;

  IF char_length(v_type) < 2 THEN
    RAISE EXCEPTION 'Board type is required';
  END IF;

  IF v_name = '' THEN
    v_name := trim(v_type || CASE WHEN v_variant <> '' THEN ' ' || v_variant ELSE '' END || CASE WHEN v_thickness <> '' THEN ' ' || v_thickness ELSE '' END);
  END IF;

  IF v_sku = '' THEN
    v_sku := upper(regexp_replace(v_type || '-' || COALESCE(NULLIF(v_variant, ''), 'STD') || '-' || COALESCE(NULLIF(v_thickness, ''), 'TBD') || '-' || substr(gen_random_uuid()::text, 1, 4), '[^A-Za-z0-9-]+', '', 'g'));
    v_sku := left(v_sku, 40);
  END IF;

  IF p_selling_price_kobo IS NOT NULL AND p_selling_price_kobo < 0 THEN
    RAISE EXCEPTION 'Selling price cannot be negative';
  END IF;
  IF p_cost_price_kobo IS NOT NULL AND p_cost_price_kobo < 0 THEN
    RAISE EXCEPTION 'Cost price cannot be negative';
  END IF;
  IF v_publish AND (p_selling_price_kobo IS NULL OR p_selling_price_kobo <= 0) THEN
    v_publish := false;
  END IF;

  IF p_product_id IS NULL THEN
    INSERT INTO public.products (
      sku, name, board_type, variant, thickness, size, details_confirmed,
      brand, length_mm, width_mm, thickness_mm, grade, origin,
      selling_price_kobo, low_stock_level, image_url, show_on_website, is_active
    ) VALUES (
      v_sku, v_name, v_type, v_variant, v_thickness, v_size, (v_thickness <> '' AND p_details_confirmed),
      '', NULL, NULL, NULL, '', p_origin,
      p_selling_price_kobo, GREATEST(COALESCE(p_low_stock_level, 0), 0), trim(COALESCE(p_image_url, '')), v_publish, true
    )
    ON CONFLICT (board_type, variant, thickness, size) DO UPDATE SET
      name = EXCLUDED.name,
      origin = EXCLUDED.origin,
      selling_price_kobo = COALESCE(EXCLUDED.selling_price_kobo, public.products.selling_price_kobo),
      low_stock_level = EXCLUDED.low_stock_level,
      show_on_website = CASE WHEN COALESCE(EXCLUDED.selling_price_kobo, public.products.selling_price_kobo) > 0 THEN EXCLUDED.show_on_website ELSE false END,
      details_confirmed = (EXCLUDED.thickness <> '' AND p_details_confirmed)
    RETURNING id INTO v_product_id;

    IF p_cost_price_kobo IS NOT NULL THEN
      INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
      VALUES (v_product_id, p_cost_price_kobo, v_staff_id)
      ON CONFLICT (product_id) DO UPDATE SET
        cost_price_kobo = EXCLUDED.cost_price_kobo,
        updated_by = EXCLUDED.updated_by;
    END IF;

    IF COALESCE(p_opening_stock, 0) > 0 THEN
      IF p_branch_id IS NULL THEN
        RAISE EXCEPTION 'Branch is required when recording opening stock';
      END IF;
      INSERT INTO public.stock_movements (
        branch_id, product_id, movement_type, quantity_delta, reference_type, reason, created_by
      ) VALUES (
        p_branch_id, v_product_id, 'opening', p_opening_stock, 'product_create', 'Opening stock on product setup', v_staff_id
      );
    END IF;
  ELSE
    UPDATE public.products
    SET
      sku = v_sku,
      name = v_name,
      board_type = v_type,
      variant = v_variant,
      thickness = v_thickness,
      size = v_size,
      details_confirmed = (v_thickness <> '' AND p_details_confirmed),
      origin = p_origin,
      selling_price_kobo = p_selling_price_kobo,
      low_stock_level = GREATEST(COALESCE(p_low_stock_level, 0), 0),
      image_url = CASE WHEN trim(COALESCE(p_image_url, '')) <> '' THEN trim(p_image_url) ELSE image_url END,
      show_on_website = v_publish
    WHERE id = p_product_id
    RETURNING id INTO v_product_id;

    IF v_product_id IS NULL THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    IF p_cost_price_kobo IS NOT NULL THEN
      INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
      VALUES (v_product_id, p_cost_price_kobo, v_staff_id)
      ON CONFLICT (product_id) DO UPDATE SET
        cost_price_kobo = EXCLUDED.cost_price_kobo,
        updated_by = EXCLUDED.updated_by;
    END IF;
  END IF;

  RETURN v_product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_product_catalog_v2(
  uuid, text, text, text, text, text, text, public.product_origin, bigint, bigint, integer, text, boolean, boolean, integer, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_product_catalog_v2(
  uuid, text, text, text, text, text, text, public.product_origin, bigint, bigint, integer, text, boolean, boolean, integer, uuid
) TO authenticated;

-- 6. CSV Import v2 (Owner or Manager, supports type/variant/thickness/size/nullable prices + opening stock ledger)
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
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_row jsonb;
  v_sku text;
  v_type text;
  v_variant text;
  v_thickness text;
  v_size text;
  v_name text;
  v_product_id uuid;
  v_origin public.product_origin;
  v_selling bigint;
  v_cost bigint;
  v_opening integer;
  v_imported integer := 0;
  v_stock_added integer := 0;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only active Owners or Managers can import products';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'CSV rows array cannot be empty';
  END IF;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_type := trim(COALESCE(v_row->>'board_type', v_row->>'type', ''));
    IF char_length(v_type) < 2 THEN
      RAISE EXCEPTION 'Invalid board_type in CSV row: %', v_row;
    END IF;
    v_variant := trim(COALESCE(v_row->>'variant', ''));
    v_thickness := trim(COALESCE(v_row->>'thickness', ''));
    v_size := trim(COALESCE(v_row->>'size', ''));
    v_name := trim(COALESCE(NULLIF(v_row->>'name', ''), v_type || CASE WHEN v_variant <> '' THEN ' ' || v_variant ELSE '' END || CASE WHEN v_thickness <> '' THEN ' ' || v_thickness ELSE '' END));
    v_sku := upper(trim(COALESCE(NULLIF(v_row->>'sku', ''), regexp_replace(v_type || '-' || COALESCE(NULLIF(v_variant, ''), 'STD') || '-' || COALESCE(NULLIF(v_thickness, ''), 'TBD') || '-' || substr(gen_random_uuid()::text, 1, 4), '[^A-Za-z0-9-]+', '', 'g'))));
    v_sku := left(v_sku, 40);

    v_origin := CASE
      WHEN lower(trim(COALESCE(v_row->>'origin', 'local'))) = 'imported' THEN 'imported'::public.product_origin
      ELSE 'local'::public.product_origin
    END;

    v_selling := CASE WHEN NULLIF(trim(COALESCE(v_row->>'selling_price_kobo', '')), '') IS NULL THEN NULL ELSE (v_row->>'selling_price_kobo')::bigint END;
    v_cost := CASE WHEN NULLIF(trim(COALESCE(v_row->>'cost_price_kobo', '')), '') IS NULL THEN NULL ELSE (v_row->>'cost_price_kobo')::bigint END;

    INSERT INTO public.products (
      sku, name, board_type, variant, thickness, size, details_confirmed,
      brand, length_mm, width_mm, thickness_mm, grade, origin,
      selling_price_kobo, low_stock_level, show_on_website, is_active
    ) VALUES (
      v_sku, v_name, v_type, v_variant, v_thickness, v_size, (v_thickness <> ''),
      trim(COALESCE(v_row->>'brand', '')), NULL, NULL, NULL, '', v_origin,
      v_selling, COALESCE((v_row->>'low_stock_level')::integer, 0),
      (v_selling IS NOT NULL AND v_selling > 0 AND COALESCE((v_row->>'show_on_website')::boolean, false)),
      true
    )
    ON CONFLICT (board_type, variant, thickness, size) DO UPDATE SET
      name = EXCLUDED.name,
      origin = EXCLUDED.origin,
      selling_price_kobo = COALESCE(EXCLUDED.selling_price_kobo, public.products.selling_price_kobo),
      low_stock_level = EXCLUDED.low_stock_level,
      details_confirmed = (EXCLUDED.thickness <> '')
    RETURNING id INTO v_product_id;

    IF v_cost IS NOT NULL THEN
      INSERT INTO public.product_costs (product_id, cost_price_kobo, updated_by)
      VALUES (v_product_id, v_cost, v_staff_id)
      ON CONFLICT (product_id) DO UPDATE SET
        cost_price_kobo = EXCLUDED.cost_price_kobo,
        updated_by = EXCLUDED.updated_by;
    END IF;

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

-- 7. Block selling any product with NULL or zero selling_price_kobo in create_staff_receipt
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

    IF v_prod.selling_price_kobo IS NULL OR v_prod.selling_price_kobo <= 0 THEN
      RAISE EXCEPTION 'Product "%" has no selling price set and cannot be sold yet', v_prod.name;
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

-- 8. Safe dimensions string in get_receipt_detail when size/thickness_mm are NULL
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
    'dimensions', COALESCE(NULLIF(trim(p.size || ' ' || p.thickness), ''), COALESCE(p.length_mm::text || 'x' || p.width_mm::text || 'x' || p.thickness_mm::text || 'mm', '')),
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
