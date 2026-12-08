-- Starlight De Prince — Stage 3: Payments, Credit Approvals, Goods Release, Stock Ledger & Debts

-- 1. List Payment Confirmation Queue + Receipts needing payment/credit attention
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
    (py.status = 'pending' AND py.created_by IS DISTINCT FROM v_staff_id) AS can_current_user_confirm,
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

REVOKE ALL ON FUNCTION public.list_payment_queue(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_payment_queue(uuid) TO authenticated;

-- 2. Atomic Payment Confirmation / Rejection (blocks self-approval, double-tap, overpayment)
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

  IF v_payment.created_by IS NOT NULL AND v_payment.created_by = v_staff_id THEN
    RAISE EXCEPTION 'Self-approval blocked: you cannot confirm or reject a payment you created';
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

  -- Confirm path: guard against overpayment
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

REVOKE ALL ON FUNCTION public.confirm_or_reject_payment(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_or_reject_payment(uuid, text, text) TO authenticated;

-- 3. Record Additional Part Payment (atomic overpayment guard)
CREATE OR REPLACE FUNCTION public.record_part_payment(
  p_receipt_id uuid,
  p_amount_kobo bigint,
  p_method public.payment_method DEFAULT 'cash',
  p_reference text DEFAULT ''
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
  v_active_payments bigint;
  v_payment_id uuid;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('sales', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: insufficient role to record payments';
  END IF;

  IF p_amount_kobo <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = p_receipt_id
  FOR UPDATE;

  IF v_receipt.id IS NULL THEN
    RAISE EXCEPTION 'Receipt not found';
  END IF;

  IF v_role IN ('sales', 'accountant') AND v_receipt.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: receipt belongs to another branch';
  END IF;

  IF v_receipt.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot record payment on a cancelled receipt';
  END IF;

  SELECT COALESCE(SUM(amount_kobo), 0)::bigint
    INTO v_active_payments
  FROM public.payments
  WHERE receipt_id = v_receipt.id
    AND status IN ('confirmed', 'pending');

  IF v_active_payments + p_amount_kobo > v_receipt.total_kobo THEN
    RAISE EXCEPTION 'Overpayment blocked: remaining payable balance is % kobo',
      GREATEST(v_receipt.total_kobo - v_active_payments, 0);
  END IF;

  INSERT INTO public.payments (
    receipt_id, branch_id, amount_kobo, method, reference, status, created_by
  ) VALUES (
    v_receipt.id, v_receipt.branch_id, p_amount_kobo, p_method, trim(COALESCE(p_reference, '')), 'pending', v_staff_id
  )
  RETURNING id INTO v_payment_id;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'receipt_id', v_receipt.id,
    'amount_kobo', p_amount_kobo,
    'status', 'pending'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_part_payment(uuid, bigint, public.payment_method, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_part_payment(uuid, bigint, public.payment_method, text) TO authenticated;

-- 4. Manager / Owner Credit Sale Approval
CREATE OR REPLACE FUNCTION public.approve_credit_sale(p_receipt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_receipt public.receipts%ROWTYPE;
  v_next_status public.receipt_status;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Manager or Owner can approve credit sales';
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = p_receipt_id
  FOR UPDATE;

  IF v_receipt.id IS NULL THEN
    RAISE EXCEPTION 'Receipt not found';
  END IF;
  IF v_receipt.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot approve credit on a cancelled receipt';
  END IF;
  IF v_receipt.customer_id IS NULL THEN
    RAISE EXCEPTION 'Credit sales require a named customer record';
  END IF;

  v_next_status := CASE
    WHEN v_receipt.status IN ('awaiting_confirmation', 'part_paid') THEN 'credit_approved'::public.receipt_status
    ELSE v_receipt.status
  END;

  UPDATE public.receipts
  SET is_credit_sale = true,
      credit_approved_by = v_staff_id,
      credit_approved_at = now(),
      status = v_next_status
  WHERE id = v_receipt.id;

  RETURN jsonb_build_object(
    'receipt_id', v_receipt.id,
    'is_credit_sale', true,
    'status', v_next_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_credit_sale(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_credit_sale(uuid) TO authenticated;

-- 5. Storekeeper Release Queue
CREATE OR REPLACE FUNCTION public.list_release_queue(p_branch_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_result jsonb;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Manager, or Owner can access release queue';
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
      'customer_phone', COALESCE(c.phone, ''),
      'status', r.status,
      'total_kobo', r.total_kobo,
      'confirmed_paid_kobo', COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0),
      'is_credit_sale', r.is_credit_sale,
      'can_release', (
        r.status NOT IN ('cancelled', 'released')
        AND (
          r.is_credit_sale = true
          OR COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0) >= r.total_kobo
        )
      ),
      'created_at', r.created_at,
      'items', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'receipt_item_id', ri.id,
          'product_id', ri.product_id,
          'sku', p.sku,
          'product_name', p.name,
          'sold_qty', ri.quantity,
          'released_qty', COALESCE((SELECT SUM(ci.quantity_released) FROM public.collection_items ci WHERE ci.receipt_item_id = ri.id), 0),
          'remaining_qty', ri.quantity - COALESCE((SELECT SUM(ci.quantity_released) FROM public.collection_items ci WHERE ci.receipt_item_id = ri.id), 0)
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

REVOKE ALL ON FUNCTION public.list_release_queue(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_release_queue(uuid) TO authenticated;

-- 6. Atomic Goods Release (blocks unconfirmed unpaid without credit, blocks double/over release)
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
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Manager, or Owner can release goods';
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = p_receipt_id
  FOR UPDATE;

  IF v_receipt.id IS NULL THEN
    RAISE EXCEPTION 'Receipt not found';
  END IF;

  IF v_role = 'storekeeper' AND v_receipt.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: receipt belongs to another branch';
  END IF;

  IF v_receipt.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot release goods on a cancelled receipt';
  END IF;
  IF v_receipt.status = 'released' THEN
    RAISE EXCEPTION 'Double release blocked: all goods on this receipt have already been released';
  END IF;

  SELECT COALESCE(SUM(amount_kobo), 0)::bigint
    INTO v_confirmed_paid
  FROM public.payments
  WHERE receipt_id = v_receipt.id AND status = 'confirmed';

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
    SELECT
      (elem->>'receipt_item_id')::uuid AS receipt_item_id,
      SUM((elem->>'quantity')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'receipt_item_id')::uuid
    ORDER BY (elem->>'receipt_item_id')::uuid
  LOOP
    IF v_item.qty IS NULL OR v_item.qty <= 0 THEN
      RAISE EXCEPTION 'Release quantity must be greater than zero';
    END IF;

    SELECT * INTO v_ri
    FROM public.receipt_items
    WHERE id = v_item.receipt_item_id AND receipt_id = v_receipt.id
    FOR UPDATE;

    IF v_ri.id IS NULL THEN
      RAISE EXCEPTION 'Receipt item % not found on this receipt', v_item.receipt_item_id;
    END IF;

    SELECT COALESCE(SUM(quantity_released), 0)::integer
      INTO v_already_released
    FROM public.collection_items
    WHERE receipt_item_id = v_ri.id;

    IF v_already_released + v_item.qty > v_ri.quantity THEN
      RAISE EXCEPTION 'Double/over release blocked: sold %, already released %, requested %',
        v_ri.quantity, v_already_released, v_item.qty;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(v_receipt.branch_id::text || ':' || v_ri.product_id::text));

    SELECT COALESCE(SUM(quantity_delta), 0)::integer
      INTO v_on_hand
    FROM public.stock_movements
    WHERE branch_id = v_receipt.branch_id AND product_id = v_ri.product_id;

    IF v_on_hand < v_item.qty THEN
      RAISE EXCEPTION 'Physical warehouse stock (%) is less than release quantity (%)', v_on_hand, v_item.qty;
    END IF;

    INSERT INTO public.collection_items (collection_id, receipt_item_id, product_id, quantity_released)
    VALUES (v_collection_id, v_ri.id, v_ri.product_id, v_item.qty);

    INSERT INTO public.stock_movements (
      branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, reason, created_by
    ) VALUES (
      v_receipt.branch_id, v_ri.product_id, 'collection', -v_item.qty, 'collection', v_collection_id,
      'Goods released on ' || v_receipt.receipt_number, v_staff_id
    );

    v_total_released_now := v_total_released_now + v_item.qty;
  END LOOP;

  IF v_total_released_now <= 0 THEN
    RAISE EXCEPTION 'No items released';
  END IF;

  SELECT COALESCE(SUM(ri.quantity - COALESCE(col.qty_rel, 0)), 0)::integer
    INTO v_remaining_after
  FROM public.receipt_items ri
  LEFT JOIN (
    SELECT ci.receipt_item_id, SUM(ci.quantity_released)::integer AS qty_rel
    FROM public.collection_items ci
    GROUP BY ci.receipt_item_id
  ) col ON col.receipt_item_id = ri.id
  WHERE ri.receipt_id = v_receipt.id;

  v_next_status := CASE
    WHEN v_remaining_after = 0 THEN 'released'::public.receipt_status
    ELSE 'partially_released'::public.receipt_status
  END;

  UPDATE public.receipts
  SET status = v_next_status
  WHERE id = v_receipt.id;

  RETURN jsonb_build_object(
    'collection_id', v_collection_id,
    'receipt_status', v_next_status,
    'remaining_units', v_remaining_after
  );
END;
$$;

REVOKE ALL ON FUNCTION public.release_goods(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_goods(uuid, jsonb, text) TO authenticated;

-- 7. Stock Receiving, Adjustments & Damage (append-only ledger)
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
    IF p_movement_type NOT IN ('purchase', 'damage') THEN
      RAISE EXCEPTION 'Forbidden: only Manager or Owner can record % movements', p_movement_type;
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

REVOKE ALL ON FUNCTION public.record_stock_movement(uuid, uuid, public.stock_movement_type, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_stock_movement(uuid, uuid, public.stock_movement_type, integer, text) TO authenticated;

-- 8. Stock Movements Ledger Query
CREATE OR REPLACE FUNCTION public.list_stock_movements(
  p_branch_id uuid DEFAULT NULL,
  p_product_id uuid DEFAULT NULL
)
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
  created_by_name text,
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
  IF v_role NOT IN ('storekeeper', 'sales', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: role cannot view stock ledger';
  END IF;

  RETURN QUERY
  SELECT
    sm.id,
    sm.branch_id,
    b.name AS branch_name,
    sm.product_id,
    p.sku,
    p.name AS product_name,
    sm.movement_type,
    sm.quantity_delta,
    sm.reason,
    s.full_name AS created_by_name,
    sm.created_at
  FROM public.stock_movements sm
  JOIN public.branches b ON b.id = sm.branch_id
  JOIN public.products p ON p.id = sm.product_id
  JOIN public.staff s ON s.id = sm.created_by
  WHERE (
    v_role IN ('owner', 'manager')
    OR sm.branch_id = v_staff_branch
  )
  AND (p_branch_id IS NULL OR v_role NOT IN ('owner', 'manager') OR sm.branch_id = p_branch_id)
  AND (p_product_id IS NULL OR sm.product_id = p_product_id)
  ORDER BY sm.created_at DESC
  LIMIT 150;
END;
$$;

REVOKE ALL ON FUNCTION public.list_stock_movements(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_stock_movements(uuid, uuid) TO authenticated;

-- 9. Customer Debts (calculated from receipts, confirmed payments, and paid refunds)
CREATE OR REPLACE FUNCTION public.list_customer_debts(p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  receipt_id uuid,
  receipt_number text,
  branch_id uuid,
  branch_name text,
  customer_id uuid,
  customer_name text,
  customer_phone text,
  total_kobo bigint,
  confirmed_paid_kobo bigint,
  paid_refund_kobo bigint,
  debt_kobo bigint,
  is_credit_sale boolean,
  status public.receipt_status,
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
  IF v_role NOT IN ('accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Accountant, Manager, or Owner can view customer debts';
  END IF;

  RETURN QUERY
  SELECT
    r.id AS receipt_id,
    r.receipt_number,
    r.branch_id,
    b.name AS branch_name,
    r.customer_id,
    COALESCE(c.full_name, 'Walk-in Customer') AS customer_name,
    COALESCE(c.phone, '') AS customer_phone,
    r.total_kobo,
    COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0)::bigint AS confirmed_paid_kobo,
    COALESCE((SELECT SUM(rf.total_refund_kobo) FROM public.refunds rf WHERE rf.receipt_id = r.id AND rf.status = 'paid'), 0)::bigint AS paid_refund_kobo,
    GREATEST(
      r.total_kobo
      - COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0)
      + COALESCE((SELECT SUM(rf.total_refund_kobo) FROM public.refunds rf WHERE rf.receipt_id = r.id AND rf.status = 'paid'), 0),
      0
    )::bigint AS debt_kobo,
    r.is_credit_sale,
    r.status,
    r.created_at
  FROM public.receipts r
  JOIN public.branches b ON b.id = r.branch_id
  LEFT JOIN public.customers c ON c.id = r.customer_id
  WHERE r.status <> 'cancelled'
    AND (
      v_role IN ('owner', 'manager')
      OR r.branch_id = v_staff_branch
    )
    AND (p_branch_id IS NULL OR v_role NOT IN ('owner', 'manager') OR r.branch_id = p_branch_id)
    AND GREATEST(
      r.total_kobo
      - COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0)
      + COALESCE((SELECT SUM(rf.total_refund_kobo) FROM public.refunds rf WHERE rf.receipt_id = r.id AND rf.status = 'paid'), 0),
      0
    ) > 0
  ORDER BY r.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_customer_debts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_customer_debts(uuid) TO authenticated;
