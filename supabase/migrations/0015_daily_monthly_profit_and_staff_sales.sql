-- Starlight De Prince — Daily & Monthly Profit, Staff Sales & Board-Type Breakdown Report
-- Owner & Manager only (enforced via private.current_staff_role())

CREATE OR REPLACE FUNCTION public.get_sales_breakdown_report(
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
  v_daily_summary jsonb;
  v_staff_sales jsonb;
  v_board_type_summary jsonb;
  v_staff_daily_goods jsonb;
BEGIN
  IF v_staff_id IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: only Owner or Manager can access profit and staff sales reports';
  END IF;

  -- 1. Daily Profit & Boards Sold
  SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'sale_date' DESC), '[]'::jsonb)
  INTO v_daily_summary
  FROM (
    SELECT jsonb_build_object(
      'sale_date', (r.created_at AT TIME ZONE 'Africa/Lagos')::date::text,
      'receipts_count', COUNT(DISTINCT r.id)::integer,
      'boards_sold', COALESCE(SUM(ri.quantity), 0)::integer,
      'revenue_kobo', COALESCE(SUM(ri.line_total_kobo), 0)::bigint,
      'cost_kobo', COALESCE(SUM(ri.quantity::bigint * COALESCE(pc.cost_price_kobo, 0)), 0)::bigint,
      'profit_kobo', COALESCE(SUM(ri.quantity::bigint * (ri.unit_selling_price_kobo - COALESCE(pc.cost_price_kobo, 0))), 0)::bigint
    ) AS row_data
    FROM public.receipts r
    JOIN public.receipt_items ri ON ri.receipt_id = r.id
    LEFT JOIN public.product_costs pc ON pc.product_id = ri.product_id
    WHERE r.status <> 'cancelled'
      AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
      AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end
    GROUP BY (r.created_at AT TIME ZONE 'Africa/Lagos')::date
  ) d;

  -- 2. Goods Sold by Each Staff Member (Per Person)
  SELECT COALESCE(jsonb_agg(row_data ORDER BY (row_data->>'revenue_kobo')::bigint DESC), '[]'::jsonb)
  INTO v_staff_sales
  FROM (
    SELECT jsonb_build_object(
      'staff_id', COALESCE(s.id::text, 'unknown'),
      'staff_name', COALESCE(s.full_name, 'Unknown Staff'),
      'staff_role', COALESCE(s.role::text, ''),
      'receipts_count', COUNT(DISTINCT r.id)::integer,
      'boards_sold', COALESCE(SUM(ri.quantity), 0)::integer,
      'revenue_kobo', COALESCE(SUM(ri.line_total_kobo), 0)::bigint,
      'profit_kobo', COALESCE(SUM(ri.quantity::bigint * (ri.unit_selling_price_kobo - COALESCE(pc.cost_price_kobo, 0))), 0)::bigint
    ) AS row_data
    FROM public.receipts r
    JOIN public.receipt_items ri ON ri.receipt_id = r.id
    LEFT JOIN public.staff s ON s.id = r.created_by
    LEFT JOIN public.product_costs pc ON pc.product_id = ri.product_id
    WHERE r.status <> 'cancelled'
      AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
      AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end
    GROUP BY s.id, s.full_name, s.role
  ) ss;

  -- 3. Goods Sold by Board Type (e.g. MDF, HDF, Plywood, Backboard, Fluted Panel)
  SELECT COALESCE(jsonb_agg(row_data ORDER BY (row_data->>'boards_sold')::integer DESC), '[]'::jsonb)
  INTO v_board_type_summary
  FROM (
    SELECT jsonb_build_object(
      'board_type', COALESCE(NULLIF(trim(p.board_type), ''), 'Other'),
      'boards_sold', COALESCE(SUM(ri.quantity), 0)::integer,
      'revenue_kobo', COALESCE(SUM(ri.line_total_kobo), 0)::bigint,
      'cost_kobo', COALESCE(SUM(ri.quantity::bigint * COALESCE(pc.cost_price_kobo, 0)), 0)::bigint,
      'profit_kobo', COALESCE(SUM(ri.quantity::bigint * (ri.unit_selling_price_kobo - COALESCE(pc.cost_price_kobo, 0))), 0)::bigint
    ) AS row_data
    FROM public.receipts r
    JOIN public.receipt_items ri ON ri.receipt_id = r.id
    JOIN public.products p ON p.id = ri.product_id
    LEFT JOIN public.product_costs pc ON pc.product_id = p.id
    WHERE r.status <> 'cancelled'
      AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
      AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end
    GROUP BY COALESCE(NULLIF(trim(p.board_type), ''), 'Other')
  ) bt;

  -- 4. Daily Goods Sold per Person per Board Type / Product
  SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'sale_date' DESC, row_data->>'staff_name' ASC, (row_data->>'boards_sold')::integer DESC), '[]'::jsonb)
  INTO v_staff_daily_goods
  FROM (
    SELECT jsonb_build_object(
      'sale_date', (r.created_at AT TIME ZONE 'Africa/Lagos')::date::text,
      'staff_name', COALESCE(s.full_name, 'Unknown Staff'),
      'board_type', COALESCE(NULLIF(trim(p.board_type), ''), 'Other'),
      'product_name', p.name,
      'boards_sold', COALESCE(SUM(ri.quantity), 0)::integer,
      'revenue_kobo', COALESCE(SUM(ri.line_total_kobo), 0)::bigint,
      'profit_kobo', COALESCE(SUM(ri.quantity::bigint * (ri.unit_selling_price_kobo - COALESCE(pc.cost_price_kobo, 0))), 0)::bigint
    ) AS row_data
    FROM public.receipts r
    JOIN public.receipt_items ri ON ri.receipt_id = r.id
    JOIN public.products p ON p.id = ri.product_id
    LEFT JOIN public.staff s ON s.id = r.created_by
    LEFT JOIN public.product_costs pc ON pc.product_id = p.id
    WHERE r.status <> 'cancelled'
      AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)
      AND (r.created_at AT TIME ZONE 'Africa/Lagos')::date BETWEEN v_start AND v_end
    GROUP BY (r.created_at AT TIME ZONE 'Africa/Lagos')::date, s.full_name, COALESCE(NULLIF(trim(p.board_type), ''), 'Other'), p.name
  ) sd;

  RETURN jsonb_build_object(
    'start_date', v_start::text,
    'end_date', v_end::text,
    'daily_summary', v_daily_summary,
    'staff_sales', v_staff_sales,
    'board_type_summary', v_board_type_summary,
    'staff_daily_goods', v_staff_daily_goods
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_sales_breakdown_report(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_breakdown_report(uuid, date, date) TO authenticated;
