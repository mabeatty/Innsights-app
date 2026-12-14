-- Draw status bar is four steps: Amy reviewed, Final Approval, Sent to bank, Funded.
-- "Invoices loaded" and "Check passed" are removed; a draw on either starts at 'amy'.
alter table public.draw_cycles drop constraint if exists draw_cycles_stage_check;

update public.draw_cycles
set stage = 'amy',
    stage_dates = (stage_dates - 'invoices' - 'check' - 'prepped')
      || jsonb_build_object('amy', coalesce(stage_dates->>'amy', stage_dates->>'check', stage_dates->>'invoices', to_char(created_at at time zone 'America/Chicago', 'YYYY-MM-DD')))
where stage in ('invoices', 'check');

update public.draw_cycles set stage_dates = stage_dates - 'invoices' - 'check' - 'prepped'
where stage_dates ?| array['invoices','check','prepped'];

alter table public.draw_cycles alter column stage set default 'amy';
alter table public.draw_cycles add constraint draw_cycles_stage_check
  check (stage in ('amy','approval','bank','funded'));
