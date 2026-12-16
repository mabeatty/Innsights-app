import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export type SaveState = "idle" | "saving" | "saved" | "error";
type Patch = Record<string, unknown>;

/** How long typing has to pause before it is saved. Leaving a field saves right away. */
const PAUSE_MS = 800;

/**
 * Saves Project Info as it is edited. Only the fields that changed are written, one save at a time,
 * to project_info (`info`) or projects (`project`). Anything still waiting is written when the panel
 * closes. The component using this must be keyed by project, so changes can't cross projects.
 */
export function useProjectAutosave(projectId: string, onProjectSaved?: () => void) {
  const [state, setState] = useState<SaveState>("idle");
  const pending = useRef<{ info: Patch; project: Patch }>({ info: {}, project: {} });
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const chain = useRef<Promise<void>>(Promise.resolve());
  const busy = useRef(0);
  const hasInfoRow = useRef(true);
  const onSaved = useRef(onProjectSaved);
  onSaved.current = onProjectSaved;

  const write = useCallback(async (info: Patch, project: Patch) => {
    // A write the database's access rules skip returns no error and no rows, so ask for the rows back.
    const check = ({ data, error }: { data: unknown[] | null; error: { message: string } | null }) => {
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error("You don't have permission to change this.");
    };
    if (Object.keys(info).length) {
      check(hasInfoRow.current
        ? await supabase.from("project_info").update(info as never).eq("project_id", projectId).select("id")
        : await supabase.from("project_info").insert({ ...info, project_id: projectId } as never).select("id"));
      hasInfoRow.current = true;
    }
    if (Object.keys(project).length) {
      check(await supabase.from("projects").update({ ...project, updated_at: new Date().toISOString() } as never).eq("id", projectId).select("id"));
      if (["name", "brand_id", "secondary_brand_id", "project_type"].some((k) => k in project)) onSaved.current?.();
    }
  }, [projectId]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const { info, project } = pending.current;
    if (!Object.keys(info).length && !Object.keys(project).length) return chain.current;
    pending.current = { info: {}, project: {} };
    busy.current += 1;
    setState("saving");
    chain.current = chain.current.then(async () => {
      try {
        await write(info, project);
        busy.current -= 1;
        if (!busy.current) setState("saved");
      } catch (e) {
        busy.current -= 1;
        // Keep the change (under anything typed since) so the next save, or Retry, includes it.
        pending.current = { info: { ...info, ...pending.current.info }, project: { ...project, ...pending.current.project } };
        setState("error");
        toast.error(`Not saved: ${e instanceof Error ? e.message : "unknown error"}`);
      }
    });
    return chain.current;
  }, [write]);

  const change = useCallback((table: "info" | "project", patch: Patch, now = false) => {
    Object.assign(pending.current[table], patch);
    clearTimeout(timer.current);
    if (now) flush();
    else timer.current = setTimeout(flush, PAUSE_MS);
  }, [flush]);

  useEffect(() => {
    const unsaved = () => busy.current > 0 || Object.keys(pending.current.info).length > 0 || Object.keys(pending.current.project).length > 0;
    // Closing or reloading the tab can cut a save off, so save and have the browser ask first.
    const warn = (e: BeforeUnloadEvent) => {
      if (!unsaved()) return;
      flush();
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      flush();
    };
  }, [flush]);

  return { state, change, flush, hasInfoRow };
}
