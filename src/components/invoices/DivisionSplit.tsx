import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Loader2, Plus, X } from "lucide-react";
import DivisionPicker, { divisionFor } from "./DivisionPicker";
import { formatCurrency } from "./types";

export interface SplitLine { number: string; amount: number; description?: string; name?: string }

export const splitReady = (lines: SplitLine[]) => lines.length > 0 && lines.every((l) => l.number && l.amount > 0);
export const splitTotal = (lines: SplitLine[]) => Math.round(lines.reduce((t, l) => t + (Number(l.amount) || 0), 0) * 100) / 100;
/** Adding sets the invoice to the lines' total, so a difference is confirmed first. */
export const confirmTotal = (lines: SplitLine[], billed: number | null | undefined) =>
  billed == null || Math.abs(splitTotal(lines) - Number(billed)) <= 1 ||
  window.confirm(`The division lines total ${formatCurrency(splitTotal(lines))}, but the invoice shows ${formatCurrency(Number(billed))}. Add it at ${formatCurrency(splitTotal(lines))}?`);
/** The lines in the shape the server takes: the division's number, name and cost type with each amount. */
export const splitPayload = (lines: SplitLine[]) =>
  lines.map((l) => ({ number: l.number, name: l.name, cost_type: null, ...divisionFor(l.number), amount: l.amount, description: l.description ?? "" }));

function label(lines: SplitLine[]) {
  if (lines.length === 0) return "Choose division…";
  if (lines.length > 1) return `${lines.length} divisions`;
  const d = divisionFor(lines[0].number);
  return lines[0].number ? `${lines[0].number} — ${d?.name ?? lines[0].name ?? ""}` : "Choose division…";
}

/** The division lines an invoice bills to. A pay app can span several, so the amounts can be split; the total sets the invoice amount. */
export default function DivisionSplit({ lines, onChange, billed, reading, disabled }: {
  lines: SplitLine[]; onChange: (lines: SplitLine[]) => void; billed?: number | null; reading?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const total = splitTotal(lines);
  const set = (i: number, patch: Partial<SplitLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const off = billed != null && lines.length > 0 && Math.abs(total - billed) > 1;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled || reading} aria-label="Division lines"
          className={`flex h-7 w-[170px] items-center gap-1.5 rounded-full bg-foreground/[0.05] px-3 text-left text-xs hover:bg-foreground/[0.08] disabled:opacity-60 ${lines.length === 0 ? "text-muted-foreground" : ""}`}>
          {reading && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
          <span className="truncate">{reading ? "Reading…" : label(lines)}</span>
        </button>
      </PopoverTrigger>
      {off && !reading && <div className="mt-0.5 w-[170px] px-3 text-[10px] leading-tight text-amber-700 dark:text-amber-400">Lines total {formatCurrency(total)}, not {formatCurrency(billed)}</div>}
      <PopoverContent align="start" className="w-[440px] space-y-2 p-3">
        {lines.map((l, i) => (
          <div key={i} className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <DivisionPicker value={l.number} onChange={(number) => set(i, { number, name: undefined })}
                extra={l.number && !divisionFor(l.number) ? { number: l.number, name: l.name ?? "" } : undefined} />
              <Input type="number" step="0.01" min="0" aria-label="Amount" className="h-7 w-[110px] text-right text-xs"
                value={l.amount || ""} onChange={(e) => set(i, { amount: Number(e.target.value) })} />
              <button type="button" aria-label="Remove" onClick={() => onChange(lines.filter((_, j) => j !== i))}
                className="rounded-full p-1 text-foreground/50 hover:bg-foreground/[0.06] hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
            </div>
            {l.description && <p className="truncate pl-3 text-[11px] text-muted-foreground" title={l.description}>{l.description}</p>}
          </div>
        ))}
        <div className="flex items-center justify-between pt-1">
          <button type="button" onClick={() => onChange([...lines, { number: "", amount: 0 }])}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><Plus className="h-3 w-3" />Add a division</button>
          <span className="text-xs text-muted-foreground">
            Total {formatCurrency(total)}
            {off && <span className="text-amber-700 dark:text-amber-400"> · invoice shows {formatCurrency(billed)}</span>}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
