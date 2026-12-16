// Gathers the lien waivers recorded on one draw's waiver list into the project's storage so the draw package can zip them.
// POST {project_id, draw_number} -> {files:[{name, url, claimant, type}], missing:[name]}
// Waivers live in Drive or in the mailbox they arrived in, which a browser can't open, so they are copied here and handed back as signed links.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const URL_BASE = Deno.env.get("SUPABASE_URL")!;
const MAX_FILES = 60;
const MAX_BYTES = 30 * 1024 * 1024;
const db = createClient(URL_BASE, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Domain-wide delegation: with GOOGLE_SA_KEY (a Google service account key) set, Innsights acts for a mailbox directly
// and nobody has to connect an account. Without it, each mailbox's saved refresh token is used.
const SA_SCOPES = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/drive";
const delegationOn = () => !!Deno.env.get("GOOGLE_SA_KEY");
const delegatedCache = new Map<string, { token: string; exp: number }>();
const delegatedFailed = new Map<string, { at: number; message: string }>(); // a refusal is remembered for five minutes
const b64url = (data: string | Uint8Array) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
async function delegatedToken(email: string): Promise<string> {
  const hit = delegatedCache.get(email);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const bad = delegatedFailed.get(email);
  if (bad && Date.now() - bad.at < 300_000) throw new Error(bad.message);
  const key = JSON.parse(Deno.env.get("GOOGLE_SA_KEY")!);
  const der = Uint8Array.from(atob(String(key.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const signer = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({
    iss: key.client_email, sub: email, scope: SA_SCOPES, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3300,
  }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, new TextEncoder().encode(unsigned)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const body = await res.json();
  if (!res.ok) {
    const message = `Google delegation failed for ${email}: ${body.error_description ?? body.error ?? res.status}`;
    delegatedFailed.set(email, { at: Date.now(), message });
    throw new Error(message);
  }
  delegatedCache.set(email, { token: body.access_token, exp: Date.now() + 3300_000 });
  return body.access_token as string;
}

/** An access token for one connected mailbox: delegated when that is set up, else its saved refresh token. */
async function accessFor(conn: { email: string; refresh_token?: string | null }): Promise<string> {
  if (delegationOn()) {
    try { return await delegatedToken(conn.email); } catch (e) { if (!conn.refresh_token) throw e; }
  }
  if (!conn.refresh_token) throw new Error(`${conn.email} has no saved Google connection`);
  return (await token({ grant_type: "refresh_token", refresh_token: conn.refresh_token })).access_token;
}

async function token(params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_OAUTH_CLIENT_ID")!,
      client_secret: Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET")!,
      ...params,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Google sign-in failed: ${body.error ?? res.status}`);
  return body;
}

async function google(access: string, url: string) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${access}` } });
  if (!res.ok) throw new Error(`Google ${res.status} on ${new URL(url).pathname}`);
  return res;
}



const STOP = new Set(["the", "inc", "llc", "cc", "expens", "expense", "construction", "draw", "application", "adjustment", "witness", "development", "team", "man"]);
const money = (n: number) => Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (v: string) => v.replace(/\\/g, "").replace(/'/g, "");

type DriveFile = { id: string; name: string; modifiedTime?: string; size?: string };
async function driveList(access: string, q: string): Promise<DriveFile[]> {
  const url = "https://www.googleapis.com/drive/v3/files?" + new URLSearchParams({
    q, corpora: "allDrives", includeItemsFromAllDrives: "true", supportsAllDrives: "true",
    fields: "files(id,name,modifiedTime,size)", pageSize: "20",
  });
  try { return (await (await google(access, url)).json()).files ?? []; } catch { return []; }
}

const safe = (s: string) => s.replace(/[^a-zA-Z0-9._ -]/g, "_").trim() || "waiver.pdf";

async function staff(req: Request) {
  const jwt = req.headers.get("Authorization")?.replace(/^Bearer /i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  if (!data.user) return null;
  const { data: member } = await db.from("organization_members").select("organization_id, access_level").eq("user_id", data.user.id).limit(1).maybeSingle();
  const { data: consultant } = await db.rpc("is_consultant", { _user_id: data.user.id });
  if (!member || consultant || member.access_level === "view") return null;
  return { user: data.user.id, org: member.organization_id as string };
}

function fromBase64Url(s: string) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const who = await staff(req);
    if (!who) return json({ error: "Not allowed" }, 401);
    const { project_id, draw_number, kind } = await req.json();
    const { data: project } = await db.from("projects").select("id").eq("id", project_id).eq("organization_id", who.org).maybeSingle();
    if (!project) return json({ error: "Project not found" }, 404);

    const { data: docs } = await db.from("waiver_documents").select("*")
      .eq("organization_id", who.org).eq("project_id", project_id).eq("draw_number", draw_number)
      .in("status", ["applied", "filed"]).order("created_at").limit(MAX_FILES);
    const { data: conns } = await db.from("google_connections").select("*").eq("organization_id", who.org);

    const tokens = new Map<string, string>();
    const tokenFor = async (email: string | null) => {
      const conn = (conns ?? []).find((c: any) => c.email === email) ?? (email ? null : (conns ?? [])[0]);
      if (!conn) return null;
      if (!tokens.has(conn.email)) {
        try { tokens.set(conn.email, await accessFor(conn)); } catch { return null; }
      }
      return tokens.get(conn.email)!;
    };
    const anyToken = async () => {
      for (const c of conns ?? []) { const t = await tokenFor(c.email); if (t) return t; }
      return null;
    };


    if (kind === "bank") {
      // The package that was actually emailed to the lender for this draw is the source of truth: take its PDFs.
      const { data: folder } = await db.from("intake_folders").select("code").eq("project_id", project_id).maybeSingle();
      const code = folder?.code ?? "";
      const out: { name: string; url: string; folder: "Invoices" | "Lien Waivers" }[] = [];
      const api = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
      const usedNames = new Set<string>();
      let best: { access: string; id: string; parts: { filename: string; attachmentId: string }[] } | null = null;
      for (const c of conns ?? []) {
        const access = await tokenFor(c.email);
        if (!access) continue;
        const q = `subject:"Draw ${Number(draw_number)}" ${code ? `subject:${code}` : ""} has:attachment filename:pdf -from:civista.bank`;
        let list: any;
        try { list = await (await google(access, `${api}?${new URLSearchParams({ q, maxResults: "10" })}`)).json(); } catch { continue; }
        for (const m of list.messages ?? []) {
          try {
            const msg = await (await google(access, `${api}/${m.id}?format=full`)).json();
            const parts: { filename: string; attachmentId: string }[] = [];
            const walk = (p: any) => { if (p.filename && /\.pdf$/i.test(p.filename) && p.body?.attachmentId) parts.push({ filename: p.filename, attachmentId: p.body.attachmentId }); p.parts?.forEach(walk); };
            walk(msg.payload ?? {});
            if (!best || parts.length > best.parts.length) best = { access, id: m.id, parts };
          } catch { /* skip */ }
        }
      }
      if (best) {
        for (const part of best.parts) {
          if (/AIA-G702|G702_DRAW/i.test(part.filename)) continue; // the app builds its own AIA
          try {
            const att = await (await google(best.access, `${api}/${best.id}/attachments/${part.attachmentId}`)).json();
            const bytes = fromBase64Url(att.data);
            if (bytes.length > MAX_BYTES) continue;
            const name = safe(part.filename);
            if (usedNames.has(name.toLowerCase())) continue;
            usedNames.add(name.toLowerCase());
            const dest = /waiver/i.test(part.filename) ? "Lien Waivers" : "Invoices";
            const path = `${project_id}/draw-packages/draw-${draw_number}/bank/${name}`;
            const up = await db.storage.from("invoices").upload(path, bytes, { contentType: "application/pdf", upsert: true });
            if (up.error) continue;
            const { data: signed } = await db.storage.from("invoices").createSignedUrl(path, 3600);
            if (signed?.signedUrl) out.push({ name, url: signed.signedUrl, folder: dest });
          } catch { /* skip this attachment */ }
        }
      }
      return json({ files: out });
    }

    if (kind === "invoices") {
      // Draw transactions with no invoice attached: find the invoice PDF in Drive by vendor name AND amount.
      const { data: draw } = await db.from("draw_history").select("id").eq("project_id", project_id).eq("draw_number", draw_number).maybeSingle();
      const { data: txns } = draw
        ? await db.from("budget_transactions").select("payee, amount, invoice_id, transaction_type").eq("draw_id", draw.id)
        : { data: [] as any[] };
      const access = await anyToken();
      const out: { name: string; url: string; claimant: string | null }[] = [];
      const unmatched: string[] = [];
      const usedIds = new Set<string>();
      const usedNames = new Set<string>();
      // The assembled "Draw N Invoices" PDF the lender receives, when one has been filed in Drive.
      if (access) {
        const re = new RegExp(`\\bDraw ${Number(draw_number)}\\b.*Invoices`, "i");
        for (const f of await driveList(access, `name contains 'Draw ${Number(draw_number)}' and name contains 'Invoices' and mimeType = 'application/pdf' and trashed = false`)) {
          if (!re.test(f.name) || usedIds.has(f.id) || Number(f.size ?? 0) > MAX_BYTES) continue;
          try {
            const bytes = new Uint8Array(await (await google(access, `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`)).arrayBuffer());
            const name = safe(f.name);
            usedNames.add(name.toLowerCase()); usedIds.add(f.id);
            const path = `${project_id}/draw-packages/draw-${draw_number}/invoices/${name}`;
            const up = await db.storage.from("invoices").upload(path, bytes, { contentType: "application/pdf", upsert: true });
            const { data: signed } = up.error ? { data: null } : await db.storage.from("invoices").createSignedUrl(path, 3600);
            if (signed?.signedUrl) out.push({ name, url: signed.signedUrl, claimant: null });
          } catch { /* the per-vendor search below still runs */ }
        }
      }
      const todo = (txns ?? []).filter((t: any) => !t.invoice_id && t.transaction_type === "Vendor Invoice" && Number(t.amount) > 0);
      for (const t of todo) {
        const label = `${t.payee} $${money(Number(t.amount))}`;
        const tokens = String(t.payee).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !STOP.has(w));
        if (!access || tokens.length === 0) { unmatched.push(label); continue; }
        let hit: DriveFile | null = null;
        for (const tok of tokens.slice(0, 2)) {
          const found = (await driveList(access, `name contains '${esc(tok)}' and fullText contains '${money(Number(t.amount))}' and mimeType = 'application/pdf' and trashed = false`))
            .filter((f) => !/AIA-G702|G702_DRAW/i.test(f.name) && !usedIds.has(f.id));
          if (found.length) { hit = found.sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)))[0]; break; }
        }
        if (!hit || Number(hit.size ?? 0) > MAX_BYTES) { unmatched.push(label); continue; }
        try {
          const bytes = new Uint8Array(await (await google(access, `https://www.googleapis.com/drive/v3/files/${hit.id}?alt=media&supportsAllDrives=true`)).arrayBuffer());
          let name = safe(hit.name);
          for (let n = 2; usedNames.has(name.toLowerCase()); n++) name = safe(hit.name).replace(/(\.[^.]*)?$/, ` (${n})$1`);
          usedNames.add(name.toLowerCase()); usedIds.add(hit.id);
          const path = `${project_id}/draw-packages/draw-${draw_number}/invoices/${name}`;
          const up = await db.storage.from("invoices").upload(path, bytes, { contentType: "application/pdf", upsert: true });
          if (up.error) { unmatched.push(label); continue; }
          const { data: signed } = await db.storage.from("invoices").createSignedUrl(path, 3600);
          if (!signed?.signedUrl) { unmatched.push(label); continue; }
          out.push({ name, url: signed.signedUrl, claimant: t.payee });
        } catch { unmatched.push(label); }
      }
      return json({ files: out, missing: unmatched });
    }

    const files: { name: string; url: string; claimant: string | null; type: string | null }[] = [];
    const missing: string[] = [];
    const used = new Set<string>();
    const seen = new Set<string>();
    const known = new Set<string>((docs ?? []).map((d: any) => String(d.external_id ?? d.id).split("#")[0].replace(/^drive:/, "")));

    // Waivers filed in Drive under this draw's name that were never recorded against it.
    if (docs && (await anyToken())) {
      const access = (await anyToken())!;
      for (const f of await driveList(access, `name contains 'Draw ${Number(draw_number)}' and name contains 'Waiver' and trashed = false`)) {
        if (!new RegExp(`\\bDraw ${Number(draw_number)}\\b`, "i").test(f.name) || known.has(f.id)) continue;
        known.add(f.id);
        (docs as any[]).push({ id: f.id, external_id: `drive:${f.id}`, file_name: f.name, link: null, claimant: null, waiver_type: null });
      }
    }
    for (const d of docs ?? []) {
      // One PDF often covers several claimants and is recorded once per claimant; include it once.
      const key = String(d.external_id ?? d.id).split("#")[0].replace(/^drive:/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        let bytes: Uint8Array | null = null;
        const ext = String(d.external_id ?? "");
        if (ext.startsWith("drive:")) {
          const access = await anyToken();
          if (access) bytes = new Uint8Array(await (await google(access, `https://www.googleapis.com/drive/v3/files/${ext.slice(6).split("#")[0]}?alt=media&supportsAllDrives=true`)).arrayBuffer());
        } else if (ext.startsWith("gmail:")) {
          const [, messageId, partId] = ext.split("#")[0].split(":");
          const email = String(d.link ?? "").match(/\/mail\/u\/([^/#]+)/)?.[1] ?? null;
          const access = await tokenFor(email) ?? await anyToken();
          if (access) {
            const api = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
            const message = await (await google(access, `${api}/${messageId}`)).json();
            let attachmentId: string | null = null;
            const walk = (p: any) => { if (p.partId === partId && p.body?.attachmentId) attachmentId = p.body.attachmentId; p.parts?.forEach(walk); };
            walk(message.payload ?? {});
            if (attachmentId) {
              const att = await (await google(access, `${api}/${messageId}/attachments/${attachmentId}`)).json();
              bytes = fromBase64Url(att.data);
            }
          }
        }
        if (!bytes) {
          // A copy saved to Drive is linked there even when the waiver first came by email.
          const driveId = String(d.link ?? "").match(/drive\.google\.com\/file\/d\/([^/?#]+)/)?.[1];
          const access = driveId ? await anyToken() : null;
          if (driveId && access) {
            try { bytes = new Uint8Array(await (await google(access, `https://www.googleapis.com/drive/v3/files/${driveId}?alt=media&supportsAllDrives=true`)).arrayBuffer()); } catch { /* reported as missing below */ }
          }
        }
        if (!bytes || bytes.length > MAX_BYTES) { missing.push(d.file_name); continue; }
        let name = safe(d.file_name);
        for (let n = 2; used.has(name.toLowerCase()); n++) name = safe(d.file_name).replace(/(\.[^.]*)?$/, ` (${n})$1`);
        used.add(name.toLowerCase());
        const path = `${project_id}/draw-packages/draw-${draw_number}/waivers/${name}`;
        const up = await db.storage.from("invoices").upload(path, bytes, { contentType: "application/pdf", upsert: true });
        if (up.error) { missing.push(d.file_name); continue; }
        const { data: signed } = await db.storage.from("invoices").createSignedUrl(path, 3600);
        if (!signed?.signedUrl) { missing.push(d.file_name); continue; }
        files.push({ name, url: signed.signedUrl, claimant: d.claimant ?? null, type: d.waiver_type ?? null });
      } catch (e) {
        console.error("draw-package-waivers", d.file_name, e);
        missing.push(d.file_name);
      }
    }
    return json({ files, missing });
  } catch (e) {
    console.error("draw-package-waivers", e);
    return json({ error: e instanceof Error ? e.message : "Something went wrong" }, 500);
  }
});
