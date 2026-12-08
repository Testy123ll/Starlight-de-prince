-- Starlight De Prince — Stage 9: Unified Branch Operator (Accountant = Sales + Accountant + Storekeeper)
-- Owner & Manager remain leadership; Accountant writes receipts, confirms payments, releases/receives stock for their branch (zero cost/profit visibility).

-- 1. Allow unified branch operator (accountant) to confirm payments on receipts they wrote
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_no_self_confirm;

-- 2. Customers RLS: allow accountant to insert/update customers in their assigned branch
DROP POLICY IF EXISTS customers_insert_sales_leadership ON public.customers;
CREATE POLICY customers_insert_sales_leadership ON public.customers
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('sales', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

DROP POLICY IF EXISTS customers_update_sales_leadership ON public.customers;
CREATE POLICY customers_update_sales_leadership ON public.customers
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('sales', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  )
  WITH CHECK (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('sales', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

-- 3. create_staff_receipt: allow accountant (branch-scoped)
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

  INSERT INTO public.receipt_items (receipt_id, product_id, quantity, unit_selling_price_kobo)
  SELECT v_receipt.id, agg.product_id, agg.qty, p.selling_price_kobo
  FROM (
    SELECT (elem->>'product_id')::uuid AS product_id, SUM((elem->>'quantity')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid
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

-- 4. list_payment_queue & confirm_or_reject_payment: allow Accountant to confirm payments on branch receipts
CREATE OR REPLACE FUNCTION public.list_payment_queue(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  payment_id uuid,
  receipt_id uuid,
  receipt_number text,
  branch_id uuid,
  branch_name text,
  customer_name text,
  amount_kobo bigint,
  receipt_total_kobo bigint,
  confirmed_paid_kobo bigint,
  method public.payment_method,
  reference text,
  status public.payment_status,
  rejection_reason text,
  created_by uuid,
  created_by_name text,
  can_current_user_confirm boolean,
  created_at timestamptz,
  confirmed_at timestamptz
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
  IF v_staff_id IS NULL OR v_role NOT IN ('accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Accountant, Manager, or Owner can access payment queue';
  END IF;

  RETURN QUERY
  SELECT
    py.id AS payment_id,
    r.id AS receipt_id,
    r.receipt_number,
    py.branch_id,
    b.name AS branch_name,
    COALESCE(c.full_name, 'Walk-in Customer') AS customer_name,
    py.amount_kobo,
    r.total_kobo AS receipt_total_kobo,
    COALESCE((SELECT SUM(p2.amount_kobo) FROM public.payments p2 WHERE p2.receipt_id = r.id AND p2.status = 'confirmed'), 0)::bigint AS confirmed_paid_kobo,
    py.method,
    py.reference,
    py.status,
    py.rejection_reason,
    py.created_by,
    COALESCE(s.full_name, 'Website Checkout') AS created_by_name,
    (py.status = 'pending') AS can_current_user_confirm,
    py.created_at,
    py.confirmed_at
  FROM public.payments py
  JOIN public.receipts r ON r.id = py.receipt_id
  JOIN public.branches b ON b.id = py.branch_id
  LEFT JOIN public.customers c ON c.id = r.customer_id
  LEFT JOIN public.staff s ON s.id = py.created_by
  WHERE r.status <> 'cancelled'
    AND (
      v_role IN ('owner', 'manager')
      OR py.branch_id = v_staff_branch
    )
    AND (p_branch_id IS NULL OR v_role NOT IN ('owner', 'manager') OR py.branch_id = p_branch_id)
  ORDER BY (py.status = 'pending') DESC, py.created_at DESC
  LIMIT 150;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_or_reject_payment(
  p_payment_id uuid,
  p_action text,
  p_rejection_reason text DEFAULT ''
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
  v_payment public.payments%ROWTYPE;
  v_receipt public.receipts%ROWTYPE;
  v_confirmed_before bigint;
  v_next_receipt_status public.receipt_status;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Accountant, Manager, or Owner can confirm payments';
  END IF;

  IF p_action NOT IN ('confirm', 'reject') THEN
    RAISE EXCEPTION 'Invalid action: must be confirm or reject';
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF v_payment.id IS NULL THEN
    RAISE EXCEPTION 'Payment not found';
  END IF;

  IF v_role = 'accountant' AND v_payment.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: payment belongs to another branch';
  END IF;

  IF v_payment.status <> 'pending' THEN
    RAISE EXCEPTION 'Payment has already been %', v_payment.status;
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = v_payment.receipt_id
  FOR UPDATE;

  IF v_receipt.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot confirm payment on a cancelled receipt';
  END IF;

  IF p_action = 'reject' THEN
    IF char_length(trim(COALESCE(p_rejection_reason, ''))) < 3 THEN
      RAISE EXCEPTION 'Rejection reason (min 3 characters) is required';
    END IF;

    UPDATE public.payments
    SET status = 'rejected',
        rejection_reason = trim(p_rejection_reason),
        confirmed_by = v_staff_id,
        confirmed_at = now()
    WHERE id = v_payment.id;

    RETURN jsonb_build_object(
      'payment_id', v_payment.id,
      'status', 'rejected',
      'receipt_status', v_receipt.status
    );
  END IF;

  SELECT COALESCE(SUM(amount_kobo), 0)::bigint
    INTO v_confirmed_before
  FROM public.payments
  WHERE receipt_id = v_receipt.id AND status = 'confirmed';

  IF v_confirmed_before + v_payment.amount_kobo > v_receipt.total_kobo THEN
    RAISE EXCEPTION 'Overpayment blocked: confirmed total (%) + payment (%) exceeds receipt total (%)',
      v_confirmed_before, v_payment.amount_kobo, v_receipt.total_kobo;
  END IF;

  UPDATE public.payments
  SET status = 'confirmed',
      confirmed_by = v_staff_id,
      confirmed_at = now()
  WHERE id = v_payment.id;

  IF v_receipt.status IN ('released', 'partially_released') THEN
    v_next_receipt_status := v_receipt.status;
  ELSIF v_confirmed_before + v_payment.amount_kobo >= v_receipt.total_kobo THEN
    v_next_receipt_status := 'paid'::public.receipt_status;
  ELSIF v_receipt.is_credit_sale THEN
    v_next_receipt_status := 'credit_approved'::public.receipt_status;
  ELSE
    v_next_receipt_status := 'part_paid'::public.receipt_status;
  END IF;

  UPDATE public.receipts
  SET status = v_next_receipt_status
  WHERE id = v_receipt.id;

  RETURN jsonb_build_object(
    'payment_id', v_payment.id,
    'status', 'confirmed',
    'receipt_status', v_next_receipt_status,
    'confirmed_paid_kobo', v_confirmed_before + v_payment.amount_kobo
  );
END;
$$;

-- 5. Release Queue & Goods Release: allow accountant (branch-scoped)
CREATE OR REPLACE FUNCTION public.list_release_queue(p_branch_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_result jsonb;
BEGIN
  IF v_role NOT IN ('storekeeper', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Accountant, Manager, or Owner can view release queue';
  END IF;

  SELECT COALESCE(jsonb_agg(rec ORDER BY rec->>'created_at' DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT jsonb_build_object(
      'receipt_id', r.id,
      'receipt_number', r.receipt_number,
      'branch_id', r.branch_id,
      'branch_name', b.name,
      'customer_name', COALESCE(c.full_name, 'Walk-in Customer'),
      'status', r.status,
      'is_credit_sale', r.is_credit_sale,
      'total_kobo', r.total_kobo,
      'confirmed_paid_kobo', COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0),
      'ready_to_release', (
        r.is_credit_sale
        OR COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0) >= r.total_kobo
      ),
      'created_at', r.created_at,
      'items', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'receipt_item_id', ri.id,
          'product_id', ri.product_id,
          'sku', p.sku,
          'product_name', p.name,
          'quantity_sold', ri.quantity,
          'quantity_released', COALESCE((SELECT SUM(ci.quantity_released) FROM public.collection_items ci WHERE ci.receipt_item_id = ri.id), 0),
          'quantity_remaining', GREATEST(ri.quantity - COALESCE((SELECT SUM(ci.quantity_released) FROM public.collection_items ci WHERE ci.receipt_item_id = ri.id), 0), 0)
        ) ORDER BY ri.created_at), '[]'::jsonb)
        FROM public.receipt_items ri
        JOIN public.products p ON p.id = ri.product_id
        WHERE ri.receipt_id = r.id
      )
    ) AS rec
    FROM public.receipts r
    JOIN public.branches b ON b.id = r.branch_id
    LEFT JOIN public.customers c ON c.id = r.customer_id
    WHERE r.status NOT IN ('cancelled', 'released')
      AND (
        v_role IN ('owner', 'manager')
        OR r.branch_id = v_staff_branch
      )
      AND (p_branch_id IS NULL OR v_role NOT IN ('owner', 'manager') OR r.branch_id = p_branch_id)
  ) sub;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_goods(
  p_receipt_id uuid,
  p_items jsonb,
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
  v_receipt public.receipts%ROWTYPE;
  v_confirmed_paid bigint;
  v_collection_id uuid;
  v_item record;
  v_ri public.receipt_items%ROWTYPE;
  v_already_released integer;
  v_on_hand integer;
  v_total_released_now integer := 0;
  v_remaining_after integer;
  v_next_status public.receipt_status;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Accountant, Manager, or Owner can release goods';
  END IF;

  SELECT * INTO v_receipt FROM public.receipts WHERE id = p_receipt_id FOR UPDATE;
  IF v_receipt.id IS NULL THEN
    RAISE EXCEPTION 'Receipt not found';
  END IF;

  IF v_role IN ('storekeeper', 'accountant') AND v_receipt.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: receipt belongs to another branch';
  END IF;

  IF v_receipt.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot release goods on a cancelled receipt';
  END IF;
  IF v_receipt.status = 'released' THEN
    RAISE EXCEPTION 'Double release blocked: all goods on this receipt have already been released';
  END IF;

  SELECT COALESCE(SUM(amount_kobo), 0)::bigint INTO v_confirmed_paid
  FROM public.payments WHERE receipt_id = v_receipt.id AND status = 'confirmed';

  IF v_confirmed_paid < v_receipt.total_kobo AND NOT v_receipt.is_credit_sale THEN
    RAISE EXCEPTION 'Release blocked: payment is not confirmed in full and no Manager credit approval exists';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Specify at least one item quantity to release';
  END IF;

  INSERT INTO public.collections (receipt_id, branch_id, released_by, notes)
  VALUES (v_receipt.id, v_receipt.branch_id, v_staff_id, trim(COALESCE(p_notes, '')))
  RETURNING id INTO v_collection_id;

  FOR v_item IN
    SELECT (elem->>'receipt_item_id')::uuid AS receipt_item_id, SUM((elem->>'quantity')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'receipt_item_id')::uuid
    ORDER BY (elem->>'receipt_item_id')::uuid
  LOOP
    IF v_item.qty IS NULL OR v_item.qty <= 0 THEN
      RAISE EXCEPTION 'Release quantity must be greater than zero';
    END IF;

    SELECT * INTO v_ri FROM public.receipt_items WHERE id = v_item.receipt_item_id AND receipt_id = v_receipt.id;
    IF v_ri.id IS NULL THEN
      RAISE EXCEPTION 'Receipt item % not found on this receipt', v_item.receipt_item_id;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(v_receipt.branch_id::text || ':' || v_ri.product_id::text));

    SELECT COALESCE(SUM(quantity_released), 0)::integer INTO v_already_released
    FROM public.collection_items WHERE receipt_item_id = v_ri.id;

    IF v_already_released + v_item.qty > v_ri.quantity THEN
      RAISE EXCEPTION 'Over-release blocked: sold %, already released %, requested %', v_ri.quantity, v_already_released, v_item.qty;
    END IF;

    SELECT COALESCE(SUM(quantity_delta), 0)::integer INTO v_on_hand
    FROM public.stock_movements WHERE branch_id = v_receipt.branch_id AND product_id = v_ri.product_id;

    IF v_on_hand < v_item.qty THEN
      RAISE EXCEPTION 'Insufficient physical stock on hand (%) to release % units', v_on_hand, v_item.qty;
    END IF;

    INSERT INTO public.collection_items (collection_id, receipt_item_id, product_id, quantity_released)
    VALUES (v_collection_id, v_ri.id, v_ri.product_id, v_item.qty);

    INSERT INTO public.stock_movements (
      branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, reason, created_by
    ) VALUES (
      v_receipt.branch_id, v_ri.product_id, 'collection', -v_item.qty, 'collection', v_collection_id,
      'Goods released for receipt ' || v_receipt.receipt_number, v_staff_id
    );

    v_total_released_now := v_total_released_now + v_item.qty;
  END LOOP;

  SELECT COALESCE(SUM(GREATEST(ri.quantity - COALESCE(col.rel, 0), 0)), 0)::integer
    INTO v_remaining_after
  FROM public.receipt_items ri
  LEFT JOIN (
    SELECT ci.receipt_item_id, SUM(ci.quantity_released)::integer AS rel
    FROM public.collection_items ci GROUP BY ci.receipt_item_id
  ) col ON col.receipt_item_id = ri.id
  WHERE ri.receipt_id = v_receipt.id;

  v_next_status := CASE
    WHEN v_remaining_after = 0 THEN 'released'::public.receipt_status
    ELSE 'partially_released'::public.receipt_status
  END;

  UPDATE public.receipts SET status = v_next_status WHERE id = v_receipt.id;

  RETURN jsonb_build_object(
    'collection_id', v_collection_id,
    'receipt_status', v_next_status,
    'remaining_units', v_remaining_after
  );
END;
$$;

-- 6. Stock Receiving, Counts, Adjustments & Ledger: include accountant (branch-scoped, cost-blind)
DROP POLICY IF EXISTS suppliers_select_staff ON public.suppliers;
CREATE POLICY suppliers_select_staff ON public.suppliers
  FOR SELECT TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('storekeeper', 'accountant', 'manager', 'owner'));

DROP POLICY IF EXISTS stock_adj_select_staff ON public.stock_adjustment_requests;
CREATE POLICY stock_adj_select_staff ON public.stock_adjustment_requests
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('manager', 'owner')
    OR (
      (SELECT private.current_staff_role()) IN ('storekeeper', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

DROP POLICY IF EXISTS stock_counts_select_staff ON public.stock_counts;
CREATE POLICY stock_counts_select_staff ON public.stock_counts
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('manager', 'owner')
    OR (
      (SELECT private.current_staff_role()) IN ('storekeeper', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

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
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Accountant, Manager, or Owner can receive stock';
  END IF;

  IF v_role IN ('storekeeper', 'accountant') AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: staff can only receive stock in their assigned branch';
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
    p_branch_id, p_product_id, 'purchase', p_quantity, 'stock_receipt',
    trim(COALESCE(NULLIF(p_notes, ''), CASE WHEN v_supplier_name <> '' THEN 'Received from ' || v_supplier_name ELSE 'Stock received' END)),
    v_staff_id
  )
  RETURNING id INTO v_move_id;

  INSERT INTO public.stock_receipts (
    branch_id, product_id, supplier_id, quantity, unit_cost_kobo, reference, notes, movement_id, received_by
  ) VALUES (
    p_branch_id, p_product_id, p_supplier_id, p_quantity, p_unit_cost_kobo, trim(COALESCE(p_reference, '')), trim(COALESCE(p_notes, '')), v_move_id, v_staff_id
  )
  RETURNING id INTO v_receipt_id;

  RETURN jsonb_build_object(
    'stock_receipt_id', v_receipt_id,
    'movement_id', v_move_id,
    'branch_id', p_branch_id,
    'product_id', p_product_id,
    'quantity', p_quantity
  );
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
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only branch staff, Manager, or Owner can request adjustments';
  END IF;

  IF v_role IN ('storekeeper', 'accountant') AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: staff can only request adjustments for their assigned branch';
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
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF v_role IN ('storekeeper', 'accountant') AND p_branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: branch scope';
  END IF;

  IF p_shelf_qty IS NULL OR p_shelf_qty < 0 THEN
    RAISE EXCEPTION 'Shelf quantity cannot be negative';
  END IF;

  SELECT COALESCE(SUM(quantity_delta), 0)::integer INTO v_system_qty
  FROM public.stock_movements WHERE branch_id = p_branch_id AND product_id = p_product_id;

  v_variance := p_shelf_qty - v_system_qty;

  IF v_variance <> 0 AND p_create_adjustment_request THEN
    INSERT INTO public.stock_adjustment_requests (
      branch_id, product_id, movement_type, quantity_delta, reason, requested_by
    ) VALUES (
      p_branch_id, p_product_id, 'adjustment', v_variance,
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

CREATE OR REPLACE FUNCTION public.list_stock_adjustment_requests(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid, branch_id uuid, branch_name text, product_id uuid, sku text, product_name text,
  movement_type public.stock_movement_type, quantity_delta integer, reason text, status text,
  requested_by uuid, requested_by_name text, reviewed_by_name text, review_notes text,
  can_review boolean, created_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
BEGIN
  IF v_role NOT IN ('storekeeper', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  RETURN QUERY
  SELECT ar.id, ar.branch_id, b.name, ar.product_id, p.sku, p.name,
    ar.movement_type, ar.quantity_delta, ar.reason, ar.status, ar.requested_by,
    req_s.full_name, rev_s.full_name, ar.review_notes,
    (v_role IN ('manager', 'owner') AND ar.status = 'pending' AND ar.requested_by IS DISTINCT FROM v_staff_id),
    ar.created_at
  FROM public.stock_adjustment_requests ar
  JOIN public.branches b ON b.id = ar.branch_id
  JOIN public.products p ON p.id = ar.product_id
  JOIN public.staff req_s ON req_s.id = ar.requested_by
  LEFT JOIN public.staff rev_s ON rev_s.id = ar.reviewed_by
  WHERE (v_role IN ('manager', 'owner') OR ar.branch_id = v_staff_branch)
    AND (p_branch_id IS NULL OR v_role NOT IN ('manager', 'owner') OR ar.branch_id = p_branch_id)
  ORDER BY ar.created_at DESC LIMIT 150;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_stock_counts(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid, branch_id uuid, branch_name text, product_id uuid, sku text, product_name text,
  system_qty integer, shelf_qty integer, variance_qty integer, notes text,
  counted_by_name text, adjustment_request_id uuid, created_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
BEGIN
  IF v_role NOT IN ('storekeeper', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  RETURN QUERY
  SELECT sc.id, sc.branch_id, b.name, sc.product_id, p.sku, p.name,
    sc.system_qty, sc.shelf_qty, sc.variance_qty, sc.notes, st.full_name, sc.adjustment_request_id, sc.created_at
  FROM public.stock_counts sc
  JOIN public.branches b ON b.id = sc.branch_id
  JOIN public.products p ON p.id = sc.product_id
  JOIN public.staff st ON st.id = sc.counted_by
  WHERE (v_role IN ('manager', 'owner') OR sc.branch_id = v_staff_branch)
    AND (p_branch_id IS NULL OR v_role NOT IN ('manager', 'owner') OR sc.branch_id = p_branch_id)
  ORDER BY sc.created_at DESC LIMIT 150;
END;
$$;
