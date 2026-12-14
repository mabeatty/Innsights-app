-- Draw status bar: "Prepped" folds into the stages after it, "Internal approval" is now "Final Approval" in the app
-- (the stored key stays 'approval'). A draw sitting on 'prepped' starts at 'invoices'.
alter table public.draw_cycles drop constraint if exists draw_cycles_stage_check;

update public.draw_cycles
set stage = 'invoices',
    stage_dates = (stage_dates - 'prepped') || jsonb_build_object('invoices', coalesce(stage_dates->>'invoices', stage_dates->>'prepped', to_char(created_at at time zone 'America/Chicago', 'YYYY-MM-DD')))
where stage = 'prepped';

update public.draw_cycles set stage_dates = stage_dates - 'prepped' where stage_dates ? 'prepped';

alter table public.draw_cycles alter column stage set default 'invoices';
alter table public.draw_cycles add constraint draw_cycles_stage_check
  check (stage in ('invoices','check','amy','approval','bank','funded'));
