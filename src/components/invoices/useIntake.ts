import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { divisionFor } from "./DivisionPicker";

const db = supabase as any;

export interface IntakeItem {
  id: string;
  project_id: string | null;
  source: "drive" | "gmail";
  status: "possible_duplicate" | "not_in_drive" | "needs_review";
  file_name: string | null;
  link: string | null;
  vendor: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  amount: number | null;
  match_note: string | null;
  mailbox: string | null;
  created_at: string;
}
export interface Inbox { email: string; mine: boolean; last_run_at: string | null; last_error: string | null }
export interface IntakeStatus { configured: boolean; connections: Inbox[] }

async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("google-intake", { body });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}

/** Puts an invoice that has no division line on one, so it can reach the draw's AIA. */
export async function assignDivision(invoiceId: string, number: string) {
  const d = divisionFor(number);
  if (!d) throw new Error("Choose the division line.");
  await call({ action: "division", invoice_id: invoiceId, division: d });
}

const words = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).join(" ");

/** New bills found in email and Drive that aren't in Innsights yet, and what can be done with them. */
export function useIntake(enabled: boolean, onChanged: () => void) {
  const [status, setStatus] = useState<IntakeStatus | null>(null);
  const [items, setItems] = useState<IntakeItem[]>([]);
  const [busy, setBusy] = useState(false);
  // The project chosen for each item before it is added; falls back to the one the scan found.
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [division, setDivision] = useState<Record<string, string>>({});
  // The division each vendor has most often been billed to, offered as the starting choice.
  const [usual, setUsual] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!enabled) return;
    (async () => {
      const counts: Record<string, Record<string, number>> = {};
      for (let from = 0; from < 10000; from += 1000) {
        const { data } = await db.from("budget_transactions").select("payee, division_number").not("division_number", "is", null).order("id").range(from, from + 999);
        for (const t of data ?? []) {
          const k = words(t.payee);
          if (k) counts[k] = { ...counts[k], [t.division_number]: (counts[k]?.[t.division_number] ?? 0) + 1 };
        }
        if ((data ?? []).length < 1000) break;
      }
      const best: Record<string, string> = {};
      for (const [k, c] of Object.entries(counts)) best[k] = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0];
      setUsual(best);
    })().catch(() => {});
  }, [enabled]);

  const load = useCallback(async () => {
    if (!enabled) return;
    // Anything already recorded since the last look leaves the list before it is shown.
    try { await call({ action: "refile" }); } catch { /* the list still loads */ }
    const { data } = await db.from("intake_items").select("*")
      .in("status", ["possible_duplicate", "needs_review", "not_in_drive"])
      .order("created_at", { ascending: false }).limit(500);
    setItems(data ?? []);
    try { setStatus(await call({ action: "status" })); } catch { setStatus(null); }
  }, [enabled]);

  useEffect(() => {
    load();
    // Connecting happens in another tab, so refresh when this one is back in view.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const result = await call(body);
      if (body.action === "scan" && result.more) toast.info("More files to read. Check again to continue.");
      if (body.action === "add") { toast.success("Added. It's waiting for review under that project."); onChanged(); }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work.");
    }
    await load();
    setBusy(false);
  };

  const connect = async () => {
    const tab = window.open("", "_blank"); // opened on the click so it isn't blocked
    try {
      const { url } = await call({ action: "connect" });
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (e) {
      tab?.close();
      toast.error(e instanceof Error ? e.message : "Couldn't start the Google connection.");
    }
  };

  /** Opens the emailed PDF itself; the Gmail link only works for someone signed in to that inbox. */
  const openPdf = async (i: IntakeItem) => {
    if (i.source !== "gmail") { if (i.link) window.open(i.link, "_blank", "noreferrer"); return; }
    const tab = window.open("", "_blank");
    try {
      const { pdf } = await call({ action: "pdf", id: i.id });
      const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      if (tab) tab.location.href = url;
      else window.open(url, "_blank");
    } catch (e) {
      tab?.close();
      toast.error(e instanceof Error ? e.message : "Couldn't open the invoice.");
    }
  };

  const projectFor = (i: IntakeItem) => chosen[i.id] ?? i.project_id ?? "";
  const choose = (i: IntakeItem, project: string) => setChosen((c) => ({ ...c, [i.id]: project }));
  const divisionOf = (i: IntakeItem) => division[i.id] ?? usual[words(i.vendor)] ?? "";
  const chooseDivision = (i: IntakeItem, number: string) => setDivision((d) => ({ ...d, [i.id]: number }));
  const add = (i: IntakeItem) => run({ action: "add", id: i.id, project_id: projectFor(i), division: divisionFor(divisionOf(i)) });
  const dismiss = (i: IntakeItem) => run({ action: "dismiss", id: i.id });

  return { status, items, busy, run, connect, openPdf, projectFor, choose, divisionOf, chooseDivision, add, dismiss };
}

export type Intake = ReturnType<typeof useIntake>;
