import React, { useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { BudgetRow, BudgetTransaction, fmtDecimal } from "./types";
import { computeG702, unbudgetedTransactions } from "./g702";

/* ── Stable sub-components defined OUTSIDE the main component ── */

const EditableField = React.memo(({ label, value, type = "text", className = "", onChange }: {
  label: string; value: string; type?: string; className?: string;
  onChange: (value: string) => void;
}) => (
  <div className="space-y-1">
    <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
    <Input
      type={type}
      className={`h-8 text-sm border-primary/20 bg-background focus:border-primary ${className}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
));
EditableField.displayName = "EditableField";

const ReadOnlyField = React.memo(({ label, value }: { label: string; value: string }) => (
  <div className="space-y-1">
    <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
    <div className="h-8 flex items-center px-3 text-sm bg-muted/50 rounded-md border border-transparent">
      {value}
    </div>
  </div>
));
ReadOnlyField.displayName = "ReadOnlyField";

const SummaryLine = React.memo(({ number, label, value, bold, indent }: {
  number: string; label: string; value: string; bold?: boolean; indent?: boolean;
}) => (
  <div className={`flex items-center justify-between py-2.5 border-b border-border/50 ${indent ? "pl-6" : ""}`}>
    <div className="flex items-center gap-2">
      <span className="text-xs font-mono text-muted-foreground w-6">{number}</span>
      <span className={`text-sm ${bold ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{label}</span>
    </div>
    <span className={`text-sm tabular-nums ${bold ? "font-bold text-foreground" : "font-medium text-foreground"}`}>{value}</span>
  </div>
));
SummaryLine.displayName = "SummaryLine";

export interface G702FormData {
  ownerName: string;
  projectName: string;
  applicationNo: string;
  periodTo: string;
  contractorName: string;
  architectName: string;
  contractDate: string;
  projectNumber: string;
  previousCertificates: string;
  retainagePctWork: string;
  retainagePctMaterials: string;
}

interface Props {
  budgetRows: BudgetRow[];
  transactions: BudgetTransaction[];
  materialsStored: Record<string, number>;
  formData: G702FormData;
  onFormChange: (field: keyof G702FormData, value: string) => void;
  netChangeOrders: number;
  /** Last certificate minus drawn transactions (net); non-zero when the records disagree. */
  ledgerDifference: number;
}

export default function G702Tab({ budgetRows, transactions, materialsStored, formData, onFormChange, netChangeOrders, ledgerDifference }: Props) {
  const g = computeG702({
    budgetRows, transactions, materialsStored, netChangeOrders,
    previousCertificates: Number(formData.previousCertificates) || 0,
  });
  const unbudgeted = useMemo(() => unbudgetedTransactions(budgetRows, transactions), [budgetRows, transactions]);

  return (
    <div className="space-y-5 pt-2">
      {/* ── Header Section ── */}
      <Card>
        <CardContent className="pt-5 pb-5">
          <h3 className="text-xs font-semibold text-muted-foreground mb-4">
            Application for Payment
          </h3>

          {/* Row 1: Owner, Project, Application No */}
          <div className="grid grid-cols-3 gap-4 mb-3">
            <EditableField label="TO OWNER" value={formData.ownerName} onChange={(v) => onFormChange("ownerName", v)} />
            <ReadOnlyField label="PROJECT" value={formData.projectName} />
            <EditableField label="APPLICATION NO." value={formData.applicationNo} onChange={(v) => onFormChange("applicationNo", v)} />
          </div>

          {/* Row 2: Period To, Contractor, Via Architect */}
          <div className="grid grid-cols-3 gap-4 mb-3">
            <EditableField label="PERIOD TO" value={formData.periodTo} type="date" onChange={(v) => onFormChange("periodTo", v)} />
            <EditableField label="FROM CONTRACTOR" value={formData.contractorName} onChange={(v) => onFormChange("contractorName", v)} />
            <EditableField label="VIA ARCHITECT" value={formData.architectName} onChange={(v) => onFormChange("architectName", v)} />
          </div>

          {/* Row 3: Contract Date, Project No, Previous Certificates */}
          <div className="grid grid-cols-3 gap-4">
            <EditableField label="CONTRACT DATE" value={formData.contractDate} type="date" onChange={(v) => onFormChange("contractDate", v)} />
            <EditableField label="PROJECT NO." value={formData.projectNumber} onChange={(v) => onFormChange("projectNumber", v)} />
            <ReadOnlyField label="PREVIOUS CERTIFICATES ($)" value={fmtDecimal(Number(formData.previousCertificates) || 0)} />
          </div>
        </CardContent>
      </Card>

      {/* ── Summary Calculations ── */}
      <Card>
        <CardContent className="pt-5 pb-5">
          <h3 className="text-xs font-semibold text-muted-foreground mb-4">
            Contractor's Application for Payment
          </h3>
          {(ledgerDifference !== 0 || unbudgeted.count > 0) && (
            <div role="alert" className="mb-4 space-y-1 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs">
              <p className="font-semibold">Check before submitting</p>
              {ledgerDifference !== 0 && (
                <p>
                  The last draw certified {fmtDecimal(Math.abs(ledgerDifference))} {ledgerDifference > 0 ? "more" : "less"} than
                  the transactions assigned to past draws add up to. This difference flows into line 8.
                </p>
              )}
              {unbudgeted.count > 0 && (
                <p>
                  {fmtDecimal(unbudgeted.amount)} across {unbudgeted.count} transaction{unbudgeted.count === 1 ? "" : "s"} is coded to
                  divisions not in the budget ({unbudgeted.divisions.join(", ")}). It counts here but is missing from the G703.
                </p>
              )}
            </div>
          )}
          <div className="space-y-0">
            <SummaryLine number="1." label="Original Contract Sum" value={fmtDecimal(g.originalContractSum)} />
            <SummaryLine number="2." label="Net Change by Change Orders" value={fmtDecimal(g.netChangeOrders)} />
            <SummaryLine number="3." label="Contract Sum to Date (Line 1 ± 2)" value={fmtDecimal(g.contractSumToDate)} bold />
            <SummaryLine number="4." label="Total Completed & Stored to Date" value={fmtDecimal(g.totalCompletedStored)} />
            <SummaryLine number="5." label="Retainage" value={fmtDecimal(g.retainage)} />
            {g.deferred !== 0 && <SummaryLine number="5a." label="Deferred Fees" value={fmtDecimal(g.deferred)} />}
            <SummaryLine number="6." label={g.deferred !== 0 ? "Total Earned Less Retainage and Deferred Fees (Line 4 − 5 − 5a)" : "Total Earned Less Retainage (Line 4 − 5)"} value={fmtDecimal(g.totalEarnedLessRetainage)} />

            <Separator className="my-1" />

            <SummaryLine number="7." label="Less Previous Certificates for Payment" value={fmtDecimal(g.previousCertificates)} />
            <SummaryLine number="8." label="Current Payment Due (Line 6 − 7)" value={fmtDecimal(g.currentPaymentDue)} bold />
            <SummaryLine number="9." label="Balance to Finish, Including Retainage (Line 3 − 6)" value={fmtDecimal(g.balanceToFinish)} />
          </div>

          {/* Progress bar */}
          <div className="mt-5 space-y-1.5">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Completed — {g.pctComplete.toFixed(1)}%</span>
              <span>Remaining — {(100 - g.pctComplete).toFixed(1)}%</span>
            </div>
            <div className="relative h-2.5 w-full rounded-full bg-secondary overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-primary rounded-full transition-all"
                style={{ width: `${Math.min(g.pctComplete, 100)}%` }}
              />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
