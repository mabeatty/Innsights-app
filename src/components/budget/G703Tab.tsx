import { useMemo, useState, useCallback } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import DatePickerInput from "@/components/ui/date-picker-input";
import { format } from "date-fns";
import { BudgetRow, BudgetTransaction, fmt, fmtDecimal } from "./types";
import { exportScheduleOfValuesPDF, exportScheduleOfValuesXLSX } from "./exportScheduleOfValues";
import { makeDivisionMatcher } from "./g702";

function CurrencyInput({
  value, onChange, onBlur, rowIndex, colIndex,
}: {
  value: number; onChange: (v: number) => void; onBlur: (v: number) => void;
  rowIndex: number; colIndex: number;
}) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState("");

  const handleFocus = useCallback(() => {
    setEditing(true);
    setRaw(value ? String(value) : "");
  }, [value]);

  const handleBlur = useCallback(() => {
    setEditing(false);
    const parsed = parseFloat(raw.replace(/[^0-9.-]/g, "")) || 0;
    onBlur(parsed);
  }, [raw, onBlur]);

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setRaw(e.target.value);
    const parsed = parseFloat(e.target.value.replace(/[^0-9.-]/g, "")) || 0;
    onChange(parsed);
  }, [onChange]);

  // Enter/Up/Down move focus to the same column in the adjacent row.
  // Tab/Shift+Tab move to the other editable column (Scheduled Value <->
  // Materials Stored) in the same row, overriding the browser's default
  // tab-to-next-element behavior. Left/Right are left alone for normal
  // in-field caret movement.
  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    let deltaRow = 0;
    let deltaCol = 0;
    if (e.key === "Enter" || e.key === "ArrowDown") deltaRow = 1;
    else if (e.key === "ArrowUp") deltaRow = -1;
    else if (e.key === "Tab" && !e.shiftKey) deltaCol = 1;
    else if (e.key === "Tab" && e.shiftKey) deltaCol = -1;
    else return;

    const target = document.querySelector<HTMLInputElement>(
      `input[data-sov-row="${rowIndex + deltaRow}"][data-sov-col="${colIndex + deltaCol}"]`
    );
    if (target) {
      e.preventDefault();
      target.focus();
      target.select();
    }
  }, [rowIndex, colIndex]);

  return (
    <Input
      type="text"
      className="h-7 text-right text-xs"
      value={editing ? raw : (value ? fmtDecimal(value) : "")}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      data-sov-row={rowIndex}
      data-sov-col={colIndex}
    />
  );
}

interface Props {
  budgetRows: BudgetRow[];
  transactions: BudgetTransaction[];
  projectName: string;
  periodStart: Date;
  periodEnd: Date;
  onPeriodChange: (start: Date, end: Date) => void;
  onMaterialsChange: (divNum: string, value: number) => void;
  onScheduledValueChange: (id: string, value: number) => void;
  onScheduledValueBlur: (id: string, value: number) => void;
  materialsStored: Record<string, number>;
  exporting: boolean;
  onExportAIA: () => void;
}

