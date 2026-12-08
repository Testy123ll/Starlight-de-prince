-- Starlight De Prince — Stage 8: Admin Area, Suppliers, Stock Receipts/Counts/Adjustments, Website Admin & Company Settings

-- 1. Product website visibility toggle
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS show_on_website boolean NOT NULL DEFAULT true;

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
BEGIN
  IF v_staff_id IS NULL OR v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Forbidden: only active Owners can change product website visibility';
  END IF;

  UPDATE public.products
  SET show_on_website = p_show_on_website
  WHERE id = p_product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_product_website_visibility(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_product_website_visibility(uuid, boolean) TO authenticated;

-- Update get_public_catalog() to respect show_on_website = true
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

-- 2. Suppliers table
CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) >= 2),
  contact_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_suppliers_updated_at
  BEFORE UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER trg_suppliers_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.suppliers FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.suppliers TO authenticated;

CREATE POLICY suppliers_select_staff ON public.suppliers
  FOR SELECT TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('storekeeper', 'manager', 'owner'));

CREATE POLICY suppliers_write_leadership ON public.suppliers
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_staff_role()) IN ('manager', 'owner'));

CREATE POLICY suppliers_update_leadership ON public.suppliers
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('manager', 'owner'))
  WITH CHECK ((SELECT private.current_staff_role()) IN ('manager', 'owner'));

INSERT INTO public.suppliers (name, contact_name, phone, address, notes)
SELECT * FROM (VALUES
  ('[Sample] Benin Timber & Ply Mills', 'Mr. Osas', '08030001122', 'Sapele Road, Benin City', 'Local plywood supplier'),
  ('[Sample] Apapa Imported Boards Ltd', 'Mrs. Adeola', '08020003344', 'Tin Can Island, Apapa, Lagos', 'Imported marine & MDF distributor')
) AS s(name, contact_name, phone, address, notes)
WHERE NOT EXISTS (SELECT 1 FROM public.suppliers LIMIT 1);

-- 3. Stock Receipts (records supplier + unit_cost_kobo; NEVER readable by Storekeeper/Sales/Accountant!)
CREATE TABLE IF NOT EXISTS public.stock_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_cost_kobo bigint NOT NULL CHECK (unit_cost_kobo >= 0),
  reference text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  movement_id uuid NOT NULL REFERENCES public.stock_movements(id) ON DELETE RESTRICT,
  received_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_receipts_branch_created ON public.stock_receipts (branch_id, created_at DESC);

CREATE TRIGGER trg_stock_receipts_audit
  AFTER INSERT ON public.stock_receipts
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();

ALTER TABLE public.stock_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_receipts FROM PUBLIC, anon;
GRANT SELECT ON public.stock_receipts TO authenticated;

CREATE POLICY stock_receipts_select_leadership ON public.stock_receipts
  FOR SELECT TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('manager', 'owner'));

CREATE OR REPLACE FUNCTION public.receive_stock_with_cost(
  p_branch_id uuid,
  p_product_id uuid,
  p_supplier_id uuid,
  p_quantity integer,
  p_unit_cost_kobo bigint,
  p_reference text DEFAULT '',
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_supplier_name text := '';
  v_move_id uuid;
  v_receipt_id uuid;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Manager, or Owner can receive stock';
  END IF;

  IF v_role = 'storekeeper' AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: Storekeeper can only receive stock in their assigned branch';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Received quantity must be greater than zero';
  END IF;

  IF p_unit_cost_kobo IS NULL OR p_unit_cost_kobo < 0 THEN
    RAISE EXCEPTION 'Unit cost cannot be negative';
  END IF;

  IF p_supplier_id IS NOT NULL THEN
    SELECT name INTO v_supplier_name FROM public.suppliers WHERE id = p_supplier_id;
    IF v_supplier_name IS NULL THEN
      RAISE EXCEPTION 'Supplier not found';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_branch_id::text || ':' || p_product_id::text));

  INSERT INTO public.stock_movements (
    branch_id, product_id, movement_type, quantity_delta, reference_type, reason, created_by
  ) VALUES (
    p_branch_id,
    p_product_id,
    'purchase',
    p_quantity,
    'stock_receipt',
    trim(COALESCE(
      NULLIF(p_notes, ''),
      CASE WHEN v_supplier_name <> '' THEN 'Received from ' || v_supplier_name ELSE 'Stock received' END
    )),
    v_staff_id
  )
  RETURNING id INTO v_move_id;

  INSERT INTO public.stock_receipts (
    branch_id, product_id, supplier_id, quantity, unit_cost_kobo, reference, notes, movement_id, received_by
  ) VALUES (
    p_branch_id, p_product_id, p_supplier_id, p_quantity, p_unit_cost_kobo, trim(COALESCE(p_reference, '')), trim(COALESCE(p_notes, '')), v_move_id, v_staff_id
  )
  RETURNING id INTO v_receipt_id;

  -- Return NO cost or profit values so Storekeepers never see saved cost prices
  RETURN jsonb_build_object(
    'stock_receipt_id', v_receipt_id,
    'movement_id', v_move_id,
    'branch_id', p_branch_id,
    'product_id', p_product_id,
    'quantity', p_quantity
  );
