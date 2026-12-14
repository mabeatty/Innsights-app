// Pure helpers for the schedule email scan. No network, no database.

export const DELAY_WORDS = [
  "delay", "delayed", "delays", "backorder", "\"back order\"", "\"back-ordered\"", "\"lead time\"", "postponed", "slip", "slipped",
  "\"pushed back\"", "\"push back\"", "\"behind schedule\"", "\"won't arrive\"", "\"will not arrive\"", "\"ship date\"", "\"new date\"",
  "\"weeks late\"", "\"running late\"", "rescheduled", "\"new eta\"", "\"revised eta\"", "\"not be delivered\"",
];

/** A Gmail search for recent mail that mentions the project by name and uses delay language. */
export function delayQuery(names: string[], days = 21): string {
  const who = names.map((n) => n.trim()).filter(Boolean).map((n) => `"${n.replace(/"/g, "")}"`);
  if (!who.length) return "";
  return `newer_than:${days}d (${DELAY_WORDS.join(" OR ")}) (${who.join(" OR ")})`;
}

const b64 = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** The readable text of a Gmail message payload: plain text first, else HTML with the tags removed. */
// deno-lint-ignore no-explicit-any
export function plainText(payload: any, max = 3500): string {
  const plain: string[] = [], html: string[] = [];
  // deno-lint-ignore no-explicit-any
  const walk = (p: any) => {
    if (!p) return;
    const data = p.body?.data;
    if (data && typeof data === "string") {
      try {
        if (p.mimeType === "text/plain") plain.push(b64(data));
        else if (p.mimeType === "text/html") html.push(b64(data).replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&"));
      } catch { /* an unreadable part is skipped */ }
    }
    (p.parts ?? []).forEach(walk);
  };
  walk(payload);
  const text = (plain.length ? plain : html).join("\n");
  // Drop the quoted earlier messages: the new news is at the top.
  const cut = text.split(/\n\s*(?:On .{5,80} wrote:|-{2,}\s*Original Message|From:\s.+\nSent:)/i)[0];
  return cut.replace(/\s+/g, " ").trim().slice(0, max);
}

export interface Verdict {
  id: string; delay: boolean; item: string | null; taskId: string | null;
  days: number | null; newDate: string | null; summary: string; confidence: "high" | "medium" | "low";
}

/** Reads Claude's answer. Anything that doesn't fit is thrown away; ids Claude invents are ignored. */
export function parseVerdicts(text: string, asked: Set<string>, taskIds: Set<string>): Verdict[] {
  let rows: unknown;
  try { rows = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const out: Verdict[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const id = String(r?.id ?? "");
    if (!asked.has(id)) continue;
    const delay = r.delay === true;
    const days = Number.isFinite(Number(r.days)) && r.days !== null ? Math.max(0, Math.min(365, Math.round(Number(r.days)))) : null;
    const newDate = typeof r.new_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.new_date) ? r.new_date : null;
    const taskId = typeof r.task_id === "string" && taskIds.has(r.task_id) ? r.task_id : null;
    const confidence = r.confidence === "high" || r.confidence === "medium" ? r.confidence : "low";
    out.push({
      id, delay, taskId, days, newDate, confidence,
      item: typeof r.item === "string" && r.item.trim() ? r.item.trim().slice(0, 80) : null,
      summary: String(r.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    });
  }
  return out;
}

/** A delay worth showing: Claude says it is one, it has words, and it isn't a guess. */
export const worthKeeping = (v: Verdict) => v.delay && v.summary.length > 0 && v.confidence !== "low";

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** A stable key for one email across the several mailboxes that hold a copy of it. */
export const messageKey = (m: { at: number; from: string; subject: string }) =>
  `${m.at}|${m.from.toLowerCase().replace(/\s+/g, " ").slice(0, 80)}|${m.subject.toLowerCase().replace(/\s+/g, " ").slice(0, 120)}`;
