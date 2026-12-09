// Checks on a draw workbook's "Costs to Date" detail. Plain code, no network, so they can be tested.

export interface Row {
  row: number; vendor: string; invoice: string; date: string; draw: number; item: string; type: string; cost: number;
}

const text = (v: unknown) => (v == null ? "" : String(v).trim());

/** Excel stores dates as day counts; show them as yyyy-mm-dd. Text dates are kept as typed. */
function dateText(v: unknown): string {
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = text(v);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : s;
}

/** Finds the detail table (header row with Vendor, Draw #, AIA Item and Cost) and reads its rows. */
export function parseRows(sheet: unknown[][]): Row[] | null {
  for (let h = 0; h < Math.min(sheet.length, 15); h++) {
    const head = (sheet[h] ?? []).map((c) => text(c).toLowerCase());
    const at = (pred: (s: string) => boolean) => head.findIndex(pred);
    const col = {
      vendor: at((s) => s === "vendor"), invoice: at((s) => s === "invoice"), date: at((s) => s.startsWith("invoice date")),
      draw: at((s) => s.startsWith("draw")), item: at((s) => s.startsWith("aia item")), type: at((s) => s === "cost type"), cost: at((s) => s === "cost"),
    };
    if (col.vendor < 0 || col.draw < 0 || col.item < 0 || col.cost < 0) continue;
    const rows: Row[] = [];
    for (let r = h + 1; r < sheet.length; r++) {
      const line = sheet[r] ?? [];
      const draw = parseInt(text(line[col.draw]), 10);
      const cost = typeof line[col.cost] === "number" ? (line[col.cost] as number) : Number(text(line[col.cost]).replace(/[$,]/g, ""));
      if (!Number.isFinite(draw) || !Number.isFinite(cost) || cost === 0) continue;
      rows.push({
        row: r + 1, vendor: text(line[col.vendor]), invoice: col.invoice < 0 ? "" : text(line[col.invoice]),
        date: col.date < 0 ? "" : dateText(line[col.date]), draw, item: text(line[col.item]),
        type: col.type < 0 ? "" : text(line[col.type]), cost,
      });
    }
    return rows;
  }
  return null;
}

/** Item numbers on the 703 (column A). */
export function parseCodes(sheet: unknown[][]): string[] {
  return sheet.map((r) => text(r?.[0])).filter((s) => s && s.length <= 8);
}

/** Matches the way the workbook's SUMIFS compares item numbers: "01" and "1" are equal, "01b" and "1b" are not. */
export const normCode = (v: string) => (/^\d+(\.\d+)?$/.test(v.trim()) ? String(Number(v)) : v.trim().toLowerCase());

export interface Uncounted { item: string; rows: Row[]; total: number }

/** Costs in the current draw whose item number is not on the 703, so the 703 never counts them. */
export function uncounted(rows: Row[], codes: string[], current: number): Uncounted[] {
  const known = new Set(codes.map(normCode));
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    if (r.draw !== current || !r.item || known.has(normCode(r.item))) continue;
    by.set(normCode(r.item), [...(by.get(normCode(r.item)) ?? []), r]);
  }
  return [...by.values()].map((list) => ({
    item: list[0].item, rows: list, total: Math.round(list.reduce((a, r) => a + r.cost, 0) * 100) / 100,
  }));
}

export interface Candidate { key: string; kind: "same_amount" | "revised_invoice"; current: Row; earlier: Row }

const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const stem = (inv: string) => letters(inv.replace(/[-\s_]*rev(ised)?\d*$/i, ""));
const cents = (n: number) => Math.round(n * 100);

/** Current-draw costs that look like something already billed on an earlier draw. */
export function duplicateCandidates(rows: Row[], current: number): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (kind: Candidate["kind"], c: Row, e: Row) => {
    const key = `dup:${kind}:${letters(c.vendor)}|${letters(c.invoice)}|${cents(c.cost)}|${c.draw}<${e.draw}|${letters(e.vendor)}|${letters(e.invoice)}|${cents(e.cost)}`;
    if (!seen.has(key)) { seen.add(key); out.push({ key, kind, current: c, earlier: e }); }
  };
  const earlier = rows.filter((r) => r.draw < current);
  for (const c of rows.filter((r) => r.draw === current && Math.abs(r.cost) >= 1)) {
    for (const e of earlier) {
      const sameInvoice = !!c.invoice && letters(c.invoice) === letters(e.invoice);
      const sameDate = !!c.date && c.date === e.date;
      if (cents(c.cost) === cents(e.cost) && (sameInvoice || sameDate)) add("same_amount", c, e);
      else if (letters(c.vendor) === letters(e.vendor) && c.invoice && e.invoice && stem(c.invoice) === stem(e.invoice)
        && cents(c.cost) !== cents(e.cost) && (/rev/i.test(c.invoice) || /rev/i.test(e.invoice))) add("revised_invoice", c, e);
    }
  }
  return out.slice(0, 40);
}
