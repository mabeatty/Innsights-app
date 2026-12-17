// Deferred fees: counted as cost when earned, held out of payment until released.
// A release is a line with no cost and a negative deferred amount.
import type { BudgetTransaction } from "./types";

const cents = (v: number) => Math.round(v * 100) / 100 || 0;
const EARNED = new Set(["Approved", "Paid", "Deferred"]);

/** "Integrate Build, LLC" and "Integrate Build" are the same party. */
const partyKey = (name: string) =>
  name.toLowerCase().replace(/\b(llc|inc|co|corp|ltd)\b/g, "").replace(/[^a-z0-9]/g, "");

export interface DeferredBalance {
  payee: string;
  owed: number;
  /** Where the money is owed from, so a release can be coded the same way. */
  divisions: { number: string; name: string; owed: number }[];
}

export function deferredBalances(txns: (BudgetTransaction & { invoices?: { status?: string } | null })[]): DeferredBalance[] {
  const parties = new Map<string, { payee: string; divisions: Map<string, { name: string; owed: number }> }>();
  for (const t of txns) {
    const d = Number(t.deferred_amount ?? 0);
    if (!d) continue;
    // Deferrals count once approved; a release counts as soon as it is requested, so it can't be released twice.
    if (d > 0 ? !EARNED.has(t.status) : t.invoices?.status === "Rejected") continue;
    const key = partyKey(t.payee);
    const party = parties.get(key) ?? { payee: t.payee, divisions: new Map() };
    const div = party.divisions.get(t.division_number) ?? { name: t.division_name, owed: 0 };
    div.owed += d;
    party.divisions.set(t.division_number, div);
    parties.set(key, party);
  }
  return [...parties.values()]
    .map((p) => {
      const divisions = [...p.divisions].map(([number, v]) => ({ number, name: v.name, owed: cents(v.owed) })).filter((v) => v.owed > 0);
      return { payee: p.payee, divisions, owed: cents(divisions.reduce((s, v) => s + v.owed, 0)) };
    })
    .filter((p) => p.owed > 0);
}

/** Split a release across the divisions it was deferred from. */
export function allocateRelease(balance: DeferredBalance, amount: number) {
  let left = cents(amount);
  const lines: { number: string; name: string; amount: number }[] = [];
  for (const d of balance.divisions) {
    const take = cents(Math.min(d.owed, left));
    if (take > 0) lines.push({ number: d.number, name: d.name, amount: take });
    left = cents(left - take);
  }
  return lines;
}
