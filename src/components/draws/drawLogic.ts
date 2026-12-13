export const STAGES = [
  { key: "prepped", label: "Prepped" },
  { key: "invoices", label: "Invoices loaded" },
  { key: "check", label: "Check passed" },
  { key: "amy", label: "Amy reviewed" },
  { key: "approval", label: "Internal approval" },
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
export type AutoKey = "bank" | "funded";

export function presetLabels(_n: number): string[] {
  return [
    "Lender forms and inspection report sent",
    "Sent to bank",
    "Funding confirmed",
  ];
}

export const presetChecklist = (n: number): ChecklistItem[] => presetLabels(n).map((label) => ({ label, done: false }));

const AUTO_RULES: [RegExp, AutoKey][] = [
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
  waivers: Pick<DrawWaiver, "vendor" | "current_status" | "prior_status" | "current_note" | "prior_note">[];
}

export interface WaiverChecklistRow { label: string; done: boolean; note?: string }

/** One row per draw whose waivers are collected now: this draw's conditional waivers, and the previous draw's unconditional ones.
 *  Each is done when everything owed for that draw is in; until then its note lists the vendors whose waiver is missing or has a problem. */
export function waiverChecklistRows(ctx: ChecklistContext): WaiverChecklistRow[] {
  const group = (
    label: string, field: "current_status" | "prior_status", noteField: "current_note" | "prior_note",
  ): WaiverChecklistRow => {
    const owed = ctx.waivers.filter((w) => w[field] !== "na");
    if (!owed.length) return { label, done: false, note: "No vendors listed yet" };
    const open = owed.filter((w) => w[field] !== "received")
      .map((w) => `${w.vendor}: ${w[field] === "issue" ? (w[noteField] ? `needs correction, ${w[noteField]}` : "needs correction") : "not received"}`);
    if (!open.length) return { label, done: true, note: `All ${owed.length} received` };
    return { label, done: false, note: `${owed.length - open.length} of ${owed.length} received. Outstanding: ${open.join("; ")}` };
  };
  return [
    ...(ctx.drawNumber > 1 ? [group(`Draw ${ctx.drawNumber - 1} lien waivers (unconditional)`, "prior_status", "prior_note")] : []),
    group(`Draw ${ctx.drawNumber} lien waivers (conditional)`, "current_status", "current_note"),
  ];
}

/** What to show for one saved item: automatic ones are decided by the draw's data, the rest by what was saved. */
export function checklistRow(item: ChecklistItem, ctx: ChecklistContext) {
  const key = autoKeyFor(item.label);
  if (!key) return { auto: false, done: item.done, note: item.note };
  const at = (s: StageKey) => stageIndex(ctx.stage) >= stageIndex(s);
  switch (key) {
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

/** Vendors carried to the next draw: this draw's waiver becomes the prior one. */
export function rollWaivers(rows: DrawWaiver[]) {
  return rows
    .filter((w) => w.current_status !== "na")
    .map((w, i) => ({
      vendor: w.vendor,
      amount: null,
      prior_status: w.current_status,
      current_status: "missing" as WaiverStatus,
      prior_note: w.current_note,
      current_note: null,
      sort_order: i,
    }));
}
