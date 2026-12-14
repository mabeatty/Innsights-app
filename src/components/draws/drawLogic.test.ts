import { describe, expect, it } from "vitest";
import { checklistRow, isRetiredItem, moveToStage, nextMonthEnd, presetChecklist, rollChecklist, rollWaivers, carriedDraw, waiverProgress } from "./drawLogic";
import { waiverChecklistRows } from "./drawLogic";
import { olderOwed, type DrawWaiver, type WaiverStatus } from "./drawLogic";

describe("draw tracking", () => {
  it("dates the new stage and drops later ones when moving back", () => {
    const dates = { amy: "2026-11-16", approval: "2026-11-17", bank: "2026-11-20" };
    expect(moveToStage(dates, "approval", "2026-12-01")).toEqual({ amy: "2026-11-16", approval: "2026-11-17" });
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

  it("never drops or overwrites a waiver that is still owed from an earlier draw", () => {
    const base = { id: "1", draw_cycle_id: "c", amount: 5, prior_note: null, current_note: null, sort_order: 0, document_url: null, prior_document_url: null, auto_generated: false };
    const rolled = rollWaivers([
      // nothing billed this draw, but last draw's waiver never came in: stays on the list
      { ...base, vendor: "Glass", prior_status: "issue" as const, current_status: "na" as const, prior_note: "Auto: wrong amount" },
      // this draw's waiver is in, but the earlier one is still missing: stays open
      { ...base, vendor: "Inloes", prior_status: "missing" as const, current_status: "received" as const },
      // both owed: shown as owed, with a note that two draws are open
      { ...base, vendor: "Both", prior_status: "missing" as const, current_status: "missing" as const },
      // everything settled and nothing billed: leaves the list
      { ...base, vendor: "Done", prior_status: "received" as const, current_status: "na" as const },
    ], 11);
    expect(rolled.map((r) => [r.vendor, r.prior_status, r.current_status])).toEqual([
      ["Glass", "issue", "missing"], ["Inloes", "missing", "missing"], ["Both", "missing", "missing"],
    ]);
    expect(rolled[0].prior_note).toBe("Still outstanding from draw 10 · Auto: wrong amount");
    expect(rolled[1].prior_note).toBe("Still outstanding from draw 10");
    expect(rolled[2].prior_note).toBe("Draw 10 also still owed");
  });

  it("keeps the original draw number when an outstanding waiver is carried again", () => {
    const base = { id: "1", draw_cycle_id: "c", amount: 5, current_note: null, sort_order: 0, document_url: null, prior_document_url: null, auto_generated: false };
    const rolled = rollWaivers([
      { ...base, vendor: "Glass", prior_status: "issue" as const, current_status: "na" as const, prior_note: "Still outstanding from draw 9 · Auto: wrong amount" },
    ], 11);
    expect(rolled[0].prior_note).toBe("Still outstanding from draw 9 · Auto: wrong amount");
    expect(carriedDraw(rolled[0].prior_note)).toBe(9);
  });

  it("counts waivers received, leaving out the ones not owed", () => {
    expect(waiverProgress([
      { current_status: "received" }, { current_status: "missing" }, { current_status: "issue" }, { current_status: "na" },
    ])).toEqual({ received: 1, total: 3 });
    expect(waiverProgress([])).toEqual({ received: 0, total: 0 });
  });
});

describe("pre-submission checklist", () => {
  const w = (vendor: string, current_status: any, prior_status: any, current_note: string | null = null) =>
    ({ vendor, current_status, prior_status, current_note, prior_note: null });

  it("starts every draw with only the items that can't be worked out from waivers", () => {
    const labels = presetChecklist(13).map((i) => i.label);
    expect(labels).toEqual(["Lender forms and inspection report sent", "Sent to bank", "Funding confirmed"]);
    expect(presetChecklist(13).every((i) => !i.done)).toBe(true);
  });

  it("hides items older draws saved that are no longer on the list", () => {
    for (const label of ["Invoices combined into one PDF", "G702/G703 signed and notarized", "Draw check passed, no open blockers",
      "Invoices loaded and coded to divisions", "Conditional lien waivers, Draw 12", "Unconditional lien waivers, Draw 11"]) {
      expect(isRetiredItem(label)).toBe(true);
    }
    expect(isRetiredItem("Sent to bank")).toBe(false);
  });

  it("works out every item from the draw, and ignores saved items it doesn't track", () => {
    const ctx = { stage: "bank" as const, drawNumber: 12, waivers: [] };
    expect(checklistRow({ label: "Sent to bank", done: false }, ctx)).toMatchObject({ auto: true, done: true });
    expect(checklistRow({ label: "Funding confirmed", done: true }, ctx)).toMatchObject({ auto: true, done: false });
    expect(checklistRow({ label: "Lender forms and inspection report sent", done: false }, ctx)).toMatchObject({ done: true });
    expect(checklistRow({ label: "Lender forms and inspection report sent", done: false }, { ...ctx, stage: "amy", lenderSent: true })).toMatchObject({ done: true });
    expect(checklistRow({ label: "Lender forms and inspection report sent", done: true }, { ...ctx, stage: "amy" })).toMatchObject({ done: false });
    expect(checklistRow({ label: "Collect a document", done: false }, ctx)).toBeNull();
  });

  it("gives each draw's lien waivers their own item, done only when everything owed is in", () => {
    const rows = waiverChecklistRows({ stage: "amy", drawNumber: 10, waivers: [
      w("A Electric", "received", "received"),
      w("B Plumbing", "missing", "received"),
      w("C Framing", "issue", "missing", "Wrong through date"),
      w("D Unused", "na", "na"),
    ] });
    expect(rows).toEqual([
      { label: "Draw 9 lien waivers (unconditional)", done: false },
      { label: "Draw 10 lien waivers (conditional)", done: false },
    ]);
  });

  it("marks a draw's waivers done when all are in, and has no earlier draw on draw 1", () => {
    const rows = waiverChecklistRows({ stage: "amy", drawNumber: 1, waivers: [w("A", "received", "na")] });
    expect(rows).toEqual([{ label: "Draw 1 lien waivers (conditional)", done: true }]);
  });
});

describe("olderOwed", () => {
  const cyc = [{ id: "c9", draw_number: 9 }, { id: "c10", draw_number: 10 }, { id: "c11", draw_number: 11 }];
  const w = (cycle: string, vendor: string, prior: WaiverStatus, current: WaiverStatus, prior_note: string | null = null) =>
    ({ id: `${cycle}${vendor}`, draw_cycle_id: cycle, vendor, prior_status: prior, current_status: current, prior_note, current_note: null, amount: null, sort_order: 0, document_url: null, prior_document_url: null, auto_generated: false }) as DrawWaiver;
  it("lists draws before the previous one that are still owed, even when later lists lost the detail", () => {
    const rows = [
      w("c10", "Moment", "issue", "missing", "Draw 9 waiver not signed"),
      w("c11", "Moment", "missing", "missing", "Draw 9 also still owed · Draw 9 waiver not signed"),
      w("c10", "Glass", "issue", "na"),
      w("c11", "Glass", "issue", "na", "Still outstanding from draw 9 · not signed"),
      w("c10", "Fine", "received", "received"),
      w("c11", "Fine", "received", "missing"),
    ];
    const r = olderOwed(cyc, rows, 11);
    expect(r.draws).toEqual([9]);
    expect([...r.byVendor.keys()].sort()).toEqual(["glass", "moment"]);
    expect(r.byVendor.get("moment")!.get(9)!.status).toBe("issue");
  });
  it("forgets a draw once its waiver is in", () => {
    const rows = [w("c10", "Glass", "issue", "na"), w("c11", "Glass", "received", "na", "Still outstanding from draw 9")];
    expect(olderOwed(cyc, rows, 11).draws).toEqual([]);
  });
});
