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
    const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY") ?? "";

    const body = await req.json();

    // Spam protection: honeypot + fill timing
    if (String(body.website_hp ?? "").trim() !== "") {
      return jsonResponse({ error: "Spam detected" }, 400);
    }
    if (typeof body.elapsed_ms === "number" && body.elapsed_ms < 800) {
      return jsonResponse({ error: "Submission too fast. Please try again." }, 400);
    }

    const branchId = String(body.branchId ?? "");
    const customerName = String(body.customerName ?? "").trim();
    const customerPhone = String(body.customerPhone ?? "").trim();
    const customerEmail = String(body.customerEmail ?? "").trim().toLowerCase();
    const items = Array.isArray(body.items) ? body.items : [];

    if (!branchId) return jsonResponse({ error: "Select a pickup branch" }, 400);
    if (customerName.length < 2) return jsonResponse({ error: "Full name is required" }, 400);
    if (customerPhone.replace(/\D/g, "").length < 7) {
      return jsonResponse({ error: "Valid phone number is required" }, 400);
    }
    if (!customerEmail.includes("@")) {
      return jsonResponse({ error: "Valid email address is required for Paystack receipt" }, 400);
    }
    if (items.length === 0) return jsonResponse({ error: "Cart cannot be empty" }, 400);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Server-side catalog + stock lookup (NEVER trust client prices)
    const { data: catalogData, error: catErr } = await admin.rpc("get_public_catalog");
    if (catErr || !catalogData) {
      return jsonResponse({ error: "Unable to verify catalog prices" }, 500);
    }

    const products = (catalogData.products ?? []) as Array<{
      id: string;
      sku: string;
      name: string;
      selling_price_kobo: number;
      stock_by_branch: Record<string, number>;
    }>;
    const productMap = new Map(products.map((p) => [p.id, p]));

    const aggregated = new Map<string, number>();
    for (const raw of items) {
      const pid = String(raw.product_id ?? "");
      const qty = Number(raw.quantity ?? 0);
      if (!pid || !Number.isInteger(qty) || qty <= 0) {
        return jsonResponse({ error: "Invalid product or quantity" }, 400);
      }
      aggregated.set(pid, (aggregated.get(pid) ?? 0) + qty);
    }

    let totalKobo = 0;
    const snapshot = [];
    for (const [pid, qty] of aggregated.entries()) {
      const prod = productMap.get(pid);
      if (!prod) return jsonResponse({ error: "One or more products are unavailable" }, 400);
      const branchAvail = Number(prod.stock_by_branch?.[branchId] ?? 0);
      if (qty > branchAvail) {
        return jsonResponse(
          { error: `Insufficient stock for ${prod.name}: only ${branchAvail} available at selected branch` },
          400
        );
      }
      const lineTotal = prod.selling_price_kobo * qty;
      totalKobo += lineTotal;
      snapshot.push({
        product_id: prod.id,
        sku: prod.sku,
        name: prod.name,
        quantity: qty,
        unit_selling_price_kobo: prod.selling_price_kobo,
        line_total_kobo: lineTotal,
      });
    }

    const paystackReference = `SDP-PAY-${crypto.randomUUID()}`;
    const { data: order, error: ordErr } = await admin
      .from("website_orders")
      .insert({
        branch_id: branchId,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        items_snapshot: snapshot,
        total_kobo: totalKobo,
        status: "pending_payment",
        paystack_reference: paystackReference,
      })
      .select("id, order_reference, total_kobo, paystack_reference")
      .single();

    if (ordErr || !order) {
      return jsonResponse({ error: ordErr?.message ?? "Failed to create order" }, 400);
    }

    if (!paystackSecret) {
      return jsonResponse({
        order_reference: order.order_reference,
        total_kobo: order.total_kobo,
        paystack_reference: order.paystack_reference,
        paystack_configured: false,
        authorization_url: null,
      }, 201);
    }

    const psRes = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: customerEmail,
        amount: order.total_kobo,
        reference: order.paystack_reference,
        currency: "NGN",
        metadata: {
          order_reference: order.order_reference,
          branch_id: branchId,
        },
      }),
    });

    const psJson = await psRes.json();
    if (!psRes.ok || !psJson?.status) {
      return jsonResponse({ error: psJson?.message ?? "Paystack initialization failed" }, 502);
    }

    return jsonResponse({
      order_reference: order.order_reference,
      total_kobo: order.total_kobo,
      paystack_reference: order.paystack_reference,
      paystack_configured: true,
      authorization_url: psJson.data.authorization_url,
    }, 201);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
