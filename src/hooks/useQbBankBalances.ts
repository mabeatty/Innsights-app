import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface QbBankAccount { id: string; name: string; subtype: string | null; balance: number }

export interface QbBankBalances {
  loading: boolean;
  refreshing: boolean;
  connected: boolean;
  accounts: QbBankAccount[];
  total: number | null;
  asOf: string | null;
  source: "plaid" | "quickbooks" | null;
  note: string | null;
  error: string | null;
  refresh: () => Promise<void>;
}

// Bank balances for a project, read from the project's own QuickBooks company.
export function useQbBankBalances(projectId: string, enabled = true): QbBankBalances {
  const [loading, setLoading] = useState(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const [connected, setConnected] = useState(false);
  const [accounts, setAccounts] = useState<QbBankAccount[]>([]);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [source, setSource] = useState<"plaid" | "quickbooks" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.functions.invoke("quickbooks-bank-balances", { body: { project_id: projectId } });
    if (err || data?.error) {
      setError(data?.error ?? err?.message ?? "Could not load balances");
    } else {
      setError(null);
      setConnected(!!data?.connected);
      setAccounts(data?.accounts ?? []);
      setAsOf(data?.as_of ?? null);
      setSource(data?.source ?? null);
      setNote(data?.note ?? null);
    }
  }, [projectId]);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [enabled, load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const total = connected && accounts.length > 0 ? accounts.reduce((s, a) => s + a.balance, 0) : null;
  return { loading, refreshing, connected, accounts, total, asOf, source, note, error, refresh };
}
