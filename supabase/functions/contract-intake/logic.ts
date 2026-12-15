// Pure rules for the contract intake scan: no imports, so the same code runs in the function and in the tests.

export type Kind = "contract" | "purchase_order" | "change_order" | "quote" | "other";
export type Role = "gc" | "direct_consultant" | "supplier_po" | "subcontractor";
export type ContractType = "Prime" | "Subcontract" | "Owner-Direct" | "Supply";

const TAIL = new Set(["llc", "inc", "co", "corp", "company", "ltd", "lp", "the", "pllc", "llp", "pc"]);
/** A company name boiled down so "HOTELSIGNS, INC." and "Hotelsigns" compare equal. */
export function nameKey(s: unknown): string {
  const words = String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  while (words.length > 1 && TAIL.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}
export const sameName = (a: string, b: string) =>
  !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 6 && (a.startsWith(b) || b.startsWith(a))));

const near = (a: number | null | undefined, b: number | null | undefined, tol = 1) =>
  a != null && b != null && Math.abs(a - b) <= tol;

// ---- which files are worth reading ----------------------------------------------------------------

const WANT = /contract(?!or)|agreement|subcontract|purchase[\s_-]*order|work[\s_-]*order|change[\s_-]*order|proposal|quote|quotation|estimate|executed|a101|a133|a201|b101|g701|\bpo\b|\bco\b|\bpco\b|\bcor\b|\bccd\b|directive|\bsow\b|bid/i;
const SKIP = /billing|(?<![a-z])draw(?![a-z])|invoice|waiver|lien|release|w-?9|\bcoi\b|certificate|insur|pay[\s_-]*app|application[\s_-]*for[\s_-]*payment|g702|g703|statement|receipt|schedule of values|drawing|plan set|spec(ification)?s?\b|submittal|minutes|agenda|guide|template|brochure|newsletter|resume/i;

/** A PDF's file name says it may be a contract, PO, change order or proposal, and doesn't say it is something else. */
export const worthReading = (fileName: string) => /\.pdf$/i.test(fileName) && WANT.test(fileName) && !SKIP.test(fileName);

export const MAIL_QUERY =
  'has:attachment filename:pdf newer_than:730d (contract OR agreement OR subcontract OR "purchase order" OR "change order" OR "change directive" OR proposal OR quote OR executed OR "work order" OR CO OR PCO OR COR)';

// ---- what a document becomes -----------------------------------------------------------------------

export function contractTypeFor(role: Role | null | undefined, kind: Kind): ContractType {
  if (kind === "purchase_order" || role === "supplier_po") return "Supply";
  if (role === "gc") return "Prime";
  if (role === "subcontractor") return "Subcontract";
  return "Owner-Direct";
}

/** "AH2-002" and "AH2-003" give "AH2-004"; with nothing to copy, the prefix is made from the project name. */
export function nextContractNumber(existing: string[], projectName: string): string {
  let prefix = "";
  let top = 0;
  for (const n of existing) {
    const m = /^(.*?)(\d+)$/.exec(n.trim());
    if (!m) continue;
    if (!prefix) prefix = m[1];
    if (m[1] === prefix) top = Math.max(top, Number(m[2]));
  }
  if (!prefix) {
    const letters = projectName.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase().slice(0, 4);
    prefix = `${letters || "C"}-`;
  }
  return `${prefix}${String(top + 1).padStart(3, "0")}`;
}

export interface ExistingContract {
  id: string; vendor_key: string; amount: number | null; contract_number: string; contract_type: string;
  has_document: boolean; file_name: string | null;
}

/** A contract already on the project for this vendor at this amount (or from this same file). */
export function findContract(list: ExistingContract[], x: { vendor: string; amount: number | null; fileName: string; type: string }) {
  const key = nameKey(x.vendor);
  const mine = list.filter((c) => sameName(c.vendor_key, key));
  const exact = mine.find((c) => near(c.amount, x.amount) || (c.file_name && c.file_name === x.fileName));
  return { exact: exact ?? null, sameVendor: mine.filter((c) => c !== exact) };
}

/** The contract a change order belongs to: the one it names, else the vendor's only contract on the project. */
export function parentContract(list: ExistingContract[], x: { vendor: string | null; reference: string | null }) {
  const ref = (x.reference ?? "").trim().toLowerCase();
  if (ref) {
    const byNumber = list.find((c) => c.contract_number && ref.includes(c.contract_number.toLowerCase()));
    if (byNumber) return byNumber;
  }
  if (!x.vendor) return null;
  const key = nameKey(x.vendor);
  const mine = list.filter((c) => sameName(c.vendor_key, key));
  return mine.length === 1 ? mine[0] : null;
}

export const nextCoNumber = (existing: number[]) => (existing.length ? Math.max(...existing) : 0) + 1;

// ---- proposals and quotes go on the bid tabulation ---------------------------------------------------

export interface QuoteRow {
  id: string; vendor_name: string;
  round_1_amount: number | null; round_2_amount: number | null; round_3_amount: number | null; round_4_amount: number | null;
}

/** Where a quote goes among a vendor's rounds on one bid item: a new row, a free round, or nowhere (already there / no room). */
export function placeQuote(rows: QuoteRow[], vendor: string, amount: number): { action: "new" } | { action: "round"; row: QuoteRow; round: 1 | 2 | 3 | 4 } | { action: "dup" | "full"; row: QuoteRow } {
  const key = nameKey(vendor);
  const row = rows.find((r) => sameName(nameKey(r.vendor_name), key));
  if (!row) return { action: "new" };
  const amounts = [row.round_1_amount, row.round_2_amount, row.round_3_amount, row.round_4_amount];
  if (amounts.some((a) => near(a, amount))) return { action: "dup", row };
  const free = amounts.findIndex((a) => a == null);
  if (free === -1) return { action: "full", row };
  return { action: "round", row, round: (free + 1) as 1 | 2 | 3 | 4 };
}

export const SEGMENTS = ["Construction (GC)", "FF&E", "IT / Low Voltage", "Other", "Signage", "Subcontractors"];
export const segmentOrOther = (s: string | null | undefined, known: string[]) =>
  known.find((k) => k.toLowerCase() === String(s ?? "").toLowerCase()) ?? "Other";

/** The person-facing text on something the scan added. */
export const addedNote = (via: "email" | "drive", detail?: string | null) =>
  `Added from ${via === "email" ? "email" : "Drive"}${detail ? ` — ${detail}` : ""}`;

/** "Marriott Change order 71- Carrier CO 3-Carrier Tax.pdf": a vendor's own change order inside an owner change order packet.
 *  The owner-level document already carries the cost, so the backup isn't added as a second row. */
export const isBackupCo = (fileName: string) => /(?:change[\s_-]*order|\bCO)\s*\d+\s*-\s*.*?\bCO\s*#?\d+/i.test(fileName);
