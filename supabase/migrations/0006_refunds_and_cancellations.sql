-- Starlight De Prince — Stage 4: Refunds (4-step workflow) & Cancellations with Approval

-- 1. Receipt Cancellation Requests table (no hard deletes; reason + approval)
CREATE TABLE IF NOT EXISTS public.receipt_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.receipts(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  requested_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  review_notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT receipt_cancellations_no_self_approve CHECK (
    reviewed_by IS NULL OR reviewed_by IS DISTINCT FROM requested_by
  )
);

CREATE INDEX IF NOT EXISTS idx_receipt_cancellations_receipt ON public.receipt_cancellations (receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_cancellations_branch_status ON public.receipt_cancellations (branch_id, status);

ALTER TABLE public.receipt_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_cancellations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.receipt_cancellations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.receipt_cancellations TO authenticated;

CREATE POLICY receipt_cancellations_select_staff ON public.receipt_cancellations
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.is_active_staff())
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY receipt_cancellations_insert_staff ON public.receipt_cancellations
  FOR INSERT TO authenticated
  WITH CHECK (
    requested_by = (SELECT private.current_staff_id())
    AND status = 'requested'
    AND (
      (SELECT private.current_staff_role()) IN ('owner', 'manager')
      OR (
        (SELECT private.current_staff_role()) IN ('sales', 'accountant')
        AND branch_id = (SELECT private.current_staff_branch_id())
      )
    )
  );

CREATE POLICY receipt_cancellations_update_leadership ON public.receipt_cancellations
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('owner', 'manager'))
  WITH CHECK (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    AND reviewed_by = (SELECT private.current_staff_id())
    AND reviewed_by IS DISTINCT FROM requested_by
  );

CREATE TRIGGER trg_audit_receipt_cancellations AFTER INSERT OR UPDATE ON public.receipt_cancellations
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();

