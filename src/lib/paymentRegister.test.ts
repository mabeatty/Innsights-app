import { describe, expect, it } from "vitest";
import { matchRow, type InvoiceLite } from "../../supabase/functions/payment-register-intake/logic";

const inv = (id: string, vendor: string, net: number, extra: Partial<InvoiceLite> = {}): InvoiceLite =>
  ({ id, vendor_name: vendor, amount: net, net_amount: net, status: "Approved", paid_date: null, ...extra });

describe("payment register matching", () => {
  it("matches vendor and amount across name variants", () => {
    expect(matchRow({ vendor: "Rapid Draw Inc.", amount: 550 }, [inv("a", "Rapid Draw", 550)])).toEqual({ status: "matched", invoice_id: "a" });
  });
  it("matches on the net amount after retainage", () => {
    expect(matchRow({ vendor: "Acme", amount: 900 }, [inv("a", "Acme", 900, { amount: 1000 })]).status).toBe("matched");
  });
  it("is ambiguous when two unpaid invoices fit", () => {
    expect(matchRow({ vendor: "KV National Land Svcs LLC", amount: 175 }, [inv("a", "KV National Land Svcs", 175), inv("b", "KV National Land Svcs LLC", 175)]).status).toBe("ambiguous");
  });
  it("ignores paid, unapproved and different-amount invoices", () => {
    const list = [inv("a", "Acme", 100, { paid_date: "2026-01-01" }), inv("b", "Acme", 100, { status: "Pending" }), inv("c", "Acme", 101)];
    expect(matchRow({ vendor: "Acme", amount: 100 }, list).status).toBe("unmatched");
  });
  it("skips card payments", () => {
    expect(matchRow({ vendor: "American Express 1005 - Sachin Patel", amount: 17517.63 }, []).status).toBe("skipped");
  });
});