export default function G703Tab({
  budgetRows, transactions, projectName,
  periodStart, periodEnd, onPeriodChange,
  onMaterialsChange, onScheduledValueChange, onScheduledValueBlur,
  materialsStored, exporting, onExportAIA,
}: Props) {
  const approvedTxns = useMemo(
    () => transactions.filter((t) => t.status === "Approved" || t.status === "Paid" || t.status === "Deferred"),
    [transactions]
  );

  const matchDivision = makeDivisionMatcher(budgetRows);

  const buildRow = (div: BudgetRow) => {
    const divTxns = approvedTxns.filter((t) => matchDivision(t.division_number) === div.division_number);
    // "Previous" = already claimed by an earlier closed draw (draw_id set,
    // written only when that draw was closed — see EditDrawTransactionsDialog
    // and ProjectAccountingModule's draw-closing flow). "This Period" =
    // everything else approved but not yet claimed by any draw (draw_id
    // null), regardless of the transaction's own invoice date — a late
    // invoice for August work that comes in after August's draw already
    // closed is still part of the CURRENT open draw, not invisible from it.
    // Previously this compared each transaction's date against the period
    // date pickers, which silently dropped late-dated-but-unclaimed
    // transactions into "Previous" even though no draw had actually billed
    // them yet (found on Intech's Draw 10, 2026-09-21).
    const previous = divTxns
      .filter((t) => t.draw_id != null)
      .reduce((s, t) => s + Number(t.amount), 0);
    const thisPeriod = divTxns
      .filter((t) => t.draw_id == null)
      .reduce((s, t) => s + Number(t.amount), 0);
    const materials = materialsStored[div.division_number] ?? 0;
    const totalCompleted = previous + thisPeriod + materials;
    const scheduled = Number(div.scheduled_value);
    const changeOrder = Number(div.g703_change_order ?? 0);
    const revised = scheduled + changeOrder;
    const pctComplete = revised > 0 ? (totalCompleted / revised) * 100 : 0;
    const balance = revised - totalCompleted;
    const retainage = divTxns.reduce((s, t) => s + Number(t.retainage_amount), 0);

    return { div, scheduled, changeOrder, revised, previous, thisPeriod, materials, totalCompleted, pctComplete, balance, retainage };
  };

  const hardRows = budgetRows.filter((r) => r.cost_type === "hard").map(buildRow);
  const softRows = budgetRows.filter((r) => r.cost_type === "soft").map(buildRow);
  const allRows = [...hardRows, ...softRows];

  const sumField = (rows: typeof allRows, field: keyof typeof allRows[0]) =>
    rows.reduce((s, r) => s + (r[field] as number), 0);

  // Subtotals measure % and balance against the scheduled value, as on the
  // G703 the lender receives; each line uses its revised value.
  const balanceOf = (rows: typeof allRows) => sumField(rows, "scheduled") - sumField(rows, "totalCompleted");

  // CSV export removed — export is now centralized in BudgetModule

  const renderSection = (title: string, rows: typeof allRows, startIndex: number) => (
    <tbody>
      <tr className="bg-muted/30">
        <td colSpan={12} className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</td>
      </tr>
      {rows.map((r, i) => (
        <tr key={r.div.id} className="border-t hover:bg-muted/20 transition-colors">
          <td className="px-3 py-1.5 font-mono text-muted-foreground text-xs">{r.div.division_number}</td>
          <td className="px-3 py-1.5 text-xs">{r.div.division_name}</td>
          <td className="px-3 py-1.5 w-40">
            <CurrencyInput
              value={r.scheduled}
              onChange={(v) => onScheduledValueChange(r.div.id, v)}
              onBlur={(v) => onScheduledValueBlur(r.div.id, v)}
              rowIndex={startIndex + i}
              colIndex={0}
            />
          </td>
          <td className="px-3 py-1.5 text-right text-xs">{r.changeOrder ? fmtDecimal(r.changeOrder) : ""}</td>
          <td className="px-3 py-1.5 text-right text-xs">{fmtDecimal(r.revised)}</td>
          <td className="px-3 py-1.5 text-right text-xs">{fmtDecimal(r.previous)}</td>
          <td className="px-3 py-1.5 text-right text-xs">{fmtDecimal(r.thisPeriod)}</td>
          <td className="px-3 py-1.5 w-40">
            <CurrencyInput
              value={r.materials}
              onChange={(v) => onMaterialsChange(r.div.division_number, v)}
              onBlur={(v) => onMaterialsChange(r.div.division_number, v)}
              rowIndex={startIndex + i}
              colIndex={1}
            />
          </td>
          <td className="px-3 py-1.5 text-right text-xs font-medium">{fmtDecimal(r.totalCompleted)}</td>
          <td className="px-3 py-1.5 text-right text-xs">{r.pctComplete.toFixed(1)}%</td>
          <td className="px-3 py-1.5 text-right text-xs">{fmtDecimal(r.balance)}</td>
          <td className="px-3 py-1.5 text-right text-xs">{fmtDecimal(r.retainage)}</td>
        </tr>
      ))}
      <tr className="border-t bg-muted/50 font-semibold text-xs">
        <td className="px-3 py-2" colSpan={2}>{title} Subtotal</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "scheduled"))}</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "changeOrder"))}</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "revised"))}</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "previous"))}</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "thisPeriod"))}</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "materials"))}</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "totalCompleted"))}</td>
        <td className="px-3 py-2 text-right">
          {sumField(rows, "scheduled") > 0
            ? ((sumField(rows, "totalCompleted") / sumField(rows, "scheduled")) * 100).toFixed(1) + "%"
            : "0%"}
        </td>
        <td className="px-3 py-2 text-right">{fmtDecimal(balanceOf(rows))}</td>
        <td className="px-3 py-2 text-right">{fmtDecimal(sumField(rows, "retainage"))}</td>
      </tr>
    </tbody>
  );

  return (
    <div className="space-y-4 pt-2">
      {/* Period selector + export */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Period Start</Label>
            <DatePickerInput value={periodStart} onChange={(d) => d && onPeriodChange(d, periodEnd)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Period End</Label>
            <DatePickerInput value={periodEnd} onChange={(d) => d && onPeriodChange(periodStart, d)} />
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={exporting}
            onClick={() => onExportAIA()}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> {exporting ? "Exporting…" : "Export AIA"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5">
                <FileDown className="h-3.5 w-3.5" /> Export SoV
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => exportScheduleOfValuesPDF(projectName, budgetRows)}>
                <FileDown className="h-3.5 w-3.5 mr-2" /> Download as PDF
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => exportScheduleOfValuesXLSX(projectName, budgetRows)}>
                <FileSpreadsheet className="h-3.5 w-3.5 mr-2" /> Download as Excel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* G703 Table */}
      <div className="rounded-lg border overflow-auto">
        <table className="w-full text-sm min-w-[1200px]">
          <thead>
            <tr className="bg-muted/50 text-muted-foreground text-left text-xs">
              <th className="px-3 py-2 w-14">Div</th>
              <th className="px-3 py-2">Description of Work</th>
              <th className="px-3 py-2 text-right w-40">Scheduled Value</th>
              <th className="px-3 py-2 text-right w-28">Change Order</th>
              <th className="px-3 py-2 text-right w-28">Revised Value</th>
              <th className="px-3 py-2 text-right w-28">Previous Apps</th>
              <th className="px-3 py-2 text-right w-28">This Period</th>
              <th className="px-3 py-2 text-right w-40">Materials Stored</th>
              <th className="px-3 py-2 text-right w-28">Total Completed</th>
              <th className="px-3 py-2 text-right w-20">% Complete</th>
              <th className="px-3 py-2 text-right w-28">Balance to Finish</th>
              <th className="px-3 py-2 text-right w-24">Retainage</th>
            </tr>
          </thead>
          {renderSection("Hard Costs", hardRows, 0)}
          {renderSection("Soft Costs", softRows, hardRows.length)}
          <tfoot>
            <tr className="border-t bg-primary/5 font-bold text-xs">
              <td className="px-3 py-2" colSpan={2}>Project Cost</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "scheduled"))}</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "changeOrder"))}</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "revised"))}</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "previous"))}</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "thisPeriod"))}</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "materials"))}</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "totalCompleted"))}</td>
              <td className="px-3 py-2 text-right">
                {sumField(allRows, "scheduled") > 0
                  ? ((sumField(allRows, "totalCompleted") / sumField(allRows, "scheduled")) * 100).toFixed(1) + "%"
                  : "0%"}
              </td>
              <td className="px-3 py-2 text-right">{fmtDecimal(balanceOf(allRows))}</td>
              <td className="px-3 py-2 text-right">{fmtDecimal(sumField(allRows, "retainage"))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
