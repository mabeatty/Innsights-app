import { useState, useEffect, useMemo, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import DatePickerInput from "@/components/ui/date-picker-input";
import { Plus, Search, Mail, Stamp, Files, X } from "lucide-react";
import { format } from "date-fns";
import { Invoice, INVOICE_STATUSES, statusBadgeClasses, formatCurrency } from "./types";
import { useIntake, assignLines, savedLines } from "./useIntake";
import DivisionSplit, { splitReady, type SplitLine } from "./DivisionSplit";
import { toast } from "sonner";
import InboxMenu from "./InboxMenu";
import { computeLienWaiverStatus, lienWaiverStatusBadgeClasses, lienWaiverStatusLabel, LienWaiverStatus } from "./LienWaiverPanel";
import UploadInvoiceModal from "./UploadInvoiceModal";
import BatchUploadModal from "./BatchUploadModal";
import InvoiceDetailDialog from "./InvoiceDetailDialog";
import { formatProjectLabel } from "@/lib/projectLabel";

const INCOMING = "Incoming";
const IN_A_DRAW = "In a draw";
const EVERYTHING = "everything";
const FINISHED = ["Approved", "Routed for Payment", "Paid"];
const STATUS_OPTIONS = [INCOMING, ...INVOICE_STATUSES, "In Approval", IN_A_DRAW].filter((v, i, a) => a.indexOf(v) === i);

interface Props {
  projectId?: string; // scope to a single project when set
  projectName?: string;
  hideProjectColumn?: boolean;
}

export default function InvoicesTable({ projectId, hideProjectColumn }: Props) {
  const { accessLevel, isConsultant } = useAuth();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [drawn, setDrawn] = useState<Set<string>>(new Set()); // invoices already on a draw
  const [unrouted, setUnrouted] = useState<Set<string>>(new Set()); // added invoices that have no division line yet
  const [suggested, setSuggested] = useState<Record<string, SplitLine[]>>({}); // lines read from their documents
  const [placing, setPlacing] = useState<Record<string, SplitLine[]>>({}); // lines being edited
  const [lienWaiverStatusByInvoice, setLienWaiverStatusByInvoice] = useState<Record<string, LienWaiverStatus>>({});
  const [projects, setProjects] = useState<{ id: string; name: string; hotel_name: string | null }[]>([]);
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

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [from, setFrom] = useState<Date | undefined>(undefined);
  const [to, setTo] = useState<Date | undefined>(undefined);
  const [search, setSearch] = useState("");

  const canUpload = accessLevel !== "view" && !isConsultant;

  // New bills from email and Drive sit at the top of the same list until they are added to a project.
  const intake = useIntake(!projectId && canUpload, () => load());

  const load = useCallback(async () => {
    setLoading(true);
    let q = supabase.from("invoices").select("*, projects(id, name, hotel_name)").order("submitted_at", { ascending: false });
    if (projectId) q = q.eq("project_id", projectId);
    const { data } = await q;
    const invs = (data as Invoice[]) ?? [];
    setInvoices(invs);

    // Invoices whose lines are already on a draw are done with; they leave the working list.
    const onDraws = new Set<string>();
    for (let from = 0; from < 20000; from += 1000) {
      let t = supabase.from("budget_transactions").select("invoice_id").not("draw_id", "is", null).not("invoice_id", "is", null).order("id").range(from, from + 999);
      if (projectId) t = t.eq("project_id", projectId);
      const { data: page } = await t;
      (page ?? []).forEach((r: any) => onDraws.add(r.invoice_id));
      if ((page ?? []).length < 1000) break;
    }
    setDrawn(onDraws);

    const waiting = invs.filter((i) => /^pending/i.test(i.status) && i.source !== "manual").map((i) => i.id);
    if (waiting.length) {
      const { data: lines } = await supabase.from("budget_transactions").select("invoice_id").in("invoice_id", waiting);
      const routed = new Set((lines ?? []).map((l: any) => l.invoice_id));
      const missing = waiting.filter((id) => !routed.has(id));
      setUnrouted(new Set(missing));
      if (missing.length) {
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
    supabase.from("projects").select("id, name, hotel_name").order("name").then(({ data }) => setProjects(data ?? []));
  }, [projectId]);

  const filtered = useMemo(() => {
    return invoices.filter((i) => {
      if (statusFilter === INCOMING) return false;
      // The working list is what still needs someone: once approved (or paid, or on a draw) an invoice falls off.
      // It stays findable by search, under its own status, "In a draw", or "All invoices".
      if (statusFilter === IN_A_DRAW) { if (!drawn.has(i.id)) return false; }
      else if (statusFilter === "all") { if ((FINISHED.includes(i.status) || drawn.has(i.id)) && !search) return false; }
      else if (statusFilter !== EVERYTHING && i.status !== statusFilter) return false;
      if (projectFilter !== "all" && i.project_id !== projectFilter) return false;
      if (from && (!i.invoice_date || new Date(i.invoice_date) < from)) return false;
      if (to && (!i.invoice_date || new Date(i.invoice_date) > to)) return false;
      if (search) {
        const s = search.toLowerCase();
        if (!(i.vendor_name?.toLowerCase().includes(s) || i.invoice_number?.toLowerCase().includes(s))) return false;
      }
      return true;
    });
  }, [invoices, drawn, statusFilter, projectFilter, from, to, search]);

  const placeLines = async (invoiceId: string, lines: SplitLine[]) => {
    try {
      await assignLines(invoiceId, lines);
      toast.success("Placed on its division lines.");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work.");
    }
  };

  const incoming = useMemo(() => {
    if (statusFilter !== "all" && statusFilter !== EVERYTHING && statusFilter !== INCOMING) return [];
    const s = search.toLowerCase();
    return intake.items.filter((i) => {
      if (projectFilter !== "all" && intake.projectFor(i) !== projectFilter) return false;
      if (from && (!i.invoice_date || new Date(i.invoice_date) < from)) return false;
      if (to && (!i.invoice_date || new Date(i.invoice_date) > to)) return false;
      if (s && !((i.vendor ?? "").toLowerCase().includes(s) || (i.invoice_number ?? "").toLowerCase().includes(s))) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intake.items, statusFilter, projectFilter, from, to, search]);

  return (
    <div className="space-y-4">
      {/* Filters bar */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input placeholder="Search vendor or invoice #" className="pl-8 h-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[170px] h-9"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Open invoices</SelectItem>
            <SelectItem value={EVERYTHING}>All invoices</SelectItem>
            {STATUS_OPTIONS.filter((s) => !projectId || s !== INCOMING).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        {!projectId && (
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-[170px] h-9"><SelectValue placeholder="Project" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              {projects.map((p) => <SelectItem key={p.id} value={p.id}>{formatProjectLabel(p.name, p.hotel_name)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <DatePickerInput value={from} onChange={setFrom} placeholder="From" />
        <DatePickerInput value={to} onChange={setTo} placeholder="To" />
        {canUpload && (
          <div className="ml-auto flex items-center gap-2">
            {!projectId && <InboxMenu intake={intake} />}
            <Button variant="outline" onClick={() => setBatchOpen(true)} className="gap-1.5 h-9"><Files className="h-3.5 w-3.5" />Upload Multiple</Button>
            <Button onClick={() => setUploadOpen(true)} className="gap-1.5 h-9"><Plus className="h-3.5 w-3.5" />Upload Invoice</Button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="border rounded-md overflow-x-auto">
        <Table className="min-w-[1000px]">
          <TableHeader>
            <TableRow>
              {!hideProjectColumn && <TableHead>Project</TableHead>}
              <TableHead>Vendor</TableHead>
              <TableHead>Invoice #</TableHead>
              <TableHead className="whitespace-nowrap">Invoice Date</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Division</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Lien Waiver</TableHead>
              {incoming.length > 0 && <TableHead className="w-[1%]" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {incoming.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="py-1.5">
                  <Select value={intake.projectFor(i)} onValueChange={(v) => intake.choose(i, v)} disabled={intake.busy}>
                    <SelectTrigger aria-label="Project" className="h-7 w-[150px] rounded-full border-0 bg-foreground/[0.05] px-3 text-xs shadow-none"><SelectValue placeholder="Choose project…" /></SelectTrigger>
                    <SelectContent>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{formatProjectLabel(p.name, p.hotel_name)}</SelectItem>)}</SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="max-w-[320px] text-xs">
                  <button onClick={() => intake.openPdf(i)} className="block max-w-full truncate text-left font-medium hover:underline" title="Open the invoice">{i.vendor ?? i.file_name}</button>
                  {i.match_note && <span className="block truncate text-[11px] text-muted-foreground" title={i.match_note}>{i.match_note.replace(/ — May already be recorded\./, " ·")}</span>}
                </TableCell>
                <TableCell className="text-xs">{i.invoice_number || "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{i.invoice_date ? format(new Date(i.invoice_date), "MMM d, yyyy") : "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-right text-xs">{formatCurrency(i.amount)}</TableCell>
                <TableCell className="py-1.5">
                  <DivisionSplit lines={intake.linesFor(i)} onChange={(l) => intake.setLines(i, l)} billed={i.amount} reading={intake.isReading(i)} disabled={intake.busy} />
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className="whitespace-nowrap border-amber-300 text-[10px] text-amber-700 dark:text-amber-400">{INCOMING}</Badge>
                </TableCell>
                <TableCell />
                <TableCell className="whitespace-nowrap py-1.5 text-right">
                  <Button size="sm" className="h-7 rounded-full px-3 text-xs" disabled={intake.busy || !intake.projectFor(i) || intake.isReading(i) || !splitReady(intake.linesFor(i))} onClick={() => intake.add(i)}>Add</Button>
                  <button aria-label="Dismiss" title="Dismiss" disabled={intake.busy} onClick={() => intake.dismiss(i)}
                    className="ml-1 rounded-full p-1 align-middle text-foreground/50 hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50">
                    <X className="h-4 w-4" />
                  </button>
                </TableCell>
              </TableRow>
            ))}
            {loading && <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6 text-sm">Loading…</TableCell></TableRow>}
            {!loading && filtered.length === 0 && incoming.length === 0 && <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6 text-sm">No invoices.</TableCell></TableRow>}
            {filtered.map((i) => (
              <TableRow key={i.id} className="cursor-pointer" onClick={() => setSelectedId(i.id)}>
                {!hideProjectColumn && <TableCell className="text-xs">{i.projects ? formatProjectLabel(i.projects.name, i.projects.hotel_name) : "—"}</TableCell>}
                <TableCell className="text-xs font-medium">
                  <span className="flex items-center gap-1.5">
                    {i.vendor_name || "—"}
                    {i.tax_exempt && <Stamp className="h-3 w-3 text-emerald-600 shrink-0" aria-label="Tax exempt" />}
                  </span>
                </TableCell>
                <TableCell className="text-xs">{i.invoice_number || "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{i.invoice_date ? format(new Date(i.invoice_date), "MMM d, yyyy") : "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-right text-xs">{formatCurrency(i.amount)}</TableCell>
                <TableCell className="py-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
                  {unrouted.has(i.id) && canUpload
                    ? <DivisionSplit lines={placing[i.id] ?? suggested[i.id] ?? []} onChange={(l) => setPlacing((p) => ({ ...p, [i.id]: l }))}
                        billed={i.amount} saveLabel="Place on draw" onSave={() => placeLines(i.id, placing[i.id] ?? suggested[i.id] ?? [])} />
                    : <span className="block max-w-[170px] truncate" title={i.budget_line_item ?? ""}>{i.budget_line_item || "—"}</span>}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    <Badge variant="outline" className={`${statusBadgeClasses(i.status)} whitespace-nowrap text-[10px]`} title={i.status}>{i.status.replace(/^Pending — /, "")}</Badge>
                    {i.source === "email" && <Mail className="h-3 w-3 text-muted-foreground" aria-label="Via email" />}
                  </div>
                </TableCell>
                <TableCell>
                  {i.type === "Hard Cost — GC Draw" && (
                    <span className={`${lienWaiverStatusBadgeClasses(lienWaiverStatusByInvoice[i.id] ?? "none")} text-[10px]`}>
                      {lienWaiverStatusLabel(lienWaiverStatusByInvoice[i.id] ?? "none")}
                    </span>
                  )}
                </TableCell>
                {incoming.length > 0 && <TableCell />}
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
