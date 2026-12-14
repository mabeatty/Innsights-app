// Pure logic behind the project Summary panels. Nothing here touches the database.

const DAY = 86_400_000;
const ts = (d: string | null | undefined) => (d ? new Date(d.length <= 10 ? `${d}T00:00:00` : d).getTime() : NaN);

// ---------- Draw card: what is still missing ----------

export interface MissingItem {
  key: string;
  label: string;
  severity: "blocker" | "warning";
  /** Opens the email window about this item. */
  waiverId?: string;
  flagId?: string;
}

const WAIVER_ROWS = 3;
interface WaiverIn { id: string; vendor: string; current_status: string; prior_status?: string }
interface FlagIn { id: string; title: string; severity: string; status: string; created_at: string }
interface ChecklistIn { label: string; done: boolean }

/** Everything that still has to be cleared before a draw can be funded, most serious first. */
export function drawMissing(input: {
  waivers: WaiverIn[];
  flags: FlagIn[];
  checklist: ChecklistIn[];
  now?: number;
}): MissingItem[] {
  const now = input.now ?? Date.now();
  const out: MissingItem[] = [];

  // A draw can owe a dozen waivers: list the first few, then summarize the rest. Earlier draws' waivers count too.
  const OWED = new Set(["missing", "issue"]);
  const owed = input.waivers.filter((w) => OWED.has(w.current_status) || OWED.has(w.prior_status ?? ""));
  for (const w of owed.slice(0, WAIVER_ROWS)) {
    const now = OWED.has(w.current_status), before = OWED.has(w.prior_status ?? "");
    const problem = w.current_status === "issue" || w.prior_status === "issue";
    const what = now && before ? "Lien waivers (prior and current)" : before ? "Prior lien waiver" : "Lien waiver";
    out.push({ key: `w-${w.id}`, severity: "blocker", waiverId: w.id, label: `${problem ? `${what}, problem` : what}: ${w.vendor}` });
  }
  if (owed.length > WAIVER_ROWS) {
    const more = owed.length - WAIVER_ROWS;
    out.push({ key: "waivers-more", severity: "blocker", label: `${more} more lien ${more === 1 ? "waiver" : "waivers"} missing` });
  }

  const open = input.flags.filter((f) => f.status === "open");
  const blockers = open.filter((f) => f.severity === "blocker");
  for (const f of blockers) out.push({ key: `f-${f.id}`, label: f.title, severity: "blocker", flagId: f.id });
  const rest = open.filter((f) => f.severity !== "blocker");
  if (rest.length) {
    const oldest = Math.max(...rest.map((f) => Math.floor((now - ts(f.created_at)) / DAY)));
    out.push({
      key: "flags",
      label: `${rest.length} open ${rest.length === 1 ? "flag" : "flags"}${oldest >= 1 ? `, oldest ${oldest} ${oldest === 1 ? "day" : "days"}` : ""}`,
      severity: "warning",
      flagId: rest.length === 1 ? rest[0].id : undefined,
    });
  }

  const undone = input.checklist.filter((c) => !c.done).length;
  if (undone) out.push({ key: "checklist", label: `${undone} checklist ${undone === 1 ? "item" : "items"} open`, severity: "warning" });

  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "blocker" ? -1 : 1));
}

// ---------- Items to address (everything outside the draw) ----------

export interface TodoItem { key: string; label: string; detail?: string; severity: "warning" | "info"; tab?: string }

