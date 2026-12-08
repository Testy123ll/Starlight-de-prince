-- Allow private.record_audit_change() to handle tables with non-UUID primary keys (e.g. company_settings singleton id = 1)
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
  v_raw_id text;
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
    v_raw_id := to_jsonb(NEW)->>'id';
    v_after := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_raw_id := to_jsonb(NEW)->>'id';
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
  ELSE
    v_raw_id := to_jsonb(OLD)->>'id';
    v_before := to_jsonb(OLD);
  END IF;

  IF v_raw_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_entity_id := v_raw_id::uuid;
  ELSE
    v_entity_id := NULL;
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
