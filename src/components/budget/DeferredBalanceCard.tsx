import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { APPROVER_ROLES, OPTIONAL_APPROVER_ROLES } from "@/components/invoices/types";
import { allocateRelease, type DeferredBalance } from "./deferred";
import { fmtDecimal } from "./types";

/** What this project still owes in deferred fees, with a way to request payment of it. */
export default function DeferredBalanceCard({ projectId, balances, onReleased }: {
  projectId: string; balances: DeferredBalance[]; onReleased: () => void;
}) {
  const { user, organizationId } = useAuth();
  const [releasing, setReleasing] = useState<DeferredBalance | null>(null);
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);

  const release = async () => {
    if (!releasing || !user || !organizationId) return;
    const value = Math.round(Number(amount) * 100) / 100;
    if (!(value > 0) || value > releasing.owed) { toast.error(`Enter an amount up to ${fmtDecimal(releasing.owed)}.`); return; }
    setSaving(true);
    try {
      const lines = allocateRelease(releasing, value);
      const { data: approvers } = await supabase.from("project_approvers").select("role, approver_id").eq("project_id", projectId);
      const approverMap: Record<string, string | null> = {};
      (approvers ?? []).forEach((r) => { approverMap[r.role] = r.approver_id; });
      const today = new Date().toLocaleDateString("en-CA");

      const { data: inv, error } = await supabase.from("invoices").insert({
        organization_id: organizationId, project_id: projectId, vendor_name: releasing.payee,
        invoice_number: "Deferred release", invoice_date: today,
        amount: 0, retainage_amount: 0, deferred_amount: -value, net_amount: value, lienable_amount: value,
        budget_line_item: lines.length === 1 ? `${lines[0].number} — ${lines[0].name}` : `${lines.length} divisions`,
        status: "In Approval", source: "manual", submitted_by: user.id, submitted_by_email: user.email,
      }).select("id").single();
      if (error) throw error;

      const { error: apprErr } = await supabase.from("invoice_approvals").insert(
        APPROVER_ROLES.filter((r) => !OPTIONAL_APPROVER_ROLES.includes(r.key) || approverMap[r.key]).map((r) => ({
          invoice_id: inv!.id, approver_role: r.key, approver_id: approverMap[r.key] ?? null, status: "Pending",
        })),
      );
      if (apprErr) throw apprErr;

      const { error: liErr } = await supabase.from("invoice_line_items").insert(lines.map((l) => ({
        invoice_id: inv!.id, category: `${l.number} — ${l.name}`, amount: 0, retainage_amount: 0, deferred_amount: -l.amount, net_amount: l.amount,
      })));
      if (liErr) throw liErr;

      const { count } = await supabase.from("budget_transactions").select("id", { count: "exact", head: true }).eq("project_id", projectId);
      const groupId = crypto.randomUUID();
      const { error: txnErr } = await supabase.from("budget_transactions").insert(lines.map((l) => ({
        project_id: projectId, invoice_id: inv!.id, transaction_group_id: groupId, transaction_type: "Invoice",
        transaction_number: (count ?? 0) + 1, date: today, payee: releasing.payee,
        division_number: l.number, division_name: l.name, description: "Deferred fee release",
        amount: 0, retainage_percent: 0, retainage_amount: 0, deferred_amount: -l.amount, net_amount: l.amount, status: "Pending",
      })));
      if (txnErr) throw txnErr;

      toast.success("Release sent for approval.");
      setReleasing(null);
      onReleased();
    } catch (e: any) {
      toast.error(e?.message || "Couldn't create the release.");
    } finally {
      setSaving(false);
    }
  };

  if (!balances.length) return null;
  return (
    <div className="rounded-lg border divide-y">
      {balances.map((b) => (
        <div key={b.payee} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
          <div>
            <div className="text-xs text-muted-foreground">Deferred fees owed to {b.payee}</div>
            <div className="text-xl font-semibold">{fmtDecimal(b.owed)}</div>
          </div>
          <Button variant="outline" size="sm" onClick={() => { setReleasing(b); setAmount(String(b.owed)); }}>Release payment</Button>
        </div>
      ))}
      <Dialog open={!!releasing} onOpenChange={(o) => !o && setReleasing(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Release deferred fees</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {releasing?.payee} is owed {releasing && fmtDecimal(releasing.owed)}. The release goes through approval, then pays out. It adds no new cost.
          </p>
          <Input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount to release" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReleasing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={release} disabled={saving}>{saving ? "Sending…" : "Send for approval"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
