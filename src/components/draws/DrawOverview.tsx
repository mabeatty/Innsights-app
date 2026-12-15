import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { format, parseISO } from "date-fns";
import { Check, ExternalLink, Mail, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import DraftEmailDialog, { type DraftTarget } from "./DraftEmailDialog";
import FlagThread from "./FlagThread";
import FollowupNote, { type Followup } from "./FollowupNote";
import {
  STAGES, bySeverity, nextMonthEnd, presetChecklist, checklistRow, isRetiredItem, waiverChecklistRows, rollWaivers, stageIndex, waiverProgress, olderOwed, vendorKey, carriedDraw,
  type ChecklistItem, type DrawCycle, type DrawFlag, type DrawWaiver, type Severity, type WaiverStatus,
} from "./drawLogic";

const db = supabase as any;

const money = (n: number | null) =>
  n == null ? "—" : Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (d: string | null | undefined) => (d ? format(parseISO(d), "MMM d") : "");
const today = () => format(new Date(), "yyyy-MM-dd");

const SEVERITY_STYLE: Record<Severity, string> = {
  blocker: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
  warning: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  waiting: "bg-muted text-muted-foreground",
};
const WAIVER_LABEL: Record<WaiverStatus, string> = { received: "Received", missing: "Missing", issue: "Issue", na: "N/A" };
const WAIVER_STYLE: Record<WaiverStatus, string> = {
  received: "text-green-700 dark:text-green-400",
  missing: "text-amber-700 dark:text-amber-400",
  issue: "text-red-700 dark:text-red-400",
  na: "text-muted-foreground",
};

interface Project { id: string; name: string; show_on_draws: boolean }

/** Adds a waiver row for each lienable payee on an open draw, so the list never has to be built by hand. */
function WaiverSync({ cycleId, onAdded }: { cycleId: string; onAdded: () => void }) {
  useEffect(() => {
    let live = true;
    db.rpc("sync_draw_waivers", { p_cycle_id: cycleId }).then(({ data }: { data: number | null }) => {
      if (live && data) onAdded();
    });
    return () => { live = false; };
  }, [cycleId, onAdded]);
  return null;
}

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-4">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export default function DrawOverview() {
  const { accessLevel, isConsultant } = useAuth();
  const canEdit = accessLevel !== "view" && !isConsultant;

  const [projects, setProjects] = useState<Project[]>([]);
  const [cycles, setCycles] = useState<DrawCycle[]>([]);
  const [flags, setFlags] = useState<DrawFlag[]>([]);
  const [waivers, setWaivers] = useState<DrawWaiver[]>([]);
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [loading, setLoading] = useState(true);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [cycleId, setCycleId] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [showSettled, setShowSettled] = useState(false);
  const [flagForm, setFlagForm] = useState<{ title: string; detail: string; severity: Severity } | null>(null);
  const [busy, setBusy] = useState(false);
  // Some lenders confirm funding by phone, so the status check never sees an email. This records it by hand.
  const [fundedOn, setFundedOn] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftTarget | null>(null);
  const [openFlag, setOpenFlag] = useState<string | null>(null);
  // The control for adding a project sits beside the page tabs, which belong to the page above.
  const [tabsAside, setTabsAside] = useState<HTMLElement | null>(null);
  useEffect(() => { setTabsAside(document.getElementById("accounting-tabs-aside")); }, []);

  const load = useCallback(async () => {
    const [p, c, f, w, fu] = await Promise.all([
      db.from("projects").select("id, name, show_on_draws").order("name"),
      db.from("draw_cycles").select("*").order("draw_number", { ascending: false }),
      db.from("draw_flags").select("*"),
      db.from("draw_waivers").select("*").order("sort_order"),
      db.from("draw_followups").select("*").order("sent_at", { ascending: false }),
    ]);
    if (p.error || c.error || f.error || w.error) toast.error("Failed to load draws.");
    setProjects(p.data ?? []);
    setCycles(c.data ?? []);
    setFlags(f.data ?? []);
    setWaivers(w.data ?? []);
    setFollowups(fu.data ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  /** Runs a write, reports a failure, and reloads so the screen shows what was saved. */
  const save = async (query: PromiseLike<{ error: unknown }>) => {
    const { error } = await query;
    if (error) toast.error("Save failed.");
    await load();
    return !error;
  };

  if (loading) return <p className="py-4 text-sm text-muted-foreground">Loading draws…</p>;

  // The list shows projects with draws that haven't been taken off it; those come back through "Add a project…".
  const tracked = projects.filter((p) => p.show_on_draws && cycles.some((c) => c.project_id === p.id));
  const untracked = projects.filter((p) => !tracked.includes(p));
  const latest = (pid: string) => cycles.find((c) => c.project_id === pid)!;
  // A flag stays on its project until resolved, even after the next draw starts.
  const projectFlags = (pid: string) => {
    const ids = new Set(cycles.filter((c) => c.project_id === pid).map((c) => c.id));
    return flags.filter((f) => ids.has(f.draw_cycle_id)).sort(bySeverity);
  };

  const removeFromList = async (pid: string) => {
    if (await save(db.from("projects").update({ show_on_draws: false }).eq("id", pid))) {
      if (projectId === pid) setProjectId(null);
      toast.success("Removed from the list. Its draws are kept.");
    }
  };

  const startTracking = async (pid: string) => {
    // A project taken off the list that still has draws just comes back; only a new one gets a first draw.
    if (cycles.some((c) => c.project_id === pid)) {
      await save(db.from("projects").update({ show_on_draws: true }).eq("id", pid));
      setProjectId(pid);
      setCycleId(null);
      return;
    }
    const { data } = await db.from("draw_history").select("draw_number").eq("project_id", pid)
      .order("draw_number", { ascending: false }).limit(1);
    const number = (data?.[0]?.draw_number ?? 0) + 1;
    await save(db.from("draw_cycles").insert({
      project_id: pid, draw_number: number, stage: "amy", stage_dates: { amy: today() },
      checklist: presetChecklist(number),
    }));
    setProjectId(pid);
    setCycleId(null);
  };

  const selectedProject = tracked.find((p) => p.id === projectId) ?? tracked[0];
  const history = selectedProject ? cycles.filter((c) => c.project_id === selectedProject.id) : [];
  const cycle = history.find((c) => c.id === cycleId) ?? history[0];

  const startNextDraw = async () => {
    const last = history[0];
    setBusy(true);
    const { data, error } = await db.from("draw_cycles").insert({
      project_id: last.project_id,
      draw_number: last.draw_number + 1,
      period_to: last.period_to ? nextMonthEnd(last.period_to) : null,
      stage: "amy",
      stage_dates: { amy: today() },
      checklist: presetChecklist(last.draw_number + 1),
    }).select("id").single();
    if (error) toast.error("Could not start the next draw.");
    else {
      const rows = rollWaivers(waivers.filter((w) => w.draw_cycle_id === last.id), last.draw_number)
        .map((w) => ({ ...w, draw_cycle_id: data.id }));
      if (rows.length) await save(db.from("draw_waivers").insert(rows));
      setCycleId(data.id);
    }
    await load();
    setBusy(false);
  };

  const confirmFunded = async () => {
    if (!cycle || !fundedOn) return;
    setBusy(true);
    const dates = { ...(cycle.stage_dates ?? {}), funded: fundedOn };
    for (const k of ["amy", "approval", "bank"] as const) if (!dates[k]) dates[k] = fundedOn;
    const checklist = (cycle.checklist ?? []).map((i) => /^funding confirmed/i.test(i.label) ? { ...i, done: true, note: "Confirmed by phone" } : i);
    const { error } = await db.from("draw_cycles").update({ stage: "funded", stage_dates: dates, checklist }).eq("id", cycle.id);
    if (error) toast.error("Could not record the funding.");
    else {
      await db.from("draw_history").update({ status: "Approved" }).eq("project_id", cycle.project_id).eq("draw_number", cycle.draw_number).eq("status", "Submitted");
      toast.success(`Draw ${cycle.draw_number} marked funded.`);
      setFundedOn(null);
    }
    await load();
    setBusy(false);
  };

  const addFlag = async () => {
    if (!flagForm?.title.trim()) return;
    const ok = await save(db.from("draw_flags").insert({
      draw_cycle_id: cycle.id, title: flagForm.title.trim(), detail: flagForm.detail.trim() || null,
      severity: flagForm.severity,
    }));
    if (ok) setFlagForm(null);
  };

  const cycleWaivers = cycle ? waivers.filter((w) => w.draw_cycle_id === cycle.id) : [];
  const progress = waiverProgress(cycleWaivers);
  const allFlags = selectedProject ? projectFlags(selectedProject.id) : [];
  const shownFlags = allFlags.filter((f) => showResolved || f.status === "open");
  const resolvedCount = allFlags.filter((f) => f.status === "resolved").length;
  const checkCtx = cycle ? {
    stage: cycle.stage,
    drawNumber: cycle.draw_number,
    lenderSent: (cycle as { stage_evidence?: { lender?: { sent?: boolean } } }).stage_evidence?.lender?.sent === true,
    waivers: waivers.filter((w) => w.draw_cycle_id === cycle.id),
  } : null;
  // Lien waiver rows are rebuilt from the draw's waivers; saved items keep their position in the saved list so they can still be ticked.
  const rows = cycle && checkCtx ? [
    ...waiverChecklistRows(checkCtx).map((r, k) => ({ item: { label: r.label, done: r.done } as ChecklistItem, i: -1 - k, auto: true, done: r.done, note: r.note })),
    // Saved items the status check doesn't track are left out: nothing on this list is ticked by hand.
    ...cycle.checklist.flatMap((item, i) => { const r = checklistRow(item, checkCtx); return r ? [{ item, i, ...r }] : []; }),
  ] : [];
  const done = rows.filter((r) => r.done).length;

  // Statuses are kept up to date by the waiver scan; this is only for the odd correction, so it reads as plain text until touched.
  // Statuses are set only by the waiver scan (inboxes and Drive), so they are shown as plain text with no controls.
  const waiverSelect = (w: DrawWaiver, field: "prior_status" | "current_status") => {
    // A row carried from an earlier draw shows that draw's waiver in its own column, not under the previous draw.
    const carried = field === "prior_status" ? carriedDraw(w.prior_note) : null;
    if (carried != null && cycle && carried < cycle.draw_number - 1) return <span className="px-2 text-sm text-muted-foreground">—</span>;
    return <span className={cn("px-2 text-sm", WAIVER_STYLE[w[field]])}>{WAIVER_LABEL[w[field]]}</span>;
  };

  // Only vendors that still need something are listed; finished and not-applicable ones fold away.
  // Draws before the previous one that still have a waiver owed get a column of their own.
  const older = cycle ? olderOwed(history, waivers, cycle.draw_number) : { draws: [] as number[], byVendor: new Map(), names: new Map() };
  const owedOlder = (vendor: string) => older.byVendor.has(vendorKey(vendor));
  const needsAttention = (w: DrawWaiver) => owedOlder(w.vendor) || [w.prior_status, w.current_status].some((v) => v === "missing" || v === "issue");
  const onList = new Set(cycleWaivers.map((w) => vendorKey(w.vendor)));
  const goneVendors = [...older.byVendor.keys()].filter((k) => !onList.has(k));
  const olderCell = (vendor: string, k: number) => {
    const hit = older.byVendor.get(vendorKey(vendor))?.get(k);
    return hit
      ? <span className={cn("px-2 text-sm", WAIVER_STYLE[hit.status as WaiverStatus])} title={hit.note ?? undefined}>{WAIVER_LABEL[hit.status as WaiverStatus]}</span>
      : <span className="px-2 text-sm text-muted-foreground">—</span>;
  };
  const attention = cycleWaivers.filter(needsAttention);
  // A draw's column drops off once nothing is owed in it (everything received or not applicable); "Show complete" brings it back.
  const owedIn = (field: "prior_status" | "current_status") => cycleWaivers.some((w) => (w[field] === "missing" || w[field] === "issue")
    && !(field === "prior_status" && cycle && (carriedDraw(w.prior_note) ?? cycle.draw_number) < cycle.draw_number - 1));
  const showPrior = showSettled || owedIn("prior_status");
  const showCurrent = showSettled || owedIn("current_status") || !showPrior;
  const waiverCols = 2 + older.draws.length + (showPrior ? 1 : 0) + (showCurrent ? 1 : 0);
  const settled = cycleWaivers.filter((w) => !needsAttention(w));
  const listedWaivers = showSettled ? [...attention, ...settled] : attention;

  return (
    <div className="space-y-8">
      {/* All projects: where each current draw stands */}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="px-4 py-2 text-left text-xs font-medium ">Project</th>
              <th className="w-[46%] px-4 py-2 text-left text-xs font-medium">Progress</th>
              <th className="px-4 py-2 text-right text-xs font-medium ">Open flags</th>
            </tr>
          </thead>
          <tbody>
            {tracked.map((p) => {
              const d = latest(p.id);
              const at = stageIndex(d.stage);
              const open = projectFlags(p.id).filter((f) => f.status === "open");
              const blockers = open.filter((f) => f.severity === "blocker").length;
              return (
                <tr key={p.id}
                  tabIndex={0} role="button" aria-label={`Show ${p.name}`} aria-pressed={selectedProject?.id === p.id}
                  onClick={() => { setProjectId(p.id); setCycleId(null); }}
                  onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setProjectId(p.id); setCycleId(null); } }}
                  className={cn("group cursor-pointer border-b outline-none transition-colors last:border-0 hover:bg-muted/40 focus-visible:bg-muted/60", selectedProject?.id === p.id && "bg-muted/50")}>
                  <td className="px-4 py-3">
                    <span className="font-medium text-foreground">{p.name}</span>
                    <div className="text-xs text-muted-foreground">Draw {d.draw_number} · {money(d.amount)}</div>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex items-baseline gap-2">
                      <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{STAGES[at]?.label}</span>
                      <span className="text-xs text-muted-foreground">{day(d.stage_dates[d.stage])}</span>
                    </div>
                    <div className="mt-2 flex gap-1" role="img" aria-label={`Current stage: ${STAGES[at]?.label}, step ${at + 1} of ${STAGES.length}`}>
                      {STAGES.map((s, i) => (
                        <span key={s.key} title={s.label} className={cn("h-2 flex-1 rounded-full", i <= at ? "bg-primary" : "bg-foreground/10")} />
                      ))}
                    </div>
                  </td>
                  <td className="relative px-4 py-3 text-right">
                    <span className="font-medium">{open.length}</span>
                    {blockers > 0 && <span className={cn("ml-2 rounded-full px-2.5 py-0.5 text-xs", SEVERITY_STYLE.blocker)}>{blockers} blocker{blockers > 1 ? "s" : ""}</span>}
                    {canEdit && (
                      <button
                        aria-label={`Remove ${p.name} from the list`}
                        title="Remove from list"
                        onClick={(e) => { e.stopPropagation(); removeFromList(p.id); }}
                        className="absolute right-1 top-1 rounded p-1 text-foreground/60 opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {tracked.length === 0 && (
              <tr><td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">No draws are being tracked yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {canEdit && untracked.length > 0 && tabsAside && createPortal(
        <Select value="" onValueChange={startTracking}>
          <SelectTrigger
            aria-label="Add a project"
            className="h-11 w-auto gap-2 rounded-full border-0 bg-foreground/[0.05] px-4 text-sm font-medium text-muted-foreground shadow-none hover:text-foreground [&>svg:last-child]:hidden"
          >
            <Plus className="h-4 w-4" /><SelectValue placeholder="Add project" />
          </SelectTrigger>
          <SelectContent align="end">{untracked.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
        </Select>,
        tabsAside,
      )}

      {selectedProject && cycle && (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex items-center gap-3">
              <h2 className="text-base font-semibold text-foreground">{selectedProject.name}</h2>
              <Select value={cycle.id} onValueChange={setCycleId}>
                <SelectTrigger aria-label="Draw" className="h-8 w-auto gap-2 rounded-full border-0 bg-foreground/[0.05] px-3 text-sm shadow-none"><SelectValue /></SelectTrigger>
                <SelectContent>{history.map((c) => <SelectItem key={c.id} value={c.id}>Draw {c.draw_number}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <dl className="flex items-center gap-6 border-l border-foreground/10 pl-6">
              {cycle.period_to && (
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Period ending</dt>
                  <dd className="text-sm font-medium text-foreground">{format(parseISO(cycle.period_to), "MMM d, yyyy")}</dd>
                </div>
              )}
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Draw amount</dt>
                <dd className="text-sm font-medium tabular-nums text-foreground">{money(cycle.amount)}</dd>
              </div>
            </dl>
            <ol className="ml-auto inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-foreground/[0.05] p-1">
              {STAGES.map((s, i) => {
                const at = stageIndex(cycle.stage);
                const when = i <= at ? day(cycle.stage_dates[s.key]) : "";
                return (
                  <li key={s.key}>
                    <span
                      aria-current={i === at ? "step" : undefined}
                      title={when ? `${s.label} · ${when}` : s.label}
                      className={cn("inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm",
                        i === at ? "bg-primary font-medium text-primary-foreground" : i < at ? "text-foreground" : "text-muted-foreground")}
                    >
                      {i < at && <Check className="h-3.5 w-3.5 text-muted-foreground" />}
                      {s.label}
                      {i === at && when && <span className="text-xs opacity-80">{when}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
            {canEdit && cycle.stage !== "funded" && (fundedOn === null
              ? <Button variant="outline" size="sm" className="rounded-full" disabled={busy} onClick={() => setFundedOn(today())}>Confirm funded</Button>
              : (
                <span className="inline-flex items-center gap-2">
                  <Input type="date" aria-label="Date funded" className="h-8 w-40" value={fundedOn} max={today()} onChange={(e) => setFundedOn(e.target.value)} />
                  <Button size="sm" disabled={busy || !fundedOn} onClick={confirmFunded}>Mark funded</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setFundedOn(null)}>Cancel</Button>
                </span>
              ))}
            {canEdit && <Button variant="ghost" size="sm" className="rounded-full text-muted-foreground hover:text-foreground" disabled={busy} onClick={startNextDraw}><Plus className="mr-1 h-4 w-4" />Draw {history[0].draw_number + 1}</Button>}
          </div>


          <Section
            title={`Open flags (${allFlags.length - resolvedCount})`}
            aside={
              <div className="flex items-center gap-2">
                {resolvedCount > 0 && <Button variant="ghost" size="sm" onClick={() => setShowResolved((v) => !v)}>{showResolved ? "Hide" : "Show"} resolved ({resolvedCount})</Button>}
                {canEdit && <Button size="sm" variant="outline" onClick={() => setFlagForm({ title: "", detail: "", severity: "warning" })}><Plus className="mr-1 h-4 w-4" />Add flag</Button>}
              </div>
            }
          >
            <ul className="divide-y">
              {shownFlags.map((f) => {
                const from = history.find((c) => c.id === f.draw_cycle_id);
                return (
                  <li key={f.id} className={cn("flex items-start gap-3 px-4 py-3", f.status === "resolved" && "opacity-60")}>
                    <span className={cn("mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium capitalize", SEVERITY_STYLE[f.severity])}>{f.severity}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">{f.title}</p>
                      {f.detail && <p className="mt-0.5 text-sm text-muted-foreground">{f.detail}</p>}
                      {f.status === "resolved" && f.resolution && <p className="mt-0.5 text-sm text-foreground">Resolved: {f.resolution}</p>}
                      <p className="mt-1 flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">{[from && `Draw ${from.draw_number}`, f.source === "auto" && "Found by automatic review"].filter(Boolean).join(" · ")}<FollowupNote inline items={followups.filter((x) => x.flag_id === f.id)} /></p>
                      {openFlag === f.id && (
                        <FlagThread flag={f} canEdit={canEdit} onChanged={load}
                          onDraftEmail={() => setDraft({ projectId: selectedProject.id, flagId: f.id, label: f.title })} />
                      )}
                    </div>
                    {canEdit && f.status === "open" && (
                      <Button variant="outline" size="sm" onClick={() => setDraft({ projectId: selectedProject.id, flagId: f.id, label: f.title })}>
                        <Mail className="mr-1 h-4 w-4" />Draft email
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setOpenFlag(openFlag === f.id ? null : f.id)}>
                      {openFlag === f.id ? "Close" : f.status === "open" ? "Discuss" : "History"}
                    </Button>
                  </li>
                );
              })}
              {shownFlags.length === 0 && <li className="px-4 py-4 text-sm text-muted-foreground">Nothing open.</li>}
            </ul>
          </Section>

          {canEdit && cycle.stage !== "funded" && <WaiverSync key={cycle.id} cycleId={cycle.id} onAdded={load} />}
          <div className="grid gap-5 xl:grid-cols-5">
            <div className="xl:col-span-3">
              <Section title="Lien waivers" aside={<span className="text-xs text-muted-foreground">{progress.received} of {progress.total} received</span>}>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-xs text-muted-foreground">
                        <th className="px-4 py-2 text-left text-xs font-medium">Vendor</th>
                        {older.draws.map((k) => <th key={k} className="px-2 py-2 text-left text-xs font-medium">Draw {k}</th>)}
                        {showPrior && <th className="px-2 py-2 text-left text-xs font-medium">Draw {cycle.draw_number - 1}</th>}
                        {showCurrent && <th className="px-2 py-2 text-left text-xs font-medium">Draw {cycle.draw_number}</th>}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {listedWaivers.map((w) => (
                        <tr key={w.id} className="group border-b last:border-0">
                          <td className="px-4 py-2">
                            <div className="flex items-baseline gap-2 text-foreground">
                              <span>{w.vendor}</span>
                              <span className="text-xs tabular-nums text-muted-foreground">{money(w.amount)}</span>
                              {w.document_url && (
                                <a href={w.document_url} target="_blank" rel="noopener noreferrer" title="Open signed waiver" aria-label={`Open ${w.vendor}'s signed waiver`} className="self-center text-muted-foreground hover:text-foreground">
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                              {w.prior_document_url && (
                                <a href={w.prior_document_url} target="_blank" rel="noopener noreferrer" title="Open unconditional waiver for the prior draw" aria-label={`Open ${w.vendor}'s unconditional waiver`} className="self-center text-muted-foreground hover:text-foreground">
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                            {[w.prior_note, w.current_note].filter(Boolean).slice(0, 1).map((note) => <div key={note} title={note ?? undefined} className="max-w-[28rem] truncate text-xs text-muted-foreground">{note}</div>)}
                            <FollowupNote items={followups.filter((x) => x.draw_cycle_id === w.draw_cycle_id && x.vendor === w.vendor)} />
                          </td>
                          {older.draws.map((k) => <td key={k} className="px-2 py-2">{olderCell(w.vendor, k)}</td>)}
                          {showPrior && <td className="px-2 py-2">{waiverSelect(w, "prior_status")}</td>}
                          {showCurrent && <td className="px-2 py-2">{waiverSelect(w, "current_status")}</td>}
                          <td className="whitespace-nowrap px-2 py-2 text-right">
                            {canEdit && needsAttention(w) && (
                              <Button variant="ghost" size="icon" className="h-8 w-8" title="Draft email" aria-label={`Draft email about ${w.vendor}`}
                                onClick={() => setDraft({ projectId: selectedProject.id, waiverId: w.id, vendor: w.vendor, label: `${w.vendor} lien waivers` })}>
                                <Mail className="h-4 w-4" />
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                      {goneVendors.map((key) => (
                        <tr key={`gone-${key}`} className="border-b last:border-0">
                          <td className="px-4 py-2">
                            <div className="text-foreground">{older.names.get(key)}</div>
                            <div className="text-xs text-muted-foreground">Not on this draw's list, but still owes an earlier draw</div>
                          </td>
                          {older.draws.map((k) => <td key={k} className="px-2 py-2">{olderCell(older.names.get(key) ?? key, k)}</td>)}
                          {showPrior && <td className="px-2 py-2"><span className="px-2 text-sm text-muted-foreground">—</span></td>}
                          {showCurrent && <td className="px-2 py-2"><span className="px-2 text-sm text-muted-foreground">—</span></td>}
                          <td />
                        </tr>
                      ))}
                      {cycleWaivers.length === 0 && <tr><td colSpan={waiverCols} className="px-4 py-4 text-muted-foreground">No vendors listed yet. They're added as invoices come in.</td></tr>}
                      {cycleWaivers.length > 0 && attention.length === 0 && goneVendors.length === 0 && !showSettled && <tr><td colSpan={waiverCols} className="px-4 py-4 text-muted-foreground">Nothing outstanding.</td></tr>}
                    </tbody>
                  </table>
                </div>
                {settled.length > 0 && (
                  <div className="border-t px-4 py-2">
                    <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowSettled((v) => !v)}>
                      {showSettled ? "Hide" : "Show"} {settled.length} complete or not applicable
                    </button>
                  </div>
                )}
              </Section>
            </div>

            <div className="xl:col-span-2">
              <Section title="Pre-submission checklist" aside={<span className="text-xs text-muted-foreground">{done} of {rows.length} done</span>}>
                <ul className="divide-y">
                  {rows.map(({ item, i, done: isDone, note }) => (
                    <li key={`${item.label}-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                      <Checkbox id={`check-${i}`} className="mt-0.5" checked={isDone} disabled />
                      <label htmlFor={`check-${i}`} className="min-w-0 flex-1 text-sm text-foreground">
                        {item.label}
                        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              </Section>
            </div>
          </div>
        </>
      )}

      <DraftEmailDialog target={draft} onClose={() => setDraft(null)} onSent={load} />

      <Dialog open={!!flagForm} onOpenChange={(open) => !open && setFlagForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add flag</DialogTitle></DialogHeader>
          {flagForm && (
            <div className="space-y-3">
              <Input aria-label="Flag title" placeholder="What's wrong or outstanding?" value={flagForm.title} onChange={(e) => setFlagForm({ ...flagForm, title: e.target.value })} />
              <Textarea aria-label="Flag detail" placeholder="Detail (optional)" value={flagForm.detail} onChange={(e) => setFlagForm({ ...flagForm, detail: e.target.value })} />
              <div className="flex gap-3">
                <Select value={flagForm.severity} onValueChange={(v) => setFlagForm({ ...flagForm, severity: v as Severity })}>
                  <SelectTrigger aria-label="Severity" className="w-[140px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="blocker">Blocker</SelectItem>
                    <SelectItem value="warning">Warning</SelectItem>
                    <SelectItem value="waiting">Waiting</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <DialogFooter><Button onClick={addFlag} disabled={!flagForm?.title.trim()}>Add flag</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
