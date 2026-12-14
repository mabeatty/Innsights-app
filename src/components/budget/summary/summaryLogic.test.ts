import { describe, expect, it } from "vitest";
import { buildTimeline, dayLabel, drawMissing, itemsToAddress, mergeActivity } from "./summaryLogic";

const NOW = new Date("2026-12-14T12:00:00").getTime();

describe("drawMissing", () => {
  it("lists missing waivers first, then the softer items", () => {
    const out = drawMissing({
      now: NOW,
      waivers: [
        { id: "a", vendor: "Katom", current_status: "missing" },
        { id: "b", vendor: "Acme", current_status: "received" },
        { id: "c", vendor: "Old Co", current_status: "na" },
      ],
      flags: [
        { id: "f1", title: "Odd amount", severity: "warning", status: "open", created_at: "2026-12-05T10:00:00" },
        { id: "f2", title: "Resolved one", severity: "warning", status: "resolved", created_at: "2026-12-01T10:00:00" },
      ],
      checklist: [{ label: "x", done: false }, { label: "y", done: true }],
    });
    expect(out.map((m) => m.label)).toEqual([
      "Lien waiver: Katom", "1 open flag, oldest 9 days", "1 checklist item open",
    ]);
    expect(out[0].waiverId).toBe("a");
    expect(out[1].flagId).toBe("f1");
  });

  it("returns nothing when the draw is clear", () => {
    expect(drawMissing({ waivers: [], flags: [], checklist: [{ label: "x", done: true }] })).toEqual([]);
  });

  it("puts blocker flags ahead of warnings", () => {
    const out = drawMissing({
      now: NOW, waivers: [], checklist: [],
      flags: [
        { id: "w", title: "Minor", severity: "warning", status: "open", created_at: "2026-12-13T10:00:00" },
        { id: "b", title: "Funds short", severity: "blocker", status: "open", created_at: "2026-12-13T10:00:00" },
      ],
    });
    expect(out[0].label).toBe("Funds short");
  });
});

describe("drawMissing waiver list", () => {
  it("shows three waivers and summarizes the rest", () => {
    const waivers = Array.from({ length: 17 }, (_, i) => ({ id: `w${i}`, vendor: `V${i}`, current_status: "missing" }));
    const out = drawMissing({ waivers, flags: [], checklist: [] });
    expect(out).toHaveLength(4);
    expect(out[3].label).toBe("14 more lien waivers missing");
    expect(out[3].waiverId).toBeUndefined();
  });
});

describe("drawMissing prior waivers", () => {
  it("counts waivers still owed from earlier draws", () => {
    const out = drawMissing({
      waivers: [
        { id: "a", vendor: "Glass", current_status: "na", prior_status: "issue" },
        { id: "b", vendor: "Katom", current_status: "missing", prior_status: "missing" },
        { id: "c", vendor: "Fine", current_status: "received", prior_status: "received" },
      ],
      flags: [], checklist: [],
    });
    expect(out.map((m) => m.label)).toEqual(["Prior lien waiver, problem: Glass", "Lien waivers (prior and current): Katom"]);
  });
});

describe("itemsToAddress", () => {
  it("summarizes invoices waiting and proposed change orders", () => {
    const out = itemsToAddress({
      invoices: [
        { status: "In Approval", amount: 100_000, budget_line_item: "03" }, { status: "In Approval", amount: 112_000, budget_line_item: null },
        { status: "Pending — Needs Review", amount: 5 }, { status: "Approved", amount: 9 },
      ],
      changeOrders: [{ status: "Proposed", co_number: 7 }, { status: "Approved", co_number: 6 }],
    });
    expect(out.map((i) => i.label)).toEqual(["2 invoices to approve", "1 invoice has no division", "1 invoice needs review", "Change order 7 awaits the Project Lead"]);
    expect(out[0].detail).toBe("$212k");
  });
});

describe("buildTimeline", () => {
  const task = (id: string, s: string, e: string, status: string, crit = true) =>
    ({ id, task_name: id, start_date: s, end_date: e, status, is_critical: crit });

  it("skips finished and undated tasks and marks overdue ones", () => {
    const t = buildTimeline([
      task("done", "2026-01-01", "2026-02-01", "Complete"),
      task("late", "2026-10-01", "2026-11-15", "In Progress"),
      task("next", "2027-01-10", "2027-03-01", "Not Started"),
      { id: "nodate", task_name: "x", start_date: null, end_date: null, status: "Not Started", is_critical: true },
    ], "2027-09-01", NOW)!;
    expect(t.rows.map((r) => r.id)).toEqual(["late", "next"]);
    expect(t.rows[0].late).toBe(true);
    expect(t.rows[0].done).toBeGreaterThan(0.9);
    expect(t.openingPct).toBeCloseTo(100, 0);
    expect(t.todayPct!).toBeGreaterThan(0);
  });

  it("returns null when nothing is open", () => {
    expect(buildTimeline([task("a", "2026-01-01", "2026-02-01", "Complete")], null, NOW)).toBeNull();
  });
});

describe("activity", () => {
  it("merges newest first and caps the list", () => {
    const out = mergeActivity([
      [{ key: "1", at: "2026-12-10T10:00:00", text: "a" }],
      [{ key: "2", at: "2026-12-13T10:00:00", text: "b" }, { key: "3", at: "bad", text: "skip" }],
    ], 2);
    expect(out.map((e) => e.text)).toEqual(["b", "a"]);
  });

  it("labels days", () => {
    expect(dayLabel("2026-12-14T08:00:00", NOW)).toBe("Today");
    expect(dayLabel("2026-12-13T08:00:00", NOW)).toBe("Yesterday");
    expect(dayLabel("2026-12-01T08:00:00", NOW)).toBe("Dec 1");
  });
});
