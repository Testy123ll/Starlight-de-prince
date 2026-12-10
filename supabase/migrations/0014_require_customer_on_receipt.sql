-- Starlight De Prince — Stage 12: Require customer on every staff receipt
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

  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer name is required on every receipt';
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
