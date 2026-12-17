import type React from "react";
import { useEffect, useState, useCallback, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { BudgetRow, BudgetTransaction, fmtDecimal } from "@/components/budget/types";
import G702Tab, { type G702FormData } from "@/components/budget/G702Tab";
import G703Tab from "@/components/budget/G703Tab";
import TransactionsTab from "@/components/budget/TransactionsTab";
import DrawHistoryTab, { DrawRecord } from "@/components/budget/DrawHistoryTab";
import { downloadDrawZip } from "@/components/budget/downloadDrawZip";
import ChangeOrdersTab from "@/components/budget/ChangeOrdersTab";
import { exportBudgetPDF } from "@/components/budget/exportPDF";
import { useAIAExport } from "@/components/budget/useAIAExport";
import { forDrawDocuments, summarizeCurrentDraw } from "@/components/budget/drawHold";
import { computeG702, makeDivisionMatcher, previousCertificates } from "@/components/budget/g702";

interface Props {
  projectId: string;
  projectName: string;
  projectInfo?: any;
  budgetRows: BudgetRow[];
  transactions: BudgetTransaction[];
  materialsStored: Record<string, number>;
  periodStart: Date;
  periodEnd: Date;
  onPeriodChange: (start: Date, end: Date) => void;
  onMaterialsChange: (divNum: string, value: number) => void;
  onScheduledValueChange: (id: string, value: number) => void;
  onScheduledValueBlur: (id: string, value: number) => void;
  onTransactionsChange: (txns: BudgetTransaction[]) => void;
  onTransactionsReload: () => void;
  onBudgetReload: () => void;
  /** The selected tab, when the page keeps it in the URL. */
  subTab?: string;
  onSubTabChange?: (value: string) => void;
  /** More tabs for the same row (Cash Planning, AP Aging), so the accounting page has one level of tabs. */
  extraTabs?: { value: string; label: string; content: React.ReactNode }[];
}

export default function ProjectAccountingModule({
  projectId, projectName, projectInfo,
  budgetRows, transactions, materialsStored,
  periodStart, periodEnd, onPeriodChange,
  onMaterialsChange, onScheduledValueChange, onScheduledValueBlur,
  onTransactionsChange, onTransactionsReload, onBudgetReload,
  subTab, onSubTabChange, extraTabs = [],
}: Props) {
  const [draws, setDraws] = useState<DrawRecord[]>([]);
  const [closeDrawOpen, setCloseDrawOpen] = useState(false);
  const [drawMonth, setDrawMonth] = useState("");
  const [drawBackupUrl, setDrawBackupUrl] = useState("");
  const [drawNotes, setDrawNotes] = useState("");
  const [closingDraw, setClosingDraw] = useState(false);

  /* ── G702 Form State ── */
  const [g702Form, setG702Form] = useState<G702FormData>({
    ownerName: "",
    projectName: projectName,
    applicationNo: "1",
    periodTo: format(new Date(), "yyyy-MM-dd"),
    contractorName: "",
    architectName: "",
    contractDate: "",
    projectNumber: "",
    previousCertificates: "0",
    retainagePctWork: "10",
    retainagePctMaterials: "10",
  });

  // Keep the project name in sync with the currently selected project at ALL
  // times (used for both the export filename and the in-file G702 Project field).
  // The owner/architect/contractor fields are only filled when project_info is
  // available — previously projectName was gated behind that too, which left a
  // stale name (e.g. a prior project's) when a project had no project_info row.
  useEffect(() => {
    setG702Form(prev => ({
      ...prev,
      projectName,
      ...(projectInfo ? {
        ownerName: projectInfo.owner_name || projectInfo.entity_name || prev.ownerName,
        architectName: projectInfo.architect ?? prev.architectName,
        contractorName: projectInfo.general_contractor ?? prev.contractorName,
      } : {}),
    }));
  }, [projectInfo, projectName]);

  const handleG702FormChange = useCallback((field: keyof G702FormData, value: string) => {
    setG702Form(prev => ({ ...prev, [field]: value }));
  }, []);

  /* ── AIA Export ── */
  // Held transactions (unassigned but left out of the draw being built) are still real
  // costs, so budget views keep the full list — but the draw documents (G702, G703,
  // exports, Close Draw) are built without them.
  const drawTransactions = useMemo(() => forDrawDocuments(transactions), [transactions]);

  /* ── Draw History ── */
  const loadDraws = useCallback(async () => {
    const { data } = await (supabase as any)
      .from("draw_history")
      .select("*")
      .eq("project_id", projectId)
      .order("draw_number", { ascending: false });
    setDraws((data as DrawRecord[]) ?? []);
  }, [projectId]);

  useEffect(() => { loadDraws(); }, [loadDraws]);

  const nextDrawNumber = draws.length > 0 ? Math.max(...draws.map((d) => d.draw_number)) + 1 : 1;

  const priorCerts = useMemo(() => previousCertificates(draws, drawTransactions), [draws, drawTransactions]);

  // Application number follows draw numbering (some projects start at Draw #0).
  useEffect(() => {
    setG702Form(prev => ({ ...prev, applicationNo: String(nextDrawNumber) }));
  }, [nextDrawNumber]);
  useEffect(() => {
    setG702Form(prev => ({ ...prev, previousCertificates: String(priorCerts.amount) }));
  }, [priorCerts.amount]);

  // Reloads when the budget does, since approving a change order edits the budget.
  const [netChangeOrders, setNetChangeOrders] = useState(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await (supabase as any)
        .from("change_orders").select("amount").eq("project_id", projectId).eq("status", "Approved");
      if (cancelled) return;
      if (error) { toast.error("Failed to load change orders — G702 line 2 may be wrong."); return; }
      setNetChangeOrders((data ?? []).reduce((s: number, c: any) => s + Number(c.amount), 0));
    })();
    return () => { cancelled = true; };
  }, [projectId, budgetRows]);

  const { exporting, handleExportAIA } = useAIAExport(budgetRows, drawTransactions, g702Form, { materialsStored, netChangeOrders });

  const approvedTxns = useMemo(
    () => drawTransactions.filter((t) => t.status === "Approved" || t.status === "Paid" || t.status === "Deferred"),
    [drawTransactions]
  );
  const drawSummary = useMemo(() => summarizeCurrentDraw(transactions), [transactions]);

  const handleCloseDraw = async () => {
    if (!drawMonth) {
      toast.error("Please select a month for this draw.");
      return;
    }
    const existingDraw = draws.find(d => d.draw_month.substring(0, 7) === drawMonth);
    if (existingDraw) {
      toast.error(`A draw already exists for ${drawMonth}. Only one draw per month is allowed.`);
      return;
    }
    setClosingDraw(true);
    try {
      const drawMonthDate = drawMonth + "-01";
      const matchDivision = makeDivisionMatcher(budgetRows);
      const snapshotRows = budgetRows.map((div) => {
        const divTxns = approvedTxns.filter((t) => matchDivision(t.division_number) === div.division_number);
        const previous = divTxns.filter((t) => t.draw_id != null).reduce((s, t) => s + Number(t.amount), 0);
        const thisPeriod = divTxns.filter((t) => t.draw_id == null).reduce((s, t) => s + Number(t.amount), 0);
        const materials = materialsStored[div.division_number] ?? 0;
        const scheduled = Number(div.scheduled_value);
        const totalCompleted = previous + thisPeriod + materials;
        const pctComplete = scheduled > 0 ? (totalCompleted / scheduled) * 100 : 0;
        const balance = scheduled - totalCompleted;
        const retainage = divTxns.reduce((s, t) => s + Number(t.retainage_amount) + Number(t.deferred_amount ?? 0), 0);
        return { division_number: div.division_number, division_name: div.division_name, cost_type: div.cost_type, scheduled, previous, thisPeriod, materials, totalCompleted, pctComplete, balance, retainage };
      });

      const g702 = computeG702({
        budgetRows, transactions: drawTransactions, materialsStored, netChangeOrders,
        previousCertificates: priorCerts.amount,
      });
      const currentPaymentDue = g702.currentPaymentDue;

      const g702Snapshot = {
        "1. Project Cost": g702.originalContractSum,
        "2. Net Change by Change Orders": g702.netChangeOrders,
        "3. Contract Sum to Date": g702.contractSumToDate,
        "4. Total Completed & Stored to Date": g702.totalCompletedStored,
        "5. Retainage": g702.retainage,
        "6. Total Earned Less Retainage": g702.totalEarnedLessRetainage,
        "7. Less Previous Certificates": g702.previousCertificates,
        "8. Current Payment Due": currentPaymentDue,
        "9. Balance to Finish Including Retainage": g702.balanceToFinish,
        "10. Percent Complete": `${g702.pctComplete.toFixed(1)}%`,
      };

      const { data: insertedDraw, error } = await (supabase as any).from("draw_history").insert({
        project_id: projectId, draw_number: nextDrawNumber, draw_month: drawMonthDate,
        submission_date: format(new Date(), "yyyy-MM-dd"), total_amount: currentPaymentDue,
        status: "Submitted", backup_url: drawBackupUrl || null, notes: drawNotes || null,
        snapshot_json: { budgetRows: snapshotRows, g702: g702Snapshot },
      }).select().single();

      if (error) throw error;

      if (insertedDraw) {
        // Only approved (non-Pending), non-held transactions go on the draw; unapproved
        // invoices' lines stay current until their invoice is approved, and held ones are
        // deliberately left out.
        const { error: claimError } = await (supabase as any).from("budget_transactions").update({ draw_id: insertedDraw.id }).eq("project_id", projectId).is("draw_id", null).neq("status", "Pending").eq("exclude_from_draw", false);
        if (claimError) {
          // Don't leave a draw behind with nothing on it.
          await (supabase as any).from("draw_history").delete().eq("id", insertedDraw.id);
          throw claimError;
        }
        // Whatever is still held rolls into the next draw: clear the hold so it's included by default there.
        const { error: releaseError } = await (supabase as any).from("budget_transactions").update({ exclude_from_draw: false }).eq("project_id", projectId).is("draw_id", null).eq("exclude_from_draw", true);
        if (releaseError) toast.error("Draw closed, but the held transactions couldn't be released — check the Transactions tab.");
      }

      const monthYear = drawMonth;
      const { data: existingCF } = await (supabase as any).from("capital_cash_flow").select("id").eq("project_id", projectId).eq("month_year", monthYear).maybeSingle();
      if (existingCF) {
        await (supabase as any).from("capital_cash_flow").update({ draw_amount: currentPaymentDue }).eq("id", existingCF.id);
      } else {
        await (supabase as any).from("capital_cash_flow").insert({ project_id: projectId, month_year: monthYear, projected_spend: 0, draw_amount: currentPaymentDue });
      }

      toast.success(`Draw #${nextDrawNumber} closed successfully.`, insertedDraw ? {
        duration: 30000,
        action: { label: "Download package", onClick: () => { void downloadDrawZip(insertedDraw as DrawRecord, projectName).catch((e) => toast.error(e?.message || "Failed to build the ZIP.")); } },
      } : undefined);
      setCloseDrawOpen(false);
      setDrawBackupUrl("");
      setDrawNotes("");
      setDrawMonth("");
      onTransactionsReload();
      await loadDraws();
    } catch (err: any) {
      toast.error(err.message || "Failed to close draw.");
    }
    setClosingDraw(false);
  };

  return (
    <div className="pt-2">
      {/* Sub-tabs, with the draw action on the same row */}
      <Tabs {...(subTab !== undefined ? { value: subTab, onValueChange: onSubTabChange } : { defaultValue: "g702" })}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="g702">G702</TabsTrigger>
            <TabsTrigger value="g703">G703</TabsTrigger>
            <TabsTrigger value="transactions">Transactions</TabsTrigger>
            <TabsTrigger value="change-orders">Change Orders</TabsTrigger>
            <TabsTrigger value="draw-history">Draw History</TabsTrigger>
            {extraTabs.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
          </TabsList>
          {!extraTabs.some((t) => t.value === subTab) && <Button size="sm" variant="secondary" className="h-9 gap-1.5 rounded-full px-4 bg-blue-100 text-blue-900 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-200 dark:hover:bg-blue-900/50" onClick={() => {
            const now = new Date();
            setDrawMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
            setCloseDrawOpen(true);
          }}>
            <Lock className="h-3.5 w-3.5" /> Close Draw #{nextDrawNumber}
          </Button>}
        </div>

        <TabsContent value="g702">
          <G702Tab
            budgetRows={budgetRows}
            transactions={drawTransactions}
            materialsStored={materialsStored}
            formData={g702Form}
            onFormChange={handleG702FormChange}
            netChangeOrders={netChangeOrders}
            ledgerDifference={priorCerts.difference}
          />
        </TabsContent>

        <TabsContent value="g703">
          <G703Tab
            budgetRows={budgetRows}
            transactions={drawTransactions}
            projectName={projectName}
            periodStart={periodStart}
            periodEnd={periodEnd}
            onPeriodChange={onPeriodChange}
            onMaterialsChange={onMaterialsChange}
            onScheduledValueChange={onScheduledValueChange}
            onScheduledValueBlur={onScheduledValueBlur}
            materialsStored={materialsStored}
            exporting={exporting}
            onExportAIA={handleExportAIA}
          />
        </TabsContent>

        <TabsContent value="transactions">
          <TransactionsTab projectId={projectId} onTransactionsChange={onTransactionsChange} draws={draws} onDrawsRefresh={loadDraws} />
        </TabsContent>

        <TabsContent value="change-orders">
          <ChangeOrdersTab projectId={projectId} budgetRows={budgetRows} onBudgetReload={onBudgetReload} />
        </TabsContent>

        <TabsContent value="draw-history">
          <DrawHistoryTab projectId={projectId} projectName={projectName} draws={draws} onRefresh={() => { loadDraws(); onTransactionsReload(); }} />
        </TabsContent>
        {extraTabs.map((t) => <TabsContent key={t.value} value={t.value}>{t.content}</TabsContent>)}
      </Tabs>

      {/* Close Draw Dialog */}
      <Dialog open={closeDrawOpen} onOpenChange={setCloseDrawOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Close Draw #{nextDrawNumber}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will lock the current period and create a permanent record of the G702 and G703 values.
          </p>
          <div className="space-y-0.5 rounded-md border bg-muted/30 px-3 py-2 text-xs" data-testid="close-draw-summary">
            <p>
              <span className="font-medium">Included in this draw:</span> {drawSummary.includedCount} line item{drawSummary.includedCount === 1 ? "" : "s"} · {fmtDecimal(drawSummary.includedNet)} net
            </p>
            {drawSummary.heldCount > 0 && (
              <p className="text-amber-700 dark:text-amber-400">
                <span className="font-medium">Held for Draw #{nextDrawNumber + 1}:</span> {drawSummary.heldCount} line item{drawSummary.heldCount === 1 ? "" : "s"} · {fmtDecimal(drawSummary.heldNet)} net — they roll into the next draw.
              </p>
            )}
          </div>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">Draw Month</Label>
              <Input type="month" className="h-8 text-sm w-48" value={drawMonth} onChange={(e) => setDrawMonth(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Backup Documents URL</Label>
              <Input className="h-8" placeholder="Google Drive link" value={drawBackupUrl} onChange={(e) => setDrawBackupUrl(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Notes</Label>
              <Textarea className="min-h-[60px]" value={drawNotes} onChange={(e) => setDrawNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloseDrawOpen(false)}>Cancel</Button>
            <Button onClick={handleCloseDraw} disabled={closingDraw || !drawMonth}>
              {closingDraw ? "Closing…" : `Close Draw #${nextDrawNumber}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
