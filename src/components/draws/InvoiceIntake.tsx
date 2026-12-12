import { useCallback, useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { MoreHorizontal, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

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
  invoice_id: string | null;
  created_at: string;
}
interface Inbox { email: string; mine: boolean; last_run_at: string | null; last_error: string | null }
interface Status { configured: boolean; connections: Inbox[] }

const money = (n: number | null) => (n == null ? "—" : Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" }));

async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("google-intake", { body });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}

export default function InvoiceIntake({ projects, canEdit, onChanged }: { projects: { id: string; name: string }[]; canEdit: boolean; onChanged?: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  // The project chosen for each item before it is added; falls back to the one the scan found.
  const [chosen, setChosen] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    // Anything already recorded since the last look leaves the list before it is shown.
    if (canEdit) { try { await call({ action: "refile" }); } catch { /* the list still loads */ } }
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
      if (body.action === "add") toast.success("Added. It's waiting for review under that project.");
      if (body.action === "assign") toast.success("Moved to that project.");
      if (body.action === "add" || body.action === "assign") onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work.");
      // A move that didn't happen shouldn't leave the picker showing the new project.
      if (body.action === "assign") setChosen((c) => { const { [String(body.id)]: _drop, ...rest } = c; return rest; });
    }
    await load();
    setBusy(false);
  };

  /** Opens the emailed PDF itself; the Gmail link only works for someone signed in to that inbox. */
  const openPdf = async (i: Item) => {
    const tab = window.open("", "_blank"); // opened on the click so it isn't blocked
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
  const failing = inboxes.find((c) => c.last_error);
  const open = items.filter((i) => i.status !== "added");
  const weekAgo = Date.now() - 7 * 86_400_000;
  const added = items.filter((i) => i.status === "added" && Date.parse(i.created_at) > weekAgo).length;
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? "Project unclear";
  const projectFor = (i: Item) => chosen[i.id] ?? i.project_id ?? "";
  const recent = items.filter((i) => i.status === "added" && Date.parse(i.created_at) > weekAgo);

  // Adding is not blocked by a prompt: the row already shows any near-match, and the invoice lands in review under its project.
  const add = (i: Item) => run({ action: "add", id: i.id, project_id: projectFor(i) });
  const picker = (i: Item, onChange: (id: string) => void) => (
    <Select value={projectFor(i)} onValueChange={onChange} disabled={busy}>
      <SelectTrigger aria-label="Project" className="h-7 w-[150px] rounded-full border-0 bg-foreground/[0.05] px-3 text-xs shadow-none"><SelectValue placeholder="Choose project…" /></SelectTrigger>
      <SelectContent>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
    </Select>
  );

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Invoice hopper</h3>
          {/* Only said when something needs attention. */}
          {status && !status.configured && <p className="text-xs text-muted-foreground">Waiting for Google access to be set up.</p>}
          {status?.configured && inboxes.length === 0 && <p className="text-xs text-muted-foreground">No inbox is connected.</p>}
          {failing && <p className="truncate text-xs text-destructive">{failing.email} failed to check</p>}
        </div>
        {canEdit && status && (
          <div className="flex shrink-0 items-center gap-1">
            {inboxes.length > 0 && (
              <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} onClick={() => run({ action: "scan" })} aria-label="Check now" title="Check now">
                <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
              </Button>
            )}
            {inboxes.length === 0 ? (
              <Button size="sm" disabled={!status.configured} onClick={connect}>Connect Google</Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Manage inboxes" title="Manage inboxes"><MoreHorizontal className="h-4 w-4" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {inboxes.map((c) => (
                    <DropdownMenuItem
                      key={c.email}
                      disabled={busy}
                      onSelect={() => window.confirm(`Stop reading ${c.email}?`) && run({ action: "disconnect", email: c.email })}
                    >
                      <span className="mr-6">{c.email}</span>
                      <span className="ml-auto text-xs text-muted-foreground">Disconnect</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!status.configured} onSelect={connect}>Connect another inbox</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>
      <ul className="max-h-80 divide-y overflow-y-auto">
        {open.map((i) => (
          <li key={i.id} className="flex items-center gap-3 px-4 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">
                {i.source === "gmail" ? (
                  <button onClick={() => openPdf(i)} className="text-left font-medium hover:underline" title="Open the invoice">{i.vendor ?? i.file_name}</button>
                ) : i.link ? (
                  <a href={i.link} target="_blank" rel="noreferrer" className="font-medium hover:underline" title="Open the invoice">{i.vendor ?? i.file_name}</a>
                ) : (
                  <span className="font-medium">{i.vendor ?? i.file_name}</span>
                )}{" "}
                {i.invoice_number && <span className="text-muted-foreground">#{i.invoice_number}</span>}
                <span className="text-muted-foreground"> · {money(i.amount)}</span>
              </p>
              {/* One quiet line: where it arrived, and why it is still here. */}
              <p className="truncate text-xs text-muted-foreground" title={i.match_note ?? undefined}>
                {[i.mailbox?.split("@")[0], i.match_note?.replace(/ — May already be recorded\./, " ·")].filter(Boolean).join(" · ")}
              </p>
            </div>
            {canEdit && picker(i, (id) => setChosen((c) => ({ ...c, [i.id]: id })))}
            {canEdit && (
              <Button size="sm" className="h-7 rounded-full px-3 text-xs" disabled={busy || !projectFor(i)} onClick={() => add(i)}>Add</Button>
            )}
            {canEdit && (
              <button
                aria-label="Dismiss"
                title="Dismiss"
                disabled={busy}
                onClick={() => run({ action: "dismiss", id: i.id })}
                className="rounded-full p-1 text-foreground/50 hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </li>
        ))}
        {open.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">Nothing needs attention.</li>}
      </ul>
      {recent.length > 0 && (
        <details className="border-t">
          <summary className="cursor-pointer px-4 py-2 text-xs text-muted-foreground">Added this week ({recent.length}) · move one to a different project</summary>
          <ul className="max-h-60 divide-y overflow-y-auto">
            {recent.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-4 py-2">
                <p className="min-w-0 flex-1 truncate text-sm text-foreground">
                  {i.vendor ?? i.file_name} <span className="text-muted-foreground">· {money(i.amount)}</span>
                </p>
                {canEdit ? picker(i, (id) => { setChosen((c) => ({ ...c, [i.id]: id })); run({ action: "assign", id: i.id, project_id: id }); })
                  : <span className="text-xs text-muted-foreground">{projectName(i.project_id)}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
