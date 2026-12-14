vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) } }));
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ActivityCard, DrawCard, ItemsCard, ScheduleCard } from "./SummaryPanels";
import { buildTimeline } from "./summaryLogic";

const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("Summary panels", () => {
  it("draw card shows the stage and what is missing, and emails from a row", () => {
    const onEmail = vi.fn();
    wrap(
      <DrawCard
        projectId="p1" onEmail={onEmail}
        draw={{ id: "d", draw_number: 12, amount: 1110338.86, stage: "bank", stage_dates: { bank: "2026-12-03" } }}
        missing={[{ key: "w", label: "Lien waiver: Katom", severity: "blocker", waiverId: "w1" }, { key: "n", label: "1 invoice with no division", severity: "warning" }]}
      />,
    );
    expect(screen.getByText(/Draw 12/)).toBeTruthy();
    expect(screen.getByText(/Sent to bank/)).toBeTruthy();
    expect(screen.getByText("Lien waiver: Katom")).toBeTruthy();
    expect(screen.getAllByText("Email")).toHaveLength(1);
    fireEvent.click(screen.getByText("Email"));
    expect(onEmail).toHaveBeenCalledWith({ projectId: "p1", label: "Lien waiver: Katom", waiverId: "w1", flagId: undefined });
  });

  it("draw card says so when nothing is missing, and handles no draw", () => {
    wrap(<DrawCard projectId="p" onEmail={() => {}} missing={[]} draw={{ id: "d", draw_number: 3, amount: null, stage: "funded", stage_dates: {} }} />);
    expect(screen.getByText("Nothing missing for this draw.")).toBeTruthy();
    wrap(<DrawCard projectId="p" onEmail={() => {}} missing={[]} draw={null} />);
    expect(screen.getByText("No draw started yet.")).toBeTruthy();
  });

  it("items, schedule and activity render, including empty states", () => {
    wrap(<ItemsCard items={[{ key: "a", label: "3 invoices to approve", detail: "$212k", severity: "warning", tab: "accounting" }]} />);
    expect(screen.getByText("3 invoices to approve")).toBeTruthy();
    wrap(<ItemsCard items={[]} />);
    expect(screen.getByText("All caught up.")).toBeTruthy();

    const tl = buildTimeline(
      [{ id: "t", task_name: "MEP rough-in", start_date: "2026-11-01", end_date: "2027-02-01", is_critical: true, status: "In Progress" }],
      "2027-09-01",
    );
    wrap(<ScheduleCard timeline={tl} />);
    expect(screen.getByText("MEP rough-in")).toBeTruthy();
    wrap(<ScheduleCard timeline={null} />);
    expect(screen.getByText(/No schedule loaded/)).toBeTruthy();

    wrap(<ActivityCard events={[{ key: "1", at: "2026-12-13T10:00:00", text: "Contract added: HVAC" }]} />);
    expect(screen.getByText("Contract added: HVAC")).toBeTruthy();
  });
});

describe("ScheduleCard delay signals", () => {
  it("shows a delay with its email link and the task it affects", () => {
    render(
      <MemoryRouter>
        <ScheduleCard
          timeline={null}
          taskNames={{ t1: "Energize switchgear" }}
          signals={[{ id: "s1", summary: "Switchgear delivery slips four weeks.", item_name: "Switchgear", task_id: "t1", delay_days: 28, new_date: null, email_link: "https://mail.google.com/x", email_at: null, confidence: "high" }]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Switchgear, about 4 weeks late/)).toBeTruthy();
    expect(screen.getByText(/Affects: Energize switchgear/)).toBeTruthy();
    expect(screen.getByText("View email").getAttribute("href")).toBe("https://mail.google.com/x");
  });
});
