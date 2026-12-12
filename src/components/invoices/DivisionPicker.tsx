import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ALL_DIVISIONS } from "../budget/types";

export type DivisionChoice = { number: string; name: string; cost_type: "hard" | "soft" };

export const divisionFor = (number: string | undefined | null): DivisionChoice | undefined =>
  ALL_DIVISIONS.find((d) => d.number === number);

const hard = ALL_DIVISIONS.filter((d) => d.cost_type === "hard");
const soft = ALL_DIVISIONS.filter((d) => d.cost_type === "soft");

/** The budget division an invoice is billed to, which decides the line it lands on in the draw's AIA. */
export default function DivisionPicker({ value, onChange, disabled, extra }: { value: string; onChange: (number: string) => void; disabled?: boolean; extra?: { number: string; name: string } }) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label="Division" className="h-7 w-[170px] rounded-full border-0 bg-foreground/[0.05] px-3 text-xs shadow-none">
        <SelectValue placeholder="Choose division…" />
      </SelectTrigger>
      <SelectContent>
        {extra && <SelectGroup><SelectLabel>This project</SelectLabel><SelectItem value={extra.number}>{extra.number} — {extra.name}</SelectItem></SelectGroup>}
        <SelectGroup>
          <SelectLabel>Hard costs</SelectLabel>
          {hard.map((d) => <SelectItem key={d.number} value={d.number}>{d.number} — {d.name}</SelectItem>)}
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>Soft costs</SelectLabel>
          {soft.map((d) => <SelectItem key={d.number} value={d.number}>{d.number} — {d.name}</SelectItem>)}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
