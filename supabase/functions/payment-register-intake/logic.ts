// Pure rules for the payment register scan: no imports, so the same code runs in the function and in the tests.

const TAIL = new Set(["llc", "inc", "co", "corp", "company", "ltd", "lp", "the", "pllc", "llp", "pc"]);
export function nameKey(s: unknown): string {
  const words = String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  while (words.length > 1 && TAIL.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}
export const sameName = (a: string, b: string) =>
  !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 6 && (a.startsWith(b) || b.startsWith(a))));

export interface RegisterRow { vendor: string; amount: number; type?: string | null }
export interface InvoiceLite { id: string; vendor_name: string | null; amount: number | null; net_amount: number | null; status: string | null; paid_date: string | null }

/** Card payments and the like are paid on a statement, not against an invoice. */
export const isCardPayment = (vendor: string) => /american express|amex|\bvisa\b|mastercard|discover|credit card/i.test(vendor);

const OPEN = new Set(["Approved", "Routed for Payment", "Partially Approved"]);
const near = (a: number, b: number) => Math.abs(a - b) <= 0.01;

export type Match =
  | { status: "matched"; invoice_id: string }
  | { status: "ambiguous"; candidates: string[] }
  | { status: "unmatched" }
  | { status: "skipped" };

/** A check lines up with an approved, unpaid invoice from the same vendor for the same amount (net of retainage, or the full amount). */
export function matchRow(row: RegisterRow, invoices: InvoiceLite[]): Match {
  if (isCardPayment(row.vendor)) return { status: "skipped" };
  const key = nameKey(row.vendor);
  const hits = invoices.filter((i) =>
    !i.paid_date && OPEN.has(String(i.status)) && sameName(nameKey(i.vendor_name), key) &&
    ((i.net_amount != null && near(Number(i.net_amount), row.amount)) || (i.amount != null && near(Number(i.amount), row.amount))));
  if (hits.length === 1) return { status: "matched", invoice_id: hits[0].id };
  if (hits.length > 1) return { status: "ambiguous", candidates: hits.map((h) => h.id) };
  return { status: "unmatched" };
}
