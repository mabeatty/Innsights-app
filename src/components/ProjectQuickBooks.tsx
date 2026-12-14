import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Plus, Trash2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

/**
 * Project Info section: the QuickBooks Online company for this project's entity.
 * One company per project; the QuickBooks sign-in itself happens on Intuit's page.
 */
export default function ProjectQuickBooks({ projectId }: { projectId: string }) {
  const [conn, setConn] = useState<{ id: string; company_name: string | null; updated_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exceptions, setExceptions] = useState<{ id: string; kind: string; detail: string | null }[]>([]);

  const load = useCallback(async () => {
    const { data } = await (supabase as any)
      .from("quickbooks_connections").select("id, company_name, updated_at").eq("project_id", projectId).maybeSingle();
    setConn(data ?? null);
    const { data: ex } = await (supabase as any)
      .from("qb_sync_exceptions").select("id, kind, detail").eq("project_id", projectId).is("resolved_at", null).order("detected_at", { ascending: false });
    setExceptions(ex ?? []);
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const connect = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("quickbooks-auth-url", { body: { project_id: projectId } });
    setBusy(false);
    if (error || !data?.auth_url) { toast.error("Failed to start QuickBooks connection."); return; }
    window.location.href = data.auth_url;
  };

  const syncNow = async () => {
    setSyncing(true);
    const { data, error } = await supabase.functions.invoke("quickbooks-sync-payments", { body: { project_id: projectId } });
    setSyncing(false);
    const err = error?.message || data?.projects?.[0]?.error;
    if (err) toast.error(`QuickBooks sync: ${err}`);
    else toast.success(`Synced ${data?.projects?.[0]?.updated ?? 0} invoice(s) from QuickBooks.`);
    load();
  };

  const disconnect = async () => {
    const { error } = await (supabase as any).from("quickbooks_connections").delete().eq("id", conn!.id);
    if (error) toast.error("Failed to disconnect."); else { toast.success("QuickBooks disconnected."); load(); }
  };

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-muted-foreground">QuickBooks</h3>
      <div className="border rounded-md bg-card p-4 flex items-center justify-between gap-3">
        {conn ? (
          <>
            <div>
              <p className="text-sm font-medium">{conn.company_name || "QuickBooks company"}</p>
              <p className="text-xs text-muted-foreground">This project's books. Connected {new Date(conn.updated_at).toLocaleDateString()}.</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="default" className="text-xs">Connected</Badge>
              <Button variant="outline" size="sm" className="gap-1.5" onClick={syncNow} disabled={syncing}>
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} /> Sync payments
              </Button>
              <Button variant="outline" size="sm" className="text-destructive" onClick={disconnect}><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Connect the QuickBooks Online company for this project's entity. Sign in with a QuickBooks admin for that company.</p>
            <Button size="sm" className="gap-1.5 shrink-0" onClick={connect} disabled={busy}><Plus className="h-3.5 w-3.5" /> Connect QuickBooks</Button>
          </>
        )}
      </div>
      {conn && exceptions.length > 0 && (
        <div className="border border-amber-200 bg-amber-50 rounded-md p-3 space-y-1">
          <p className="text-xs font-medium text-amber-800">{exceptions.length} QuickBooks item{exceptions.length === 1 ? "" : "s"} to look at</p>
          {exceptions.map((e) => <p key={e.id} className="text-xs text-amber-800">• {e.detail}</p>)}
        </div>
      )}
    </section>
  );
}
