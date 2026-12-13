import { format, parseISO } from "date-fns";
import { Mail } from "lucide-react";

export interface Followup {
  id: string;
  draw_cycle_id: string;
  flag_id: string | null;
  vendor: string | null;
  sent_by: string;
  sent_to: string[];
  sent_at: string;
}

/** One quiet line saying the item was followed up by email: who, to whom, when. Shows the latest; counts the rest. */
export default function FollowupNote({ items }: { items: Followup[] }) {
  if (items.length === 0) return null;
  const last = items.reduce((a, b) => (b.sent_at > a.sent_at ? b : a));
  const to = last.sent_to.length > 1 ? `${last.sent_to[0]} +${last.sent_to.length - 1}` : last.sent_to[0];
  const more = items.length > 1 ? ` · ${items.length} follow-ups` : "";
  return (
    <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
      <Mail className="h-3 w-3 shrink-0" />
      {last.sent_by} emailed {to} · {format(parseISO(last.sent_at), "MMM d")}{more}
    </p>
  );
}
