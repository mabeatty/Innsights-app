import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { addresses, type EmailDraft } from "./emailDraft";

const db = supabase as any;

export interface DraftTarget { projectId: string; label: string; flagId?: string; waiverId?: string; vendor?: string }

/** Drafts an email about one open item. The user reviews it and sends it from their work mailbox. */
export default function DraftEmailDialog({ target, onClose, onSent }: { target: DraftTarget | null; onClose: () => void; onSent?: () => void }) {
  const [form, setForm] = useState<{ to: string; cc: string; subject: string; body: string } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const [from, setFrom] = useState("");

  useEffect(() => {
    if (!target) return;
    let stale = false;
    setForm(null);
    setFrom("");
    supabase.functions.invoke("send-draw-email", { body: { preview: true } })
      .then(({ data }) => { if (!stale && data?.from) setFrom(String(data.from)); })
      .catch(() => {});
    setNote("");
    setError("");
    supabase.functions.invoke("draft-draw-email", { body: { flagId: target.flagId, waiverId: target.waiverId } })
      .then(({ data, error: failed }) => {
        if (stale) return;
        if (failed || !data || data.error) return setError(data?.error ?? "The draft could not be written. Try again.");
        const d = data as EmailDraft;
        setForm({ to: d.to.join(", "), cc: d.cc.join(", "), subject: d.subject, body: d.body });
        setNote(d.note);
      });
    return () => { stale = true; };
  }, [target, attempt]);

  /** Keeps any newly typed outside address so it is suggested next time. */
  const remember = async () => {
    if (!target || !form) return;
    const rows = addresses(form.to)
      .filter((email) => !email.endsWith("@witnessinv.com"))
      .map((email) => ({
        project_id: target.projectId, email,
        company: target.vendor ?? email.split("@")[1], role: target.vendor ? "vendor" : "other",
      }));
    if (rows.length) await db.from("draw_contacts").upsert(rows, { onConflict: "project_id,email", ignoreDuplicates: true });
  };

  const send = async () => {
    if (!form) return;
    const to = addresses(form.to);
    if (!to.length) return toast.error("Add at least one recipient.");
    setSending(true);
    const { data, error: failed } = await supabase.functions.invoke("send-draw-email", {
      body: { to, cc: addresses(form.cc), subject: form.subject, body: form.body, flagId: target?.flagId, waiverId: target?.waiverId },
    });
    setSending(false);
    // A refused call carries its message in the response body.
    const reason = data?.error ?? (failed ? await (failed as any).context?.json?.().then((j: any) => j?.error).catch(() => null) : null);
    if (reason || failed) return toast.error(reason ?? "The email could not be sent. Try again.");
    toast.success("Email sent.");
    void remember();
    onSent?.();
    onClose();
  };

  const field = (key: "to" | "cc" | "subject", label: string) => (
    <div className="grid grid-cols-[64px_1fr] items-center gap-2">
      <Label htmlFor={`draft-${key}`}>{label}</Label>
      <Input id={`draft-${key}`} value={form![key]} onChange={(e) => setForm({ ...form!, [key]: e.target.value })} />
    </div>
  );

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Draft email: {target?.label}</DialogTitle></DialogHeader>
        {error ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
          </div>
        ) : !form ? (
          <p className="py-6 text-sm text-muted-foreground">Writing the draft…</p>
        ) : (
          <div className="space-y-3">
            {note && <p className="text-sm text-muted-foreground">{note}</p>}
            <div className="grid grid-cols-[64px_1fr] items-center gap-2 text-sm">
              <span className="text-muted-foreground">From</span>
              <span>{from || "Your work mailbox"}</span>
            </div>
            {field("to", "To")}
            {field("cc", "Cc")}
            {field("subject", "Subject")}
            <Textarea aria-label="Message" rows={12} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </div>
        )}
        <DialogFooter>
          <Button onClick={send} disabled={!form || sending}>{sending ? "Sending…" : "Send"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
