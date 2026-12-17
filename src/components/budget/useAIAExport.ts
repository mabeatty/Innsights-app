import { useMemo, useState, useCallback } from "react";
import { buildAiaWorkbook } from "./aiaWorkbook";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { lenderLines, vendorInvoiceNumber } from "./lenderLayout";
import { BudgetRow, BudgetTransaction, fmtDecimal } from "./types";
import type { G702FormData } from "./G702Tab";
import { APPROVED_STATUSES, makeDivisionMatcher, unbudgetedTransactions } from "./g702";

export function useAIAExport(
  budgetRows: BudgetRow[],
  transactions: BudgetTransaction[],
  formData: G702FormData,
  { materialsStored, netChangeOrders }: { materialsStored: Record<string, number>; netChangeOrders: number },
) {
  const [exporting, setExporting] = useState(false);

  const lines = useMemo(() => {
    const matchDivision = makeDivisionMatcher(budgetRows);
    const byLine = new Map<string, BudgetTransaction[]>();
    for (const txn of transactions) {
      if (!APPROVED_STATUSES.has(txn.status)) continue;
      const line = matchDivision(txn.division_number);
      if (line === null) continue;
      byLine.set(line, [...(byLine.get(line) ?? []), txn]);
    }
    const total = (xs: BudgetTransaction[], f: (t: BudgetTransaction) => number) => xs.reduce((s, t) => s + f(t), 0);
    return budgetRows.map((row) => {
      const txns = byLine.get(row.division_number) ?? [];
      return {
        code: row.division_number,
        name: row.division_name,
        costType: row.cost_type,
        scheduled: Number(row.scheduled_value),
        changeOrder: Number(row.g703_change_order ?? 0),
        previous: total(txns.filter((t) => t.draw_id != null), (t) => Number(t.amount)),
        thisPeriod: total(txns.filter((t) => t.draw_id == null), (t) => Number(t.amount)),
        materials: materialsStored[row.division_number] ?? 0,
        retainage: total(txns, (t) => Number(t.retainage_amount) + Number(t.deferred_amount ?? 0)),
      };
    });
  }, [budgetRows, transactions, materialsStored]);

  const invoices = useMemo(() => {
    const matchDivision = makeDivisionMatcher(budgetRows);
    return transactions
      .filter((t) => APPROVED_STATUSES.has(t.status) && !t.draw_id)
      .map((t) => ({
        txn: t,
        vendor: t.payee,
        invoiceDate: t.date,
        // The budget's own spelling of the code, so the 703 line picks the invoice up.
        item: matchDivision(t.division_number) ?? t.division_number,
        costType: t.description || budgetRows.find((r) => r.division_number === matchDivision(t.division_number))?.division_name || t.transaction_type,
        amount: Number(t.amount),
        retainage: Number(t.retainage_amount) + Number(t.deferred_amount ?? 0),
      }));
  }, [budgetRows, transactions]);

  const handleExportAIA = useCallback(async () => {
    setExporting(true);
    try {
      const response = await fetch("/templates/AIA_G702_703.xlsx");
      if (!response.ok) throw new Error("Couldn't load the AIA template.");

      const ids = invoices.map((i) => i.txn.invoice_id).filter(Boolean) as string[];
      const invoiceNumbers = new Map<string, string>();
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await supabase.from("invoices").select("id, invoice_number").in("id", ids.slice(i, i + 100));
        if (error) throw error;
        for (const inv of data ?? []) if (inv.invoice_number) invoiceNumbers.set(inv.id, inv.invoice_number);
      }

      const bytes = await buildAiaWorkbook(await response.arrayBuffer(), {
        ...formData,
        previousCertificates: Number(formData.previousCertificates) || 0,
        netChangeOrders,
        lines: lenderLines(lines),
        invoices: invoices.map(({ txn, ...i }) => ({ ...i, invoiceNumber: vendorInvoiceNumber(txn, invoiceNumbers) })),
      });

      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${formData.projectName.replace(/\s+/g, "_")}_AIA_G702-703_App${formData.applicationNo}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);

      // Costs coded to a line the budget doesn't have can't be placed on the 703.
      const missing = unbudgetedTransactions(budgetRows, transactions);
      if (missing.count > 0) {
        toast.error(
          `Incomplete export: ${missing.count} transactions (${fmtDecimal(missing.amount)}) are coded to divisions with no budget line: ${missing.divisions.join(", ")}`,
          { duration: 30000 },
        );
      } else {
        toast.success("AIA G702/G703 exported successfully.");
      }
    } catch (err: any) {
      console.error("AIA export error:", err);
      toast.error(err.message || "Failed to export AIA document.");
    } finally {
      setExporting(false);
    }
  }, [budgetRows, transactions, formData, netChangeOrders, lines, invoices]);

  return { exporting, handleExportAIA };
}
