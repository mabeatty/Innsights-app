import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { ChecklistItem, DrawCycle } from "@/components/draws/drawLogic";
import { mergeActivity, type ActivityEvent, type CpTask } from "./summaryLogic";

const db = supabase as any;

export interface SummaryData {
  draw: DrawCycle | null;
  waivers: { id: string; vendor: string; current_status: string; prior_status: string }[];
  flags: { id: string; title: string; severity: string; status: string; created_at: string }[];
  pendingInvoices: { id: string; status: string; amount: number | null; budget_line_item: string | null }[];
  changeOrders: { status: string; co_number: string | number | null }[];
  tasks: CpTask[];
  opening: string | null;
  activity: ActivityEvent[];
  signals: ScheduleSignal[];
}

export interface ScheduleSignal {
  id: string; summary: string; item_name: string | null; task_id: string | null; delay_days: number | null;
  new_date: string | null; email_link: string | null; email_at: string | null; confidence: string;
}

const EMPTY: SummaryData = {
  draw: null, waivers: [], flags: [], pendingInvoices: [], changeOrders: [], tasks: [], opening: null, activity: [], signals: [],
};

/** A failed lookup leaves its panel empty instead of breaking the whole page. */
async function rows<T = any>(query: PromiseLike<{ data: any; error: any }>): Promise<T[]> {
  try {
    const { data, error } = await query;
    if (error) { console.warn("project summary lookup", error.message); return []; }
    return (data ?? []) as T[];
  } catch (e) {
    console.warn("project summary lookup", e);
    return [];
  }
}

const short = (s: unknown, n = 48) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function useProjectSummary(projectId: string) {
  const [data, setData] = useState<SummaryData>(EMPTY);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [drawRows, pendingInvoices, changeOrders, tasks, info, signals] = await Promise.all([
      rows<DrawCycle>(db.from("draw_cycles").select("*").eq("project_id", projectId).order("draw_number", { ascending: false }).limit(1)),
      rows(db.from("invoices").select("id, status, amount, budget_line_item").eq("project_id", projectId).in("status", ["In Approval", "Pending — Needs Review"])),
      rows(db.from("change_orders").select("status, co_number, description, created_at").eq("project_id", projectId)),
      rows<CpTask>(db.from("critical_path_tasks").select("id, task_name, start_date, end_date, is_critical, status").eq("project_id", projectId)),
      rows(db.from("project_info").select("target_opening_date").eq("project_id", projectId).limit(1)),
      rows<ScheduleSignal>(db.from("schedule_signals").select("id, summary, item_name, task_id, delay_days, new_date, email_link, email_at, confidence").eq("project_id", projectId).eq("status", "open").order("email_at", { ascending: false }).limit(20)),
    ]);
    const draw = drawRows[0] ?? null;

    const [waivers, flags] = draw
      ? await Promise.all([
          rows(db.from("draw_waivers").select("id, vendor, current_status, prior_status").eq("draw_cycle_id", draw.id)),
          rows(db.from("draw_flags").select("id, title, severity, status, created_at").eq("draw_cycle_id", draw.id).eq("status", "open")),
        ])
      : [[], []];

    // Recent activity: a handful of sources, merged newest first.
    const [audit, flagEvents, followups, contracts, cleared] = await Promise.all([
      rows(db.from("invoice_audit_trail").select("action, created_at, invoices!inner(vendor_name, project_id)").eq("invoices.project_id", projectId).order("created_at", { ascending: false }).limit(12)),
      rows(db.from("draw_flag_events").select("kind, created_at, draw_flags!inner(title, draw_cycles!inner(project_id))").eq("draw_flags.draw_cycles.project_id", projectId).order("created_at", { ascending: false }).limit(10)),
      rows(db.from("draw_followups").select("id, sent_by, sent_to, subject, sent_at, draw_cycles!inner(project_id)").eq("draw_cycles.project_id", projectId).order("sent_at", { ascending: false }).limit(8)),
      rows(db.from("contracts").select("id, contract_type, scope_summary, created_at").eq("project_id", projectId).order("created_at", { ascending: false }).limit(6)),
      rows(db.from("invoices").select("id, vendor_name, qb_cleared_date").eq("project_id", projectId).not("qb_cleared_date", "is", null).order("qb_cleared_date", { ascending: false }).limit(6)),
    ]);

    const flagWord: Record<string, string> = { raised: "Flag raised", resolved: "Flag resolved", reopened: "Flag reopened", comment: "Note on flag", claude: "Note on flag" };
    const activity = mergeActivity([
      audit.filter((a: any) => !String(a.action).startsWith("Edited")).map((a: any, i: number) => ({
        key: `a${i}${a.created_at}`, at: a.created_at, text: `${a.action}: ${short(a.invoices?.vendor_name)}`,
      })),
      flagEvents.map((e: any, i: number) => ({
        key: `e${i}${e.created_at}`, at: e.created_at, text: `${flagWord[e.kind] ?? "Flag update"}: ${short(e.draw_flags?.title)}`,
      })),
      followups.map((f: any) => ({
        key: `f${f.id}`, at: f.sent_at, text: `${f.sent_by || "Someone"} emailed ${short((f.sent_to ?? []).join(", "), 28)}: ${short(f.subject, 36)}`,
      })),
      contracts.map((c: any) => ({
        key: `c${c.id}`, at: c.created_at, text: `Contract added: ${short(c.scope_summary || c.contract_type)}`,
      })),
      (changeOrders as any[]).filter((c) => c.created_at).map((c, i) => ({
        key: `co${i}${c.created_at}`, at: c.created_at, text: `Change order ${c.co_number ?? ""} ${String(c.status).toLowerCase()}`.replace("  ", " "),
      })),
      cleared.map((c: any) => ({ key: `p${c.id}`, at: c.qb_cleared_date, text: `Payment cleared: ${short(c.vendor_name)}` })),
    ]);

    setData({
      draw: draw ? { ...draw, checklist: (draw.checklist ?? []) as ChecklistItem[] } : null,
      waivers, flags, pendingInvoices, changeOrders, tasks,
      opening: (info[0] as any)?.target_opening_date ?? null,
      activity, signals,
    });
    setLoading(false);
  }, [projectId]);

  useEffect(() => { setLoading(true); void load(); }, [load]);

  return { data, loading, reload: load };
}
