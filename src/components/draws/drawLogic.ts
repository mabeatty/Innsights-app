export const STAGES = [
  { key: "amy", label: "Amy reviewed" },
  { key: "approval", label: "Final Approval" },
  { key: "bank", label: "Sent to bank" },
  { key: "funded", label: "Funded" },
] as const;
export type StageKey = (typeof STAGES)[number]["key"];

export type Severity = "blocker" | "warning" | "waiting";
export type WaiverStatus = "received" | "missing" | "issue" | "na";

export interface ChecklistItem { label: string; done: boolean; at?: string; note?: string }

export interface DrawCycle {
  id: string;
  project_id: string;
  draw_number: number;
  period_to: string | null;
  stage: StageKey;
  stage_dates: Record<string, string>;
  amount: number | null;
  summary: string | null;
  checklist: ChecklistItem[];
}

export interface DrawFlag {
  id: string;
  draw_cycle_id: string;
  title: string;
  detail: string | null;
  severity: Severity;
  owner: string | null;
  status: "open" | "resolved";
  resolution: string | null;
  resolved_at: string | null;
  created_at: string;
  source: "manual" | "auto";
  fingerprint: string | null;
  evidence: unknown;
}

export interface DrawWaiver {
  id: string;
  draw_cycle_id: string;
  vendor: string;
  amount: number | null;
  prior_status: WaiverStatus;
  current_status: WaiverStatus;
  prior_note: string | null;
  current_note: string | null;
  sort_order: number;
  /** Where the signed waiver is filed, usually a Drive link. */
  document_url: string | null;
  /** The signed waiver for the previous draw's payment (the unconditional one). */
  prior_document_url: string | null;
  /** Added from the draw's own lines rather than typed in. */
  auto_generated: boolean;
}

/** How many of a draw's waivers are in. Rows marked N/A are not owed, so they are left out. */
export function waiverProgress(rows: Pick<DrawWaiver, "current_status">[]) {
  const owed = rows.filter((w) => w.current_status !== "na");
  return { received: owed.filter((w) => w.current_status === "received").length, total: owed.length };
}

export const stageIndex = (key: StageKey) => STAGES.findIndex((s) => s.key === key);

/** Moving to a stage dates it today and clears the dates of any stage after it. */
export function moveToStage(dates: Record<string, string>, stage: StageKey, today: string): Record<string, string> {
  const target = stageIndex(stage);
  const next: Record<string, string> = {};
  STAGES.forEach((s, i) => {
    if (i < target && dates[s.key]) next[s.key] = dates[s.key];
  });
  next[stage] = dates[stage] ?? today;
  return next;
}

const SEVERITY_RANK: Record<Severity, number> = { blocker: 0, warning: 1, waiting: 2 };
export const bySeverity = (a: DrawFlag, b: DrawFlag) =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.created_at.localeCompare(b.created_at);

/** Month-end following the given date (yyyy-mm-dd). */
export function nextMonthEnd(periodTo: string): string {
  const [y, m] = periodTo.split("-").map(Number);
  // Day 0 of the month after next is the last day of next month; m is 1-based.
  return new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
}

/* ── Pre-submission checklist ──
 * Items are worked out from the draw's own data each time they're shown, so nobody checks them off and they can't go stale.
 * The lien waiver rows are rebuilt for every draw from the vendors whose waivers are missing or have a problem. */
export type AutoKey = "lender" | "bank" | "funded";

export function presetLabels(_n: number): string[] {
  return [
    "Lender forms and inspection report sent",
    "Sent to bank",
    "Funding confirmed",
  ];
}

export const presetChecklist = (n: number): ChecklistItem[] => presetLabels(n).map((label) => ({ label, done: false }));

const AUTO_RULES: [RegExp, AutoKey][] = [
  [/^lender forms/i, "lender"],
  [/^sent to bank/i, "bank"],
  [/^funding confirmed/i, "funded"],
];
export const autoKeyFor = (label: string): AutoKey | null => AUTO_RULES.find(([re]) => re.test(label))?.[1] ?? null;

/** Items older draws saved that are no longer on the list. Lien waivers are rebuilt each month instead (see waiverChecklistRows). */
const RETIRED_ITEMS = [
  /^invoices loaded/i, /^draw check passed/i, /^g702/i, /^invoices combined/i,
  /^conditional lien waivers/i, /^unconditional lien waivers/i,
];
export const isRetiredItem = (label: string) => RETIRED_ITEMS.some((re) => re.test(label));

export interface ChecklistContext {
  stage: StageKey;
  drawNumber: number;
  /** The lender forms and inspection report went out with an email about this draw (found by the status check). */
  lenderSent?: boolean;
  waivers: Pick<DrawWaiver, "vendor" | "current_status" | "prior_status" | "current_note" | "prior_note">[];
}

export interface WaiverChecklistRow { label: string; done: boolean; note?: string }

/** One row per draw whose waivers are collected now: this draw's conditional waivers, and the previous draw's unconditional ones.
 *  Each is done when everything owed for that draw is in. Which vendors are outstanding is shown in the lien waiver table beside it. */
export function waiverChecklistRows(ctx: ChecklistContext): WaiverChecklistRow[] {
  const group = (label: string, field: "current_status" | "prior_status"): WaiverChecklistRow => {
    const owed = ctx.waivers.filter((w) => w[field] !== "na");
    return { label, done: owed.length > 0 && owed.every((w) => w[field] === "received") };
  };
  return [
    ...(ctx.drawNumber > 1 ? [group(`Draw ${ctx.drawNumber - 1} lien waivers (unconditional)`, "prior_status")] : []),
    group(`Draw ${ctx.drawNumber} lien waivers (conditional)`, "current_status"),
  ];
}

