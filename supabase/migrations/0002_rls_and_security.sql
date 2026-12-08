-- Starlight De Prince — Row Level Security, Audit Triggers & Storage Policies (Stage 1)

-- Helper functions inside private schema (never exposed as Data API RPCs)
CREATE OR REPLACE FUNCTION private.current_staff_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT id
  FROM public.staff
  WHERE auth_user_id = (SELECT auth.uid())
    AND is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_staff_role()
RETURNS public.staff_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT role
  FROM public.staff
  WHERE auth_user_id = (SELECT auth.uid())
    AND is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_staff_branch_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT branch_id
  FROM public.staff
  WHERE auth_user_id = (SELECT auth.uid())
    AND is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_active_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.staff
    WHERE auth_user_id = (SELECT auth.uid())
      AND is_active = true
  );
$$;

REVOKE ALL ON FUNCTION private.current_staff_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.current_staff_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.current_staff_branch_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_active_staff() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.current_staff_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_staff_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_staff_branch_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_active_staff() TO authenticated;

-- Automatic Audit Trigger for foundation & operational tables
CREATE OR REPLACE FUNCTION private.record_audit_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid;
  v_role text;
  v_branch uuid;
  v_entity_id uuid;
  v_before jsonb;
  v_after jsonb;
BEGIN
  SELECT id, role::text, branch_id
    INTO v_staff_id, v_role, v_branch
  FROM public.staff
  WHERE auth_user_id = (SELECT auth.uid())
  LIMIT 1;

  IF TG_OP = 'INSERT' THEN
    v_entity_id := (to_jsonb(NEW)->>'id')::uuid;
    v_after := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_entity_id := (to_jsonb(NEW)->>'id')::uuid;
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
  ELSE
    v_entity_id := (to_jsonb(OLD)->>'id')::uuid;
    v_before := to_jsonb(OLD);
  END IF;

  INSERT INTO public.audit_log (
    actor_staff_id,
    actor_auth_id,
    actor_role,
    branch_id,
    action,
    entity_table,
    entity_id,
    before_data,
    after_data
  ) VALUES (
    v_staff_id,
    (SELECT auth.uid()),
    COALESCE(v_role, 'system'),
    COALESCE(
      NULLIF(to_jsonb(NEW)->>'branch_id', '')::uuid,
      NULLIF(to_jsonb(OLD)->>'branch_id', '')::uuid,
      v_branch
    ),
    TG_OP,
    TG_TABLE_NAME,
    v_entity_id,
    v_before,
    v_after
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION private.record_audit_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.block_mutation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_audit_branches AFTER INSERT OR UPDATE ON public.branches
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();
CREATE TRIGGER trg_audit_staff AFTER INSERT OR UPDATE ON public.staff
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();
CREATE TRIGGER trg_audit_products AFTER INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();
CREATE TRIGGER trg_audit_product_costs AFTER INSERT OR UPDATE ON public.product_costs
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();
CREATE TRIGGER trg_audit_receipts AFTER INSERT OR UPDATE ON public.receipts
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();
CREATE TRIGGER trg_audit_payments AFTER INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();
CREATE TRIGGER trg_audit_refunds AFTER INSERT OR UPDATE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION private.record_audit_change();

-- Enable RLS on EVERY table (deny by default)
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refund_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

-- Force RLS even for table owners
ALTER TABLE public.branches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.staff FORCE ROW LEVEL SECURITY;
ALTER TABLE public.customers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;
ALTER TABLE public.product_costs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.receipts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.collections FORCE ROW LEVEL SECURITY;
ALTER TABLE public.collection_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.refunds FORCE ROW LEVEL SECURITY;
ALTER TABLE public.refund_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements FORCE ROW LEVEL SECURITY;
ALTER TABLE public.website_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;

-- Grant table privileges strictly to authenticated (anon stays denied in Stage 1)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON
  public.branches,
  public.staff,
  public.customers,
  public.products,
  public.product_costs,
  public.receipts,
  public.receipt_items,
  public.payments,
  public.collections,
  public.collection_items,
  public.refunds,
  public.refund_items,
  public.website_orders
TO authenticated;
GRANT SELECT, INSERT ON public.stock_movements TO authenticated;
GRANT SELECT ON public.audit_log TO authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- 1. BRANCHES policies
CREATE POLICY branches_select_staff ON public.branches
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR id = (SELECT private.current_staff_branch_id())
  );

CREATE POLICY branches_insert_owner ON public.branches
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

CREATE POLICY branches_update_owner ON public.branches
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_staff_role()) = 'owner')
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

