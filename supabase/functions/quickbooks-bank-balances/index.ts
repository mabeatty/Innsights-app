// Returns a project's cash balance. If a bank account (Plaid) is linked to the project, that is the
// bank's own current balance; otherwise it is the books' balance of each Bank account in the project's
// QuickBooks company. Read-only; nothing is stored.
// Called by a signed-in org member with { project_id }, or by the cron token.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
};

async function accessTokenFor(db: any, c: any): Promise<string> {
  if (new Date(c.token_expires_at).getTime() - Date.now() > 5 * 60 * 1000) return c.access_token;
  const basic = btoa(`${Deno.env.get("Intuit_ID")}:${Deno.env.get("Intuit_Secret")}`);
  const res = await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basic}`, Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: c.refresh_token }),
  });
  const t = await res.json();
  if (!res.ok || !t.access_token) throw new Error("QuickBooks sign-in expired. Reconnect QuickBooks on the project.");
  await db.from("quickbooks_connections").update({
    access_token: t.access_token, refresh_token: t.refresh_token,
    token_expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", c.id);
  return t.access_token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));
  const projectId = body?.project_id;
  if (!projectId) return json({ error: "project_id is required" }, 400);

  let orgId: string | null = null;
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data: cfg } = await db.from("intake_config").select("cron_token").limit(1).single();
    if (!cfg || cfg.cron_token !== cronToken) return json({ error: "Unauthorized" }, 401);
  } else {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const uc = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await uc.auth.getUser();
    if (!user) return json({ error: "Unauthorized" }, 401);
    const { data: m } = await db.from("organization_members").select("organization_id").eq("user_id", user.id).limit(1).single();
    if (!m) return json({ error: "No organization" }, 400);
    orgId = m.organization_id;
  }

  // A bank account linked to the project: use the bank's own balance.
  let plaidNote: string | null = null;
  {
    const { data: proj } = await db.from("projects").select("plaid_account_id, organization_id").eq("id", projectId).maybeSingle();
    if (proj?.plaid_account_id && (!orgId || proj.organization_id === orgId)) {
      try {
        const { data: acct } = await db.from("plaid_accounts").select("plaid_account_id, name, mask, institution_name, connection_id").eq("id", proj.plaid_account_id).single();
        const { data: pc } = await db.from("plaid_connections").select("access_token").eq("id", acct!.connection_id).single();
        const r = await fetch("https://production.plaid.com/accounts/balance/get", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client_id: Deno.env.get("PLAID_CLIENT_ID"), secret: Deno.env.get("PLAID_PRODUCTION_SECRET"), access_token: pc!.access_token, options: { account_ids: [acct!.plaid_account_id] } }),
        });
        const pj = await r.json();
        const b = pj?.accounts?.[0]?.balances;
        if (r.ok && b) {
          return json({
            connected: true, source: "plaid", company: acct!.institution_name, as_of: new Date().toISOString(),
            accounts: [{ id: acct!.plaid_account_id, name: `${acct!.institution_name} ${acct!.name}${acct!.mask ? ` (${acct!.mask})` : ""}`, subtype: null, balance: Number(b.current ?? b.available ?? 0) }],
          });
        }
        console.error("Plaid balance failed", r.status, JSON.stringify(pj).slice(0, 300));
        plaidNote = "The linked bank account could not be read, so this is the QuickBooks balance.";
      } catch (e) { console.error(e); plaidNote = "The linked bank account could not be read, so this is the QuickBooks balance."; }
    }
  }

  let cq = db.from("quickbooks_connections").select("*").eq("project_id", projectId);
  if (orgId) cq = cq.eq("org_id", orgId);
  const { data: conn } = await cq.limit(1).maybeSingle();
  if (!conn) return json({ connected: false, accounts: [] });

  try {
    const token = await accessTokenFor(db, conn);
    const q = encodeURIComponent("SELECT Id, Name, FullyQualifiedName, AccountSubType, CurrentBalance, Active FROM Account WHERE AccountType = 'Bank' MAXRESULTS 100");
    const res = await fetch(`https://quickbooks.api.intuit.com/v3/company/${conn.realm_id}/query?query=${q}&minorversion=65`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    const text = await res.text();
    if (!res.ok) { console.error("QB status", res.status, text); return json({ error: "QuickBooks did not return balances" }, 502); }
    const rows = JSON.parse(text)?.QueryResponse?.Account ?? [];
    const accounts = rows.filter((a: any) => a.Active !== false).map((a: any) => ({
      id: a.Id, name: a.FullyQualifiedName || a.Name, subtype: a.AccountSubType ?? null, balance: Number(a.CurrentBalance ?? 0),
    }));
    return json({ connected: true, source: "quickbooks", note: plaidNote, company: conn.company_name, as_of: new Date().toISOString(), accounts });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
