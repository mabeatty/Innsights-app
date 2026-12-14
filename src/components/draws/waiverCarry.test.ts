import { describe, expect, it } from "vitest";
import { findCarried } from "../../../supabase/functions/waiver-intake/carry";
import { carriedDraw, rollWaivers } from "./drawLogic";

describe("carried waivers", () => {
  const same = (name: string) => (v: string) => v.toLowerCase() === name;
  const row = (vendor: string, prior_status: string, prior_note: string | null) => ({ id: vendor, vendor, prior_status, prior_note });

  it("finds the carried row for the draw a late waiver covers", () => {
    const rows = [row("Glass", "issue", "Still outstanding from draw 9"), row("Other", "missing", null)];
    expect(findCarried(rows, 9, same("glass"))?.id).toBe("Glass");
    expect(findCarried(rows, 8, same("glass"))).toBeNull();
    expect(findCarried(rows, 9, same("other"))).toBeNull();
    expect(findCarried([row("Glass", "received", "Still outstanding from draw 9")], 9, same("glass"))).toBeNull();
  });

  it("agrees with the note the roll-forward writes", () => {
    const base = { id: "1", draw_cycle_id: "c", amount: 5, current_note: null, sort_order: 0, document_url: null, prior_document_url: null, auto_generated: false };
    const [r] = rollWaivers([{ ...base, vendor: "Glass", prior_status: "issue", current_status: "na", prior_note: null }], 10);
    expect(carriedDraw(r.prior_note)).toBe(9);
    expect(findCarried([{ vendor: "Glass", prior_status: r.prior_status, prior_note: r.prior_note }], 9, same("glass"))).not.toBeNull();
  });
});
