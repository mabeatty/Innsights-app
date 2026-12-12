import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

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

/** New bills found in email and Drive that aren't in Innsights yet, and what can be done with them. */
export function useIntake(enabled: boolean, onChanged: () => void) {
  const [status, setStatus] = useState<IntakeStatus | null>(null);
  const [items, setItems] = useState<IntakeItem[]>([]);
  const [busy, setBusy] = useState(false);
  // The project chosen for each item before it is added; falls back to the one the scan found.
  const [chosen, setChosen] = useState<Record<string, string>>({});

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
  const add = (i: IntakeItem) => run({ action: "add", id: i.id, project_id: projectFor(i) });
  const dismiss = (i: IntakeItem) => run({ action: "dismiss", id: i.id });

  return { status, items, busy, run, connect, openPdf, projectFor, choose, add, dismiss };
}

export type Intake = ReturnType<typeof useIntake>;