-- 2. STAFF policies (only owner/manager can list staff; non-owner/manager sees ONLY self; only owner can insert/update)
CREATE POLICY staff_select_self_or_leadership ON public.staff
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (auth_user_id = (SELECT auth.uid()) AND is_active = true)
  );

CREATE POLICY staff_insert_owner ON public.staff
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

CREATE POLICY staff_update_owner ON public.staff
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_staff_role()) = 'owner')
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

-- 3. CUSTOMERS policies
CREATE POLICY customers_select_staff ON public.customers
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('sales', 'accountant', 'storekeeper')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY customers_insert_sales_leadership ON public.customers
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) = 'sales'
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY customers_update_sales_leadership ON public.customers
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) = 'sales'
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  )
  WITH CHECK (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) = 'sales'
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

-- 4. PRODUCTS & PRODUCT_COSTS policies
CREATE POLICY products_select_active_staff ON public.products
  FOR SELECT TO authenticated
  USING ((SELECT private.is_active_staff()));

CREATE POLICY products_insert_owner ON public.products
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

CREATE POLICY products_update_owner ON public.products
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_staff_role()) = 'owner')
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

-- Cost price strictly visible ONLY to Owner & Manager
CREATE POLICY product_costs_select_owner_manager ON public.product_costs
  FOR SELECT TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('owner', 'manager'));

CREATE POLICY product_costs_insert_owner ON public.product_costs
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

CREATE POLICY product_costs_update_owner ON public.product_costs
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_staff_role()) = 'owner')
  WITH CHECK ((SELECT private.current_staff_role()) = 'owner');

-- 5. RECEIPTS & RECEIPT_ITEMS policies
CREATE POLICY receipts_select_staff ON public.receipts
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.is_active_staff())
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY receipts_insert_sales_leadership ON public.receipts
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT private.current_staff_id())
    AND (
      (SELECT private.current_staff_role()) IN ('owner', 'manager')
      OR (
        (SELECT private.current_staff_role()) = 'sales'
        AND branch_id = (SELECT private.current_staff_branch_id())
      )
    )
  );

CREATE POLICY receipts_update_manager_owner ON public.receipts
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('owner', 'manager'))
  WITH CHECK ((SELECT private.current_staff_role()) IN ('owner', 'manager'));

CREATE POLICY receipt_items_select_staff ON public.receipt_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.receipts r
      WHERE r.id = receipt_id
        AND (
          (SELECT private.current_staff_role()) IN ('owner', 'manager')
          OR ((SELECT private.is_active_staff()) AND r.branch_id = (SELECT private.current_staff_branch_id()))
        )
    )
  );

CREATE POLICY receipt_items_insert_sales_leadership ON public.receipt_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.receipts r
      WHERE r.id = receipt_id
        AND r.created_by = (SELECT private.current_staff_id())
        AND (
          (SELECT private.current_staff_role()) IN ('owner', 'manager')
          OR ((SELECT private.current_staff_role()) = 'sales' AND r.branch_id = (SELECT private.current_staff_branch_id()))
        )
    )
  );

-- 6. PAYMENTS policies (storekeeper denied; self-confirmation blocked)
CREATE POLICY payments_select_non_storekeeper ON public.payments
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('sales', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY payments_insert_sales_acct_leadership ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT private.current_staff_id())
    AND status = 'pending'
    AND (
      (SELECT private.current_staff_role()) IN ('owner', 'manager')
      OR (
        (SELECT private.current_staff_role()) IN ('sales', 'accountant')
        AND branch_id = (SELECT private.current_staff_branch_id())
      )
    )
  );

CREATE POLICY payments_update_confirm_acct_leadership ON public.payments
  FOR UPDATE TO authenticated
  USING (
    created_by IS DISTINCT FROM (SELECT private.current_staff_id())
    AND (
      (SELECT private.current_staff_role()) IN ('owner', 'manager')
      OR (
        (SELECT private.current_staff_role()) = 'accountant'
        AND branch_id = (SELECT private.current_staff_branch_id())
      )
    )
  )
  WITH CHECK (
    confirmed_by = (SELECT private.current_staff_id())
    AND confirmed_by IS DISTINCT FROM created_by
  );

-- 7. COLLECTIONS & COLLECTION_ITEMS policies
CREATE POLICY collections_select_staff ON public.collections
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.is_active_staff())
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY collections_insert_storekeeper_leadership ON public.collections
  FOR INSERT TO authenticated
  WITH CHECK (
    released_by = (SELECT private.current_staff_id())
    AND (
      (SELECT private.current_staff_role()) IN ('owner', 'manager')
      OR (
        (SELECT private.current_staff_role()) = 'storekeeper'
        AND branch_id = (SELECT private.current_staff_branch_id())
      )
    )
  );

