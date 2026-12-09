import { describe, expect, it } from "vitest";
import { duplicateCandidates, normCode, parseCodes, parseRows, uncounted } from "../../supabase/functions/review-draws/checks";

const header = ["Vendor", "Invoice", "Invoice Date", "Draw #", "AIA Item", "Cost Type", "Cost"];
const sheet = [
  ["Cost detail"],
  header,
  ["Amex", "20260731", "7/31/2026", "13", "01b", "Travel", 9.35],
  ["Venvidici Ltd", "App 13", "12/3/2026", "13", "01", "General Requirements", 5955.89],
  ["Witness Dev Team Card", "20260710", "7/10/2026", "13", "1b", "Travel", 43.12],
  ["Cardmember (TEAM)", "20260710", "7/10/2026", "8", "1b", "Travel", 43.12],
  ["Creo", "60036-INV5-GR", "10/29/2026", "11", "9", "FFE", 319625.04],
  ["Creo", "60036-INV5-GR-rev", "10/29/2026", "12", "9", "FFE", 101349.49],
  ["Rent", "A", "11/1/2026", "12", "5", "", 7500],
  ["Rent", "B", "12/1/2026", "13", "5", "", 7500],
];
const codes = parseCodes([["ITEM NO."], [1], ["1b"], [9], [5]]);

describe("draw workbook checks", () => {
  const rows = parseRows(sheet)!;
  it("reads the detail table", () => expect(rows).toHaveLength(8));
  it("compares item numbers the way the workbook does", () => {
    expect(normCode("01")).toBe(normCode("1"));
    expect(normCode("01b")).not.toBe(normCode("1b"));
  });
  it("finds costs the 703 cannot count", () => {
    const found = uncounted(rows, codes, 13);
    expect(found).toHaveLength(1);
    expect(found[0].item).toBe("01b");
    expect(found[0].total).toBe(9.35);
  });
  it("finds a repeat of an earlier charge by amount and invoice", () => {
    const found = duplicateCandidates(rows, 13);
    expect(found.some((c) => c.kind === "same_amount" && c.current.cost === 43.12 && c.earlier.draw === 8)).toBe(true);
  });
  it("does not call a monthly fee with different invoices a repeat", () => {
    expect(duplicateCandidates(rows, 13).some((c) => c.current.vendor === "Rent")).toBe(false);
  });
  it("finds a revised invoice billed again", () => {
    expect(duplicateCandidates(rows, 12).some((c) => c.kind === "revised_invoice")).toBe(true);
  });
  it("returns nothing for a sheet that is not the detail", () => expect(parseRows([["a", "b"], [1, 2]])).toBeNull());
});
