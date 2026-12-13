import { describe, expect, it } from "vitest";
import { addressesIn, mentionsDraw, resolveStage, senderMatches } from "../../../supabase/functions/draw-status/logic";

describe("draw status rules", () => {
  it("finds the draw number in an email without matching a longer number", () => {
    expect(mentionsDraw("Ashland Draw 10 package attached", 10)).toBe(true);
    expect(mentionsDraw("Draw #10", 10)).toBe(true);
    expect(mentionsDraw("DRAW NO. 10 funded", 10)).toBe(true);
    expect(mentionsDraw("Draw 100", 10)).toBe(false);
    expect(mentionsDraw("Draw 9", 10)).toBe(false);
    expect(mentionsDraw("withdraw 10", 10)).toBe(false);
  });

  it("reads addresses and sender matches", () => {
    expect(addressesIn('"Easterday, Jessica" <JREasterday@civista.bank>, a@b.co')).toEqual(["jreasterday@civista.bank", "a@b.co"]);
    expect(senderMatches("Amy Smith <amy@x.com>", "amy")).toBe(true);
    expect(senderMatches("Jamie <j@x.com>", "amy")).toBe(false);
  });

  it("moves forward to the latest shown stage and fills earlier dates from it", () => {
    const r = resolveStage({ stage: "prepped", dates: { prepped: "2026-11-17" } }, { bank: "2026-12-12", amy: "2026-12-10" });
    expect(r.stage).toBe("bank");
    expect(r.dates).toEqual({ prepped: "2026-11-17", invoices: "2026-12-10", check: "2026-12-10", amy: "2026-12-10", approval: "2026-12-12", bank: "2026-12-12" });
    expect(r.changed).toBe(true);
  });

  it("never moves a draw backward and reports no change when nothing is new", () => {
    const cur = { stage: "bank" as const, dates: { prepped: "a", invoices: "a", check: "a", amy: "a", approval: "a", bank: "a" } };
    const r = resolveStage(cur, { invoices: "2026-12-12" });
    expect(r.stage).toBe("bank");
    expect(r.changed).toBe(false);
  });
});