CREATE POLICY collection_items_select_staff ON public.collection_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.collections c
      WHERE c.id = collection_id
        AND (
          (SELECT private.current_staff_role()) IN ('owner', 'manager')
          OR ((SELECT private.is_active_staff()) AND c.branch_id = (SELECT private.current_staff_branch_id()))
        )
    )
  );

CREATE POLICY collection_items_insert_storekeeper_leadership ON public.collection_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.collections c
      WHERE c.id = collection_id
        AND c.released_by = (SELECT private.current_staff_id())
        AND (
          (SELECT private.current_staff_role()) IN ('owner', 'manager')
          OR ((SELECT private.current_staff_role()) = 'storekeeper' AND c.branch_id = (SELECT private.current_staff_branch_id()))
        )
    )
  );

-- 8. REFUNDS & REFUND_ITEMS policies
CREATE POLICY refunds_select_staff ON public.refunds
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.is_active_staff())
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY refunds_insert_staff ON public.refunds
  FOR INSERT TO authenticated
  WITH CHECK (
    requested_by = (SELECT private.current_staff_id())
    AND status = 'requested'
    AND (
      (SELECT private.current_staff_role()) IN ('owner', 'manager')
      OR (
        (SELECT private.current_staff_role()) = 'sales'
        AND branch_id = (SELECT private.current_staff_branch_id())
      )
    )
  );

CREATE POLICY refunds_update_workflow ON public.refunds
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('storekeeper', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  )
  WITH CHECK (
    approved_by IS NULL OR approved_by IS DISTINCT FROM requested_by
  );

CREATE POLICY refund_items_select_staff ON public.refund_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.refunds rf
      WHERE rf.id = refund_id
        AND (
          (SELECT private.current_staff_role()) IN ('owner', 'manager')
          OR ((SELECT private.is_active_staff()) AND rf.branch_id = (SELECT private.current_staff_branch_id()))
        )
    )
  );

CREATE POLICY refund_items_insert_staff ON public.refund_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.refunds rf
      WHERE rf.id = refund_id
        AND rf.requested_by = (SELECT private.current_staff_id())
        AND (
          (SELECT private.current_staff_role()) IN ('owner', 'manager')
          OR ((SELECT private.current_staff_role()) = 'sales' AND rf.branch_id = (SELECT private.current_staff_branch_id()))
        )
    )
  );

-- 9. STOCK MOVEMENTS policies (accountant denied; storekeeper/sales/leadership view; storekeeper/leadership insert)
CREATE POLICY stock_movements_select_ops ON public.stock_movements
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('storekeeper', 'sales')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

CREATE POLICY stock_movements_insert_ops ON public.stock_movements
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT private.current_staff_id())
    AND (
      (SELECT private.current_staff_role()) IN ('owner', 'manager')
      OR (
        (SELECT private.current_staff_role()) = 'storekeeper'
        AND movement_type IN ('purchase', 'collection', 'return', 'damage')
        AND branch_id = (SELECT private.current_staff_branch_id())
      )
    )
  );

-- 10. WEBSITE ORDERS policies
CREATE POLICY website_orders_select_sales_acct_leadership ON public.website_orders
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_staff_role()) IN ('owner', 'manager')
    OR (
      (SELECT private.current_staff_role()) IN ('sales', 'accountant')
      AND branch_id = (SELECT private.current_staff_branch_id())
    )
  );

-- 11. AUDIT LOG policies (ONLY Owner & Manager can read; nobody inserts/updates/deletes directly)
CREATE POLICY audit_log_select_owner_manager ON public.audit_log
  FOR SELECT TO authenticated
  USING ((SELECT private.current_staff_role()) IN ('owner', 'manager'));

-- 12. STORAGE BUCKETS & POLICIES
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('product-images', 'product-images', false, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('receipt-pdfs', 'receipt-pdfs', false, 5242880, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY product_images_select_staff ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'product-images' AND (SELECT private.is_active_staff()));

CREATE POLICY product_images_write_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'product-images' AND (SELECT private.current_staff_role()) = 'owner');

CREATE POLICY product_images_update_owner ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'product-images' AND (SELECT private.current_staff_role()) = 'owner')
  WITH CHECK (bucket_id = 'product-images' AND (SELECT private.current_staff_role()) = 'owner');

CREATE POLICY receipt_pdfs_select_staff ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'receipt-pdfs' AND (SELECT private.is_active_staff()));
