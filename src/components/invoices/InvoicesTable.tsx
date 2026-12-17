import { useState, useEffect, useMemo, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Mail, Stamp, X } from "lucide-react";
import { format } from "date-fns";
import { Invoice, formatCurrency } from "./types";
import { useIntake, assignLines, savedLines } from "./useIntake";
import DivisionSplit, { confirmTotal, splitReady, type SplitLine } from "./DivisionSplit";
import { codingHint, useCodingHistory, type CodingHint } from "./codingHistory";
import { toast } from "sonner";
import InboxMenu from "./InboxMenu";
import { computeLienWaiverStatus, lienWaiverStatusBadgeClasses, lienWaiverStatusLabel, LienWaiverStatus } from "./LienWaiverPanel";
import UploadInvoiceModal from "./UploadInvoiceModal";
import BatchUploadModal from "./BatchUploadModal";
import InvoiceDetailDialog from "./InvoiceDetailDialog";
import { PROJECT_OPTION_SELECT, formatProjectLabel, projectOptions, type ProjectOptionSource } from "@/lib/projectLabel";

const FINISHED = ["Approved", "Routed for Payment", "Paid"];

interface Props {
  projectId?: string; // scope to a single project when set
  projectName?: string;
  hideProjectColumn?: boolean;
}

export default function InvoicesTable({ projectId, hideProjectColumn }: Props) {
  const { accessLevel, isConsultant } = useAuth();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [onProject, setOnProject] = useState<Set<string>>(new Set()); // invoices already in a project's Transactions tab
  const [unrouted, setUnrouted] = useState<Set<string>>(new Set()); // added invoices that have no division line yet
  const [suggested, setSuggested] = useState<Record<string, SplitLine[]>>({}); // lines read from their documents
  const [placing, setPlacing] = useState<Record<string, SplitLine[]>>({}); // lines being edited
  const [adding, setAdding] = useState<string | null>(null); // the invoice being added right now
  const [moving, setMoving] = useState<Record<string, string>>({}); // project picked for an invoice not yet on one
  const [hasSteps, setHasSteps] = useState<Set<string>>(new Set()); // approval steps already exist, so the project is fixed
  const [lienWaiverStatusByInvoice, setLienWaiverStatusByInvoice] = useState<Record<string, LienWaiverStatus>>({});
  const [projects, setProjects] = useState<(ProjectOptionSource & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const openId = searchParams.get("open");
    if (openId) {
      setSelectedId(openId);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete("open");
        return next;
      }, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const [projectFilter, setProjectFilter] = useState<string>("all");

  const canUpload = accessLevel !== "view" && !isConsultant;

  const history = useCodingHistory(projectId);

  // New bills from email and Drive sit at the top of the same list until they are added to a project.
  const intake = useIntake(!projectId && canUpload, () => load(), history);

  const load = useCallback(async () => {
    setLoading(true);
    let q = supabase.from("invoices").select("*, projects(id, name, hotel_name)").order("submitted_at", { ascending: false });
    if (projectId) q = q.eq("project_id", projectId);
    const { data } = await q;
    const invs = (data as Invoice[]) ?? [];
    setInvoices(invs);

    // Once an invoice has lines in its project's Transactions tab it is approved there, so it leaves this list.
    const listed = new Set<string>();
    for (let from = 0; from < 20000; from += 1000) {
      let t = supabase.from("budget_transactions").select("invoice_id").not("invoice_id", "is", null).order("id").range(from, from + 999);
      if (projectId) t = t.eq("project_id", projectId);
      const { data: page } = await t;
      (page ?? []).forEach((r: any) => listed.add(r.invoice_id));
      if ((page ?? []).length < 1000) break;
    }
    setOnProject(listed);

    // Anything still open with no division line can be placed from here, however it was added.
    const waiting = invs.filter((i) => /^(pending|in approval)/i.test(i.status)).map((i) => i.id);
    if (waiting.length) {
      const { data: lines } = await supabase.from("budget_transactions").select("invoice_id").in("invoice_id", waiting);
      const routed = new Set((lines ?? []).map((l: any) => l.invoice_id));
      const missing = waiting.filter((id) => !routed.has(id));
      setUnrouted(new Set(missing));
      if (missing.length) {
        const { data: steps } = await supabase.from("invoice_approvals").select("invoice_id").in("invoice_id", missing);
        setHasSteps(new Set((steps ?? []).map((a: any) => a.invoice_id)));
        const { data: items } = await (supabase as any).from("intake_items").select("invoice_id, lines").in("invoice_id", missing).not("lines", "is", null);
        setSuggested(Object.fromEntries((items ?? []).map((t: any) => [t.invoice_id, savedLines(t)])));
      }
    } else setUnrouted(new Set());

    const gcDrawInvoices = invs.filter((i) => i.type === "Hard Cost — GC Draw");
    if (gcDrawInvoices.length > 0) {
      const { data: waivers } = await supabase
        .from("lien_waivers")
        .select("invoice_id, waiver_amount")
        .in("invoice_id", gcDrawInvoices.map((i) => i.id));
      const statusMap: Record<string, LienWaiverStatus> = {};
      for (const inv of gcDrawInvoices) {
        const waiversForInvoice = (waivers ?? []).filter((w: any) => w.invoice_id === inv.id);
        statusMap[inv.id] = computeLienWaiverStatus(inv.lienable_amount, waiversForInvoice as any).status;
      }
      setLienWaiverStatusByInvoice(statusMap);
    }
    setLoading(false);
  }, [projectId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (projectId) return;
    supabase.from("projects").select(PROJECT_OPTION_SELECT).order("name").then(({ data }) => setProjects((data ?? []) as unknown as (ProjectOptionSource & { id: string })[]));
  }, [projectId]);

  const filtered = useMemo(() => {
    return invoices.filter((i) => {
      // The working list is what still has to reach a project: once it has, or once approved or paid, an invoice falls off.
      if (FINISHED.includes(i.status) || onProject.has(i.id) || i.funnel_dismissed_at) return false;
      if (projectFilter !== "all" && i.project_id !== projectFilter) return false;
      return true;
    });
  }, [invoices, onProject, projectFilter]);

  const placeLines = async (invoice: Invoice, lines: SplitLine[]) => {
    const project = moving[invoice.id];
    const moved = !!project && project !== invoice.project_id && !hasSteps.has(invoice.id);
    // The server only places invoices marked pending, so one already out for approval is marked pending while it is placed.
    const reopened = /^in approval/i.test(invoice.status);
    const change = { ...(moved ? { project_id: project } : {}), ...(reopened ? { status: "Pending — Needs Review" } : {}) };
    const before = { ...(moved ? { project_id: invoice.project_id } : {}), ...(reopened ? { status: invoice.status } : {}) };
    setAdding(invoice.id);
    try {
      if (moved || reopened) {
        const { error } = await supabase.from("invoices").update(change).eq("id", invoice.id);
        if (error) throw error;
      }
      try {
        await assignLines(invoice.id, lines);
      } catch (e) {
        if (moved || reopened) await supabase.from("invoices").update(before).eq("id", invoice.id);
        throw e;
      }
      if (reopened) {
        const { error } = await supabase.from("invoices").update({ status: invoice.status }).eq("id", invoice.id);
        if (error) throw error;
      }
      toast.success("Added to the project's Transactions tab.");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work.");
      await load();
    }
    setAdding(null);
  };

  /** Takes an invoice off this list without deleting it; the toast can put it back. */
  const setDismissed = async (id: string, at: string | null) => {
    const { data, error } = await (supabase as any).from("invoices").update({ funnel_dismissed_at: at }).eq("id", id).select("id");
    if (error || !data?.length) { toast.error(error?.message ?? "That didn't work."); return false; }
    setInvoices((all) => all.map((i) => (i.id === id ? { ...i, funnel_dismissed_at: at } : i)));
    return true;
  };
  const dismissInvoice = async (invoice: Invoice) => {
    if (!(await setDismissed(invoice.id, new Date().toISOString()))) return;
    toast("Removed from the list.", { action: { label: "Undo", onClick: () => setDismissed(invoice.id, null) } });
  };

  // What an invoice not yet on a project starts with: typed lines, a sure match from past draws, the document read, then any past match.
  const hintFor = (i: Invoice) => codingHint(history, moving[i.id] ?? i.project_id, i.vendor_name, i.amount, i.invoice_number);
  const startLines = (i: Invoice, hint: CodingHint | null): SplitLine[] => {
    if (placing[i.id]) return placing[i.id];
    const read = suggested[i.id] ?? [];
    // A past coding never collapses a document that bills to more divisions than it did.
    if (hint?.strong && hint.lines.length && hint.lines.length >= read.length) return hint.lines;
    return read.length ? read : hint?.lines ?? [];
  };

  const incoming = useMemo(() => {
    return intake.items.filter((i) => projectFilter === "all" || intake.projectFor(i) === projectFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intake.items, projectFilter]);

  const hasActions = incoming.length > 0 || (canUpload && filtered.length > 0);

  return (
    <div className="space-y-4">
      {/* Filters bar */}
      <div className="flex flex-wrap items-end gap-2">
        {!projectId && (
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-[170px] h-9"><SelectValue placeholder="Project" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              {projectOptions(projects).map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {canUpload && (
          <div className="ml-auto flex items-center gap-2">
            <InboxMenu intake={intake} showInboxes={!projectId} onUploadMultiple={() => setBatchOpen(true)} />
            <Button onClick={() => setUploadOpen(true)} className="gap-1.5 h-9"><Plus className="h-3.5 w-3.5" />Upload Invoice</Button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="border rounded-md overflow-x-auto">
        <Table className="min-w-[900px]">
          <TableHeader>
            <TableRow>
              <TableHead>Vendor</TableHead>
              <TableHead className="whitespace-nowrap">Invoice #</TableHead>
              <TableHead className="whitespace-nowrap">Invoice Date</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              {!hideProjectColumn && <TableHead>Project</TableHead>}
              <TableHead>Division</TableHead>
              <TableHead>Lien Waiver</TableHead>
              {hasActions && <TableHead className="w-[1%]" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {incoming.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="max-w-[320px] text-xs">
                  <button onClick={() => intake.openPdf(i)} className="block max-w-full truncate text-left font-medium hover:underline" title="Open the invoice">{i.vendor ?? i.file_name}</button>
                  {i.match_note && <span className="block truncate text-[11px] text-muted-foreground" title={i.match_note}>{i.match_note.replace(/ — May already be recorded\./, " ·")}</span>}
                </TableCell>
                <TableCell className="max-w-[140px] truncate text-xs" title={i.invoice_number ?? ""}>{i.invoice_number || "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{i.invoice_date ? format(new Date(i.invoice_date), "MMM d, yyyy") : "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-right text-xs">{formatCurrency(i.amount)}</TableCell>
                <TableCell className="py-1.5">
                  <Select value={intake.projectFor(i)} onValueChange={(v) => intake.choose(i, v)} disabled={intake.busy}>
                    <SelectTrigger aria-label="Project" className="h-7 w-[150px] rounded-full border-0 bg-foreground/[0.05] px-3 text-xs shadow-none"><SelectValue placeholder="Choose project…" /></SelectTrigger>
                    <SelectContent>{projectOptions(projects).map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="py-1.5">
                  <DivisionSplit lines={intake.linesFor(i)} onChange={(l) => intake.setLines(i, l)} billed={i.amount} reading={intake.isReading(i)} disabled={intake.busy} />
                  <PastCoding hint={intake.hintFor(i)} />
                </TableCell>
                <TableCell />
                <TableCell className="whitespace-nowrap py-1.5 text-right">
                  <Button size="sm" className="h-7 rounded-full px-3 text-xs" disabled={intake.busy || !intake.projectFor(i) || intake.isReading(i) || !splitReady(intake.linesFor(i))} onClick={() => { if (confirmTotal(intake.linesFor(i), i.amount)) intake.add(i); }}>Add</Button>
                  <button aria-label="Dismiss" title="Dismiss" disabled={intake.busy} onClick={() => intake.dismiss(i)}
                    className="ml-1 rounded-full p-1 align-middle text-foreground/50 hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50">
                    <X className="h-4 w-4" />
                  </button>
                </TableCell>
              </TableRow>
            ))}
            {loading && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-6 text-sm">Loading…</TableCell></TableRow>}
            {!loading && filtered.length === 0 && incoming.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-6 text-sm">No invoices.</TableCell></TableRow>}
            {filtered.map((i) => (
              <TableRow key={i.id} className="cursor-pointer" onClick={() => setSelectedId(i.id)}>
                <TableCell className="text-xs font-medium">
                  <span className="flex items-center gap-1.5">
                    {i.vendor_name || "—"}
                    {i.tax_exempt && <Stamp className="h-3 w-3 text-emerald-600 shrink-0" aria-label="Tax exempt" />}
                    {i.source === "email" && <Mail className="h-3 w-3 text-muted-foreground shrink-0" aria-label="Via email" />}
                  </span>
                </TableCell>
                <TableCell className="max-w-[140px] truncate text-xs" title={i.invoice_number ?? ""}>{i.invoice_number || "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{i.invoice_date ? format(new Date(i.invoice_date), "MMM d, yyyy") : "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-right text-xs">{formatCurrency(i.amount)}</TableCell>
                {!hideProjectColumn && (
                  <TableCell className="py-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
                    {unrouted.has(i.id) && !hasSteps.has(i.id) && canUpload ? (
                      <Select value={moving[i.id] ?? i.project_id ?? ""} onValueChange={(v) => setMoving((m) => ({ ...m, [i.id]: v }))}>
                        <SelectTrigger aria-label="Project" className="h-7 w-[150px] rounded-full border-0 bg-foreground/[0.05] px-3 text-xs shadow-none"><SelectValue placeholder="Choose project…" /></SelectTrigger>
                        <SelectContent>{projectOptions(projects).map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
                      </Select>
                    ) : i.projects ? projectOptions(projects).find((o) => o.id === i.project_id)?.label ?? formatProjectLabel(i.projects.name, i.projects.hotel_name) : "—"}
                  </TableCell>
                )}
                <TableCell className="py-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
                  {unrouted.has(i.id) && canUpload
                    ? <>
                        <DivisionSplit lines={startLines(i, hintFor(i))} onChange={(l) => setPlacing((p) => ({ ...p, [i.id]: l }))}
                          billed={i.amount} disabled={adding === i.id} />
                        <PastCoding hint={hintFor(i)} />
                      </>
                    : <span className="block max-w-[170px] truncate" title={i.budget_line_item ?? ""}>{i.budget_line_item || "—"}</span>}
                </TableCell>
                <TableCell>
                  {i.type === "Hard Cost — GC Draw" && (
                    <span className={`${lienWaiverStatusBadgeClasses(lienWaiverStatusByInvoice[i.id] ?? "none")} text-[10px]`}>
                      {lienWaiverStatusLabel(lienWaiverStatusByInvoice[i.id] ?? "none")}
                    </span>
                  )}
                </TableCell>
                {hasActions && (
                  <TableCell className="whitespace-nowrap py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                    {unrouted.has(i.id) && canUpload && (() => {
                      const lines = startLines(i, hintFor(i));
                      const project = moving[i.id] ?? i.project_id;
                      const missing = !project ? "Choose a project first" : !splitReady(lines) ? "Choose a division first" : "";
                      return (
                        <span title={missing}>
                          <Button size="sm" className="h-7 rounded-full px-3 text-xs" disabled={!!missing || adding !== null} onClick={() => { if (confirmTotal(lines, i.amount)) placeLines(i, lines); }}>Add</Button>
                        </span>
                      );
                    })()}
                    {canUpload && (
                      <button aria-label="Dismiss" title="Dismiss" disabled={adding !== null} onClick={() => dismissInvoice(i)}
                        className="ml-1 rounded-full p-1 align-middle text-foreground/50 hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50">
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <UploadInvoiceModal open={uploadOpen} onOpenChange={setUploadOpen} defaultProjectId={projectId} onCreated={load} />
      <BatchUploadModal open={batchOpen} onOpenChange={setBatchOpen} defaultProjectId={projectId} onCreated={load} />
      <InvoiceDetailDialog invoiceId={selectedId} onClose={() => setSelectedId(null)} onChange={load} />
    </div>
  );
}

/** Where the suggested division came from, and a warning when the invoice number is already on a draw. */
function PastCoding({ hint }: { hint: CodingHint | null }) {
  if (!hint) return null;
  return (
    <div className="mt-0.5 max-w-[170px] px-3 text-[10px] leading-tight">
      <span className="block truncate text-muted-foreground" title={hint.note}>{hint.note}</span>
      {hint.repeat && <span className="block truncate text-amber-700 dark:text-amber-400" title={hint.repeat}>{hint.repeat}</span>}
    </div>
  );
}
