import { useMemo, useState, useCallback } from "react";
import { buildAiaWorkbook } from "./aiaWorkbook";
import { toast } from "sonner";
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
        previous: total(txns.filter((t) => t.draw_id != null), (t) => Number(t.amount)),
        thisPeriod: total(txns.filter((t) => t.draw_id == null), (t) => Number(t.amount)),
        materials: materialsStored[row.division_number] ?? 0,
        retainage: total(txns, (t) => Number(t.retainage_amount)),
      };
    });
  }, [budgetRows, transactions, materialsStored]);

  const invoices = useMemo(() => {
    const matchDivision = makeDivisionMatcher(budgetRows);
    return transactions
      .filter((t) => APPROVED_STATUSES.has(t.status) && !t.draw_id)
      .map((t) => ({
        vendor: t.payee,
        invoiceNumber: String(t.transaction_number),
        invoiceDate: t.date,
        // The budget's own spelling of the code, so the 703 line picks the invoice up.
        item: matchDivision(t.division_number) ?? t.division_number,
        costType: t.transaction_type,
        amount: Number(t.amount),
        retainage: Number(t.retainage_amount),
      }));
  }, [budgetRows, transactions]);

  const handleExportAIA = useCallback(async () => {
    setExporting(true);
    try {
      const response = await fetch("/templates/AIA_G702_703.xlsx");
      if (!response.ok) throw new Error("Couldn't load the AIA template.");

      const bytes = await buildAiaWorkbook(await response.arrayBuffer(), {
        ...formData,
        previousCertificates: Number(formData.previousCertificates) || 0,
        netChangeOrders,
        lines,
        invoices,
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
