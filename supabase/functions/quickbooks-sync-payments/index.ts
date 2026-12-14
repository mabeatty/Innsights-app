// Pulls bill and payment status from each project's QuickBooks company back onto the Innsights invoices:
// In QuickBooks -> Partially paid -> Paid -> Cleared / Reconciled, or Voided. Also records exceptions.
// Called on a schedule (x-cron-token) or by a signed-in user ("Sync now"; optional project_id).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
};
const API = "https://quickbooks.api.intuit.com/v3/company";
const DAY = 86400000;
const money = (n: number) => Math.round(n * 100) / 100;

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

async function qb(realm: string, token: string, path: string) {
  const res = await fetch(`${API}/${realm}/${path}${path.includes("?") ? "&" : "?"}minorversion=65`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`QuickBooks ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}
const query = async (realm: string, token: string, sql: string) =>
  (await qb(realm, token, `query?query=${encodeURIComponent(sql)}`))?.QueryResponse ?? {};

/** Transaction id -> "R" (reconciled) | "C" (cleared) | "" from QuickBooks' Transaction List report. Best effort. */
async function clearedMap(realm: string, token: string, start: string, end: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const r = await qb(realm, token, `reports/TransactionList?start_date=${start}&end_date=${end}&columns=tx_date,txn_type,is_cleared`);
    const cols: any[] = r?.Columns?.Column ?? [];
    const iDate = cols.findIndex((c) => c.ColType === "tx_date" || c.ColTitle === "Date");
    const iClr = cols.findIndex((c) => c.ColType === "is_cleared" || /clear/i.test(c.ColTitle ?? ""));
    if (iDate < 0 || iClr < 0) return out;
    const walk = (rows: any[]) => {
      for (const row of rows ?? []) {
        if (row.ColData) {
          const id = row.ColData[iDate]?.id; const v = String(row.ColData[iClr]?.value ?? "").trim().toUpperCase();
          if (id) out.set(String(id), v.startsWith("R") ? "R" : v.startsWith("C") ? "C" : "");
        }
        if (row.Rows?.Row) walk(row.Rows.Row);
      }
    };
    walk(r?.Rows?.Row ?? []);
  } catch (e) { console.error("cleared lookup failed", (e as Error).message); }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));

  // Auth: cron token, or a signed-in org member.
  let orgFilter: string | null = null;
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
    orgFilter = m.organization_id;
  }

  let cq = db.from("quickbooks_connections").select("*").not("project_id", "is", null);
  if (orgFilter) cq = cq.eq("org_id", orgFilter);
  if (body?.project_id) cq = cq.eq("project_id", body.project_id);
  const { data: conns } = await cq;

  const results: any[] = [];
  for (const conn of conns ?? []) {
    const summary: any = { project_id: conn.project_id, company: conn.company_name, updated: 0, exceptions: 0 };
    try {
      const realm = conn.realm_id;
      const token = await accessTokenFor(db, conn);
      const now = Date.now();
      const found = new Set<string>(); // "kind|ref" seen this run
      const exceptions: any[] = [];
      const addEx = (kind: string, ref: string, detail: string, invoice_id: string | null) => {
        found.add(`${kind}|${ref}`);
        exceptions.push({ org_id: conn.org_id, project_id: conn.project_id, invoice_id, kind, ref, detail });
      };

      const { data: invs } = await db.from("invoices").select("*").eq("project_id", conn.project_id).not("qb_bill_id", "is", null)
        .or("qb_sync_status.is.null,qb_sync_status.not.in.(reconciled,voided)");
      const list = invs ?? [];

      if (list.length) {
        // Bills (batched)
        const bills = new Map<string, any>();
        for (let i = 0; i < list.length; i += 30) {
          const ids = list.slice(i, i + 30).map((x: any) => `'${String(x.qb_bill_id).replace(/'/g, "")}'`).join(",");
          for (const b of (await query(realm, token, `select * from Bill where Id in (${ids})`)).Bill ?? []) bills.set(String(b.Id), b);
        }
        // Payments since the earliest approval
        const minTs = Math.min(...list.map((x: any) => new Date(x.approved_at ?? x.created_at).getTime())) - 7 * DAY;
        const start = new Date(minTs).toISOString().slice(0, 10);
        const end = new Date(now + DAY).toISOString().slice(0, 10);
        const pays = (await query(realm, token, `select * from BillPayment where TxnDate >= '${start}' MAXRESULTS 1000`)).BillPayment ?? [];
        const byBill = new Map<string, { amount: number; date: string; method: string; check: string; txnId: string }[]>();
        for (const p of pays) {
          if (/void/i.test(p.PrivateNote ?? "") || Number(p.TotalAmt) === 0) continue;
          for (const line of p.Line ?? []) {
            for (const lt of line.LinkedTxn ?? []) {
              if (lt.TxnType !== "Bill") continue;
              const arr = byBill.get(String(lt.TxnId)) ?? [];
              arr.push({ amount: Number(line.Amount ?? 0), date: p.TxnDate, method: String(p.PayType ?? "").toLowerCase(), check: p.DocNumber ?? "", txnId: String(p.Id) });
              byBill.set(String(lt.TxnId), arr);
            }
          }
        }
        const cleared = await clearedMap(realm, token, start, end);

        for (const inv of list as any[]) {
          const bill = bills.get(String(inv.qb_bill_id));
          const stamp = new Date().toISOString();
          if (!bill) {
            await db.from("invoices").update({ qb_sync_status: "voided", qb_last_synced_at: stamp, qb_sync_error: "Bill no longer exists in QuickBooks." }).eq("id", inv.id);
            addEx("voided_after_approval", inv.id, `Bill ${inv.qb_bill_id} for ${inv.vendor_name} was removed from QuickBooks after approval.`, inv.id);
            summary.updated++; continue;
          }
          const total = Number(bill.TotalAmt ?? 0); const balance = Number(bill.Balance ?? total);
          const mine = byBill.get(String(bill.Id)) ?? [];
          const paid = money(mine.reduce((s, x) => s + x.amount, 0)) || money(total - balance);
          const last = [...mine].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
          const flags = mine.map((x) => cleared.get(x.txnId) ?? "");
          const allR = mine.length > 0 && flags.every((f) => f === "R");
          const allC = mine.length > 0 && flags.every((f) => f === "R" || f === "C");
          let status = "in_quickbooks";
          if (balance <= 0.005 && total > 0) status = allR ? "reconciled" : allC ? "cleared" : "paid";
          else if (paid > 0.005) status = "partially_paid";
          const net = Number(inv.net_amount ?? inv.amount ?? 0);

          const upd: any = {
            qb_sync_status: status, qb_bill_balance: money(balance), qb_amount_paid: money(paid),
            qb_last_synced_at: stamp, qb_sync_error: null,
          };
          if (last) { upd.paid_date = last.date; upd.qb_payment_method = last.method || null; if (last.check) upd.check_number = last.check; }
          if ((status === "cleared" || status === "reconciled") && !inv.qb_cleared_date) upd.qb_cleared_date = stamp.slice(0, 10);
          await db.from("invoices").update(upd).eq("id", inv.id);
          summary.updated++;

          if (status === "paid" || status === "cleared" || status === "reconciled") {
            if (Math.abs(paid - net) > 0.01) addEx("payment_mismatch", inv.id, `${inv.vendor_name}: paid ${paid.toFixed(2)} but approved net is ${net.toFixed(2)}.`, inv.id);
            if (status === "paid" && last && now - new Date(last.date).getTime() > 30 * DAY)
              addEx("uncleared_30_days", inv.id, `${inv.vendor_name}: payment dated ${last.date} has not cleared after 30 days.`, inv.id);
          }
        }
      }

      // Approved a while ago but never billed
      const { data: unbilled } = await db.from("invoices").select("id, vendor_name, invoice_number, approved_at")
        .eq("project_id", conn.project_id).eq("status", "Approved").is("qb_bill_id", null).lt("approved_at", new Date(now - 5 * DAY).toISOString());
      for (const u of unbilled ?? []) addEx("no_bill", u.id, `${u.vendor_name} ${u.invoice_number ?? ""} was approved over 5 days ago but has no QuickBooks bill.`.replace("  ", " "), u.id);

      // Bills in QuickBooks that did not come from Innsights (last 90 days)
      const since = new Date(now - 90 * DAY).toISOString().slice(0, 10);
      const recent = (await query(realm, token, `select Id, DocNumber, TotalAmt, TxnDate, PrivateNote, VendorRef from Bill where TxnDate >= '${since}' MAXRESULTS 500`)).Bill ?? [];
      for (const b of recent) {
        if (/^Innsights invoice /.test(b.PrivateNote ?? "")) continue;
        addEx("bill_without_invoice", String(b.Id), `${b.VendorRef?.name ?? "Vendor"} bill ${b.DocNumber ?? b.Id} for ${Number(b.TotalAmt).toFixed(2)} (${b.TxnDate}) has no Innsights invoice.`, null);
      }

      if (exceptions.length) await db.from("qb_sync_exceptions").upsert(exceptions.map((e) => ({ ...e, resolved_at: null })), { onConflict: "project_id,kind,ref" });
      const { data: open } = await db.from("qb_sync_exceptions").select("id, kind, ref").eq("project_id", conn.project_id).is("resolved_at", null);
      const stale = (open ?? []).filter((o: any) => !found.has(`${o.kind}|${o.ref}`)).map((o: any) => o.id);
      if (stale.length) await db.from("qb_sync_exceptions").update({ resolved_at: new Date().toISOString() }).in("id", stale);
      summary.exceptions = exceptions.length;
    } catch (e) {
      summary.error = (e as Error).message;
    }
    results.push(summary);
  }
  return json({ ok: true, projects: results });
});
