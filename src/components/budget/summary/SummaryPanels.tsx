import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { STAGES, stageIndex } from "@/components/draws/drawLogic";
import type { DraftTarget } from "@/components/draws/DraftEmailDialog";
import { dayLabel, type ActivityEvent, type MissingItem, type Timeline, type TodoItem } from "./summaryLogic";
import { fmtDecimal } from "../types";
import type { ScheduleSignal } from "./useProjectSummary";
import { supabase } from "@/integrations/supabase/client";
import { useState } from "react";

const dot = (severity: string) =>
  severity === "blocker" ? "bg-destructive" : severity === "warning" ? "bg-amber-500" : "bg-muted-foreground/50";

const Title = ({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) => (
  <div className="mb-3 flex items-baseline justify-between gap-2">
    <h3 className="text-sm font-semibold text-muted-foreground">{children}</h3>
    {aside && <span className="text-xs text-muted-foreground">{aside}</span>}
  </div>
);

const Row = ({ children }: { children: React.ReactNode }) => (
  <div className="flex items-center gap-2 border-t py-2 text-sm first:border-t-0 first:pt-0">{children}</div>
);

// ---------- Draw ----------

export function DrawCard({ draw, missing, projectId, onEmail }: {
  draw: { id: string; draw_number: number; amount: number | null; stage: any; stage_dates: Record<string, string> } | null;
  missing: MissingItem[];
  projectId: string;
  onEmail: (t: DraftTarget) => void;
}) {
  if (!draw) {
    return (
      <Card><CardContent className="pt-5">
        <Title>Draw</Title>
        <p className="text-sm text-muted-foreground">No draw started yet.</p>
      </CardContent></Card>
    );
  }
  const current = stageIndex(draw.stage);
  const stage = STAGES[current];
  const date = draw.stage_dates?.[draw.stage];
  return (
    <Card>
      <CardContent className="pt-5">
        <Title aside={stage ? `${stage.label}${date ? ` · ${new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}` : undefined}>
          Draw {draw.draw_number}{draw.amount != null ? ` · ${fmtDecimal(Number(draw.amount))}` : ""}
        </Title>
        <div className="mb-4 flex gap-1" role="img" aria-label={`Draw stage: ${stage?.label ?? "unknown"}`}>
          {STAGES.map((s, i) => (
            <div key={s.key} className={`h-1.5 flex-1 rounded-full ${i <= current ? "bg-primary" : "bg-muted"}`} title={s.label} />
          ))}
        </div>
        {missing.length === 0 ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CheckCircle2 className="h-4 w-4" /> Nothing missing for this draw.
          </p>
        ) : (
          <>
            <p className="mb-1 text-xs text-muted-foreground">Still missing</p>
            {missing.map((m) => (
              <Row key={m.key}>
                <span className={`h-2 w-2 shrink-0 rounded-full ${dot(m.severity)}`} />
                <span className="min-w-0 flex-1 truncate" title={m.label}>{m.label}</span>
                {(m.waiverId || m.flagId) && (
                  <Button
                    variant="outline" size="sm" className="h-6 px-2 text-xs"
                    onClick={() => onEmail({ projectId, label: m.label, waiverId: m.waiverId, flagId: m.flagId })}
                  >
                    Email
                  </Button>
                )}
              </Row>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- Items to address ----------

export function ItemsCard({ items }: { items: TodoItem[] }) {
  const [, setParams] = useSearchParams();
  const go = (tab?: string) => {
    if (!tab) return;
    setParams((p) => { const n = new URLSearchParams(p); n.set("tab", tab); if (tab === "accounting") n.set("subtab", "project-accounting"); return n; });
  };
  return (
    <Card>
      <CardContent className="pt-5">
        <Title aside={items.length ? `${items.length}` : undefined}>Items to address</Title>
        {items.length === 0 ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4" /> All caught up.</p>
        ) : items.map((i) => (
          <Row key={i.key}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${dot(i.severity)}`} />
            <span className="min-w-0 flex-1 truncate" title={i.label}>{i.label}</span>
            {i.detail && <span className="text-xs tabular-nums text-muted-foreground">{i.detail}</span>}
            {i.tab && <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => go(i.tab)}>Open</Button>}
          </Row>
        ))}
      </CardContent>
    </Card>
  );
}

