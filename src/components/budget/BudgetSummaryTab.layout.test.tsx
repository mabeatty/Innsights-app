import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const FIXTURES: Record<string, any[]> = {
  draw_cycles: [{ id: "d1", project_id: "p", draw_number: 13, stage: "amy", stage_dates: { amy: "2026-12-14" }, amount: 1110338.86, checklist: [{ label: "x", done: false }] }],
  draw_waivers: [{ id: "w1", vendor: "Katom", current_status: "missing" }],
  draw_flags: [],
  invoices: [{ id: "i1", status: "In Approval", amount: 1000, budget_line_item: null }],
  change_orders: [{ status: "Proposed", co_number: 7, created_at: "2026-12-12T10:00:00Z" }],
  critical_path_tasks: [{ id: "t1", task_name: "MEP rough-in", start_date: "2026-11-01", end_date: "2027-02-01", is_critical: true, status: "In Progress" }],
  project_info: [{ target_opening_date: "2027-09-01", total_room_count: 93 }],
  contracts: [{ id: "c1", contract_type: "subcontract", scope_summary: "HVAC", created_at: "2026-12-13T10:00:00Z" }],
};

vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string): any => {
    const rows = FIXTURES[table] ?? [];
    const proxy: any = new Proxy(() => {}, {
      get: (_t, prop) => {
        if (prop === "then") return (res: any) => res({ data: rows, error: null });
        if (prop === "single" || prop === "maybeSingle") return () => Promise.resolve({ data: rows[0] ?? null, error: null });
        return () => proxy;
      },
    });
    return proxy;
  };
  return { supabase: { from: (t: string) => chain(t), functions: { invoke: vi.fn().mockResolvedValue({ data: { from: "alex@witnessinv.com" } }) } } };
});
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isPartner: true, user: { email: "a@b.c" } }) }));

import BudgetSummaryTab from "./BudgetSummaryTab";

describe("BudgetSummaryTab layout", () => {
  it("shows the four cards and the new panels, and no cost breakdown or risks", async () => {
    render(
      <MemoryRouter>
        <BudgetSummaryTab budgetRows={[]} transactions={[]} materialsStored={{}} projectId="p" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Project Cost")).toBeTruthy();
    expect(screen.getByText("Cost Per Key")).toBeTruthy();
    expect(screen.getByText("Cash & Payables")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Lien waiver: Katom")).toBeTruthy());
    expect(screen.getByText(/Draw 13/)).toBeTruthy();
    expect(screen.getByText("Items to address")).toBeTruthy();
    expect(screen.getByText("1 invoice to approve")).toBeTruthy();
    expect(screen.getByText("Schedule")).toBeTruthy();
    expect(screen.getByText("MEP rough-in")).toBeTruthy();
    expect(screen.getByText("Recent activity")).toBeTruthy();
    expect(screen.getByText("Contract added: HVAC")).toBeTruthy();
    expect(screen.queryByText("Cost Breakdown")).toBeNull();
    expect(screen.queryByText(/Project Risks/)).toBeNull();
  });
});
