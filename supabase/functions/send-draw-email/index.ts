// Sends a reviewed draw email from the signed-in user's own connected Gmail mailbox.
// POST {to, cc, subject, body} -> {ok:true} | {error}
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const URL_BASE = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_BASE, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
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

const EMAIL = /^[\x21-\x7e]+@[\x21-\x7e]+\.[\x21-\x7e]+$/;

const b64 = (bytes: Uint8Array) => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const utf8 = (text: string) => b64(new TextEncoder().encode(text));
const clean = (v: unknown) => String(v ?? "").replace(/[\r\n]+/g, " ").trim();
const list = (v: unknown) =>
  (Array.isArray(v) ? v : []).map((e) => clean(e).toLowerCase()).filter((e) => EMAIL.test(e) && !/[<>,;"]/.test(e)).slice(0, 20);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const { data: who } = await admin.auth.getUser(auth.replace(/^Bearer /i, ""));
    const me = who.user?.email?.toLowerCase();
    if (!who.user || !me) return json({ error: "Not allowed" }, 401);
    const { data: member } = await admin.from("organization_members").select("organization_id, access_level").eq("user_id", who.user.id).limit(1).maybeSingle();
    const { data: consultant } = await admin.rpc("is_consultant", { _user_id: who.user.id });
    if (!member || consultant || member.access_level === "view") return json({ error: "Not allowed" }, 401);

    const input = await req.json().catch(() => ({}));
    const to = list(input.to), cc = list(input.cc);
    const subject = clean(input.subject), body = String(input.body ?? "");
    if (input.preview !== true) {
      if (!to.length) return json({ error: "Add at least one recipient." }, 400);
      if (!subject || !body.trim()) return json({ error: "The subject and message can't be empty." }, 400);
    }

    // It goes out from the sender's own mailbox, so it lands in their Sent folder and replies come back to them.
    // Someone may sign in to Innsights with a different address than their work mailbox (a personal login, say). Then the
    // mailbox is the connected one whose name is theirs: first name before the @, and it is the only one that matches.
    let mailbox = me;
    const { data: mailboxes } = await admin.from("google_connections").select("email").eq("organization_id", member.organization_id);
    const connected = (mailboxes ?? []).map((c: any) => String(c.email).toLowerCase());
    if (!connected.includes(me)) {
      const { data: profile } = await admin.from("profiles").select("first_name").eq("user_id", who.user.id).maybeSingle();
      const first = String(profile?.first_name ?? "").trim().toLowerCase();
      const same = first ? connected.filter((e) => e.split("@")[0] === first) : [];
      if (same.length === 1) mailbox = same[0];
    }
    // The email window asks first who it will go out as, so the sender is visible before pressing Send.
    if (input.preview === true) return json({ from: mailbox });
    let access = "";
    if (delegationOn() && mailbox.endsWith("@witnessinv.com")) {
      try { access = await delegatedToken(mailbox); } catch { /* not authorised in Google yet: use a saved connection below */ }
    }
    if (!access) {
      const { data: conn } = await admin.from("google_connections").select("refresh_token").eq("organization_id", member.organization_id).ilike("email", mailbox).maybeSingle();
      if (!conn?.refresh_token) return json({ error: "Your mailbox isn't connected yet. Connect Google from the Invoices (\u2026) menu to allow sending.", reconnect: true }, 409);
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: Deno.env.get("GOOGLE_OAUTH_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET")!,
          grant_type: "refresh_token", refresh_token: conn.refresh_token,
        }),
      });
      const tok = await tokenRes.json();
      if (!tokenRes.ok) return json({ error: "Google no longer accepts your connection. Reconnect it from the Invoices (\u2026) menu.", reconnect: true }, 409);
      access = tok.access_token;
    }

    const raw = [
      `From: ${mailbox}`,
      `To: ${to.join(", ")}`,
      ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
      `Subject: =?UTF-8?B?${utf8(subject)}?=`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      utf8(body.replace(/\r?\n/g, "\r\n")).replace(/(.{76})/g, "$1\r\n"),
    ].join("\r\n");
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }),
    });
    if (res.status === 401 || res.status === 403) {
      const why = (await res.text()).slice(0, 300);
      const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(access)}`).then((r) => r.json()).catch(() => ({}));
      console.error("send-draw-email refused", mailbox, res.status, why, "granted:", info.scope ?? "unknown");
      return json({ error: "Your Google connection doesn't allow sending yet. Reconnect it once from the Invoices (…) menu.", reconnect: true }, 409);
    }
    if (!res.ok) throw new Error(`Gmail ${res.status}`);

    // Leave a record on the item that it was followed up, so the team can see it. A failure here never undoes the send.
    try {
      const userDb = createClient(URL_BASE, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
      let cycleId: string | null = null, flagId: string | null = null, vendor: string | null = null;
      if (typeof input.flagId === "string") {
        const { data: f } = await userDb.from("draw_flags").select("id, draw_cycle_id").eq("id", input.flagId).maybeSingle();
        if (f) { flagId = f.id; cycleId = f.draw_cycle_id; }
      } else if (typeof input.waiverId === "string") {
        const { data: w } = await userDb.from("draw_waivers").select("vendor, draw_cycle_id").eq("id", input.waiverId).maybeSingle();
        if (w) { vendor = w.vendor; cycleId = w.draw_cycle_id; }
      }
      if (cycleId) {
        const { data: cycle } = await userDb.from("draw_cycles").select("project_id").eq("id", cycleId).maybeSingle();
        const { data: contacts } = cycle ? await userDb.from("draw_contacts").select("email, contact_name").eq("project_id", cycle.project_id) : { data: [] };
        const nameOf = (e: string) => String((contacts ?? []).find((c: any) => String(c.email).toLowerCase() === e)?.contact_name ?? "").trim() || e;
        const { data: me2 } = await admin.from("profiles").select("first_name").eq("user_id", who.user.id).maybeSingle();
        await admin.from("draw_followups").insert({
          draw_cycle_id: cycleId, flag_id: flagId, vendor,
          sent_by: String(me2?.first_name ?? "").trim() || me.split("@")[0],
          sent_to: to.map(nameOf), subject,
        });
      }
    } catch (e) { console.error("send-draw-email followup", e); }
    return json({ ok: true, from: mailbox });
  } catch (e) {
    console.error("send-draw-email", e);
    return json({ error: "The email could not be sent. Try again." }, 500);
  }
});
