import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const body = await req.json();

    // Spam protection: honeypot + fill timing
    if (String(body.company_fax ?? "").trim() !== "") {
      return jsonResponse({ error: "Spam detected" }, 400);
    }
    if (typeof body.elapsed_ms === "number" && body.elapsed_ms < 1200) {
      return jsonResponse({ error: "Please take a moment before submitting." }, 400);
    }

    const customerName = String(body.customerName ?? "").trim();
    const customerPhone = String(body.customerPhone ?? "").trim();
    const customerEmail = String(body.customerEmail ?? "").trim();
    const message = String(body.message ?? "").trim();
    const branchId = body.branchId ? String(body.branchId) : null;
    const itemsJson = Array.isArray(body.items) ? body.items : [];

    if (customerName.length < 2) return jsonResponse({ error: "Name is required" }, 400);
    if (customerPhone.replace(/\D/g, "").length < 7) {
      return jsonResponse({ error: "Valid phone number is required" }, 400);
    }
    if (message.length < 5 && itemsJson.length === 0) {
      return jsonResponse({ error: "Please include your board requirements or message" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Basic server-side rate limit: max 3 quote requests per phone in 10 minutes
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count } = await admin
      .from("quote_requests")
      .select("*", { count: "exact", head: true })
      .eq("customer_phone", customerPhone)
      .gte("created_at", tenMinAgo);

    if ((count ?? 0) >= 3) {
      return jsonResponse(
        { error: "Too many quote requests from this phone number. Please wait a few minutes or contact us on WhatsApp." },
        429
      );
    }

    const { data, error } = await admin
      .from("quote_requests")
      .insert({
        branch_id: branchId,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        message,
        items_json: itemsJson,
        status: "new",
      })
      .select("id, created_at")
      .single();

    if (error) return jsonResponse({ error: error.message }, 400);
    return jsonResponse({ ok: true, quote_id: data.id }, 201);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
