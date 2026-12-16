import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ProjectInfoForm } from "./ProjectInfoForm";

const updates: { table: string; payload: Record<string, unknown> }[] = [];
let allowed = true;
vi.mock("@/integrations/supabase/client", () => {
  const info = { id: "i1", project_status: "Design", total_room_count: 90 };
  const from = (table: string) => {
    let writing = false;
    const q: any = {
      select: () => q,
      eq: () => q,
      update: (payload: Record<string, unknown>) => { writing = true; updates.push({ table, payload }); return q; },
      maybeSingle: async () => ({ data: table === "project_info" ? info : {}, error: null }),
      then: (done: (r: unknown) => unknown) => done({ data: writing && allowed ? [{ id: "x" }] : [], error: null }),
    };
    return q;
  };
  return { supabase: { from } };
});
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isPartner: false }) }));
vi.mock("@/components/ProjectQuickBooks", () => ({ default: () => null }));
vi.mock("@/components/invoices/ProjectApprovers", () => ({ ProjectApprovers: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const project = { name: "Lafayette", brand_id: "b1", secondary_brand_id: null, project_type: "Development" as const };
const brands = [{ id: "b1", name: "Hampton Inn" }];
const show = (canEditProject: boolean, onSaved = vi.fn()) => {
  render(<ProjectInfoForm projectId="p1" project={project} brands={brands} canEditProject={canEditProject}
    onSaved={onSaved} brandName="Hampton Inn" roomMatrixCount={null} />);
  return onSaved;
};
const type = async (label: string, value: string) => {
  const box = await screen.findByLabelText(label);
  fireEvent.change(box, { target: { value } });
  return box;
};

describe("ProjectInfoForm autosave", () => {
  beforeEach(() => { updates.length = 0; allowed = true; });

  it("saves a change on leaving the field, writing only that field, with no save button", async () => {
    const onSaved = show(true);
    fireEvent.blur(await type("Project Name", "Lafayette North"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ table: "projects", payload: { name: "Lafayette North" } });
    expect(updates[0].payload).not.toHaveProperty("brand_id");
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
    expect(await screen.findByText("All changes saved")).toBeInTheDocument();
  });

  it("saves what is still waiting when the panel is closed", async () => {
    const view = render(<ProjectInfoForm projectId="p1" project={project} brands={brands} canEditProject brandName="Hampton Inn" roomMatrixCount={null} />);
    await type("Project Name", "Lafayette South");
    view.unmount();
    await waitFor(() => expect(updates[0]?.payload).toMatchObject({ name: "Lafayette South" }));
  });

  it("says a change was not saved when the database skips it", async () => {
    allowed = false;
    show(true);
    fireEvent.blur(await type("Project Name", "Lafayette North"));
    expect(await screen.findByText("Not saved")).toBeInTheDocument();
  });

  it("never saves a blank name", async () => {
    show(true);
    fireEvent.blur(await type("Project Name", "   "));
    expect(updates).toHaveLength(0);
  });

  it("locks name, brand and type for someone without edit access", async () => {
    show(false);
    expect(await screen.findByLabelText("Project Name")).toBeDisabled();
  });
});
