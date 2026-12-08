-- Draw tracking for Project Accounting > Draw Overview: stages, flags, lien waivers, checklist.
create table public.draw_cycles (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  draw_number integer not null,
  period_to date,
  stage text not null default 'prepped' check (stage in ('prepped','invoices','check','amy','approval','bank','funded')),
  stage_dates jsonb not null default '{}'::jsonb,
  amount numeric,
  summary text,
  checklist jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (project_id, draw_number)
);

create table public.draw_flags (
  id uuid primary key default gen_random_uuid(),
  draw_cycle_id uuid not null references public.draw_cycles(id) on delete cascade,
  title text not null,
  detail text,
  severity text not null default 'warning' check (severity in ('blocker','warning','waiting')),
  owner text,
  status text not null default 'open' check (status in ('open','resolved')),
  resolution text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.draw_waivers (
  id uuid primary key default gen_random_uuid(),
  draw_cycle_id uuid not null references public.draw_cycles(id) on delete cascade,
  vendor text not null,
  amount numeric,
  prior_status text not null default 'na' check (prior_status in ('received','missing','issue','na')),
  current_status text not null default 'missing' check (current_status in ('received','missing','issue','na')),
  prior_note text,
  current_note text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index draw_flags_cycle_idx on public.draw_flags(draw_cycle_id);
create index draw_waivers_cycle_idx on public.draw_waivers(draw_cycle_id);

alter table public.draw_cycles enable row level security;
alter table public.draw_flags enable row level security;
alter table public.draw_waivers enable row level security;

create policy "Org staff manage draw_cycles" on public.draw_cycles for all to authenticated
  using (not public.is_consultant(auth.uid()) and project_id in (select id from public.projects where organization_id = public.get_user_organization_id(auth.uid())))
  with check (not public.is_consultant(auth.uid()) and project_id in (select id from public.projects where organization_id = public.get_user_organization_id(auth.uid())));

create policy "Org staff manage draw_flags" on public.draw_flags for all to authenticated
  using (draw_cycle_id in (select id from public.draw_cycles))
  with check (draw_cycle_id in (select id from public.draw_cycles));

create policy "Org staff manage draw_waivers" on public.draw_waivers for all to authenticated
  using (draw_cycle_id in (select id from public.draw_cycles))
  with check (draw_cycle_id in (select id from public.draw_cycles));
