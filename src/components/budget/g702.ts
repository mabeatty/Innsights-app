// The one place the AIA G702 summary is calculated. The G702 tab and Close Draw
// both use it, so what's on screen is what gets saved.
import type { BudgetRow, BudgetTransaction } from "./types";

export const APPROVED_STATUSES = new Set(["Approved", "Paid", "Deferred"]);

const cents = (v: number) => Math.round(v * 100) / 100 || 0;
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

/* ── Division matching ── */

// "01" and "1" are the same division: some project budgets are zero-padded and
// some aren't, while the invoice form always writes the padded code.
const divisionKey = (d: string) => d.trim().toLowerCase().replace(/^0+(?=\d)/, "");

/** Maps a division code to the budget's own code for it, or null if it isn't budgeted. */
export function makeDivisionMatcher(budgetRows: Pick<BudgetRow, "division_number">[]) {
  const exact = new Set(budgetRows.map((r) => r.division_number));
  const byKey = new Map(budgetRows.map((r) => [divisionKey(r.division_number), r.division_number]));
  return (division: string): string | null =>
    exact.has(division) ? division : byKey.get(divisionKey(division)) ?? null;
}

/** Approved transactions coded to a division the budget doesn't have: on the G702, missing from the G703. */
export function unbudgetedTransactions(budgetRows: BudgetRow[], transactions: BudgetTransaction[]) {
  const match = makeDivisionMatcher(budgetRows);
  const rows = transactions.filter((t) => APPROVED_STATUSES.has(t.status) && match(t.division_number) === null);
  return {
    count: rows.length,
    amount: cents(sum(rows, (t) => Number(t.amount))),
    divisions: [...new Set(rows.map((t) => t.division_number))].sort(),
  };
}

/* ── Previous certificates (line 7) ── */

type Snapshot = { g702?: Record<string, unknown> } | string | null | undefined;

// Draws closed in the app number their snapshot keys; imported draws don't.
const LINE6_KEYS = ["6. Total Earned Less Retainage", "Total Earned Less Retainage"];

function line6(snapshot: Snapshot): number | null {
  const parsed = typeof snapshot === "string" ? JSON.parse(snapshot) : snapshot;
  for (const key of LINE6_KEYS) {
    const v = parsed?.g702?.[key];
    if (v !== undefined && v !== null && v !== "" && Number.isFinite(Number(v))) return cents(Number(v));
  }
  return null;
}

export interface PreviousCertificates {
  amount: number;
  /** "certificate": line 6 of the last draw. "ledger": no certificate on file, so summed from drawn transactions. */
  source: "certificate" | "ledger";
  /** Certificate minus drawn transactions net of retainage. Non-zero means the two records disagree. */
  difference: number;
}

export function previousCertificates(
  draws: { draw_number: number; snapshot_json?: Snapshot }[],
  transactions: BudgetTransaction[],
): PreviousCertificates {
  const drawn = transactions.filter((t) => t.draw_id != null && APPROVED_STATUSES.has(t.status));
  const ledger = cents(sum(drawn, (t) => Number(t.amount) - Number(t.retainage_amount) - Number(t.deferred_amount ?? 0)));
  const last = [...draws].sort((a, b) => b.draw_number - a.draw_number)[0];
  const certified = last ? line6(last.snapshot_json) : null;
  if (certified === null) return { amount: ledger, source: "ledger", difference: 0 };
  return { amount: certified, source: "certificate", difference: cents(certified - ledger) };
}

/* ── G702 summary ── */

export function computeG702(input: {
  budgetRows: BudgetRow[];
  transactions: BudgetTransaction[];
  materialsStored: Record<string, number>;
  /** Total of approved change orders. */
  netChangeOrders: number;
  previousCertificates: number;
}) {
  const approved = input.transactions.filter((t) => APPROVED_STATUSES.has(t.status));

  // Approving a change order adds it into the budget line's scheduled value, so
  // the budget total is already the contract sum to date.
  const contractSumToDate = cents(sum(input.budgetRows, (r) => Number(r.scheduled_value)));
  const netChangeOrders = cents(input.netChangeOrders);
  const originalContractSum = cents(contractSumToDate - netChangeOrders);

  const materials = sum(Object.values(input.materialsStored), (v) => v);
  const totalCompletedStored = cents(sum(approved, (t) => Number(t.amount)) + materials);
  const retainage = cents(sum(approved, (t) => Number(t.retainage_amount)));
  // Deferred fees are completed work that isn't being requested yet; a release is negative and adds it back.
  const deferred = cents(sum(approved, (t) => Number(t.deferred_amount ?? 0)));
  const totalEarnedLessRetainage = cents(totalCompletedStored - retainage - deferred);
  const prior = cents(input.previousCertificates);

  return {
    originalContractSum,
    netChangeOrders,
    contractSumToDate,
    totalCompletedStored,
    retainage,
    deferred,
    totalEarnedLessRetainage,
    previousCertificates: prior,
    currentPaymentDue: cents(totalEarnedLessRetainage - prior),
    balanceToFinish: cents(contractSumToDate - totalEarnedLessRetainage),
    pctComplete: contractSumToDate > 0 ? (totalCompletedStored / contractSumToDate) * 100 : 0,
  };
}

/** Update the payment-due figure under whichever key the snapshot already uses, rather than adding a second one. */
export function withCurrentPaymentDue(g702: Record<string, unknown> | undefined, value: number) {
  const key = g702 && "Current Payment Due" in g702 ? "Current Payment Due" : "8. Current Payment Due";
  return { ...g702, [key]: value };
}

/**
 * New scheduled values after change order adjustments. All changes to one budget
 * line are summed first, so a reversal and a re-apply can't overwrite each other.
 */
export function changeOrderBudgetUpdates(budgetRows: BudgetRow[], changes: { division: string; amount: number }[]) {
  const matchDivision = makeDivisionMatcher(budgetRows);
  const byLine = new Map<string, number>();
  for (const c of changes) {
    const line = matchDivision(c.division);
    if (line === null) throw new Error(`Division ${c.division} isn't in this project's budget. Add the budget line first.`);
    byLine.set(line, (byLine.get(line) ?? 0) + c.amount);
  }
  return [...byLine]
    .filter(([, delta]) => cents(delta) !== 0)
    .map(([line, delta]) => {
      const row = budgetRows.find((r) => r.division_number === line)!;
      return { id: row.id, scheduled_value: cents(Number(row.scheduled_value) + delta) };
    });
}
