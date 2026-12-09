import { useCallback, useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { ExternalLink, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

const db = supabase as any;

interface Item {
  id: string;
  project_id: string | null;
  source: "drive" | "gmail";
  status: "added" | "possible_duplicate" | "not_in_drive" | "needs_review";
  file_name: string | null;
  link: string | null;
  vendor: string | null;
  invoice_number: string | null;
  amount: number | null;
  match_note: string | null;
  mailbox: string | null;
  created_at: string;
}
interface Inbox { email: string; mine: boolean; last_run_at: string | null; last_error: string | null }
interface Status { configured: boolean; connections: Inbox[] }

const LABEL = { possible_duplicate: "Possible duplicate", needs_review: "Needs a look", not_in_drive: "Received, not in Drive" };
const money = (n: number | null) => (n == null ? "—" : Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" }));

async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("google-intake", { body });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}

export default function InvoiceIntake({ projects, canEdit }: { projects: { id: string; name: string }[]; canEdit: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await db.from("intake_items").select("*")
      .in("status", ["possible_duplicate", "needs_review", "not_in_drive", "added"])
      .order("created_at", { ascending: false }).limit(500);
    setItems(data ?? []);
    if (canEdit) {
      try { setStatus(await call({ action: "status" })); } catch { setStatus(null); }
    }
  }, [canEdit]);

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

  const inboxes = status?.connections ?? [];
  const lastRun = inboxes.map((c) => c.last_run_at).filter(Boolean).sort().pop();
  const open = items.filter((i) => i.status !== "added");
  const weekAgo = Date.now() - 7 * 86_400_000;
  const added = items.filter((i) => i.status === "added" && Date.parse(i.created_at) > weekAgo).length;
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? "Project unclear";

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Invoice intake</h3>
          <p className="text-xs text-muted-foreground">
            {inboxes.length
              ? `Reading Drive and ${inboxes.length === 1 ? "1 inbox" : `${inboxes.length} inboxes`}${lastRun ? ` · last checked ${format(parseISO(lastRun), "MMM d, h:mm a")}` : ""}${added ? ` · ${added} added this week` : ""}`
              : status && !status.configured ? "Waiting for Google access to be set up." : "No inbox is connected."}
          </p>
          {inboxes.map((c) => (
            <div key={c.email} className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span className="text-foreground">{c.email}</span>
              {c.last_error && <span className="text-destructive">Last check failed: {c.last_error}</span>}
              {canEdit && (
                <button
                  className="underline hover:text-foreground disabled:opacity-50"
                  disabled={busy}
                  onClick={() => window.confirm(`Stop reading ${c.email}?`) && run({ action: "disconnect", email: c.email })}
                >
                  Disconnect
                </button>
              )}
            </div>
          ))}
        </div>
        {canEdit && status && (
          <div className="flex gap-2">
            {inboxes.length > 0 && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "scan" })}>
                <RefreshCw className={`mr-1 h-4 w-4 ${busy ? "animate-spin" : ""}`} />Check now
              </Button>
            )}
            <Button size="sm" variant={inboxes.length ? "outline" : "default"} disabled={!status.configured} onClick={connect}>
              {inboxes.length ? "Connect another inbox" : "Connect Google"}
            </Button>
          </div>
        )}
      </div>
      <ul className="max-h-80 divide-y overflow-y-auto">
        {open.map((i) => (
          <li key={i.id} className="flex items-start gap-3 px-4 py-2.5">
            <span className="mt-0.5 w-40 shrink-0 text-xs font-medium text-amber-700 dark:text-amber-400">{LABEL[i.status as keyof typeof LABEL]}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-foreground">
                {i.vendor ?? i.file_name} {i.invoice_number && <span className="text-muted-foreground">#{i.invoice_number}</span>} · {money(i.amount)}
              </p>
              <p className="text-xs text-muted-foreground">{[projectName(i.project_id), i.mailbox && `via ${i.mailbox}`, i.match_note].filter(Boolean).join(" · ")}</p>
            </div>
            {i.link && (
              <a href={i.link} target="_blank" rel="noreferrer" className="mt-1 text-muted-foreground hover:text-foreground" aria-label={`Open ${i.file_name}`}>
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            {canEdit && i.source === "drive" && <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "add", id: i.id })}>Add</Button>}
            {canEdit && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run({ action: "dismiss", id: i.id })}>Dismiss</Button>}
          </li>
        ))}
        {open.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">Nothing needs attention.</li>}
      </ul>
    </section>
  );
}
