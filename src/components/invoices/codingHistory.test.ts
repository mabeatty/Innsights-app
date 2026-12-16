import { describe, expect, it, vi } from "vitest";
import { codingHint, type HistoryRow } from "./codingHistory";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

let n = 0;
const row = (draw: number, payee: string, division: string, amount: number, description = `Invoice ${++n}00`, project = "p"): HistoryRow =>
  ({ id: String(++n), project_id: project, payee, division_number: division, division_name: `Div ${division}`, amount, description, invoice_id: null, draw });

describe("codingHint", () => {
  const rows = [
    row(11, "PalAmerican Security Inc.", "75", 1500, "Invoice 235114"),
    row(12, "PalAmerican Security", "75", 1566.43, "Invoice 240569"),
    row(12, "Witness Development", "71", 7500, "Invoice 1266"),
    row(12, "Witness Development", "61", 22500, "Invoice 1266"),
  ];

  it("fills a repeat charge coded one way, even at a new amount", () => {
    const hint = codingHint(rows, "p", "PalAmerican Security Inc.", 1600, "249136")!;
    expect(hint.lines).toEqual([{ number: "75", name: "Div 75", amount: 1600 }]);
    expect(hint.strong).toBe(true);
    expect(hint.repeat).toBeNull();
  });

  it("copies the split of a bill with the same amount", () => {
    const hint = codingHint(rows, "p", "Witness Development", 30000, "1270")!;
    expect(hint.lines.map((l) => [l.number, l.amount])).toEqual([["71", 7500], ["61", 22500]]);
    expect(hint.note).toContain("Draw 12");
  });

  it("leaves mixed history for the user", () => {
    const hint = codingHint(rows, "p", "Witness Development", 999, "1271")!;
    expect(hint.lines).toEqual([]);
    expect(hint.note).toContain("varies");
  });

  it("flags an invoice number already drawn, matching whole numbers only", () => {
    expect(codingHint(rows, "p", "Witness Development", 1, "1266")!.repeat).toBe("1266 is already on Draw 12");
    expect(codingHint(rows, "p", "Witness Development", 1, "126")!.repeat).toBeNull();
  });

  it("matches a longer form of the name but not another project or a lone first word", () => {
    const more = [...rows, row(3, "Active Plumbing Supply", "22", 50)];
    expect(codingHint(more, "p", "Active Plumbing Supply BR1", 75, null)!.lines[0].number).toBe("22");
    expect(codingHint(more, "p", "Active Plumbing Supply BR1", 75, null)!.strong).toBe(false);
    expect(codingHint(more, "other", "Active Plumbing Supply", 75, null)).toBeNull();
    expect(codingHint(more, "p", "Active", 75, null)).toBeNull();
  });
});
