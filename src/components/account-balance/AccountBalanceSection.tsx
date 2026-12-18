import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { RefreshCw, Landmark } from "lucide-react";
import { useQbBankBalances } from "@/hooks/useQbBankBalances";

interface Props {
  projectId: string;
}

const fmtCurrency = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

const fmtTimestamp = (ts: string) =>
  new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Bank balances for the project, taken from the project's QuickBooks company.
export default function AccountBalanceSection({ projectId }: Props) {
  const { loading, refreshing, connected, accounts, total, asOf, source, note, error, refresh } = useQbBankBalances(projectId);

  if (loading) return <p className="text-sm text-muted-foreground">Loading account balances…</p>;

  if (!connected) {
    return (
      <Card className="border-dashed">
        <CardContent className="py-6 text-center">
          <Landmark className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
          <p className="text-sm text-muted-foreground">
            {error ?? "Connect this project's QuickBooks company to see its bank balances."}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="pt-5 pb-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs text-muted-foreground mb-1">{source === "plaid" ? "Bank balance" : "Book balance per QuickBooks"}</p>
            <p className="text-3xl font-bold">{total !== null ? fmtCurrency(total) : "—"}</p>
            {asOf && <p className="text-xs text-muted-foreground mt-2">Last refreshed: {fmtTimestamp(asOf)}</p>}
          </div>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
        {accounts.length > 1 && (
          <div className="mt-4 divide-y rounded-md border text-sm">
            {accounts.map((a) => (
              <div key={a.id} className="flex items-center justify-between px-3 py-2">
                <span className="text-muted-foreground">{a.name}</span>
                <span className="font-medium">{fmtCurrency(a.balance)}</span>
              </div>
            ))}
          </div>
        )}
        {note && <p className="text-xs text-muted-foreground mt-2">{note}</p>}
        {error && <p className="text-xs text-destructive mt-2">{error}</p>}
      </CardContent>
    </Card>
  );
}
