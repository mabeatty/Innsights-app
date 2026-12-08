import { describe, it, expect } from "vitest";
import { changeOrderBudgetUpdates, computeG702, makeDivisionMatcher, previousCertificates, unbudgetedTransactions, withCurrentPaymentDue } from "./g702";

const row = (division_number: string, scheduled_value: number, id = division_number) =>
  ({ id, division_number, division_name: division_number, cost_type: "hard", scheduled_value, notes: null });
const tx = (over: Record<string, any>) =>
  ({ status: "Approved", division_number: "01", amount: 0, retainage_amount: 0, draw_id: null, ...over }) as any;

// Intech as stored on 2026-12-08: imported snapshot keys, and a ledger that is $9,804.88 short of the certificate.
const intechDraws = [
  { draw_number: 8, snapshot_json: { g702: { "Total Earned Less Retainage": 9359753.06 } } },
  { draw_number: 9, snapshot_json: { g702: { "Total Earned Less Retainage": 10754178.3 } } },
];
const intechTxns = [
  tx({ draw_id: "d", status: "Paid", amount: 11061667.77, retainage_amount: 317294.35 }),
  tx({ amount: 1597461.5 }),
];

describe("previousCertificates", () => {
  it("reads line 6 from imported draws (the bug: it read as $0)", () => {
    expect(previousCertificates(intechDraws, intechTxns)).toEqual({ amount: 10754178.3, source: "certificate", difference: 9804.88 });
  });
  it("reads line 6 from draws closed in the app", () => {
    const draws = [{ draw_number: 1, snapshot_json: { g702: { "6. Total Earned Less Retainage": 900 } } }];
    expect(previousCertificates(draws, []).amount).toBe(900);
  });
  it("falls back to drawn transactions, net of retainage, when no certificate is on file", () => {
    const t = [tx({ draw_id: "d", amount: 1000, retainage_amount: 100 })];
    expect(previousCertificates([], t)).toEqual({ amount: 900, source: "ledger", difference: 0 });
  });
});

describe("computeG702", () => {
  it("takes out retainage and previous certificates (Intech)", () => {
    const g = computeG702({
      budgetRows: [row("01", 20585896.47)], transactions: intechTxns, materialsStored: {},
      netChangeOrders: 0, previousCertificates: 10754178.3,
    });
    expect(g.totalCompletedStored).toBe(12659129.27);
    expect(g.retainage).toBe(317294.35);
    expect(g.totalEarnedLessRetainage).toBe(12341834.92);
    expect(g.currentPaymentDue).toBe(1587656.62);
    expect(g.balanceToFinish).toBe(8244061.55);
  });
  it("shows approved change orders on line 2 without counting them twice", () => {
    // Budget line was 1,000 before an approved 250 change order was added into it.
    const g = computeG702({ budgetRows: [row("01", 1250)], transactions: [], materialsStored: {}, netChangeOrders: 250, previousCertificates: 0 });
    expect([g.originalContractSum, g.netChangeOrders, g.contractSumToDate]).toEqual([1000, 250, 1250]);
  });
  it("ignores pending transactions", () => {
    const g = computeG702({ budgetRows: [], transactions: [tx({ status: "Pending", amount: 50 })], materialsStored: {}, netChangeOrders: 0, previousCertificates: 0 });
    expect(g.currentPaymentDue).toBe(0);
  });
});

describe("division matching", () => {
  it("treats 01 and 1 as the same line, but not suffixed codes", () => {
    const match = makeDivisionMatcher([row("1", 0), row("1b", 0), row("66.01", 0)]);
    expect(match("01")).toBe("1");
    expect(match("1b")).toBe("1b");
    expect(match("66.01")).toBe("66.01");
    expect(match("64b")).toBeNull();
  });
  it("reports transactions coded to a division the budget doesn't have", () => {
    const u = unbudgetedTransactions([row("1", 0)], [tx({ amount: 5 }), tx({ division_number: "64b", amount: 7 })]);
    expect(u).toEqual({ count: 1, amount: 7, divisions: ["64b"] });
  });
});

describe("changeOrderBudgetUpdates", () => {
  it("editing an approved change order from 100 to 150 adds only the 50 (the bug: it added 150)", () => {
    // Budget already holds the approved 100.
    const updates = changeOrderBudgetUpdates([row("01", 1100)], [{ division: "01", amount: -100 }, { division: "01", amount: 150 }]);
    expect(updates).toEqual([{ id: "01", scheduled_value: 1150 }]);
  });
  it("moves the amount when the division changes", () => {
    const updates = changeOrderBudgetUpdates([row("01", 1100), row("02", 500)], [{ division: "01", amount: -100 }, { division: "02", amount: 100 }]);
    expect(updates).toEqual([{ id: "01", scheduled_value: 1000 }, { id: "02", scheduled_value: 600 }]);
  });
  it("refuses a division that isn't budgeted instead of approving it silently", () => {
    expect(() => changeOrderBudgetUpdates([row("01", 1)], [{ division: "99", amount: 5 }])).toThrow(/isn't in this project's budget/);
  });
});

describe("withCurrentPaymentDue", () => {
  it("updates the key the snapshot already has", () => {
    expect(withCurrentPaymentDue({ "Current Payment Due": 1 }, 2)).toEqual({ "Current Payment Due": 2 });
    expect(withCurrentPaymentDue({}, 2)).toEqual({ "8. Current Payment Due": 2 });
  });
});
