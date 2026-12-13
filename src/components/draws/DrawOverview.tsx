import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { format, parseISO } from "date-fns";
import { Check, ExternalLink, Link2, Mail, Plus, X } from "lucide-react";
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
import {
  STAGES, bySeverity, moveToStage, nextMonthEnd, presetChecklist, checklistRow, rollWaivers, stageIndex, waiverProgress,
  type ChecklistItem, type DrawCycle, type DrawFlag, type DrawWaiver, type Severity, type StageKey, type WaiverStatus,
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
  const [loading, setLoading] = useState(true);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [cycleId, setCycleId] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [showSettled, setShowSettled] = useState(false);
  const [flagForm, setFlagForm] = useState<{ title: string; detail: string; owner: string; severity: Severity } | null>(null);
  const [newItem, setNewItem] = useState("");
  const [newVendor, setNewVendor] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<DraftTarget | null>(null);
  const [openFlag, setOpenFlag] = useState<string | null>(null);
  // The control for adding a project sits beside the page tabs, which belong to the page above.
  const [tabsAside, setTabsAside] = useState<HTMLElement | null>(null);
  useEffect(() => { setTabsAside(document.getElementById("accounting-tabs-aside")); }, []);

  const load = useCallback(async () => {
    const [p, c, f, w] = await Promise.all([
      db.from("projects").select("id, name, show_on_draws").order("name"),
      db.from("draw_cycles").select("*").order("draw_number", { ascending: false }),
      db.from("draw_flags").select("*"),
      db.from("draw_waivers").select("*").order("sort_order"),
    ]);
    if (p.error || c.error || f.error || w.error) toast.error("Failed to load draws.");
    setProjects(p.data ?? []);
    setCycles(c.data ?? []);
    setFlags(f.data ?? []);
    setWaivers(w.data ?? []);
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
      project_id: pid, draw_number: number, stage: "prepped", stage_dates: { prepped: today() },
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
      stage: "prepped",
      stage_dates: { prepped: today() },
      checklist: presetChecklist(last.draw_number + 1),
    }).select("id").single();
    if (error) toast.error("Could not start the next draw.");
    else {
      const rows = rollWaivers(waivers.filter((w) => w.draw_cycle_id === last.id))
        .map((w) => ({ ...w, draw_cycle_id: data.id }));
      if (rows.length) await save(db.from("draw_waivers").insert(rows));
      setCycleId(data.id);
    }
    await load();
    setBusy(false);
  };

  const setStage = async (stage: StageKey) => {
    // "Funded" means money has arrived. Never record it without saying who confirmed it and how.
    if (stage === "funded") {
      const source = window.prompt("Funded means the money has arrived. Who confirmed it, and how? (e.g. 'Jamie Taylor email Dec 8' or 'wire seen in account')");
      if (!source?.trim()) return;
      const items = (cycle.checklist ?? []).map((c: ChecklistItem) =>
        c.label === "Funding confirmed" ? { ...c, done: true, at: today(), note: `${source.trim()} (recorded by you)` } : c);
      await save(db.from("draw_cycles").update({ checklist: items }).eq("id", cycle.id));
    }
    const ok = await save(db.from("draw_cycles").update({ stage, stage_dates: moveToStage(cycle.stage_dates, stage, today()) }).eq("id", cycle.id));
    // Funded is one fact: the draw's record in Draw History says Approved too, so the two never disagree.
    if (ok && stage === "funded") {
      await db.from("draw_history").update({ status: "Approved" })
        .eq("project_id", cycle.project_id).eq("draw_number", cycle.draw_number).eq("status", "Submitted");
    }
    // A stage change is a good moment for the automatic review to look again.
    if (ok) supabase.functions.invoke("review-draws", { body: {} }).then(() => load());
  };

  const saveChecklist = (checklist: ChecklistItem[]) =>
    save(db.from("draw_cycles").update({ checklist }).eq("id", cycle.id));

  const addFlag = async () => {
    if (!flagForm?.title.trim()) return;
    const ok = await save(db.from("draw_flags").insert({
      draw_cycle_id: cycle.id, title: flagForm.title.trim(), detail: flagForm.detail.trim() || null,
      owner: flagForm.owner.trim() || null, severity: flagForm.severity,
    }));
    if (ok) setFlagForm(null);
  };

  const cycleWaivers = cycle ? waivers.filter((w) => w.draw_cycle_id === cycle.id) : [];
  const progress = waiverProgress(cycleWaivers);
  const linkWaiver = (w: DrawWaiver) => {
    const url = window.prompt(`Link to ${w.vendor}'s signed waiver (a Drive link)`, w.document_url ?? "");
    if (url === null) return;
    save(db.from("draw_waivers").update({ document_url: url.trim() || null }).eq("id", w.id));
  };
  const allFlags = selectedProject ? projectFlags(selectedProject.id) : [];
  const shownFlags = allFlags.filter((f) => showResolved || f.status === "open");
  const resolvedCount = allFlags.filter((f) => f.status === "resolved").length;
  const checkCtx = cycle ? {
    stage: cycle.stage,
    openBlockers: allFlags.filter((f) => f.status === "open" && f.severity === "blocker" && f.draw_cycle_id === cycle.id).length,
    waivers: waivers.filter((w) => w.draw_cycle_id === cycle.id),
  } : null;
  const rows = cycle && checkCtx ? cycle.checklist.map((item, i) => ({ item, i, ...checklistRow(item, checkCtx) })) : [];
  const done = rows.filter((r) => r.done).length;

  // Statuses are kept up to date by the waiver scan; this is only for the odd correction, so it reads as plain text until touched.
  const waiverSelect = (w: DrawWaiver, field: "prior_status" | "current_status") => (
    <Select value={w[field]} disabled={!canEdit} onValueChange={(v) => save(db.from("draw_waivers").update({ [field]: v }).eq("id", w.id))}>
      <SelectTrigger aria-label={`${w.vendor} ${field === "prior_status" ? "prior" : "current"} waiver`}
        className={cn("h-7 w-auto gap-1 rounded-md border-0 bg-transparent px-2 text-sm shadow-none hover:bg-foreground/[0.05] disabled:opacity-100 [&>svg]:opacity-0 group-hover:[&>svg]:opacity-60", WAIVER_STYLE[w[field]])}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(WAIVER_LABEL).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
      </SelectContent>
    </Select>
  );

  // Only vendors that still need something are listed; finished and not-applicable ones fold away.
  const needsAttention = (w: DrawWaiver) => [w.prior_status, w.current_status].some((v) => v === "missing" || v === "issue");
  const attention = cycleWaivers.filter(needsAttention);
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-base font-semibold text-foreground">{selectedProject.name}</h2>
              <Select value={cycle.id} onValueChange={setCycleId}>
                <SelectTrigger aria-label="Draw" className="h-8 w-auto gap-2 rounded-full border-0 bg-foreground/[0.05] px-3 text-sm shadow-none"><SelectValue /></SelectTrigger>
                <SelectContent>{history.map((c) => <SelectItem key={c.id} value={c.id}>Draw {c.draw_number}</SelectItem>)}</SelectContent>
              </Select>
              <span className="text-sm text-muted-foreground">
                {cycle.period_to ? `Period to ${format(parseISO(cycle.period_to), "MMM d, yyyy")} · ` : ""}{money(cycle.amount)}
              </span>
            </div>
            {canEdit && <Button variant="ghost" size="sm" className="rounded-full text-muted-foreground hover:text-foreground" disabled={busy} onClick={startNextDraw}><Plus className="mr-1 h-4 w-4" />Draw {history[0].draw_number + 1}</Button>}
          </div>

          {/* Where the draw stands: one slim row, in the same pill style as the page tabs. Dates show on hover and on the current step. */}
          <ol className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-foreground/[0.05] p-1">
            {STAGES.map((s, i) => {
              const at = stageIndex(cycle.stage);
              const when = i <= at ? day(cycle.stage_dates[s.key]) : "";
              return (
                <li key={s.key}>
                  <button
                    disabled={!canEdit}
                    aria-current={i === at ? "step" : undefined}
                    title={when ? `${s.label} · ${when}` : s.label}
                    onClick={() => setStage(s.key)}
                    className={cn("inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm transition-colors",
                      i === at ? "bg-primary font-medium text-primary-foreground" : i < at ? "text-foreground enabled:hover:bg-foreground/[0.06]" : "text-muted-foreground enabled:hover:text-foreground")}
                  >
                    {i < at && <Check className="h-3.5 w-3.5 text-muted-foreground" />}
                    {s.label}
                    {i === at && when && <span className="text-xs opacity-80">{when}</span>}
                  </button>
                </li>
              );
            })}
          </ol>

          <Section
            title={`Open flags (${allFlags.length - resolvedCount})`}
            aside={
              <div className="flex items-center gap-2">
                {resolvedCount > 0 && <Button variant="ghost" size="sm" onClick={() => setShowResolved((v) => !v)}>{showResolved ? "Hide" : "Show"} resolved ({resolvedCount})</Button>}
                {canEdit && <Button size="sm" variant="outline" onClick={() => setFlagForm({ title: "", detail: "", owner: "", severity: "warning" })}><Plus className="mr-1 h-4 w-4" />Add flag</Button>}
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
                      <p className="mt-1 text-xs text-muted-foreground">{[f.owner && `Owner: ${f.owner}`, from && `Draw ${from.draw_number}`, f.source === "auto" && "Found by automatic review"].filter(Boolean).join(" · ")}</p>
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
                        <th className="px-2 py-2 text-left text-xs font-medium">Draw {cycle.draw_number - 1}</th>
                        <th className="px-2 py-2 text-left text-xs font-medium">Draw {cycle.draw_number}</th>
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
                          </td>
                          <td className="px-2 py-2">{waiverSelect(w, "prior_status")}</td>
                          <td className="px-2 py-2">{waiverSelect(w, "current_status")}</td>
                          <td className="whitespace-nowrap px-2 py-2 text-right">
                            {canEdit && needsAttention(w) && (
                              <Button variant="ghost" size="icon" className="h-8 w-8" title="Draft email" aria-label={`Draft email about ${w.vendor}`}
                                onClick={() => setDraft({ projectId: selectedProject.id, waiverId: w.id, vendor: w.vendor, label: `${w.vendor} lien waivers` })}>
                                <Mail className="h-4 w-4" />
                              </Button>
                            )}
                            {canEdit && (
                              <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                                <Button variant="ghost" size="icon" className="h-8 w-8" title={w.document_url ? "Change waiver link" : "Link signed waiver"} aria-label={`Link ${w.vendor}'s signed waiver`} onClick={() => linkWaiver(w)}>
                                  <Link2 className="h-4 w-4" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove ${w.vendor}`} onClick={() => window.confirm(`Remove ${w.vendor} from this draw's waivers?`) && save(db.from("draw_waivers").delete().eq("id", w.id))}><X className="h-4 w-4" /></Button>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {cycleWaivers.length === 0 && <tr><td colSpan={4} className="px-4 py-4 text-muted-foreground">No vendors listed yet. They're added as invoices come in.</td></tr>}
                      {cycleWaivers.length > 0 && attention.length === 0 && !showSettled && <tr><td colSpan={4} className="px-4 py-4 text-muted-foreground">Nothing outstanding.</td></tr>}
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
                {canEdit && (
                  <form className="flex gap-2 border-t p-3" onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newVendor.trim()) return;
                    if (await save(db.from("draw_waivers").insert({ draw_cycle_id: cycle.id, vendor: newVendor.trim(), sort_order: cycleWaivers.length }))) setNewVendor("");
                  }}>
                    <Input value={newVendor} onChange={(e) => setNewVendor(e.target.value)} placeholder="Add a vendor by hand (usually not needed)" className="h-8 border-0 bg-transparent shadow-none" />
                    {newVendor.trim() && <Button type="submit" size="sm" variant="outline">Add</Button>}
                  </form>
                )}
              </Section>
            </div>

            <div className="xl:col-span-2">
              <Section title="Pre-submission checklist" aside={<span className="text-xs text-muted-foreground">{done} of {rows.length} done</span>}>
                <ul className="divide-y">
                  {rows.map(({ item, i, auto, done: isDone, note }) => (
                    <li key={`${item.label}-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                      <Checkbox
                        id={`check-${i}`} className="mt-0.5" checked={isDone} disabled={!canEdit || auto}
                        onCheckedChange={(v) => saveChecklist(cycle.checklist.map((c, j) => j === i ? { ...c, done: v === true, at: v === true ? today() : undefined } : c))}
                      />
                      <label htmlFor={`check-${i}`} className="min-w-0 flex-1 text-sm text-foreground">
                        {item.label}
                        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
                      </label>
                      <span className="text-xs text-muted-foreground">{auto ? "Automatic" : isDone ? day(item.at) : ""}</span>
                    </li>
                  ))}
                </ul>
                {canEdit && (
                  <form className="flex gap-2 border-t p-3" onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newItem.trim()) return;
                    if (await saveChecklist([...cycle.checklist, { label: newItem.trim(), done: false }])) setNewItem("");
                  }}>
                    <Input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Add an item" className="h-8" />
                    <Button type="submit" size="sm" variant="outline">Add</Button>
                  </form>
                )}
              </Section>
            </div>
          </div>
        </>
      )}

      <DraftEmailDialog target={draft} onClose={() => setDraft(null)} />

      <Dialog open={!!flagForm} onOpenChange={(open) => !open && setFlagForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add flag</DialogTitle></DialogHeader>
          {flagForm && (
            <div className="space-y-3">
              <Input aria-label="Flag title" placeholder="What's wrong or outstanding?" value={flagForm.title} onChange={(e) => setFlagForm({ ...flagForm, title: e.target.value })} />
              <Textarea aria-label="Flag detail" placeholder="Detail (optional)" value={flagForm.detail} onChange={(e) => setFlagForm({ ...flagForm, detail: e.target.value })} />
              <div className="flex gap-3">
                <Input aria-label="Owner" placeholder="Owner" value={flagForm.owner} onChange={(e) => setFlagForm({ ...flagForm, owner: e.target.value })} />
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