export function itemsToAddress(input: {
  invoices: { status: string; amount: number | null; budget_line_item?: string | null }[];
  changeOrders: { status: string; co_number: string | number | null }[];
}): TodoItem[] {
  const out: TodoItem[] = [];
  const inApproval = input.invoices.filter((i) => i.status === "In Approval");
  if (inApproval.length) {
    out.push({
      key: "approve", severity: "warning", tab: "accounting",
      label: `${inApproval.length} ${inApproval.length === 1 ? "invoice" : "invoices"} to approve`,
      detail: money(inApproval.reduce((s, i) => s + Number(i.amount ?? 0), 0)),
    });
  }
  const noDivision = inApproval.filter((i) => !i.budget_line_item || !String(i.budget_line_item).trim());
  if (noDivision.length) {
    out.push({
      key: "no-division", severity: "warning", tab: "accounting",
      label: `${noDivision.length} ${noDivision.length === 1 ? "invoice has" : "invoices have"} no division`,
    });
  }
  const review = input.invoices.filter((i) => i.status.startsWith("Pending"));
  if (review.length) {
    out.push({ key: "review", severity: "warning", tab: "accounting", label: `${review.length} ${review.length === 1 ? "invoice needs" : "invoices need"} review` });
  }
  const proposed = input.changeOrders.filter((c) => c.status === "Proposed");
  for (const c of proposed.slice(0, 3)) {
    out.push({ key: `co-${c.co_number}`, severity: "warning", tab: "accounting", label: `Change order ${c.co_number ?? ""} awaits the Project Lead`.replace("  ", " ") });
  }
  if (proposed.length > 3) out.push({ key: "co-more", severity: "info", tab: "accounting", label: `${proposed.length - 3} more change orders proposed` });
  return out;
}

export function money(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (a >= 1_000) return `$${Math.round(v / 1_000)}k`;
  return `$${Math.round(v)}`;
}

// ---------- Schedule ----------

export interface CpTask {
  id: string; task_name: string; start_date: string | null; end_date: string | null;
  is_critical: boolean; status: string;
}
export interface TimelineRow { id: string; name: string; left: number; width: number; done: number; late: boolean; critical: boolean }
export interface Timeline { rows: TimelineRow[]; todayPct: number | null; openingPct: number | null; startLabel: string; endLabel: string }

const pct = (v: number) => Math.max(0, Math.min(100, v));

/** The next few open tasks, critical ones first, laid out on one shared time axis. */
export function buildTimeline(tasks: CpTask[], opening: string | null, now: number = Date.now(), limit = 5): Timeline | null {
  const dated = tasks.filter((t) => Number.isFinite(ts(t.start_date)) && Number.isFinite(ts(t.end_date)));
  const open = dated.filter((t) => t.status !== "Complete");
  if (!open.length) return null;
  const pick = [...open]
    .sort((a, b) => Number(b.is_critical) - Number(a.is_critical) || ts(a.start_date) - ts(b.start_date))
    .slice(0, limit)
    .sort((a, b) => ts(a.start_date) - ts(b.start_date));
  const openingTs = ts(opening);
  const starts = pick.map((t) => ts(t.start_date));
  const ends = pick.map((t) => ts(t.end_date));
  const min = Math.min(...starts, now);
  const max = Math.max(...ends, Number.isFinite(openingTs) ? openingTs : 0);
  const span = Math.max(max - min, DAY);
  const at = (t: number) => pct(((t - min) / span) * 100);
  const rows = pick.map((t) => {
    const s = ts(t.start_date), e = ts(t.end_date);
    const length = Math.max(e - s, DAY);
    const elapsed = t.status === "In Progress" ? Math.max(0, Math.min(1, (now - s) / length)) : 0;
    return {
      id: t.id, name: t.task_name,
      left: at(s), width: Math.max(at(e) - at(s), 2),
      done: elapsed, late: now > e + DAY && t.status !== "Complete", critical: t.is_critical,
    };
  });
  const fmt = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", year: "2-digit" });
  return {
    rows,
    todayPct: at(now),
    openingPct: Number.isFinite(openingTs) ? at(openingTs) : null,
    startLabel: fmt(min), endLabel: fmt(max),
  };
}

// ---------- Recent activity ----------

export interface ActivityEvent { key: string; at: string; text: string }

export function mergeActivity(groups: ActivityEvent[][], limit = 8): ActivityEvent[] {
  return groups.flat()
    .filter((e) => Number.isFinite(ts(e.at)))
    .sort((a, b) => ts(b.at) - ts(a.at))
    .slice(0, limit);
}

export function dayLabel(at: string, now: number = Date.now()): string {
  const d = new Date(at.length <= 10 ? `${at}T12:00:00` : at);
  const today = new Date(now);
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(d, today)) return "Today";
  if (sameDay(d, new Date(now - DAY))) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
