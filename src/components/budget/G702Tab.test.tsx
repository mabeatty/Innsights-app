import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import G702Tab, { type G702FormData } from "./G702Tab";

const form = { projectName: "Test Hotel", previousCertificates: "800", applicationNo: "3" } as G702FormData;
const budgetRows = [{ id: "b", division_number: "01", division_name: "GR", cost_type: "hard", scheduled_value: 5000, notes: null }];
const transactions = [{ status: "Approved", division_number: "01", amount: 2000, retainage_amount: 200, draw_id: null }] as any[];
const line = (label: RegExp) => screen.getByText(label).parentElement!.parentElement!;

describe("G702 tab", () => {
  it("shows retainage, previous certificates and payment due on lines 5–9", () => {
    render(<G702Tab budgetRows={budgetRows} transactions={transactions} materialsStored={{}} formData={form} onFormChange={() => {}} netChangeOrders={0} ledgerDifference={0} />);
    expect(line(/^Retainage$/)).toHaveTextContent("$200.00");
    expect(line(/^Current Payment Due/)).toHaveTextContent("$1,000.00");
    expect(line(/^Balance to Finish/)).toHaveTextContent("$3,200.00");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns when the last certificate and the transactions disagree", () => {
    render(<G702Tab budgetRows={budgetRows} transactions={transactions} materialsStored={{}} formData={form} onFormChange={() => {}} netChangeOrders={0} ledgerDifference={800} />);
    expect(screen.getByRole("alert")).toHaveTextContent("$800.00 more");
  });
});
