// Pure rules for working out where a draw stands. No imports, so the app's tests can run it too.

export const STAGE_KEYS = ["prepped", "invoices", "check", "amy", "approval", "bank", "funded"] as const;
export type StageKey = (typeof STAGE_KEYS)[number];
export type Evidence = Partial<Record<StageKey, string>>; // stage -> yyyy-mm-dd it was shown to be true

const idx = (k: StageKey) => STAGE_KEYS.indexOf(k);

/** True when the text names this draw ("Draw 10", "Draw #10", "Draw No. 10"), and not a longer number such as Draw 100. */
export function mentionsDraw(text: string, n: number): boolean {
  return new RegExp(`\\bdraw\\s*(?:#|no\\.?|number)?\\s*0*${n}(?!\\d)`, "i").test(text);
}

/** The email address inside a From/To header value, lower-cased. */
export const addressesIn = (header: string): string[] =>
  (header.match(/[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []).map((a) => a.toLowerCase());

/** A From header matches a person when the saved text is found in the sender's name or address. */
export const senderMatches = (from: string, match: string) => from.toLowerCase().includes(match.trim().toLowerCase());

/**
 * Where the draw stands, from what has been shown to be true. A later stage being true means every earlier one was
 * too, so earlier dates are filled in from it. A draw only ever moves forward. Stages listed in `override` take
 * their date from the evidence even when a date was saved before.
 */
export function resolveStage(
  current: { stage: StageKey; dates: Record<string, string> },
  evidence: Evidence,
  override: StageKey[] = [],
): { stage: StageKey; dates: Record<string, string>; changed: boolean } {
  let top = idx(current.stage);
  for (const k of STAGE_KEYS) if (evidence[k] && idx(k) > top) top = idx(k);
  const dates: Record<string, string> = { ...current.dates };
  // Walk back from the top: each stage without a date takes the date of the nearest later stage that has one.
  let later = "";
  for (let i = top; i >= 0; i--) {
    const k = STAGE_KEYS[i];
    const own = override.includes(k) && evidence[k] ? evidence[k] : (dates[k] ?? evidence[k]);
    if (own) { dates[k] = own; later = own; } else if (later) dates[k] = later;
  }
  const stage = STAGE_KEYS[top];
  const changed = stage !== current.stage || STAGE_KEYS.some((k) => dates[k] !== current.dates[k]);
  return { stage, dates, changed };
}
