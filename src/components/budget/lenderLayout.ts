// Presentation rules taken from the G703 our lenders receive.

/** Lenders see "1", not "01". */
export const lenderCode = (code: string) => code.replace(/^0+(?=\d)/, "");

interface LineLike {
  name: string;
  costType: string;
  scheduled: number;
  changeOrder?: number;
  previous: number;
  thisPeriod: number;
  materials: number;
}

const isHardContingency = (l: LineLike) => l.costType === "hard" && /contingency/i.test(l.name);

/** Drop unused budget lines and close the hard costs with the contingency. */
export function lenderLines<T extends LineLike>(lines: T[]): T[] {
  const used = lines.filter((l) => l.scheduled || l.changeOrder || l.previous || l.thisPeriod || l.materials);
  return [...used.filter((l) => !isHardContingency(l)), ...used.filter(isHardContingency)];
}

/** The vendor's own invoice number, wherever we have it. */
export function vendorInvoiceNumber(
  txn: { invoice_id?: string | null; description?: string | null; transaction_number: number },
  invoiceNumbers: Map<string, string>,
): string {
  const linked = txn.invoice_id ? invoiceNumbers.get(txn.invoice_id) : undefined;
  const typed = txn.description?.match(/^Invoice\s+(\S+)/i)?.[1];
  return linked || typed || String(txn.transaction_number);
}
