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
    if (!to.length) return json({ error: "Add at least one recipient." }, 400);
    if (!subject || !body.trim()) return json({ error: "The subject and message can't be empty." }, 400);

    // It goes out from the sender's own mailbox, so it lands in their Sent folder and replies come back to them.
    const { data: conn } = await admin.from("google_connections").select("refresh_token").eq("organization_id", member.organization_id).ilike("email", me).maybeSingle();
    if (!conn) return json({ error: "Your mailbox isn't connected yet. Connect Google from the Invoices (…) menu to allow sending.", reconnect: true }, 409);

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: Deno.env.get("GOOGLE_OAUTH_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET")!,
        grant_type: "refresh_token", refresh_token: conn.refresh_token,
      }),
    });
    const tok = await tokenRes.json();
    if (!tokenRes.ok) return json({ error: "Google no longer accepts your connection. Reconnect it from the Invoices (…) menu.", reconnect: true }, 409);

    const raw = [
      `From: ${me}`,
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
      headers: { Authorization: `Bearer ${tok.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }),
    });
    if (res.status === 401 || res.status === 403) {
      return json({ error: "Your Google connection doesn't allow sending yet. Reconnect it once from the Invoices (…) menu.", reconnect: true }, 409);
    }
    if (!res.ok) throw new Error(`Gmail ${res.status}`);
    return json({ ok: true });
  } catch (e) {
    console.error("send-draw-email", e);
    return json({ error: "The email could not be sent. Try again." }, 500);
  }
});
