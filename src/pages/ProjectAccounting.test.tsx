import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import ProjectAccounting from "./ProjectAccounting";

vi.mock("@/components/invoices/InvoicesTable", () => ({ default: () => <p>invoice list</p> }));
vi.mock("@/components/draws/DrawOverview", () => ({ default: () => <p>draw board</p> }));

const open = (url: string) => render(<MemoryRouter initialEntries={[url]}><ProjectAccounting /></MemoryRouter>);

describe("Project Accounting tabs", () => {
  it("lists Draw Overview first and opens on it", () => {
    open("/project-accounting");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Draw Overview", "Invoices"]);
    expect(screen.getByText("draw board")).toBeTruthy();
  });

  it("opens Invoices for an invoice link", () => {
    open("/project-accounting?tab=invoices&open=abc");
    expect(screen.getByText("invoice list")).toBeTruthy();
  });
});
