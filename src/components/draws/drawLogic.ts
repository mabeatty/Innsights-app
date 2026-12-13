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
 * Every draw starts from the same preset list. Items marked auto are worked out from the draw's own
 * data each time they're shown, so nobody checks them off and they can't go stale. The rest are checked by hand. */
export type AutoKey = "invoices" | "check" | "cwaivers" | "uwaivers" | "bank" | "funded";

export function presetLabels(n: number): string[] {
  return [
    "Invoices loaded and coded to divisions",
    "Draw check passed, no open blockers",
    `Conditional lien waivers, Draw ${n}`,
    ...(n > 1 ? [`Unconditional lien waivers, Draw ${n - 1}`] : []),
    "G702/G703 signed and notarized",
    "Invoices combined into one PDF",
    "Lender forms and inspection report sent",
    "Sent to bank",
    "Funding confirmed",
  ];
}

export const presetChecklist = (n: number): ChecklistItem[] => presetLabels(n).map((label) => ({ label, done: false }));

const AUTO_RULES: [RegExp, AutoKey][] = [
  [/^invoices loaded/i, "invoices"],
  [/^draw check passed/i, "check"],
  [/^conditional lien waivers/i, "cwaivers"],
  [/^unconditional lien waivers/i, "uwaivers"],
  [/^sent to bank/i, "bank"],
  [/^funding confirmed/i, "funded"],
];
export const autoKeyFor = (label: string): AutoKey | null => AUTO_RULES.find(([re]) => re.test(label))?.[1] ?? null;

export interface ChecklistContext {
  stage: StageKey;
  openBlockers: number;
  waivers: Pick<DrawWaiver, "current_status" | "prior_status">[];
}

/** What to show for one item: automatic ones are decided by the draw's data, manual ones by what was saved. */
export function checklistRow(item: ChecklistItem, ctx: ChecklistContext) {
  const key = autoKeyFor(item.label);
  if (!key) return { auto: false, done: item.done, note: item.note };
  const at = (s: StageKey) => stageIndex(ctx.stage) >= stageIndex(s);
  const owedNow = ctx.waivers.filter((w) => w.current_status !== "na");
  const owedPrior = ctx.waivers.filter((w) => w.prior_status !== "na");
  const got = (rows: { [k: string]: unknown }[], f: string) => rows.filter((w) => w[f] === "received").length;
  switch (key) {
    case "invoices": return { auto: true, done: at("invoices"), note: undefined };
    case "check": return { auto: true, done: at("check") && ctx.openBlockers === 0, note: ctx.openBlockers ? `${ctx.openBlockers} open blocker${ctx.openBlockers === 1 ? "" : "s"}` : undefined };
    case "cwaivers": return { auto: true, done: owedNow.length > 0 && got(owedNow, "current_status") === owedNow.length, note: owedNow.length ? `${got(owedNow, "current_status")} of ${owedNow.length} received` : "No vendors listed yet" };
    case "uwaivers": return { auto: true, done: owedPrior.length > 0 && got(owedPrior, "prior_status") === owedPrior.length, note: owedPrior.length ? `${got(owedPrior, "prior_status")} of ${owedPrior.length} received` : "No vendors listed yet" };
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
