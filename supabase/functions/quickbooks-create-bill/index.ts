// Creates a QuickBooks bill in the project's own QuickBooks company from an approved Innsights invoice.
// - Vendor is found by name (created if missing); bill lines come from the invoice's division lines, net of retainage.
// - The Innsights invoice id goes in the bill's private note; the QuickBooks bill id is stored on the invoice.
// - The invoice PDF is attached to the bill (best effort). Safe to call twice: an invoice with a bill is skipped.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
};
const API = "https://quickbooks.api.intuit.com/v3/company";
const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function accessTokenFor(db: any, c: any): Promise<string> {
  if (new Date(c.token_expires_at).getTime() - Date.now() > 5 * 60 * 1000) return c.access_token;
  const basic = btoa(`${Deno.env.get("Intuit_ID")}:${Deno.env.get("Intuit_Secret")}`);
  const res = await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basic}`, Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: c.refresh_token }),
  });
  const t = await res.json();
  if (!res.ok || !t.access_token) throw new Error("QuickBooks sign-in expired — reconnect QuickBooks on the project.");
  await db.from("quickbooks_connections").update({
    access_token: t.access_token, refresh_token: t.refresh_token,
    token_expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", c.id);
  return t.access_token;
}

async function qbQuery(realm: string, token: string, sql: string) {
  const res = await fetch(`${API}/${realm}/query?query=${encodeURIComponent(sql)}&minorversion=65`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`QuickBooks query failed (${res.status}): ${text.slice(0, 200)}`);
  return JSON.parse(text)?.QueryResponse ?? {};
}

async function qbPost(realm: string, token: string, path: string, body: unknown) {
  const res = await fetch(`${API}/${realm}/${path}?minorversion=65`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try { const e = JSON.parse(text)?.Fault?.Error?.[0]; if (e) msg = `${e.Message}${e.Detail ? ": " + e.Detail : ""}`; } catch { /* keep raw */ }
    throw new Error(`QuickBooks rejected the request: ${msg}`);
  }
  return JSON.parse(text);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // Either a signed-in org member, or the internal cron token (used for re-sending stuck invoices).
  let user: any = null;
  const cronToken = req.headers.get("x-cron-token");
  if (cronToken) {
    const { data: cfg } = await db.from("intake_config").select("cron_token").limit(1).single();
    if (!cfg || cfg.cron_token !== cronToken) return json({ error: "Unauthorized" }, 401);
  } else {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user: u } } = await userClient.auth.getUser();
    if (!u) return json({ error: "Unauthorized" }, 401);
    user = u;
  }

  const { invoice_id } = await req.json().catch(() => ({}));
  if (!invoice_id) return json({ error: "Missing invoice_id" }, 400);

  const { data: inv } = await db.from("invoices").select("*").eq("id", invoice_id).maybeSingle();
  if (!inv) return json({ error: "Invoice not found" }, 404);
  if (user) {
    const { data: member } = await db.from("organization_members").select("organization_id").eq("user_id", user.id).limit(1).single();
    if (!member || inv.organization_id !== member.organization_id) return json({ error: "Invoice not found" }, 404);
  }
  if (inv.status !== "Approved") return json({ skipped: "Invoice is not approved yet." });
  if (inv.qb_bill_id) return json({ skipped: "Already in QuickBooks.", bill_id: inv.qb_bill_id });

  const { data: conn } = await db.from("quickbooks_connections").select("*").eq("project_id", inv.project_id).maybeSingle();
  if (!conn) {
    await db.from("invoices").update({ qb_sync_status: "not_connected" }).eq("id", inv.id);
    return json({ skipped: "This project has no QuickBooks company connected." });
  }

  // Claim it so two clicks can't make two bills.
  const { data: claimed } = await db.from("invoices").update({ qb_sync_status: "pending", qb_sync_error: null })
    .eq("id", inv.id).is("qb_bill_id", null).or("qb_sync_status.is.null,qb_sync_status.neq.pending").select("id");
  if (!claimed?.length) return json({ skipped: "A QuickBooks send is already in progress." });

  const { data: profile } = user ? await db.from("profiles").select("first_name,last_name").eq("user_id", user.id).maybeSingle() : { data: null };
  const who = `${profile?.first_name ?? ""} ${profile?.last_name ?? ""}`.trim() || user?.email || "Innsights (re-send)";
  const audit = (action: string, notes?: string) =>
    db.from("invoice_audit_trail").insert({ invoice_id: inv.id, action, performed_by: user?.id ?? null, performed_by_name: who, notes: notes ?? null });

  try {
    const realm = conn.realm_id;
    const token = await accessTokenFor(db, conn);

    // Vendor
    const vendorName = String(inv.vendor_name ?? "").trim().slice(0, 100);
    if (!vendorName) throw new Error("Invoice has no vendor name.");
    const found = (await qbQuery(realm, token, `select Id from Vendor where DisplayName = '${q(vendorName)}'`)).Vendor?.[0];
    const vendorId = found?.Id ?? (await qbPost(realm, token, "vendor", { DisplayName: vendorName })).Vendor.Id;

    // Same vendor + invoice number already billed (e.g. a retry after a half-finished run): adopt it.
    const docNumber = inv.invoice_number ? String(inv.invoice_number).slice(0, 21) : undefined;
    let billId: string | undefined;
    if (docNumber) {
      const dup = (await qbQuery(realm, token, `select Id, VendorRef from Bill where DocNumber = '${q(docNumber)}'`)).Bill ?? [];
      billId = dup.find((b: any) => b.VendorRef?.value === vendorId)?.Id;
    }

    if (!billId) {
      // Lines: one per division, net of retainage, coded to a QuickBooks account.
      const { data: lines } = await db.from("invoice_line_items").select("*").eq("invoice_id", inv.id);
      const accounts = (await qbQuery(realm, token, "select Id, AcctNum, Name, FullyQualifiedName, AccountType from Account where Active = true MAXRESULTS 1000")).Account ?? [];
      const map = (conn.account_map ?? {}) as Record<string, string>;
      const accountFor = (div: string, name: string): string | undefined => {
        if (map[div]) return map[div];
        const byNum = accounts.find((a: any) => a.AcctNum && a.AcctNum === div);
        if (byNum) return byNum.Id;
        // Capitalized project costs: the project's chart has a CIP sub-account per division ("CIP - Soft Costs:61 Development Services & Fees").
        const byDivision = div ? accounts.find((a: any) => (a.FullyQualifiedName ?? "").startsWith("CIP") && (a.Name ?? "").startsWith(div + " ")) : undefined;
        if (byDivision) return byDivision.Id;
        const n = name.toLowerCase();
        const byName = n ? accounts.find((a: any) => (a.Name ?? "").toLowerCase() === n || (a.FullyQualifiedName ?? "").toLowerCase() === n) : undefined;
        return byName?.Id ?? map["default"];
      };

      const billLines: any[] = [];
      const missing: string[] = [];
      const src = lines?.length ? lines : [{ category: inv.budget_line_item ?? "", amount: inv.amount, retainage_amount: inv.retainage_amount, net_amount: inv.net_amount }];
      for (const l of src as any[]) {
        const [divRaw, ...rest] = String(l.category ?? "").split(" — ");
        const div = divRaw.trim(); const name = rest.join(" — ").trim();
        const gross = Number(l.amount ?? 0); const ret = Number(l.retainage_amount ?? 0); const def = Number(l.deferred_amount ?? 0);
        const net = l.net_amount != null ? Number(l.net_amount) : gross - ret - def;
        if (!net) continue;
        const acct = accountFor(div, name);
        if (!acct) { missing.push(`${div} ${name}`.trim()); continue; }
        billLines.push({
          Amount: Math.round(net * 100) / 100,
          DetailType: "AccountBasedExpenseLineDetail",
          Description: `${div} ${name}`.trim() + (ret ? ` (gross ${gross.toFixed(2)}, retainage ${ret.toFixed(2)})` : "") + (def > 0 ? ` (earned ${gross.toFixed(2)}, deferred ${def.toFixed(2)})` : def < 0 ? " (deferred fee release)" : ""),
          AccountBasedExpenseLineDetail: { AccountRef: { value: acct } },
        });
      }
      if (missing.length) throw new Error(`No QuickBooks account mapped for: ${missing.join(", ")}. Map the division(s) to an account for this project's QuickBooks company.`);
      if (!billLines.length) throw new Error("Invoice has no billable amount.");

      const bill = await qbPost(realm, token, "bill", {
        VendorRef: { value: vendorId },
        TxnDate: inv.invoice_date ?? undefined,
        DueDate: inv.due_date ?? undefined,
        DocNumber: docNumber,
        PrivateNote: `Innsights invoice ${inv.id}`,
        Line: billLines,
      });
      billId = bill.Bill.Id as string;
    }

    // PDF attachment (best effort)
    let warning: string | null = null;
    if (inv.pdf_path) {
      try {
        const { data: file, error: dlErr } = await db.storage.from("invoices").download(inv.pdf_path);
        if (dlErr || !file) throw new Error(dlErr?.message ?? "file missing");
        const fileName = inv.pdf_path.split("/").pop() || `invoice-${inv.invoice_number ?? inv.id}.pdf`;
        const form = new FormData();
        form.append("file_metadata_01", new Blob([JSON.stringify({
          FileName: fileName, ContentType: file.type || "application/pdf",
          AttachableRef: [{ EntityRef: { type: "Bill", value: billId } }],
        })], { type: "application/json" }));
        form.append("file_content_01", file, fileName);
        const up = await fetch(`${API}/${realm}/upload?minorversion=65`, {
          method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, body: form,
        });
        if (!up.ok) throw new Error(`${up.status} ${(await up.text()).slice(0, 120)}`);
      } catch (e) { warning = `Bill created; PDF attachment failed: ${(e as Error).message}`; }
    }

    await db.from("invoices").update({
      qb_bill_id: billId, qb_sync_status: "in_quickbooks", qb_bill_balance: inv.net_amount ?? inv.amount,
      qb_amount_paid: 0, qb_last_synced_at: new Date().toISOString(), qb_sync_error: warning,
    }).eq("id", inv.id);
    await audit("Sent to QuickBooks", `Bill ${billId} in ${conn.company_name || "QuickBooks"}${warning ? ` — ${warning}` : ""}`);
    return json({ ok: true, bill_id: billId, warning });
  } catch (e) {
    const msg = (e as Error).message || "Unknown error";
    await db.from("invoices").update({ qb_sync_status: "error", qb_sync_error: msg, qb_last_synced_at: new Date().toISOString() }).eq("id", inv.id);
    await audit("QuickBooks send failed", msg);
    return json({ error: msg }, 200);
  }
});
