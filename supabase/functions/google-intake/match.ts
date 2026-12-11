// Decides whether a document is already in Innsights. Pure, so it can be unit tested.
export interface Doc { vendor: string | null; number: string | null; amount: number | null }
export interface Known extends Doc { label: string; text?: string | null }
export type Verdict = { kind: "matched" | "possible_duplicate" | "new"; note: string | null };

const FILLER = new Set(["the", "inc", "llc", "ltd", "co", "corp", "company", "of", "and", "services", "service", "group"]);
const words = (s: string | null) => (s ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !FILLER.has(w));

export const numberKey = (s: string | null) =>
  (s ?? "").toLowerCase().replace(/^\s*(invoice|inv)\b[\s.#:-]*/, "").replace(/[^a-z0-9]/g, "").replace(/^0+/, "");

export function vendorSimilar(a: string | null, b: string | null): boolean {
  const x = words(a), y = words(b);
  if (!x.length || !y.length) return false;
  if (x.some((w) => w.length > 2 && y.includes(w))) return true;
  const p = x.join(""), q = y.join("");
  return p.length > 3 && q.length > 3 && (p.includes(q) || q.includes(p));
}

export function classify(doc: Doc, known: Known[]): Verdict {
  const num = numberKey(doc.number);
  const sameAmount = (k: Known) => doc.amount != null && k.amount != null && Math.abs(Number(k.amount) - doc.amount) < 0.01;
  const sameNumber = (k: Known) => num !== "" && numberKey(k.number) === num;

  const exact = known.find((k) =>
    sameAmount(k) && (sameNumber(k) || (num.length > 3 && (k.text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(num))));
  if (exact) return { kind: "matched", note: exact.label };

  // Same vendor and amount, and no invoice number that says they differ: the same bill, filed under a looser name or without its number.
  // A charge that already recurs (the same vendor and amount several times) proves nothing without a number, so it is left for a person.
  // "S4453062.003" is the same invoice as "S4453062": a number that only adds a suffix doesn't make them differ.
  const clash = (k: Known) => {
    const other = numberKey(k.number);
    return num !== "" && other !== "" && !other.startsWith(num) && !num.startsWith(other);
  };
  const alike = known.filter((k) => vendorSimilar(doc.vendor, k.vendor) && sameAmount(k) && !clash(k));
  if (alike.length === 1) return { kind: "matched", note: alike[0].label };

  const close = known.find((k) => vendorSimilar(doc.vendor, k.vendor) && (sameAmount(k) || sameNumber(k)));
  if (close) {
    return { kind: "possible_duplicate", note: `${sameAmount(close) ? "Same vendor and amount" : "Same vendor and invoice number, different amount"}: ${close.label}` };
  }
  return { kind: "new", note: null };
}
