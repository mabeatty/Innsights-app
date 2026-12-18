import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const PLAID_CLIENT_ID = Deno.env.get("PLAID_CLIENT_ID");
    const PLAID_SECRET = Deno.env.get("PLAID_PRODUCTION_SECRET");
    if (!PLAID_CLIENT_ID || !PLAID_SECRET) {
      return new Response(JSON.stringify({ error: "Plaid credentials not configured" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { public_token, institution_name, institution_id, project_id } = await req.json();
    if (!public_token) {
      return new Response(JSON.stringify({ error: "Missing public_token" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Exchange public token for access token
    const plaidRes = await fetch("https://production.plaid.com/item/public_token/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: PLAID_CLIENT_ID,
        secret: PLAID_SECRET,
        public_token,
      }),
    });

    const plaidData = await plaidRes.json();
    if (!plaidRes.ok) {
      console.error("Plaid exchange error:", plaidData);
      return new Response(JSON.stringify({ error: "Failed to exchange token" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Get org_id for this user
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: orgMember } = await adminClient
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", user.id)
      .limit(1)
      .single();

    if (!orgMember?.organization_id) {
      return new Response(JSON.stringify({ error: "No organization found" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Store the connection
    const { data: newConn, error: insertErr } = await adminClient.from("plaid_connections").insert({
      org_id: orgMember.organization_id,
      institution_name: institution_name || "Unknown",
      institution_id: institution_id || "",
      access_token: plaidData.access_token,
      item_id: plaidData.item_id,
      status: "Active",
    }).select("id").single();

    if (insertErr) {
      console.error("Insert error:", insertErr);
      return new Response(JSON.stringify({ error: "Failed to save connection" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Save the bank's accounts now so one can be linked to a project right away.
    let linked: string | null = null;
    let accountCount = 0;
    try {
      const ar = await fetch("https://production.plaid.com/accounts/get", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: PLAID_CLIENT_ID, secret: PLAID_SECRET, access_token: plaidData.access_token }),
      });
      const aj = await ar.json();
      const accts = (aj.accounts ?? []).filter((a: any) => a.type === "depository");
      accountCount = accts.length;
      if (accts.length) {
        const { data: saved } = await adminClient.from("plaid_accounts").upsert(accts.map((a: any) => ({
          org_id: orgMember.organization_id, connection_id: newConn!.id, plaid_account_id: a.account_id,
          name: a.name, mask: a.mask, official_name: a.official_name, type: a.type, subtype: a.subtype,
          institution_name: institution_name || "Unknown",
        })), { onConflict: "plaid_account_id" }).select("id");
        if (project_id && saved?.length === 1) {
          await adminClient.from("projects").update({ plaid_account_id: saved[0].id }).eq("id", project_id).eq("organization_id", orgMember.organization_id);
          linked = saved[0].id;
        }
      }
    } catch (e) { console.error("Account save error:", e); }

    return new Response(JSON.stringify({ success: true, linked, account_count: accountCount }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("Error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
