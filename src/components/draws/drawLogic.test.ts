import { describe, expect, it } from "vitest";
import { moveToStage, nextMonthEnd, rollChecklist, rollWaivers, waiverProgress } from "./drawLogic";

describe("draw tracking", () => {
  it("dates the new stage and drops later ones when moving back", () => {
    const dates = { prepped: "2026-11-16", invoices: "2026-11-17", bank: "2026-11-20" };
    expect(moveToStage(dates, "invoices", "2026-12-01")).toEqual({ prepped: "2026-11-16", invoices: "2026-11-17" });
    expect(moveToStage(dates, "funded", "2026-12-01")).toEqual({ ...dates, funded: "2026-12-01" });
  });

  it("finds the following month end", () => {
    expect(nextMonthEnd("2026-11-30")).toBe("2026-12-31");
    expect(nextMonthEnd("2026-12-31")).toBe("2027-01-31");
    expect(nextMonthEnd("2027-01-31")).toBe("2027-02-28");
  });

  it("rolls the checklist to the next draw", () => {
    const rolled = rollChecklist(
      [{ label: "Conditional lien waivers, Draw 12", done: true }, { label: "Unconditional lien waivers, Draw 11", done: true, note: "x" }],
      12,
    );
    expect(rolled).toEqual([
      { label: "Conditional lien waivers, Draw 13", done: false },
      { label: "Unconditional lien waivers, Draw 12", done: false },
    ]);
  });

  it("carries billed vendors into the next draw's waivers", () => {
    const base = { id: "1", draw_cycle_id: "c", amount: 5, prior_note: null, current_note: "n", prior_status: "received" as const, sort_order: 0, document_url: null, prior_document_url: null, auto_generated: false };
    const rolled = rollWaivers([
      { ...base, vendor: "A", current_status: "missing" },
      { ...base, vendor: "B", current_status: "na" },
    ]);
    expect(rolled).toEqual([{ vendor: "A", amount: null, prior_status: "missing", current_status: "missing", prior_note: "n", current_note: null, sort_order: 0 }]);
  });

  it("counts waivers received, leaving out the ones not owed", () => {
    expect(waiverProgress([
      { current_status: "received" }, { current_status: "missing" }, { current_status: "issue" }, { current_status: "na" },
    ])).toEqual({ received: 1, total: 3 });
    expect(waiverProgress([])).toEqual({ received: 0, total: 0 });
  });
});

describe("preset checklist", () => {
  it("starts every draw from the same list, with the draw numbers filled in", async () => {
    const { presetChecklist } = await import("./drawLogic");
    const labels = presetChecklist(13).map((i) => i.label);
    expect(labels).toContain("Conditional lien waivers, Draw 13");
    expect(labels).toContain("Unconditional lien waivers, Draw 12");
    expect(presetChecklist(1).some((i) => /^Unconditional/.test(i.label))).toBe(false);
    expect(presetChecklist(13).every((i) => !i.done)).toBe(true);
  });

  it("works out automatic items from the draw instead of a saved checkmark", async () => {
    const { checklistRow } = await import("./drawLogic");
    const ctx = { stage: "bank" as const, openBlockers: 0, waivers: [
      { current_status: "received" as const, prior_status: "received" as const },
      { current_status: "missing" as const, prior_status: "received" as const },
      { current_status: "na" as const, prior_status: "na" as const },
    ] };
    expect(checklistRow({ label: "Sent to bank", done: false }, ctx)).toMatchObject({ auto: true, done: true });
    expect(checklistRow({ label: "Funding confirmed", done: true }, ctx)).toMatchObject({ auto: true, done: false });
    expect(checklistRow({ label: "Conditional lien waivers, Draw 12", done: false }, ctx)).toMatchObject({ done: false, note: "1 of 2 received" });
    expect(checklistRow({ label: "Unconditional lien waivers, Draw 11", done: false }, ctx)).toMatchObject({ done: true });
    expect(checklistRow({ label: "Invoices combined into one PDF", done: true }, ctx)).toMatchObject({ auto: false, done: true });
  });
});