-- 2. Request Cancellation RPC
CREATE OR REPLACE FUNCTION public.request_receipt_cancellation(
  p_receipt_id uuid,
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
  v_receipt public.receipts%ROWTYPE;
  v_collected_qty integer;
  v_confirmed_paid bigint;
  v_req_id uuid;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('sales', 'accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: insufficient role to request cancellation';
  END IF;

  IF char_length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Cancellation reason (min 3 characters) is required';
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
    RAISE EXCEPTION 'Receipt is already cancelled';
  END IF;

  SELECT COALESCE(SUM(ci.quantity_released), 0)::integer
    INTO v_collected_qty
  FROM public.collection_items ci
  JOIN public.collections c ON c.id = ci.collection_id
  WHERE c.receipt_id = v_receipt.id;

  IF v_collected_qty > 0 THEN
    RAISE EXCEPTION 'Cannot cancel receipt after goods have been collected; submit a refund request instead';
  END IF;

  SELECT COALESCE(SUM(amount_kobo), 0)::bigint
    INTO v_confirmed_paid
  FROM public.payments
  WHERE receipt_id = v_receipt.id AND status = 'confirmed';

  IF v_confirmed_paid > 0 THEN
    RAISE EXCEPTION 'Cannot cancel receipt with confirmed payments; process a refund or reverse payment first';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.receipt_cancellations
    WHERE receipt_id = v_receipt.id AND status = 'requested'
  ) THEN
    RAISE EXCEPTION 'A cancellation request is already pending for this receipt';
  END IF;

  INSERT INTO public.receipt_cancellations (receipt_id, branch_id, reason, requested_by)
  VALUES (v_receipt.id, v_receipt.branch_id, trim(p_reason), v_staff_id)
  RETURNING id INTO v_req_id;

  RETURN v_req_id;
END;
$$;

REVOKE ALL ON FUNCTION public.request_receipt_cancellation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_receipt_cancellation(uuid, text) TO authenticated;

-- 3. Approve or Reject Cancellation RPC (Manager/Owner, no self-approval)
CREATE OR REPLACE FUNCTION public.review_receipt_cancellation(
  p_cancellation_id uuid,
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
  v_req public.receipt_cancellations%ROWTYPE;
  v_receipt public.receipts%ROWTYPE;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Manager or Owner can approve or reject cancellations';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid action: must be approve or reject';
  END IF;

  SELECT * INTO v_req
  FROM public.receipt_cancellations
  WHERE id = p_cancellation_id
  FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Cancellation request not found';
  END IF;
  IF v_req.status <> 'requested' THEN
    RAISE EXCEPTION 'Cancellation request already %', v_req.status;
  END IF;
  IF v_req.requested_by = v_staff_id THEN
    RAISE EXCEPTION 'Self-approval blocked: you cannot review your own cancellation request';
  END IF;

  IF p_action = 'reject' THEN
    UPDATE public.receipt_cancellations
    SET status = 'rejected',
        reviewed_by = v_staff_id,
        reviewed_at = now(),
        review_notes = trim(COALESCE(p_notes, ''))
    WHERE id = v_req.id;

    RETURN jsonb_build_object('cancellation_id', v_req.id, 'status', 'rejected');
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = v_req.receipt_id
  FOR UPDATE;

  UPDATE public.receipt_cancellations
  SET status = 'approved',
      reviewed_by = v_staff_id,
      reviewed_at = now(),
      review_notes = trim(COALESCE(p_notes, ''))
  WHERE id = v_req.id;

  UPDATE public.payments
  SET status = 'rejected',
      rejection_reason = 'Receipt cancelled: ' || v_req.reason,
      confirmed_by = v_staff_id,
      confirmed_at = now()
  WHERE receipt_id = v_receipt.id AND status = 'pending';

  UPDATE public.receipts
  SET status = 'cancelled',
      cancel_reason = v_req.reason,
      cancelled_by = v_staff_id,
      cancelled_at = now()
  WHERE id = v_receipt.id;

  RETURN jsonb_build_object('cancellation_id', v_req.id, 'status', 'approved', 'receipt_status', 'cancelled');
END;
$$;

REVOKE ALL ON FUNCTION public.review_receipt_cancellation(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_receipt_cancellation(uuid, text, text) TO authenticated;

-- 4. Step 1: Request Refund (creates linked Refund Note RFN-YYYY-NNNNN)
CREATE OR REPLACE FUNCTION public.request_refund(
  p_receipt_id uuid,
  p_reason text,
  p_items jsonb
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
  v_already_refunded_kobo bigint;
  v_total_req_kobo bigint := 0;
  v_refund public.refunds%ROWTYPE;
  v_item record;
  v_ri public.receipt_items%ROWTYPE;
  v_collected_qty integer;
  v_already_refunded_qty integer;
  v_line_refund_kobo bigint;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('sales', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Sales, Manager, or Owner can request refunds';
  END IF;

  IF char_length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Refund reason (min 3 characters) is required';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Select at least one collected item to refund';
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = p_receipt_id
  FOR UPDATE;

  IF v_receipt.id IS NULL THEN
    RAISE EXCEPTION 'Receipt not found';
  END IF;

  IF v_role = 'sales' AND v_receipt.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: receipt belongs to another branch';
  END IF;

  IF v_receipt.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot refund a cancelled receipt';
  END IF;

  SELECT COALESCE(SUM(amount_kobo), 0)::bigint
    INTO v_confirmed_paid
  FROM public.payments
  WHERE receipt_id = v_receipt.id AND status = 'confirmed';

  IF v_confirmed_paid <= 0 THEN
    RAISE EXCEPTION 'Cannot request refund: no confirmed payment has arrived on this receipt';
  END IF;

  SELECT COALESCE(SUM(total_refund_kobo), 0)::bigint
    INTO v_already_refunded_kobo
  FROM public.refunds
  WHERE receipt_id = v_receipt.id AND status <> 'rejected';

  INSERT INTO public.refunds (
    receipt_id, branch_id, reason, status, total_refund_kobo, requested_by
  ) VALUES (
    v_receipt.id, v_receipt.branch_id, trim(p_reason), 'requested', 0, v_staff_id
  )
  RETURNING * INTO v_refund;

  FOR v_item IN
    SELECT
      (elem->>'receipt_item_id')::uuid AS receipt_item_id,
      SUM((elem->>'quantity')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'receipt_item_id')::uuid
    ORDER BY (elem->>'receipt_item_id')::uuid
  LOOP
    IF v_item.qty IS NULL OR v_item.qty <= 0 THEN
      RAISE EXCEPTION 'Returned quantity must be greater than zero';
    END IF;

    SELECT * INTO v_ri
    FROM public.receipt_items
    WHERE id = v_item.receipt_item_id AND receipt_id = v_receipt.id
    FOR UPDATE;

    IF v_ri.id IS NULL THEN
      RAISE EXCEPTION 'Receipt item % not found on receipt', v_item.receipt_item_id;
    END IF;

    SELECT COALESCE(SUM(ci.quantity_released), 0)::integer
      INTO v_collected_qty
    FROM public.collection_items ci
    WHERE ci.receipt_item_id = v_ri.id;

    SELECT COALESCE(SUM(rfi.quantity_returned), 0)::integer
      INTO v_already_refunded_qty
    FROM public.refund_items rfi
    JOIN public.refunds rf ON rf.id = rfi.refund_id
    WHERE rfi.receipt_item_id = v_ri.id AND rf.status <> 'rejected';

    IF v_already_refunded_qty + v_item.qty > v_collected_qty THEN
      RAISE EXCEPTION 'Over-refund blocked: collected %, already refunded/pending %, requested %',
        v_collected_qty, v_already_refunded_qty, v_item.qty;
    END IF;

    v_line_refund_kobo := v_item.qty::bigint * v_ri.unit_selling_price_kobo;
    v_total_req_kobo := v_total_req_kobo + v_line_refund_kobo;

    INSERT INTO public.refund_items (
      refund_id, receipt_item_id, product_id, quantity_returned, condition, refund_amount_kobo
    ) VALUES (
      v_refund.id, v_ri.id, v_ri.product_id, v_item.qty, 'good', v_line_refund_kobo
    );
  END LOOP;

  IF v_already_refunded_kobo + v_total_req_kobo > v_confirmed_paid THEN
    RAISE EXCEPTION 'Refund cap exceeded: confirmed paid %, already refunded %, requested %',
      v_confirmed_paid, v_already_refunded_kobo, v_total_req_kobo;
  END IF;

  UPDATE public.refunds
  SET total_refund_kobo = v_total_req_kobo
  WHERE id = v_refund.id;

  RETURN jsonb_build_object(
    'refund_id', v_refund.id,
    'refund_number', v_refund.refund_number,
    'status', 'requested',
    'total_refund_kobo', v_total_req_kobo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_refund(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_refund(uuid, text, jsonb) TO authenticated;

-- 5. Step 2: Storekeeper Inspects Returned Goods (splits good vs damaged per receipt_item)
CREATE OR REPLACE FUNCTION public.inspect_refund_goods(
  p_refund_id uuid,
  p_inspections jsonb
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
  v_refund public.refunds%ROWTYPE;
  v_orig record;
  v_entry jsonb;
  v_good integer;
  v_damaged integer;
  v_unit_price bigint;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('storekeeper', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Storekeeper, Manager, or Owner can inspect returned goods';
  END IF;

  SELECT * INTO v_refund
  FROM public.refunds
  WHERE id = p_refund_id
  FOR UPDATE;

  IF v_refund.id IS NULL THEN
    RAISE EXCEPTION 'Refund not found';
  END IF;

  IF v_role = 'storekeeper' AND v_refund.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: refund belongs to another branch';
  END IF;

  IF v_refund.status <> 'requested' THEN
    RAISE EXCEPTION 'Refund must be in requested status to inspect (currently %)', v_refund.status;
  END IF;

  FOR v_orig IN
    SELECT
      rfi.receipt_item_id,
      rfi.product_id,
      SUM(rfi.quantity_returned)::integer AS expected_qty,
      ri.unit_selling_price_kobo
    FROM public.refund_items rfi
    JOIN public.receipt_items ri ON ri.id = rfi.receipt_item_id
    WHERE rfi.refund_id = v_refund.id
    GROUP BY rfi.receipt_item_id, rfi.product_id, ri.unit_selling_price_kobo
  LOOP
    SELECT elem INTO v_entry
    FROM jsonb_array_elements(p_inspections) AS elem
    WHERE (elem->>'receipt_item_id')::uuid = v_orig.receipt_item_id
    LIMIT 1;

    IF v_entry IS NULL THEN
      RAISE EXCEPTION 'Missing inspection breakdown for item %', v_orig.receipt_item_id;
    END IF;

    v_good := COALESCE((v_entry->>'good_qty')::integer, 0);
    v_damaged := COALESCE((v_entry->>'damaged_qty')::integer, 0);

    IF v_good < 0 OR v_damaged < 0 OR (v_good + v_damaged) <> v_orig.expected_qty THEN
      RAISE EXCEPTION 'Good (%) + Damaged (%) must equal returned quantity (%)',
        v_good, v_damaged, v_orig.expected_qty;
    END IF;

    v_unit_price := v_orig.unit_selling_price_kobo;

    DELETE FROM public.refund_items
    WHERE refund_id = v_refund.id AND receipt_item_id = v_orig.receipt_item_id;

    IF v_good > 0 THEN
      INSERT INTO public.refund_items (
        refund_id, receipt_item_id, product_id, quantity_returned, condition, refund_amount_kobo
      ) VALUES (
        v_refund.id, v_orig.receipt_item_id, v_orig.product_id, v_good, 'good', v_good::bigint * v_unit_price
      );
    END IF;

    IF v_damaged > 0 THEN
      INSERT INTO public.refund_items (
        refund_id, receipt_item_id, product_id, quantity_returned, condition, refund_amount_kobo
      ) VALUES (
        v_refund.id, v_orig.receipt_item_id, v_orig.product_id, v_damaged, 'damaged', v_damaged::bigint * v_unit_price
      );
    END IF;
  END LOOP;

  UPDATE public.refunds
  SET status = 'inspected',
      inspected_by = v_staff_id,
      inspected_at = now()
  WHERE id = v_refund.id;

  RETURN jsonb_build_object('refund_id', v_refund.id, 'status', 'inspected');
END;
$$;

REVOKE ALL ON FUNCTION public.inspect_refund_goods(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inspect_refund_goods(uuid, jsonb) TO authenticated;

-- 6. Step 3: Manager / Owner Approves or Rejects Inspected Refund (no self-approval; updates stock ledger)
CREATE OR REPLACE FUNCTION public.approve_or_reject_refund(
  p_refund_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_refund public.refunds%ROWTYPE;
  v_receipt public.receipts%ROWTYPE;
  v_confirmed_paid bigint;
  v_other_refunds bigint;
  v_rfi public.refund_items%ROWTYPE;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Manager or Owner can approve refunds';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid action: must be approve or reject';
  END IF;

  SELECT * INTO v_refund
  FROM public.refunds
  WHERE id = p_refund_id
  FOR UPDATE;

  IF v_refund.id IS NULL THEN
    RAISE EXCEPTION 'Refund not found';
  END IF;

  IF v_refund.requested_by = v_staff_id THEN
    RAISE EXCEPTION 'Self-approval blocked: you cannot approve a refund you requested';
  END IF;

  IF v_refund.status <> 'inspected' THEN
    RAISE EXCEPTION 'Refund must be inspected by Storekeeper before approval (currently %)', v_refund.status;
  END IF;

  IF p_action = 'reject' THEN
    UPDATE public.refunds
    SET status = 'rejected',
        approved_by = v_staff_id,
        approved_at = now()
    WHERE id = v_refund.id;

    RETURN jsonb_build_object('refund_id', v_refund.id, 'status', 'rejected');
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = v_refund.receipt_id
  FOR UPDATE;

  SELECT COALESCE(SUM(amount_kobo), 0)::bigint
    INTO v_confirmed_paid
  FROM public.payments
  WHERE receipt_id = v_receipt.id AND status = 'confirmed';

  SELECT COALESCE(SUM(total_refund_kobo), 0)::bigint
    INTO v_other_refunds
  FROM public.refunds
  WHERE receipt_id = v_receipt.id AND id <> v_refund.id AND status IN ('approved', 'paid');

  IF v_other_refunds + v_refund.total_refund_kobo > v_confirmed_paid THEN
    RAISE EXCEPTION 'Refund exceeds confirmed amount paid on receipt';
  END IF;

  -- Good items return to stock; damaged items are logged separately without inflating sellable stock
  FOR v_rfi IN
    SELECT * FROM public.refund_items WHERE refund_id = v_refund.id
  LOOP
    IF v_rfi.condition = 'good' THEN
      INSERT INTO public.stock_movements (
        branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, reason, created_by
      ) VALUES (
        v_refund.branch_id, v_rfi.product_id, 'return', v_rfi.quantity_returned,
        'refund', v_refund.id, 'Good return restocked on ' || v_refund.refund_number, v_staff_id
      );
    ELSE
      INSERT INTO public.stock_movements (
        branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, reason, created_by
      ) VALUES (
        v_refund.branch_id, v_rfi.product_id, 'return', v_rfi.quantity_returned,
        'refund_damaged', v_refund.id, 'Damaged return received on ' || v_refund.refund_number, v_staff_id
      );
      INSERT INTO public.stock_movements (
        branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, reason, created_by
      ) VALUES (
        v_refund.branch_id, v_rfi.product_id, 'damage', -v_rfi.quantity_returned,
        'refund_damaged', v_refund.id, 'Damaged return written off on ' || v_refund.refund_number, v_staff_id
      );
    END IF;
  END LOOP;

  UPDATE public.refunds
  SET status = 'approved',
      approved_by = v_staff_id,
      approved_at = now()
  WHERE id = v_refund.id;

  RETURN jsonb_build_object(
    'refund_id', v_refund.id,
    'refund_number', v_refund.refund_number,
    'status', 'approved'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_or_reject_refund(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_or_reject_refund(uuid, text) TO authenticated;

-- 7. Step 4: Accountant Pays Approved Refund
CREATE OR REPLACE FUNCTION public.pay_refund(p_refund_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_staff_branch uuid := (SELECT private.current_staff_branch_id());
  v_refund public.refunds%ROWTYPE;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('accountant', 'manager', 'owner') THEN
    RAISE EXCEPTION 'Forbidden: only Accountant, Manager, or Owner can pay refunds';
  END IF;

  SELECT * INTO v_refund
  FROM public.refunds
  WHERE id = p_refund_id
  FOR UPDATE;

  IF v_refund.id IS NULL THEN
    RAISE EXCEPTION 'Refund not found';
  END IF;

  IF v_role = 'accountant' AND v_refund.branch_id IS DISTINCT FROM v_staff_branch THEN
    RAISE EXCEPTION 'Forbidden: refund belongs to another branch';
  END IF;

  IF v_refund.status <> 'approved' THEN
    RAISE EXCEPTION 'Refund must be approved before payout (currently %)', v_refund.status;
  END IF;

  UPDATE public.refunds
  SET status = 'paid',
      paid_by = v_staff_id,
      paid_at = now()
  WHERE id = v_refund.id;

  RETURN jsonb_build_object(
    'refund_id', v_refund.id,
    'refund_number', v_refund.refund_number,
    'status', 'paid',
    'total_refund_kobo', v_refund.total_refund_kobo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pay_refund(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_refund(uuid) TO authenticated;

-- 8. Read RPCs for Refunds & Cancellations UI
CREATE OR REPLACE FUNCTION public.list_refunds_and_cancellations(p_branch_id uuid DEFAULT NULL)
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
  v_refunds jsonb;
  v_cancellations jsonb;
BEGIN
  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: active staff account required';
  END IF;

  SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'created_at' DESC), '[]'::jsonb)
  INTO v_refunds
  FROM (
    SELECT jsonb_build_object(
      'id', rf.id,
      'refund_number', rf.refund_number,
      'receipt_id', rf.receipt_id,
      'receipt_number', r.receipt_number,
      'branch_id', rf.branch_id,
      'branch_name', b.name,
      'customer_name', COALESCE(c.full_name, 'Walk-in Customer'),
      'reason', rf.reason,
      'status', rf.status,
      'total_refund_kobo', rf.total_refund_kobo,
      'requested_by', rf.requested_by,
      'requested_by_name', sr.full_name,
      'inspected_by_name', si.full_name,
      'approved_by_name', sa.full_name,
      'paid_by_name', sp.full_name,
      'can_approve', (v_role IN ('manager', 'owner') AND rf.status = 'inspected' AND rf.requested_by IS DISTINCT FROM v_staff_id),
      'created_at', rf.created_at,
      'items', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', rfi.id,
          'receipt_item_id', rfi.receipt_item_id,
          'product_id', rfi.product_id,
          'product_name', p.name,
          'quantity_returned', rfi.quantity_returned,
          'condition', rfi.condition,
          'refund_amount_kobo', rfi.refund_amount_kobo
        )), '[]'::jsonb)
        FROM public.refund_items rfi
        JOIN public.products p ON p.id = rfi.product_id
        WHERE rfi.refund_id = rf.id
      )
    ) AS row_data
    FROM public.refunds rf
    JOIN public.receipts r ON r.id = rf.receipt_id
    JOIN public.branches b ON b.id = rf.branch_id
    JOIN public.staff sr ON sr.id = rf.requested_by
    LEFT JOIN public.staff si ON si.id = rf.inspected_by
    LEFT JOIN public.staff sa ON sa.id = rf.approved_by
    LEFT JOIN public.staff sp ON sp.id = rf.paid_by
    LEFT JOIN public.customers c ON c.id = r.customer_id
    WHERE (v_role IN ('owner', 'manager') OR rf.branch_id = v_staff_branch)
      AND (p_branch_id IS NULL OR v_role NOT IN ('owner', 'manager') OR rf.branch_id = p_branch_id)
  ) sub;

  SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'created_at' DESC), '[]'::jsonb)
  INTO v_cancellations
  FROM (
    SELECT jsonb_build_object(
      'id', rc.id,
      'receipt_id', rc.receipt_id,
      'receipt_number', r.receipt_number,
      'branch_id', rc.branch_id,
      'branch_name', b.name,
      'customer_name', COALESCE(c.full_name, 'Walk-in Customer'),
      'total_kobo', r.total_kobo,
      'reason', rc.reason,
      'status', rc.status,
      'requested_by', rc.requested_by,
      'requested_by_name', sr.full_name,
      'reviewed_by_name', srv.full_name,
      'can_review', (v_role IN ('manager', 'owner') AND rc.status = 'requested' AND rc.requested_by IS DISTINCT FROM v_staff_id),
      'created_at', rc.created_at
    ) AS row_data
    FROM public.receipt_cancellations rc
    JOIN public.receipts r ON r.id = rc.receipt_id
    JOIN public.branches b ON b.id = rc.branch_id
    JOIN public.staff sr ON sr.id = rc.requested_by
    LEFT JOIN public.staff srv ON srv.id = rc.reviewed_by
    LEFT JOIN public.customers c ON c.id = r.customer_id
    WHERE (v_role IN ('owner', 'manager') OR rc.branch_id = v_staff_branch)
      AND (p_branch_id IS NULL OR v_role NOT IN ('owner', 'manager') OR rc.branch_id = p_branch_id)
  ) sub2;

  RETURN jsonb_build_object('refunds', v_refunds, 'cancellations', v_cancellations);
END;
$$;

REVOKE ALL ON FUNCTION public.list_refunds_and_cancellations(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_refunds_and_cancellations(uuid) TO authenticated;
