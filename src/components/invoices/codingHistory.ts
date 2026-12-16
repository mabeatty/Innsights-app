// How a vendor's charges were coded on earlier draws of the same project, offered as the starting choice for a new invoice.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency } from "./types";
import type { SplitLine } from "./DivisionSplit";

export interface HistoryRow {
  id: string;
  project_id: string;
  payee: string | null;
  division_number: string | null;
  division_name: string | null;
  amount: number | string;
  description: string | null;
  invoice_id: string | null;
  draw: number;
}

export interface CodingHint {
  lines: SplitLine[]; // empty when the past coding is mixed
  strong: boolean; // same amount, or a repeat charge always coded one way: preferred over what was read from the document
  note: string;
  repeat: string | null; // the invoice number is already on a draw
}

const SUFFIXES = new Set(["llc", "inc", "co", "company", "ltd", "lp", "llp"]);
export const vendorKey = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !SUFFIXES.has(w)).join(" ");

/** Rows for the same vendor. An exact name wins; otherwise one name may extend the other ("... Supply" and "... Supply BR1"), or be a cut-off form of it. */
function sameVendor(rows: HistoryRow[], vendor: string) {
  const key = vendorKey(vendor);
  if (!key) return [];
  const exact = rows.filter((r) => vendorKey(r.payee) === key);
  if (exact.length) return exact;
  return rows.filter((r) => {
    const other = vendorKey(r.payee);
    const [short, long] = other.length < key.length ? [other, key] : [key, other];
    // Payees on older draws are sometimes cut off mid-word, so a long shared start counts too.
    return short.includes(" ") && (long.startsWith(`${short} `) || (short.length >= 18 && long.startsWith(short)));
  });
}

interface Entry { draw: number; total: number; lines: SplitLine[]; descriptions: string[] }

/** One entry per bill on a draw, with its lines added together by division. */
function entries(rows: HistoryRow[]): Entry[] {
  const map = new Map<string, Entry>();
  for (const r of rows) {
    const amount = Number(r.amount);
    if (!r.division_number || !(amount > 0)) continue;
    const key = `${r.draw}|${r.invoice_id ?? (r.description?.trim() || r.id)}`;
    const entry = map.get(key) ?? { draw: r.draw, total: 0, lines: [], descriptions: [] };
    const line = entry.lines.find((l) => l.number === r.division_number);
    if (line) line.amount = Math.round((line.amount + amount) * 100) / 100;
    else entry.lines.push({ number: r.division_number, name: r.division_name ?? "", amount });
    entry.total = Math.round((entry.total + amount) * 100) / 100;
    if (r.description) entry.descriptions.push(r.description);
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.draw - a.draw);
}

const divisions = (e: Entry) => e.lines.map((l) => l.number).sort((a, b) => Number(a) - Number(b)).join(", ");
const describe = (e: Entry) =>
  `Draw ${e.draw}: ${e.lines.length === 1 ? `${e.lines[0].number} — ${e.lines[0].name}` : `divisions ${divisions(e)}`}, ${formatCurrency(e.total)}`;

export function codingHint(rows: HistoryRow[], projectId: string | null | undefined, vendor: string | null | undefined, amount: number | string | null | undefined, invoiceNumber: string | null | undefined): CodingHint | null {
  if (!projectId || !vendor) return null;
  const past = entries(sameVendor(rows.filter((r) => r.project_id === projectId), vendor));
  if (!past.length) return null;
  const value = amount == null ? null : Number(amount);

  const number = (invoiceNumber ?? "").trim();
  const exactly = number.length >= 3
    ? new RegExp(`(^|[^a-z0-9])${number.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9-])`, "i")
    : null;
  const found = exactly ? past.find((e) => e.descriptions.some((d) => exactly.test(d))) : undefined;
  const repeat = found ? `${number} is already on Draw ${found.draw}` : null;

  const same = value == null ? undefined : past.find((e) => Math.abs(e.total - value) < 0.01);
  if (same) return { lines: same.lines.map((l) => ({ ...l })), strong: true, note: describe(same), repeat };

  const only = past[0].lines.length === 1 ? past[0].lines[0] : null;
  if (only && past.every((e) => e.lines.length === 1 && e.lines[0].number === only.number)) {
    return { lines: value && value > 0 ? [{ number: only.number, name: only.name, amount: value }] : [], strong: past.length > 1, note: describe(past[0]), repeat };
  }

  const used = [...new Set(past.flatMap((e) => e.lines.map((l) => l.number)))].sort((a, b) => Number(a) - Number(b));
  return { lines: [], strong: false, note: `Past coding varies (divisions ${used.join(", ")}). Latest, ${describe(past[0])}`, repeat };
}

/** Every line already on a draw, for one project or all of them. */
export function useCodingHistory(projectId?: string) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  useEffect(() => {
    (async () => {
      const all: HistoryRow[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        let q = supabase.from("budget_transactions")
          .select("id, project_id, payee, division_number, division_name, amount, description, invoice_id, draw_history!inner(draw_number)")
          .order("id").range(from, from + 999);
        if (projectId) q = q.eq("project_id", projectId);
        const { data } = await q;
        for (const t of (data ?? []) as any[]) all.push({ ...t, draw: t.draw_history?.draw_number });
        if ((data ?? []).length < 1000) break;
      }
      setRows(all);
    })().catch(() => {});
  }, [projectId]);
  return rows;
}