/** What to show for one saved item: automatic ones are decided by the draw's data, the rest by what was saved. */
export function checklistRow(item: ChecklistItem, ctx: ChecklistContext) {
  const key = autoKeyFor(item.label);
  if (!key) return null;
  const at = (s: StageKey) => stageIndex(ctx.stage) >= stageIndex(s);
  switch (key) {
    case "lender": return { auto: true, done: ctx.lenderSent === true || at("bank"), note: undefined };
    case "bank": return { auto: true, done: at("bank"), note: undefined };
    case "funded": return { auto: true, done: ctx.stage === "funded", note: item.note };
  }
}

/** The checklist for the next draw: same items, unchecked, with draw numbers rolled forward. */
export function rollChecklist(items: ChecklistItem[], from: number): ChecklistItem[] {
  return items.map((item) => ({
    label: item.label.replace(/\bDraw (\d+)\b/g, (whole, n) => {
      const num = Number(n);
      return num === from || num === from - 1 ? `Draw ${num + 1}` : whole;
    }),
    done: false,
  }));
}

const OUTSTANDING = new Set<WaiverStatus>(["missing", "issue"]);
/** Written on a carried row so the waiver scan can tell which draw's waiver is still owed. */
export const CARRIED_NOTE = /^Still outstanding from draw (\d+)/;
export const carriedDraw = (note: string | null | undefined) => {
  const m = CARRIED_NOTE.exec(note ?? "");
  return m ? Number(m[1]) : null;
};

/** Vendors carried to the next draw: this draw's waiver becomes the prior one.
 *  Anything still owed is never dropped or overwritten. A vendor with nothing billed this draw stays if an earlier waiver is
 *  still outstanding, and a waiver that was outstanding from before stays outstanding even when this draw's is in. */
export function rollWaivers(rows: DrawWaiver[], fromDraw?: number) {
  const out: {
    vendor: string; amount: null; prior_status: WaiverStatus; current_status: WaiverStatus;
    prior_note: string | null; current_note: null; sort_order: number;
  }[] = [];
  for (const w of rows) {
    const owedNow = OUTSTANDING.has(w.current_status);
    const owedBefore = OUTSTANDING.has(w.prior_status);
    if (w.current_status === "na" && !owedBefore) continue;

    let prior_status: WaiverStatus = w.current_status;
    let prior_note: string | null = w.current_note;
    if (owedBefore && !owedNow) {
      // The earlier draw's waiver is still not in, even though this draw's is: keep it open, and say which draw it is for.
      const from = carriedDraw(w.prior_note) ?? (fromDraw != null ? fromDraw - 1 : null);
      prior_status = w.prior_status;
      prior_note = CARRIED_NOTE.test(w.prior_note ?? "")
        ? w.prior_note
        : [from != null ? `Still outstanding from draw ${from}` : "Still outstanding from an earlier draw", w.prior_note].filter(Boolean).join(" · ");
    } else if (owedBefore && owedNow && fromDraw != null) {
      prior_note = [w.current_note, `Draw ${fromDraw - 1} also still owed`].filter(Boolean).join(" · ");
    }
    out.push({ vendor: w.vendor, amount: null, prior_status, current_status: "missing", prior_note, current_note: null, sort_order: out.length });
  }
  return out;
}

export interface OlderWaiver { status: WaiverStatus; note: string | null }
export interface OlderOwed {
  /** Earlier draws that still have something owed, oldest first. */
  draws: number[];
  /** vendor (lowercase) -> draw number -> what the history says about that draw's waiver. */
  byVendor: Map<string, Map<number, OlderWaiver>>;
  /** Display name for vendors found only in earlier draws. */
  names: Map<string, string>;
}

export const vendorKey = (v: string) => v.trim().toLowerCase();
const owed = (s: WaiverStatus) => s === "missing" || s === "issue";

/** Waivers still owed for draws before the one just before the open draw, read from every draw's list.
 *  A row's prior slot is the previous draw's waiver unless its note says it is carried from an earlier draw. */
export function olderOwed(cycles: { id: string; draw_number: number }[], waivers: DrawWaiver[], openDraw: number): OlderOwed {
  const numberOf = new Map(cycles.map((c) => [c.id, c.draw_number]));
  const rows = waivers
    .filter((w) => numberOf.has(w.draw_cycle_id))
    .sort((a, b) => numberOf.get(a.draw_cycle_id)! - numberOf.get(b.draw_cycle_id)!);
  const byVendor = new Map<string, Map<number, OlderWaiver>>();
  const names = new Map<string, string>();
  for (const w of rows) {
    const m = numberOf.get(w.draw_cycle_id)!;
    const k = carriedDraw(w.prior_note) ?? m - 1;
    if (k < 1 || k > openDraw - 2) continue; // the open draw's own two columns cover the rest
    const key = vendorKey(w.vendor);
    if (!byVendor.has(key)) byVendor.set(key, new Map());
    byVendor.get(key)!.set(k, { status: w.prior_status, note: w.prior_note });
    names.set(key, w.vendor);
  }
  const draws = [...new Set([...byVendor.values()].flatMap((m) => [...m].filter(([, v]) => owed(v.status)).map(([k]) => k)))].sort((a, b) => a - b);
  // Only vendors that still owe something in an earlier draw are kept.
  for (const [key, m] of byVendor) if (![...m.values()].some((v) => owed(v.status))) byVendor.delete(key);
  return { draws, byVendor, names };
}
