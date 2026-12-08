import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, PATCH, OPTIONS",
};

type StaffRole = "sales" | "accountant" | "storekeeper" | "manager" | "owner";

const VALID_ROLES: StaffRole[] = ["sales", "accountant", "storekeeper", "manager", "owner"];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration missing" }, 500);
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing authorization header" }, 401);
    }
    const jwt = authHeader.slice(7);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userResult, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userResult.user) {
      return jsonResponse({ error: "Invalid or expired session" }, 401);
    }

    // Verify caller is an active Owner in public.staff
    const { data: callerStaff, error: callerError } = await admin
      .from("staff")
      .select("id, role, is_active, branch_id")
      .eq("auth_user_id", userResult.user.id)
      .single();

    if (callerError || !callerStaff || !callerStaff.is_active || callerStaff.role !== "owner") {
      return jsonResponse({ error: "Forbidden: only active Owners can manage staff accounts" }, 403);
    }

    if (req.method === "POST") {
      const payload = await req.json();
      const fullName = String(payload.fullName ?? "").trim();
      const email = String(payload.email ?? "").trim().toLowerCase();
      const phone = String(payload.phone ?? "").trim();
      const password = String(payload.password ?? "");
      const role = String(payload.role ?? "") as StaffRole;
      const branchId = payload.branchId ? String(payload.branchId) : null;

      if (fullName.length < 2) return jsonResponse({ error: "Full name is required" }, 400);
      if (!email.includes("@")) return jsonResponse({ error: "Valid email is required" }, 400);
      if (password.length < 8) return jsonResponse({ error: "Password must be at least 8 characters" }, 400);
      if (!VALID_ROLES.includes(role)) return jsonResponse({ error: "Invalid staff role" }, 400);
      if (!["owner", "manager"].includes(role) && !branchId) {
        return jsonResponse({ error: "Branch assignment is required for this role" }, 400);
      }

      const { data: createdAuth, error: createAuthErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        app_metadata: { role, branch_id: branchId },
        user_metadata: { full_name: fullName },
      });

      if (createAuthErr || !createdAuth.user) {
        return jsonResponse({ error: createAuthErr?.message ?? "Failed to create auth user" }, 400);
      }

      const { data: insertedStaff, error: insertErr } = await admin
        .from("staff")
        .insert({
          auth_user_id: createdAuth.user.id,
          full_name: fullName,
          email,
          phone,
          role,
          branch_id: branchId,
          is_active: true,
        })
        .select("id, auth_user_id, full_name, email, phone, role, branch_id, is_active, created_at")
        .single();

      if (insertErr) {
        await admin.auth.admin.deleteUser(createdAuth.user.id);
        return jsonResponse({ error: insertErr.message }, 400);
      }

      await admin.from("audit_log").insert({
        actor_staff_id: callerStaff.id,
        actor_auth_id: userResult.user.id,
        actor_role: callerStaff.role,
        branch_id: branchId ?? callerStaff.branch_id,
        action: "STAFF_CREATED",
        entity_table: "staff",
        entity_id: insertedStaff.id,
        after_data: insertedStaff,
      });

      return jsonResponse({ staff: insertedStaff }, 201);
    }

    if (req.method === "PATCH") {
      const payload = await req.json();
      const staffId = String(payload.staffId ?? "");
      if (!staffId) return jsonResponse({ error: "staffId is required" }, 400);

      const { data: existing, error: fetchErr } = await admin
        .from("staff")
        .select("*")
        .eq("id", staffId)
        .single();

      if (fetchErr || !existing) {
        return jsonResponse({ error: "Staff record not found" }, 404);
      }

      const nextRole = (payload.role ? String(payload.role) : existing.role) as StaffRole;
      if (!VALID_ROLES.includes(nextRole)) return jsonResponse({ error: "Invalid staff role" }, 400);

      const nextBranchId =
        payload.branchId === undefined ? existing.branch_id : (payload.branchId ? String(payload.branchId) : null);

      if (!["owner", "manager"].includes(nextRole) && !nextBranchId) {
        return jsonResponse({ error: "Branch assignment is required for this role" }, 400);
      }

      const nextIsActive =
        typeof payload.isActive === "boolean" ? payload.isActive : existing.is_active;

      if (existing.id === callerStaff.id && nextIsActive === false) {
        return jsonResponse({ error: "You cannot deactivate your own Owner account" }, 400);
      }

      const updates = {
        full_name: payload.fullName ? String(payload.fullName).trim() : existing.full_name,
        phone: payload.phone !== undefined ? String(payload.phone).trim() : existing.phone,
        role: nextRole,
        branch_id: nextBranchId,
        is_active: nextIsActive,
      };

      const { data: updated, error: updateErr } = await admin
        .from("staff")
        .update(updates)
        .eq("id", staffId)
        .select("id, auth_user_id, full_name, email, phone, role, branch_id, is_active, updated_at")
        .single();

      if (updateErr) return jsonResponse({ error: updateErr.message }, 400);

      const resetPassword =
        typeof payload.resetPassword === "string" && payload.resetPassword.length > 0
          ? payload.resetPassword
          : null;
      if (resetPassword && resetPassword.length < 8) {
        return jsonResponse({ error: "New password must be at least 8 characters" }, 400);
      }

      if (existing.auth_user_id) {
        await admin.auth.admin.updateUserById(existing.auth_user_id, {
          app_metadata: { role: nextRole, branch_id: nextBranchId, is_active: nextIsActive },
          ...(resetPassword ? { password: resetPassword } : {}),
        });
      }

      await admin.from("audit_log").insert({
        actor_staff_id: callerStaff.id,
        actor_auth_id: userResult.user.id,
        actor_role: callerStaff.role,
        branch_id: nextBranchId ?? callerStaff.branch_id,
        action: resetPassword ? "STAFF_ACCESS_RESET" : "STAFF_UPDATED",
        entity_table: "staff",
        entity_id: staffId,
        before_data: existing,
        after_data: updated,
      });

      return jsonResponse({ staff: updated });
    }

    return jsonResponse({ error: "Method not allowed" }, 405);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected error";
    return jsonResponse({ error: message }, 500);
  }
});
