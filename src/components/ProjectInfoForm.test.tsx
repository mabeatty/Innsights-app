import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ProjectInfoForm } from "./ProjectInfoForm";

const updates: { table: string; payload: Record<string, unknown> }[] = [];
vi.mock("@/integrations/supabase/client", () => {
  const info = { id: "i1", project_status: "Design", total_room_count: 90 };
  const from = (table: string) => {
    let writing = false;
    const q: any = {
      select: () => q,
      eq: () => q,
      update: (payload: Record<string, unknown>) => { writing = true; updates.push({ table, payload }); return q; },
      maybeSingle: async () => ({ data: table === "project_info" ? info : {}, error: null }),
      then: (done: (r: unknown) => unknown) => done({ data: writing ? null : [], error: null }),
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
const save = async () => fireEvent.click(await screen.findByRole("button", { name: /save project info/i }));

describe("ProjectInfoForm project basics", () => {
  beforeEach(() => { updates.length = 0; });

  it("saves the name, brand and type along with the project info", async () => {
    const onSaved = show(true);
    fireEvent.change(await screen.findByLabelText("Project Name"), { target: { value: "Lafayette North" } });
    await save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(updates.find((u) => u.table === "projects")?.payload).toMatchObject({
      name: "Lafayette North", brand_id: "b1", secondary_brand_id: null, project_type: "Development",
    });
  });

  it("leaves name, brand and type alone for someone without edit access", async () => {
    const onSaved = show(false);
    expect(await screen.findByLabelText("Project Name")).toBeDisabled();
    await save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(updates.find((u) => u.table === "projects")?.payload).not.toHaveProperty("name");
  });
});
