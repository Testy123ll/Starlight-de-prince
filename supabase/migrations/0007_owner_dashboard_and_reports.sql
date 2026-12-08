-- Starlight De Prince — Stage 5: Owner/Manager Dashboard Metrics & Audit Log Viewer

CREATE OR REPLACE FUNCTION public.get_owner_dashboard_metrics(
  p_branch_id uuid DEFAULT NULL,
  p_start_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT private.current_staff_id());
  v_role public.staff_role := (SELECT private.current_staff_role());
  v_today_lagos date := (now() AT TIME ZONE 'Africa/Lagos')::date;
  v_start date := COALESCE(p_start_date, v_today_lagos);
  v_end date := COALESCE(p_end_date, v_today_lagos);
  v_sales_kobo bigint;
  v_sales_count integer;
  v_confirmed_kobo bigint;
  v_awaiting_kobo bigint;
  v_awaiting_count integer;
  v_awaiting_coll_count integer;
  v_awaiting_coll_units integer;
  v_total_debts_kobo bigint;
  v_refunds_kobo bigint;
  v_refunds_count integer;
  v_profit_kobo bigint;
  v_low_stock jsonb;
  v_best_selling jsonb;
  v_report_rows jsonb;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only Owner or Manager can access dashboard reports';
  END IF;

  -- Sales in selected date/branch range
  SELECT
    COALESCE(SUM(r.total_kobo), 0)::bigint,
    COUNT(*)::integer
  INTO v_sales_kobo, v_sales_count
  FROM public.receipts r
  WHERE r.status <> 'cancelled'
    AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
    AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end;

  -- Confirmed money in selected date/branch range
  SELECT COALESCE(SUM(py.amount_kobo), 0)::bigint
  INTO v_confirmed_kobo
  FROM public.payments py
  JOIN public.receipts r ON r.id = py.receipt_id
  WHERE py.status = 'confirmed'
    AND r.status <> 'cancelled'
    AND (p_branch_id IS NULL OR py.branch_id = p_branch_id)
    AND (COALESCE(py.confirmed_at, py.created_at) AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end;

  -- Pending payments awaiting confirmation (operational queue)
  SELECT
    COALESCE(SUM(py.amount_kobo), 0)::bigint,
    COUNT(*)::integer
  INTO v_awaiting_kobo, v_awaiting_count
  FROM public.payments py
  JOIN public.receipts r ON r.id = py.receipt_id
  WHERE py.status = 'pending'
    AND r.status <> 'cancelled'
    AND (p_branch_id IS NULL OR py.branch_id = p_branch_id);

  -- Goods awaiting collection (non-cancelled receipts with remaining uncollected units)
  WITH item_rem AS (
    SELECT
      r.id AS receipt_id,
      GREATEST(
        ri.quantity - COALESCE((SELECT SUM(ci.quantity_released) FROM public.collection_items ci WHERE ci.receipt_item_id = ri.id), 0),
        0
      )::integer AS rem_qty
    FROM public.receipt_items ri
    JOIN public.receipts r ON r.id = ri.receipt_id
    WHERE r.status <> 'cancelled'
      AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
  )
  SELECT
    COUNT(DISTINCT CASE WHEN rem_qty > 0 THEN receipt_id END)::integer,
    COALESCE(SUM(rem_qty), 0)::integer
  INTO v_awaiting_coll_count, v_awaiting_coll_units
  FROM item_rem;

  -- Total outstanding customer debts across active receipts
  SELECT COALESCE(SUM(
    GREATEST(
      r.total_kobo
      - COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0)
      + COALESCE((SELECT SUM(rf.total_refund_kobo) FROM public.refunds rf WHERE rf.receipt_id = r.id AND rf.status = 'paid'), 0),
      0
    )
  ), 0)::bigint
  INTO v_total_debts_kobo
  FROM public.receipts r
  WHERE r.status <> 'cancelled'
    AND (p_branch_id IS NULL OR r.branch_id = p_branch_id);

  -- Refunds in selected date/branch range (excluding rejected)
  SELECT
    COALESCE(SUM(rf.total_refund_kobo), 0)::bigint,
    COUNT(*)::integer
  INTO v_refunds_kobo, v_refunds_count
  FROM public.refunds rf
  WHERE rf.status <> 'rejected'
    AND (p_branch_id IS NULL OR rf.branch_id = p_branch_id)
    AND (rf.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end;

  -- Estimated Gross Profit (Owner & Manager only)
  SELECT COALESCE(SUM(
    ri.quantity::bigint * (ri.unit_selling_price_kobo - COALESCE(pc.cost_price_kobo, 0))
  ), 0)::bigint
  INTO v_profit_kobo
  FROM public.receipt_items ri
  JOIN public.receipts r ON r.id = ri.receipt_id
  LEFT JOIN public.product_costs pc ON pc.product_id = ri.product_id
  WHERE r.status <> 'cancelled'
    AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
    AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end;

  -- Low Stock items across branch scope
  SELECT COALESCE(jsonb_agg(row_data ORDER BY (row_data->>'available_stock')::integer ASC), '[]'::jsonb)
  INTO v_low_stock
  FROM (
    SELECT jsonb_build_object(
      'branch_id', st.branch_id,
      'branch_name', b.name,
      'product_id', p.id,
      'sku', p.sku,
      'name', p.name,
      'available_stock', st.available_stock,
      'low_stock_level', p.low_stock_level
    ) AS row_data
    FROM public.get_branch_stock(p_branch_id) st
    JOIN public.branches b ON b.id = st.branch_id
    JOIN public.products p ON p.id = st.product_id
    WHERE st.available_stock <= p.low_stock_level
  ) ls;

  -- Best-Selling Products in selected date/branch range
  SELECT COALESCE(jsonb_agg(row_data ORDER BY (row_data->>'units_sold')::integer DESC), '[]'::jsonb)
  INTO v_best_selling
  FROM (
    SELECT jsonb_build_object(
      'product_id', p.id,
      'sku', p.sku,
      'name', p.name,
      'units_sold', SUM(ri.quantity)::integer,
      'revenue_kobo', SUM(ri.line_total_kobo)::bigint,
      'profit_kobo', SUM(ri.quantity::bigint * (ri.unit_selling_price_kobo - COALESCE(pc.cost_price_kobo, 0)))::bigint
    ) AS row_data
    FROM public.receipt_items ri
    JOIN public.receipts r ON r.id = ri.receipt_id
    JOIN public.products p ON p.id = ri.product_id
    LEFT JOIN public.product_costs pc ON pc.product_id = p.id
    WHERE r.status <> 'cancelled'
      AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
      AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end
    GROUP BY p.id, p.sku, p.name
    ORDER BY SUM(ri.quantity) DESC
    LIMIT 10
  ) bs;

  -- Detailed sales rows for CSV export
  SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'created_at' DESC), '[]'::jsonb)
  INTO v_report_rows
  FROM (
    SELECT jsonb_build_object(
      'receipt_number', r.receipt_number,
      'created_at', r.created_at,
      'branch_name', b.name,
      'customer_name', COALESCE(c.full_name, 'Walk-in Customer'),
      'status', r.status,
      'total_kobo', r.total_kobo,
      'confirmed_paid_kobo', COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0),
      'balance_kobo', GREATEST(r.total_kobo - COALESCE((SELECT SUM(py.amount_kobo) FROM public.payments py WHERE py.receipt_id = r.id AND py.status = 'confirmed'), 0), 0),
      'created_by_name', s.full_name
    ) AS row_data
    FROM public.receipts r
    JOIN public.branches b ON b.id = r.branch_id
    JOIN public.staff s ON s.id = r.created_by
    LEFT JOIN public.customers c ON c.id = r.customer_id
    WHERE r.status <> 'cancelled'
      AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
      AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end
  ) exp;

  RETURN jsonb_build_object(
    'start_date', v_start,
    'end_date', v_end,
    'sales_kobo', v_sales_kobo,
    'sales_count', v_sales_count,
    'money_confirmed_kobo', v_confirmed_kobo,
    'awaiting_confirmation_kobo', v_awaiting_kobo,
    'awaiting_confirmation_count', v_awaiting_count,
    'goods_awaiting_collection_count', v_awaiting_coll_count,
    'goods_awaiting_collection_units', v_awaiting_coll_units,
    'total_debts_kobo', v_total_debts_kobo,
    'refunds_kobo', v_refunds_kobo,
    'refunds_count', v_refunds_count,
    'estimated_gross_profit_kobo', v_profit_kobo,
    'low_stock_items', v_low_stock,
    'best_selling_products', v_best_selling,
    'report_rows', v_report_rows
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_dashboard_metrics(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_dashboard_metrics(uuid, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_audit_log(
  p_branch_id uuid DEFAULT NULL,
  p_entity_table text DEFAULT '',
  p_start_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  actor_name text,
  actor_role text,
  branch_name text,
  action text,
  entity_table text,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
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
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only Owner or Manager can view audit log';
  END IF;

  RETURN QUERY
  SELECT
    al.id,
    COALESCE(s.full_name, 'System') AS actor_name,
    al.actor_role,
    COALESCE(b.name, 'All Branches') AS branch_name,
    al.action,
    al.entity_table,
    al.entity_id,
    al.before_data,
    al.after_data,
    al.created_at
  FROM public.audit_log al
  LEFT JOIN public.staff s ON s.id = al.actor_staff_id
  LEFT JOIN public.branches b ON b.id = al.branch_id
  WHERE (p_branch_id IS NULL OR al.branch_id = p_branch_id)
    AND (trim(COALESCE(p_entity_table, '')) = '' OR al.entity_table = trim(p_entity_table))
    AND (p_start_date IS NULL OR (al.created_at AT TIME ZONE 'Africa/Lagos')::date >= p_start_date)
    AND (p_end_date IS NULL OR (al.created_at AT TIME ZONE 'Africa/Lagos')::date <= p_end_date)
  ORDER BY al.created_at DESC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.list_audit_log(uuid, text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_audit_log(uuid, text, date, date) TO authenticated;
