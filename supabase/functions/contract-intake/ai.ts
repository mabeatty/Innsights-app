// One door for every Claude call a scheduled function makes: refuses when the daily cap is reached or paused,
// and logs the tokens each call used. Copy of this file lives beside each function that calls Claude.
// The cap is the ai_budget row (daily_token_cap, paused); change it with SQL, e.g.
//   update ai_budget set daily_token_cap = 5000000;   update ai_budget set paused = true;
export const LIGHT_MODEL = () => Deno.env.get("ANTHROPIC_LIGHT_MODEL") || "claude-haiku-5-5";
export const STANDARD_MODEL = () => Deno.env.get("ANTHROPIC_MODEL") || "claude-sonnet-4-6";

export class AiCapError extends Error {}

// deno-lint-ignore no-explicit-any
export async function aiFetch(db: any, fn: string, org: string | null, body: Record<string, unknown>): Promise<Response> {
  const { data: budget } = await db.from("ai_budget").select("daily_token_cap, paused").limit(1).maybeSingle();
  if (budget?.paused) throw new AiCapError("AI use is paused (ai_budget.paused).");
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: rows } = await db.from("ai_usage_log").select("input_tokens, output_tokens").gte("created_at", since).limit(100000);
  const used = (rows ?? []).reduce((s: number, r: any) => s + (r.input_tokens ?? 0) + (r.output_tokens ?? 0), 0);
  if (budget && used >= Number(budget.daily_token_cap)) {
    throw new AiCapError(`Daily AI limit reached (${used.toLocaleString()} of ${Number(budget.daily_token_cap).toLocaleString()} tokens in 24 hours). Raise ai_budget.daily_token_cap to continue.`);
  }
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.ok) {
    try {
      const u = (await res.clone().json())?.usage ?? {};
      await db.from("ai_usage_log").insert({
        function_name: fn, model: String(body.model ?? ""), organization_id: org,
        input_tokens: Number(u.input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0),
        output_tokens: Number(u.output_tokens ?? 0),
      });
    } catch { /* logging must never break the call */ }
  }
  return res;
}
