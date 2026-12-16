import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { MoreVertical, FolderOpen, CalendarDays, ClipboardList, ArrowLeft, Receipt, BarChart3, NotebookPen, ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import { ProjectInfoSummary } from "@/components/ProjectInfoSummary";
import { useAlerts } from "@/hooks/useAlerts";
import { AlertBanner } from "@/components/AlertBanner";
import { ProjectInfoForm } from "@/components/ProjectInfoForm";
import ProjectDocuments from "@/components/ProjectDocuments";
import BudgetModule from "@/components/BudgetModule";
import ScheduleModule from "@/components/ScheduleModule";
import CapitalPlanningModule from "@/components/CapitalPlanningModule";
import ProcurementModule from "@/components/ProcurementModule";
import FieldAdminModule from "@/components/field-admin/FieldAdminModule";
import APAgingTab from "@/components/budget/APAgingTab";
import AssistantWidget from "@/components/AssistantWidget";
import ReportsModule from "@/components/ReportsModule";
import TasksModule from "@/components/TasksModule";
import WeeklyNotesModule from "@/components/notes/WeeklyNotesModule";

/* ── Types ── */
interface Project {
  id: string;
  name: string;
  hotel_name: string;
  brand_id: string;
  secondary_brand_id: string | null;
  status: "Draft" | "Complete";
  project_type: "Development" | "Asset Management";
  brands: { name: string } | null;
  secondary_brand: { name: string } | null;
  clickup_list_id: string | null;
}

/* ── Component ── */
export default function ProjectView() {
  const { id } = useParams<{ id: string }>();
  const { user, isConsultant, accessLevel, organizationId } = useAuth();
  const { getProjectAlerts, dismissAlert } = useAlerts();
  const navigate = useNavigate();
  // Tabs are synced to ?tab=/&subtab= so a link (e.g. from an alert in the
  // notification bell) can land directly on the relevant tab, not just the
  // project's default Summary view. Clicking a tab manually also updates
  // the URL, which is a side benefit — the URL becomes shareable/bookmarkable.
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") || "executive-summary";
  const activeSubTab = searchParams.get("subtab") || "project-accounting";
  // One row of accounting tabs: the draw tabs, then Cash Planning and AP Aging. Older links ("project-accounting") land on G702.
  const ACCOUNTING_TABS = ["g702", "g703", "transactions", "change-orders", "draw-history", "capital", "ap-aging"];
  const accountingSub = ACCOUNTING_TABS.includes(activeSubTab) ? activeSubTab : "g702";
  const setActiveTab = (tab: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", tab);
      if (tab !== "accounting") next.delete("subtab");
      return next;
    });
  };
  const setActiveSubTab = (subtab: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", "accounting");
      next.set("subtab", subtab);
      return next;
    });
  };
  // Contracts moved to Procurement; an old link to it follows.
  useEffect(() => {
    if (activeTab === "accounting" && activeSubTab === "contracts") {
      setSearchParams((prev) => { const n = new URLSearchParams(prev); n.set("tab", "procurement"); n.set("subtab", "contracts"); return n; }, { replace: true });
    }
  }, [activeTab, activeSubTab, setSearchParams]);
  const [project, setProject] = useState<Project | null>(null);
  const combinedBrandName = project
    ? project.secondary_brand?.name
      ? `${project.brands?.name ?? "—"} / ${project.secondary_brand.name}`
      : (project.brands?.name ?? "")
    : "";
  const [loading, setLoading] = useState(true);
  const [projectInfo, setProjectInfo] = useState<any>(null);
  const [roomMatrixCount, setRoomMatrixCount] = useState<number | null>(null);

  const [availableBrands, setAvailableBrands] = useState<{ id: string; name: string }[]>([]);

  // Delete dialog state
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Project Info panel toggle
  const [infoOpen, setInfoOpen] = useState(false);

  const [entityName, setEntityName] = useState<string | null>(null);

  /* ── Fetch project ── */
  const fetchData = useCallback(async () => {
    if (!id) return;
    const [{ data, error }, { data: matrixRows }, { data: infoRow }] = await Promise.all([
      supabase
        .from("projects")
        .select("id, name, hotel_name, brand_id, secondary_brand_id, status, project_type, clickup_list_id, brand:brands!projects_brand_id_fkey(name), secondary_brand:brands!projects_secondary_brand_id_fkey(name)")
        .eq("id", id)
        .maybeSingle(),
      supabase.from("room_matrix_entries").select("quantity").eq("project_id", id),
      supabase.from("project_info").select("*").eq("project_id", id).maybeSingle(),
    ]);
    if (error) {
      console.error("[ProjectView] failed to load project:", error);
      toast.error(`Failed to load project: ${error.message}`);
      setLoading(false);
      return;
    }
    setProject(data ? ({ ...data, brands: (data as any).brand } as unknown as Project) : null);
    if (matrixRows && matrixRows.length > 0) {
      setRoomMatrixCount(matrixRows.reduce((sum, r) => sum + (r.quantity ?? 0), 0));
    }
    setEntityName(infoRow?.entity_name || null);
    // The AIA export fills owner, contractor and architect from this, so it has to be loaded even when the info panel is never opened.
    if (infoRow) setProjectInfo(infoRow);
    setLoading(false);
  }, [id]);

  useEffect(() => { fetchData(); }, [fetchData]);
  useEffect(() => {
    supabase.from("brands").select("id, name").then(({ data }) => setAvailableBrands(data ?? []));
  }, []);

  /* ── Delete Project ── */
  const handleDelete = async () => {
    if (!project) return;
    setDeleting(true);
    try {
      await Promise.all([
        supabase.from("takeoff_line_items").delete().eq("project_id", project.id),
        supabase.from("project_public_area_items").delete().eq("project_id", project.id),
        supabase.from("room_matrix_entries").delete().eq("project_id", project.id),
        supabase.from("project_documents").delete().eq("project_id", project.id),
      ]);
      await supabase.from("projects").delete().eq("id", project.id);
      toast.success("Project deleted.");
      navigate("/dashboard");
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to delete project.");
      setDeleting(false);
    }
  };

  /* ── Render ── */
  if (loading) return <p className="text-muted-foreground text-sm">Loading…</p>;
  if (!project) return <p className="text-destructive">Project not found.</p>;

  const projectAlerts = id ? getProjectAlerts(id) : [];
  const budgetAlerts = projectAlerts.filter(a => ["contract_over_budget", "line_item_over_budget", "spend_threshold"].includes(a.alert_type));
  const scheduleAlerts = projectAlerts.filter(a => ["milestone_overdue", "no_weekly_report", "completion_date_changed"].includes(a.alert_type));
  const capitalAlerts = projectAlerts.filter(a => ["equity_over_commitment", "debt_over_commitment"].includes(a.alert_type));
  const complianceAlerts = projectAlerts.filter(a => ["no_draw_activity"].includes(a.alert_type));

  return (
    <div className="space-y-6">
      {/* Back button — closes Project Info panel */}
      {infoOpen && (
        <Button variant="ghost" size="sm" className="gap-1.5 -ml-2 text-muted-foreground" onClick={() => setInfoOpen(false)}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
      )}

      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-foreground">{project.name}</h1>
          <p className="text-sm text-muted-foreground">{entityName || project.name}</p>
          <ProjectInfoSummary info={projectInfo} />
        </div>
        <div className="flex items-center gap-3">
          <Badge variant="outline">{project.project_type}</Badge>
          {/* Everyone gets Project Info; only people with edit access can delete. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" title="More options">
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="bg-popover">
              <DropdownMenuItem onClick={() => setInfoOpen(true)}>Project Info</DropdownMenuItem>
              {!isConsultant && accessLevel !== "view" && (
                <DropdownMenuItem onClick={() => setDeleteOpen(true)} className="text-destructive focus:text-destructive">
                  Delete Project
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Project Info Panel */}
      {infoOpen && project.id === id && (
        <div className="rounded-lg border p-4 bg-card">
          <ProjectInfoForm
            key={project.id}
            projectId={project.id}
            project={project}
            brands={availableBrands}
            canEditProject={!isConsultant && accessLevel !== "view"}
            onSaved={fetchData}
            brandName={combinedBrandName}
            roomMatrixCount={roomMatrixCount}
            onInfoChange={setProjectInfo}
          />
        </div>
      )}

      {/* Tabs — hidden while the Project Info panel is open so its content
          (Executive Summary, etc.) doesn't render beneath the panel. */}
      {!infoOpen && (
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="executive-summary" className="gap-1.5">
            <BarChart3 className="h-3.5 w-3.5" /> Summary
          </TabsTrigger>
          <TabsTrigger value="accounting" className="gap-1.5">
            <Receipt className="h-3.5 w-3.5" /> Accounting
          </TabsTrigger>
          <TabsTrigger value="procurement" className="gap-1.5">
            <ClipboardList className="h-3.5 w-3.5" /> Procurement
          </TabsTrigger>
          <TabsTrigger value="field-admin" className="gap-1.5">
            <ClipboardCheck className="h-3.5 w-3.5" /> Field Admin
          </TabsTrigger>
          <TabsTrigger value="schedule" className="gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" /> Schedule
          </TabsTrigger>
          <TabsTrigger value="reports" className="gap-1.5">
            <NotebookPen className="h-3.5 w-3.5" /> Reports
          </TabsTrigger>
          <TabsTrigger value="documents" className="gap-1.5">
            <FolderOpen className="h-3.5 w-3.5" /> Resources
          </TabsTrigger>
        </TabsList>

        <TabsContent value="executive-summary">
          <AlertBanner alerts={budgetAlerts} onDismiss={dismissAlert} />
          <BudgetModule projectId={id!} projectName={project.name} projectInfo={projectInfo} activeTab="executive-summary" />
        </TabsContent>

        <TabsContent value="accounting">
          {accountingSub !== "capital" && accountingSub !== "ap-aging" && <AlertBanner alerts={complianceAlerts} onDismiss={dismissAlert} />}
          {accountingSub === "capital" && <AlertBanner alerts={capitalAlerts} onDismiss={dismissAlert} />}
          <BudgetModule
            projectId={id!} projectName={project.name} projectInfo={projectInfo} activeTab="project-accounting"
            subTab={accountingSub} onSubTabChange={setActiveSubTab}
            extraTabs={[
              { value: "capital", label: "Cash Planning", content: <CapitalPlanningModule projectId={id!} /> },
              { value: "ap-aging", label: "AP Aging", content: <APAgingTab projectId={id!} /> },
            ]}
          />
        </TabsContent>

        <TabsContent value="documents">
          <ProjectDocuments projectId={id!} projectName={project.name} />
        </TabsContent>

        <TabsContent value="schedule">
          <AlertBanner alerts={scheduleAlerts} onDismiss={dismissAlert} />
          <ScheduleModule projectId={id!} projectName={project.name} />
        </TabsContent>

        <TabsContent value="procurement">
          <ProcurementModule
            projectId={id!}
            projectName={project.name}
            brandId={project.brand_id}
            secondaryBrandId={project.secondary_brand_id}
            brandNames={{
              [project.brand_id]: project.brands?.name ?? "Primary",
              ...(project.secondary_brand_id ? { [project.secondary_brand_id]: project.secondary_brand?.name ?? "Secondary" } : {}),
            }}
            projectType={project.project_type}
          />
        </TabsContent>

        <TabsContent value="field-admin">
          <FieldAdminModule projectId={id!} />
        </TabsContent>

        <TabsContent value="tasks">
          <TasksModule projectId={id!} clickupListId={project.clickup_list_id} organizationId={organizationId} />
        </TabsContent>

        <TabsContent value="notes">
          <WeeklyNotesModule projectId={id!} />
        </TabsContent>

        <TabsContent value="reports">
          <ReportsModule
            projectId={id!}
            projectName={project.name}
            entityName={entityName || project.name}
            brandName={combinedBrandName}
            projectType={project.project_type}
          />
        </TabsContent>
      </Tabs>
      )}

      <AssistantWidget projectId={id!} />

      {/* ── Delete Confirmation ── */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Project</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete "{project.name}" and all associated takeoff data. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={deleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