// ---------- Schedule ----------

export function ScheduleCard({ timeline, signals = [], taskNames = {}, onChanged }: {
  timeline: Timeline | null; signals?: ScheduleSignal[]; taskNames?: Record<string, string>; onChanged?: () => void;
}) {
  const [, setParams] = useSearchParams();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const shown = signals.filter((s) => !hidden.has(s.id));
  const dismiss = async (id: string) => {
    setHidden((h) => new Set(h).add(id));
    const { error } = await (supabase as any).from("schedule_signals").update({ status: "dismissed", dismissed_at: new Date().toISOString() }).eq("id", id);
    if (error) setHidden((h) => { const n = new Set(h); n.delete(id); return n; });
    else onChanged?.();
  };
  return (
    <Card>
      <CardContent className="pt-5">
        <Title aside={timeline ? `${timeline.startLabel} to ${timeline.endLabel}` : undefined}>Schedule</Title>
        {shown.length > 0 && (
          <div className="mb-3 space-y-2" data-testid="schedule-signals">
            {shown.map((s) => (
              <div key={s.id} className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                <div className="font-medium">
                  {s.item_name ?? "Possible delay"}
                  {s.delay_days ? `, about ${s.delay_days >= 14 ? `${Math.round(s.delay_days / 7)} weeks` : `${s.delay_days} days`} late` : ""}
                </div>
                <div className="text-muted-foreground">{s.summary}</div>
                {s.task_id && taskNames[s.task_id] && <div className="text-muted-foreground">Affects: {taskNames[s.task_id]}</div>}
                <div className="mt-1 flex gap-3">
                  {s.email_link && <a className="text-primary hover:underline" href={s.email_link} target="_blank" rel="noreferrer">View email</a>}
                  <button className="text-muted-foreground hover:underline" onClick={() => void dismiss(s.id)}>Dismiss</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {!timeline ? (
          <p className="text-sm text-muted-foreground">
            No schedule loaded.{" "}
            <button className="text-primary hover:underline" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", "schedule"); return n; })}>
              Upload a Gantt
            </button>
          </p>
        ) : (
          <div className="space-y-2">
            {timeline.rows.map((r) => (
              <div key={r.id} className="grid grid-cols-[110px_1fr] items-center gap-3 text-xs">
                <span className="truncate text-muted-foreground" title={r.name}>{r.name}</span>
                <div className="relative h-2 rounded-full bg-muted">
                  {timeline.todayPct != null && <span className="absolute -top-1 h-4 w-px bg-foreground/40" style={{ left: `${timeline.todayPct}%` }} />}
                  <span
                    className={`absolute top-0 h-2 rounded-full ${r.late ? "bg-amber-500/40" : "bg-primary/30"}`}
                    style={{ left: `${r.left}%`, width: `${r.width}%` }}
                  />
                  {r.done > 0 && (
                    <span
                      className={`absolute top-0 h-2 rounded-full ${r.late ? "bg-amber-500" : "bg-primary"}`}
                      style={{ left: `${r.left}%`, width: `${r.width * r.done}%` }}
                    />
                  )}
                  {timeline.openingPct != null && r === timeline.rows[timeline.rows.length - 1] && (
                    <span className="absolute -top-0.5 h-3 w-3 -translate-x-1/2 rotate-45 rounded-[2px] bg-foreground" style={{ left: `${timeline.openingPct}%` }} title="Opening" />
                  )}
                </div>
              </div>
            ))}
            <p className="pt-1 text-xs text-muted-foreground">
              Line marks today{timeline.openingPct != null ? ", diamond marks the target opening" : ""}. Amber means past its end date.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- Recent activity ----------

export function ActivityCard({ events }: { events: ActivityEvent[] }) {
  return (
    <Card>
      <CardContent className="pt-5">
        <Title>Recent activity</Title>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        ) : events.map((e) => (
          <Row key={e.key}>
            <span className="w-16 shrink-0 text-xs text-muted-foreground">{dayLabel(e.at)}</span>
            <span className="min-w-0 flex-1 truncate" title={e.text}>{e.text}</span>
          </Row>
        ))}
      </CardContent>
    </Card>
  );
}
