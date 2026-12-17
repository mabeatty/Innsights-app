import { describe, expect, it } from "vitest";
import { allocateRelease, deferredBalances } from "./deferred";
import { computeG702 } from "./g702";

const txn = (over: any) => ({ payee: "Integrate Build", division_number: "71", division_name: "CM Fees", status: "Approved", amount: 0, retainage_amount: 0, deferred_amount: 0, ...over });

describe("deferred fees", () => {
  const earned = txn({ amount: 42300, deferred_amount: 42300 });

  it("counts the fee as completed cost and holds it out of the draw request", () => {
    const g = computeG702({ budgetRows: [], transactions: [txn({ amount: 831507.62 }), earned] as any, materialsStored: {}, netChangeOrders: 0, previousCertificates: 0 });
    expect(g.totalCompletedStored).toBe(873807.62);
    expect(g.deferred).toBe(42300);
    expect(g.currentPaymentDue).toBe(831507.62);
  });

  it("tracks what is owed and doesn't allow releasing it twice", () => {
    const pending = txn({ deferred_amount: -30000, status: "Pending", invoices: { status: "In Approval" } });
    expect(deferredBalances([earned, txn({ ...earned, payee: "Integrate Build, LLC" }), pending] as any)[0].owed).toBe(54600);
  });

  it("ignores unapproved deferrals and rejected releases", () => {
    expect(deferredBalances([txn({ deferred_amount: 100, status: "Pending" })] as any)).toEqual([]);
    const rejected = txn({ deferred_amount: -42300, status: "Pending", invoices: { status: "Rejected" } });
    expect(deferredBalances([earned, rejected] as any)[0].owed).toBe(42300);
  });

  it("releases against the divisions it was deferred from", () => {
    expect(allocateRelease({ payee: "x", owed: 150, divisions: [{ number: "01", name: "a", owed: 100 }, { number: "71", name: "b", owed: 50 }] }, 120))
      .toEqual([{ number: "01", name: "a", amount: 100 }, { number: "71", name: "b", amount: 20 }]);
  });
});
