-- A draw's status bar is worked out automatically (the draw-status function) and is no longer set by hand.
-- stage_evidence keeps the email that showed each stage; draw_signers says whose email counts for Amy's review
-- and for the partner's approval (matched against the sender's name or address).

alter table public.draw_cycles add column if not exists stage_evidence jsonb not null default '{}'::jsonb;

create table if not exists public.draw_signers (
  organization_id uuid not null,
  role text not null check (role in ('reviewer', 'approver')),
  match text not null,
  primary key (organization_id, role, match)
);
alter table public.draw_signers enable row level security;
create policy "Org staff read draw_signers" on public.draw_signers for select to authenticated
  using (not public.is_consultant(auth.uid()) and organization_id = public.get_user_organization_id(auth.uid()));

insert into public.draw_signers (organization_id, role, match)
select distinct g.organization_id, v.role, v.match
from public.google_connections g
cross join (values ('reviewer', 'amy'), ('approver', 'alex@witnessinv.com')) as v(role, match)
on conflict do nothing;

-- Weekdays, hourly, working hours only (Central), like the waiver scan.
select cron.schedule('draw-status-hourly', '41 13-23 * * 1-5', $$
  select net.http_post(
    url := 'https://zwkelhwxvfthpdlquill.supabase.co/functions/v1/draw-status',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from public.intake_config)),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);

-- Checklist notes no longer name a person: the status check is the source.
update public.draw_cycles
set checklist = replace(replace(checklist::text, ' (Alex)', ''), ' (recorded by you)', '')::jsonb
where checklist::text like '% (Alex)%' or checklist::text like '% (recorded by you)%';