END;
$$;

REVOKE ALL ON FUNCTION public.receive_stock_with_cost(uuid, uuid, uuid, integer, bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_stock_with_cost(uuid, uuid, uuid, integer, bigint, text, text) TO authenticated;

-- Leadership-only list of stock receipts (includes supplier & unit_cost_kobo)
CREATE OR REPLACE FUNCTION public.list_stock_receipts(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  branch_id uuid,
  branch_name text,
  product_id uuid,
  sku text,
  product_name text,
  supplier_name text,
  quantity integer,
  unit_cost_kobo bigint,
  reference text,
  notes text,
  received_by_name text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
BEGIN
  IF v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Manager or Owner can view stock cost receipts';
  END IF;

  RETURN QUERY
  SELECT
    sr.id,
    sr.branch_id,
    b.name AS branch_name,
    sr.product_id,
    p.sku,
    p.name AS product_name,
    COALESCE(sp.name, 'Direct / Unspecified') AS supplier_name,
    sr.quantity,
    sr.unit_cost_kobo,
    sr.reference,
    sr.notes,
    st.full_name AS received_by_name,
    sr.created_at
  FROM public.stock_receipts sr
  JOIN public.branches b ON b.id = sr.branch_id
  JOIN public.products p ON p.id = sr.product_id
  JOIN public.staff st ON st.id = sr.received_by
  LEFT JOIN public.suppliers sp ON sp.id = sr.supplier_id
  WHERE (p_branch_id IS NULL OR sr.branch_id = p_branch_id)
  ORDER BY sr.created_at DESC
  LIMIT 150;
END;
$$;

REVOKE ALL ON FUNCTION public.list_stock_receipts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_stock_receipts(uuid) TO authenticated;

-- 4. Stock Adjustments & Damage Approval Workflow
CREATE TABLE IF NOT EXISTS public.stock_adjustment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  movement_type public.stock_movement_type NOT NULL CHECK (movement_type IN ('adjustment', 'damage')),
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  review_notes text NOT NULL DEFAULT '',
  reviewed_at timestamptz,
  movement_id uuid REFERENCES public.stock_movements(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_adj_no_self_approve CHECK (
    reviewed_by IS NULL OR reviewed_by IS DISTINCT FROM requested_by
  )
);

CREATE INDEX IF NOT EXISTS idx_stock_adj_branch_status ON public.stock_adjustment_requests (branch_id, status, created_at DESC);

CREATE TRIGGER trg_stock_adj_updated_at
  BEFORE UPDATE ON public.stock_adjustment_requests
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER trg_stock_adj_audit
  AFTER INSERT OR UPDATE ON public.stock_adjustment_requests
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();

ALTER TABLE public.stock_adjustment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_adjustment_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_adjustment_requests FROM PUBLIC, anon;
GRANT SELECT ON public.stock_adjustment_requests TO authenticated;

CREATE POLICY stock_adj_select_staff ON public.stock_adjustment_requests
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('manager', 'owner')
    OR (
      (SELECT private.current_staff_role()) = 'storekeeper'
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

-- Restrict storekeeper direct record_stock_movement to purchase only (damage/adjustment must go through approval)
CREATE OR REPLACE FUNCTION public.record_stock_movement(
  p_branch_id uuid,
  p_product_id uuid,
  p_movement_type public.stock_movement_type,
  p_quantity_delta integer,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_on_hand integer;
  v_move_id uuid;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Manager, or Owner can record stock movements';
  END IF;

  IF v_role = 'storekeeper' THEN
    IF p_branch_id IS DISTINCT FROM v_staff_branch THEN
      RAISE EXCEPTION 'Forbidden: Storekeeper can only record stock in their assigned branch';
    END IF;
    IF p_movement_type <> 'purchase' THEN
      RAISE EXCEPTION 'Forbidden: Storekeepers must submit % requests for Manager approval', p_movement_type;
    END IF;
  END IF;

  IF p_movement_type NOT IN ('opening', 'purchase', 'adjustment', 'damage') THEN
    RAISE EXCEPTION 'Use collection or refund workflows for % movements', p_movement_type;
  END IF;

  IF p_quantity_delta = 0 THEN
    RAISE EXCEPTION 'Quantity change cannot be zero';
  END IF;
  IF p_movement_type IN ('opening', 'purchase') AND p_quantity_delta < 0 THEN
    RAISE EXCEPTION 'Opening and purchase quantities must be positive';
  END IF;
  IF p_movement_type = 'damage' AND p_quantity_delta > 0 THEN
    RAISE EXCEPTION 'Damage quantities must be negative';
  END IF;
  IF char_length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reason (min 3 characters) is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_branch_id::text || ':' || p_product_id::text));

  SELECT COALESCE(SUM(quantity_delta), 0)::integer
    INTO v_on_hand
  FROM public.stock_movements
  WHERE branch_id = p_branch_id AND product_id = p_product_id;

  IF v_on_hand + p_quantity_delta < 0 THEN
    RAISE EXCEPTION 'Physical on-hand stock (%) cannot go below zero', v_on_hand;
  END IF;

  INSERT INTO public.stock_movements (
    branch_id, product_id, movement_type, quantity_delta, reference_type, reason, created_by
  ) VALUES (
    p_branch_id, p_product_id, p_movement_type, p_quantity_delta, 'manual', trim(p_reason), v_staff_id
  )
  RETURNING id INTO v_move_id;

  RETURN v_move_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.request_stock_adjustment(
  p_branch_id uuid,
  p_product_id uuid,
  p_movement_type public.stock_movement_type,
  p_quantity_delta integer,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_req_id uuid;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Manager, or Owner can request adjustments';
  END IF;

  IF v_role = 'storekeeper' AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: Storekeeper can only request adjustments for their assigned branch';
  END IF;

  IF p_movement_type NOT IN ('adjustment', 'damage') THEN
    RAISE EXCEPTION 'Adjustment request type must be adjustment or damage';
  END IF;

  IF p_quantity_delta = 0 THEN
    RAISE EXCEPTION 'Quantity change cannot be zero';
  END IF;

  IF p_movement_type = 'damage' AND p_quantity_delta > 0 THEN
    RAISE EXCEPTION 'Damage quantities must be negative';
  END IF;

  IF char_length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reason (min 3 characters) is required';
  END IF;

  INSERT INTO public.stock_adjustment_requests (
    branch_id, product_id, movement_type, quantity_delta, reason, requested_by
  ) VALUES (
    p_branch_id, p_product_id, p_movement_type, p_quantity_delta, trim(p_reason), v_staff_id
  )
  RETURNING id INTO v_req_id;

  RETURN v_req_id;
END;
$$;

REVOKE ALL ON FUNCTION public.request_stock_adjustment(uuid, uuid, public.stock_movement_type, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_stock_adjustment(uuid, uuid, public.stock_movement_type, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_stock_adjustment(
  p_request_id uuid,
  p_action text,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_req public.stock_adjustment_requests%ROWTYPE;
  v_on_hand integer;
  v_move_id uuid;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Manager or Owner can approve or reject stock adjustments';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Action must be approve or reject';
  END IF;

  SELECT * INTO v_req
  FROM public.stock_adjustment_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Adjustment request not found';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Adjustment request has already been %', v_req.status;
  END IF;

  IF v_req.requested_by = v_staff_id THEN
    RAISE EXCEPTION 'Forbidden: you cannot approve or reject your own adjustment request';
  END IF;

  IF p_action = 'reject' THEN
    UPDATE public.stock_adjustment_requests
    SET status = 'rejected',
        reviewed_by = v_staff_id,
        review_notes = trim(COALESCE(p_notes, '')),
        reviewed_at = now()
    WHERE id = v_req.id;

    RETURN jsonb_build_object('request_id', v_req.id, 'status', 'rejected');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_req.branch_id::text || ':' || v_req.product_id::text));

  SELECT COALESCE(SUM(quantity_delta), 0)::integer
    INTO v_on_hand
  FROM public.stock_movements
  WHERE branch_id = v_req.branch_id AND product_id = v_req.product_id;

  IF v_on_hand + v_req.quantity_delta < 0 THEN
    RAISE EXCEPTION 'Physical on-hand stock (%) cannot go below zero', v_on_hand;
  END IF;

  INSERT INTO public.stock_movements (
    branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, reason, created_by
  ) VALUES (
    v_req.branch_id, v_req.product_id, v_req.movement_type, v_req.quantity_delta, 'adjustment_request', v_req.id, v_req.reason, v_staff_id
  )
  RETURNING id INTO v_move_id;

  UPDATE public.stock_adjustment_requests
  SET status = 'approved',
      reviewed_by = v_staff_id,
      review_notes = trim(COALESCE(p_notes, '')),
      reviewed_at = now(),
      movement_id = v_move_id
  WHERE id = v_req.id;

  RETURN jsonb_build_object('request_id', v_req.id, 'status', 'approved', 'movement_id', v_move_id);
END;
$$;

REVOKE ALL ON FUNCTION public.review_stock_adjustment(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_stock_adjustment(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_stock_adjustment_requests(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  branch_id uuid,
  branch_name text,
  product_id uuid,
  sku text,
  product_name text,
  movement_type public.stock_movement_type,
  quantity_delta integer,
  reason text,
  status text,
  requested_by uuid,
  requested_by_name text,
  reviewed_by_name text,
  review_notes text,
  can_review boolean,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
BEGIN
  IF v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  RETURN QUERY
  SELECT
    ar.id,
    ar.branch_id,
    b.name AS branch_name,
    ar.product_id,
    p.sku,
    p.name AS product_name,
    ar.movement_type,
    ar.quantity_delta,
    ar.reason,
    ar.status,
    ar.requested_by,
    req_s.full_name AS requested_by_name,
    rev_s.full_name AS reviewed_by_name,
    ar.review_notes,
    (v_role IN ('manager', 'owner') AND ar.status = 'pending' AND ar.requested_by IS DISTINCT FROM v_staff_id) AS can_review,
    ar.created_at
  FROM public.stock_adjustment_requests ar
  JOIN public.branches b ON b.id = ar.branch_id
  JOIN public.products p ON p.id = ar.product_id
  JOIN public.staff req_s ON req_s.id = ar.requested_by
  LEFT JOIN public.staff rev_s ON rev_s.id = ar.reviewed_by
  WHERE (
    v_role IN ('manager', 'owner')
    OR ar.branch_id = v_staff_branch
  )
  AND (p_branch_id IS NULL OR v_role NOT IN ('manager', 'owner') OR ar.branch_id = p_branch_id)
  ORDER BY ar.created_at DESC
  LIMIT 150;
END;
$$;

REVOKE ALL ON FUNCTION public.list_stock_adjustment_requests(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_stock_adjustment_requests(uuid) TO authenticated;

-- 5. Stock Counts (comparing system and shelf quantities)
CREATE TABLE IF NOT EXISTS public.stock_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  system_qty integer NOT NULL,
  shelf_qty integer NOT NULL CHECK (shelf_qty >= 0),
  variance_qty integer GENERATED ALWAYS AS (shelf_qty - system_qty) STORED,
  notes text NOT NULL DEFAULT '',
  counted_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  adjustment_request_id uuid REFERENCES public.stock_adjustment_requests(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_counts_branch_created ON public.stock_counts (branch_id, created_at DESC);

CREATE TRIGGER trg_stock_counts_audit
  AFTER INSERT ON public.stock_counts
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();

ALTER TABLE public.stock_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_counts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_counts FROM PUBLIC, anon;
GRANT SELECT ON public.stock_counts TO authenticated;

CREATE POLICY stock_counts_select_staff ON public.stock_counts
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('manager', 'owner')
    OR (
      (SELECT private.current_staff_role()) = 'storekeeper'
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE OR REPLACE FUNCTION public.record_stock_count(
  p_branch_id uuid,
  p_product_id uuid,
  p_shelf_qty integer,
  p_notes text DEFAULT '',
  p_create_adjustment_request boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_system_qty integer;
  v_variance integer;
  v_adj_id uuid := NULL;
  v_count_id uuid;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Manager, or Owner can record stock counts';
  END IF;

  IF v_role = 'storekeeper' AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: Storekeeper can only enter counts for their assigned branch';
  END IF;

  IF p_shelf_qty IS NULL OR p_shelf_qty < 0 THEN
    RAISE EXCEPTION 'Shelf quantity cannot be negative';
  END IF;

  SELECT COALESCE(SUM(quantity_delta), 0)::integer
    INTO v_system_qty
  FROM public.stock_movements
  WHERE branch_id = p_branch_id AND product_id = p_product_id;

  v_variance := p_shelf_qty - v_system_qty;

  IF v_variance <> 0 AND p_create_adjustment_request THEN
    INSERT INTO public.stock_adjustment_requests (
      branch_id, product_id, movement_type, quantity_delta, reason, requested_by
    ) VALUES (
      p_branch_id,
      p_product_id,
      'adjustment',
      v_variance,
      COALESCE(NULLIF(trim(p_notes), ''), 'Stock count variance (System: ' || v_system_qty || ', Shelf: ' || p_shelf_qty || ')'),
      v_staff_id
    )
    RETURNING id INTO v_adj_id;
  END IF;

  INSERT INTO public.stock_counts (
    branch_id, product_id, system_qty, shelf_qty, notes, counted_by, adjustment_request_id
  ) VALUES (
    p_branch_id, p_product_id, v_system_qty, p_shelf_qty, trim(COALESCE(p_notes, '')), v_staff_id, v_adj_id
  )
  RETURNING id INTO v_count_id;

  RETURN jsonb_build_object(
    'count_id', v_count_id,
    'system_qty', v_system_qty,
    'shelf_qty', p_shelf_qty,
    'variance_qty', v_variance,
    'adjustment_request_id', v_adj_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_stock_count(uuid, uuid, integer, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_stock_count(uuid, uuid, integer, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_stock_counts(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  branch_id uuid,
  branch_name text,
  product_id uuid,
  sku text,
  product_name text,
  system_qty integer,
  shelf_qty integer,
  variance_qty integer,
  notes text,
  counted_by_name text,
  adjustment_request_id uuid,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
BEGIN
  IF v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  RETURN QUERY
  SELECT
    sc.id,
    sc.branch_id,
    b.name AS branch_name,
    sc.product_id,
    p.sku,
    p.name AS product_name,
    sc.system_qty,
    sc.shelf_qty,
    sc.variance_qty,
    sc.notes,
    st.full_name AS counted_by_name,
    sc.adjustment_request_id,
    sc.created_at
  FROM public.stock_counts sc
  JOIN public.branches b ON b.id = sc.branch_id
  JOIN public.products p ON p.id = sc.product_id
  JOIN public.staff st ON st.id = sc.counted_by
  WHERE (
    v_role IN ('manager', 'owner')
    OR sc.branch_id = v_staff_branch
  )
  AND (p_branch_id IS NULL OR v_role NOT IN ('manager', 'owner') OR sc.branch_id = p_branch_id)
  ORDER BY sc.created_at DESC
  LIMIT 150;
END;
$$;

REVOKE ALL ON FUNCTION public.list_stock_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_stock_counts(uuid) TO authenticated;

-- 6. Website Admin: Orders Accept/Reject + Quote Reply
ALTER TABLE public.quote_requests
  ADD COLUMN IF NOT EXISTS admin_reply text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS replied_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS replied_at timestamptz;

CREATE OR REPLACE FUNCTION public.list_website_orders(
  p_branch_id uuid DEFAULT NULL,
  p_status text DEFAULT ''
)
RETURNS TABLE (
  id uuid,
  order_reference text,
  branch_id uuid,
  branch_name text,
  customer_name text,
  customer_phone text,
  customer_email text,
  items_snapshot jsonb,
  total_kobo bigint,
  status public.website_order_status,
  receipt_id uuid,
  receipt_number text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
BEGIN
  IF v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Manager or Owner can view website orders';
  END IF;

  RETURN QUERY
  SELECT
    wo.id,
    wo.order_reference,
    wo.branch_id,
    b.name AS branch_name,
    wo.customer_name,
    wo.customer_phone,
    wo.customer_email,
    wo.items_snapshot,
    wo.total_kobo,
    wo.status,
    wo.receipt_id,
    r.receipt_number,
    wo.created_at
  FROM public.website_orders wo
  JOIN public.branches b ON b.id = wo.branch_id
  LEFT JOIN public.receipts r ON r.id = wo.receipt_id
  WHERE (p_branch_id IS NULL OR wo.branch_id = p_branch_id)
    AND (trim(COALESCE(p_status, '')) = '' OR wo.status::text = trim(p_status))
  ORDER BY wo.created_at DESC
  LIMIT 150;
END;
$$;

REVOKE ALL ON FUNCTION public.list_website_orders(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_website_orders(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_website_order(
  p_order_id uuid,
  p_action text,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_order public.website_orders%ROWTYPE;
  v_customer_id uuid;
  v_receipt public.receipts%ROWTYPE;
  v_item jsonb;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Manager or Owner can accept or reject website orders';
  END IF;

  IF p_action NOT IN ('accept', 'reject') THEN
    RAISE EXCEPTION 'Action must be accept or reject';
  END IF;

  SELECT * INTO v_order
  FROM public.website_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Website order not found';
  END IF;

  IF v_order.status <> 'pending_payment' THEN
    RAISE EXCEPTION 'Order % is already %', v_order.order_reference, v_order.status;
  END IF;

  IF p_action = 'reject' THEN
    UPDATE public.website_orders
    SET status = 'cancelled'
    WHERE id = v_order.id;

    RETURN jsonb_build_object('order_reference', v_order.order_reference, 'status', 'cancelled');
  END IF;

  -- Accept order: convert into an official website receipt awaiting accountant payment confirmation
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
    v_order.branch_id, v_customer_id, 'website', 'awaiting_confirmation', v_order.total_kobo, false, v_staff_id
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
    receipt_id, branch_id, amount_kobo, method, reference, status, created_by
  ) VALUES (
    v_receipt.id,
    v_order.branch_id,
    v_order.total_kobo,
    'paystack',
    COALESCE(NULLIF(trim(p_notes), ''), v_order.order_reference),
    'pending',
    v_staff_id
  );

  UPDATE public.website_orders
  SET status = 'paid',
      receipt_id = v_receipt.id
  WHERE id = v_order.id;

  RETURN jsonb_build_object(
    'order_reference', v_order.order_reference,
    'status', 'paid',
    'receipt_id', v_receipt.id,
    'receipt_number', v_receipt.receipt_number
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_website_order(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_website_order(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reply_quote_request(
  p_quote_id uuid,
  p_status text,
  p_reply text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_quote public.quote_requests%ROWTYPE;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('sales', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Sales, Manager, or Owner can answer quote requests';
  END IF;

  IF p_status NOT IN ('new', 'contacted', 'converted', 'closed') THEN
    RAISE EXCEPTION 'Invalid quote status';
  END IF;

  SELECT * INTO v_quote FROM public.quote_requests WHERE id = p_quote_id FOR UPDATE;
  IF v_quote.id IS NULL THEN
    RAISE EXCEPTION 'Quote request not found';
  END IF;

  IF v_role = 'sales' AND v_quote.branch_id IS NOT NULL AND v_quote.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: quote belongs to another branch';
  END IF;

  UPDATE public.quote_requests
  SET status = p_status,
      admin_reply = trim(COALESCE(p_reply, '')),
      replied_by = v_staff_id,
      replied_at = now()
  WHERE id = p_quote_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reply_quote_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reply_quote_request(uuid, text, text) TO authenticated;

-- 7. Company & Website Settings (singleton table; ONLY Owner can update!)
CREATE TABLE IF NOT EXISTS public.company_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name text NOT NULL DEFAULT 'Starlight De Prince',
  logo_url text NOT NULL DEFAULT '',
  receipt_footer text NOT NULL DEFAULT 'Thank you for choosing Starlight De Prince. Goods collected in good condition.',
  contact_email text NOT NULL DEFAULT 'sales@starlightdeprince.ng',
  contact_phone text NOT NULL DEFAULT '+234 800 782 7544',
  whatsapp_number text NOT NULL DEFAULT '2348007827544',
  hero_title text NOT NULL DEFAULT 'Trusted Plywood, MDF & HDF Boards Delivered Fast',
  hero_subtitle text NOT NULL DEFAULT 'Order local and imported marine plywood, laminated MDF, and hardwood sheets directly from Starlight De Prince yards with live stock availability and secure Paystack checkout.',
  updated_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.company_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TRIGGER trg_company_settings_updated_at
  BEFORE UPDATE ON public.company_settings
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER trg_company_settings_audit
  AFTER UPDATE ON public.company_settings
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();

ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.company_settings FROM PUBLIC, anon;
GRANT SELECT ON public.company_settings TO authenticated;

CREATE POLICY company_settings_select_staff ON public.company_settings
  FOR SELECT TO authenticated
  USING ((SELECT private.is_active_staff()));

CREATE OR REPLACE FUNCTION public.get_public_site_settings()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'company_name', cs.company_name,
    'logo_url', cs.logo_url,
    'contact_email', cs.contact_email,
    'contact_phone', cs.contact_phone,
    'whatsapp_number', cs.whatsapp_number,
    'hero_title', cs.hero_title,
    'hero_subtitle', cs.hero_subtitle
  )
  FROM public.company_settings cs
  WHERE cs.id = 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_site_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_site_settings() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.update_company_settings(
  p_company_name text,
  p_logo_url text,
  p_receipt_footer text,
  p_contact_email text,
  p_contact_phone text,
  p_whatsapp_number text,
  p_hero_title text,
  p_hero_subtitle text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_row public.company_settings%ROWTYPE;
BEGIN
  IF v_staff_id IS NULL OR v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Forbidden: only active Owners can update company and website settings';
  END IF;

  IF char_length(trim(COALESCE(p_company_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Company name is required';
  END IF;

  UPDATE public.company_settings
  SET
    company_name = trim(p_company_name),
    logo_url = trim(COALESCE(p_logo_url, '')),
    receipt_footer = trim(COALESCE(p_receipt_footer, '')),
    contact_email = trim(COALESCE(p_contact_email, '')),
    contact_phone = trim(COALESCE(p_contact_phone, '')),
    whatsapp_number = regexp_replace(COALESCE(p_whatsapp_number, ''), '\D', '', 'g'),
    hero_title = trim(COALESCE(p_hero_title, '')),
    hero_subtitle = trim(COALESCE(p_hero_subtitle, '')),
    updated_by = v_staff_id
  WHERE id = 1
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.update_company_settings(text, text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_company_settings(text, text, text, text, text, text, text, text) TO authenticated;
