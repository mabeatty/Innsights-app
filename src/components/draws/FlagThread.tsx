import { useCallback, useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { DrawFlag } from "./drawLogic";

const db = supabase as any;

interface FlagEvent {
  id: string; kind: "raised" | "comment" | "claude" | "action" | "resolved" | "reopened";
  actor: string; body: string | null; detail: any; created_at: string;
}

const LABEL: Record<FlagEvent["kind"], string> = {
  raised: "Raised", comment: "", claude: "", action: "Change made", resolved: "Resolved", reopened: "Reopened",
};

/** The conversation and permanent history of one flag, with the reply box. */
export default function FlagThread({ flag, canEdit, onChanged, onDraftEmail }: {
  flag: DrawFlag; canEdit: boolean; onChanged: () => void; onDraftEmail: () => void;
}) {
  const [events, setEvents] = useState<FlagEvent[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await db.from("draw_flag_events").select("*").eq("flag_id", flag.id).order("created_at");
    setEvents(data ?? []);
  }, [flag.id]);
  useEffect(() => { load(); }, [load, flag.status]);

  const call = async (body: Record<string, unknown>) => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("flag-reply", { body: { flagId: flag.id, ...body } });
    setBusy(false);
    if (error || !data || data.error) { toast.error(data?.error ?? "That didn't go through. Try again."); return null; }
    await load();
    onChanged();
    return data as { draftEmail?: boolean };
  };

  const send = async () => {
    if (!text.trim()) return;
    const message = text;
    setText("");
    const result = await call({ message });
    if (!result) setText(message);
    else if (result.draftEmail) onDraftEmail();
  };
  const close = async () => {
    // No typing needed: a bare click closes it and the thread records that no note was given.
    const note = text.trim() || "Closed with no note.";
    setText("");
    if (!(await call({ close: note }))) setText(text);
  };

  const undone = new Set((events ?? []).map((e) => e.detail?.undoes).filter(Boolean));

  return (
    <div className="mt-3 rounded-md border bg-muted/30 p-3">
      {events === null ? <p className="text-sm text-muted-foreground">Loading…</p> : (
        <ol className="space-y-3">
          {events.map((e) => (
            <li key={e.id} className="text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                <span className={cn("font-medium", e.actor === "Claude" ? "text-primary" : "text-foreground")}>{e.actor}</span>
                {LABEL[e.kind] && <span>{LABEL[e.kind]}</span>}
                <span>{format(parseISO(e.created_at), "MMM d, yyyy h:mm a")}</span>
                {e.kind === "action" && e.detail?.undo && !undone.has(e.id) && canEdit && (
                  <button className="underline" disabled={busy} onClick={() => call({ undo: e.id })}>Undo</button>
                )}
              </div>
              {e.body && <p className={cn("mt-0.5 whitespace-pre-wrap", e.kind === "resolved" && "font-medium text-foreground")}>{e.body}</p>}
            </li>
          ))}
        </ol>
      )}
      {canEdit && flag.status === "open" && (
        <div className="mt-3 space-y-2">
          <Textarea aria-label="Reply" rows={3} value={text} disabled={busy}
            placeholder="Tell Claude what you found or what happened. It will follow up and close this out when it's settled."
            onChange={(e) => setText(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={close}>{text.trim() ? "Close with this note" : "Close"}</Button>
            <Button size="sm" disabled={busy || !text.trim()} onClick={send}>{busy ? "Working…" : "Send"}</Button>
          </div>
        </div>
      )}
      {canEdit && flag.status === "resolved" && (
        <div className="mt-3 flex justify-end">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => call({ reopen: true })}>Reopen</Button>
        </div>
      )}
    </div>
  );
}
