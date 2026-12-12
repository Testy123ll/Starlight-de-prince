-- Fix field name mismatch in list_release_queue so Goods Release accurately
-- shows paid/credit-approved receipts as ready to release along with quantities.
CREATE OR REPLACE FUNCTION public.list_release_queue(p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'customer_phone', COALESCE(c.phone, ''),
      'status', r.status,
      'is_credit_sale', r.is_credit_sale,
      'total_kobo', r.total_kobo,
      'confirmed_paid_kobo', COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0),
      'can_release', (
        r.is_credit_sale
        OR COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0) >= r.total_kobo
      ),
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
          'sold_qty', ri.quantity,
          'released_qty', COALESCE((SELECT SUM(ci.quantity_released) FROM public.collection_items ci WHERE ci.receipt_item_id = ri.id), 0),
          'remaining_qty', GREATEST(ri.quantity - COALESCE((SELECT SUM(ci.quantity_released) FROM public.collection_items ci WHERE ci.receipt_item_id = ri.id), 0), 0),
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
$function$;
