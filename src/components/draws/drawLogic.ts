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
