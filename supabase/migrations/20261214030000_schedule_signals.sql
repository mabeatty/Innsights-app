-- Schedule delays found in project email. Each row is one email that says something is late.
-- Created by the schedule-signals function; staff can dismiss a row once it is handled.
create table if not exists public.schedule_signals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  message_key text not null,
  mailbox text not null,
  email_link text,
  email_from text,
  email_subject text,
  email_at timestamptz,
  summary text not null,
  item_name text,
  task_id uuid references public.critical_path_tasks(id) on delete set null,
  delay_days integer,
  new_date date,
  confidence text not null default 'medium' check (confidence in ('high', 'medium', 'low')),
  status text not null default 'open' check (status in ('open', 'dismissed')),
  dismissed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (project_id, message_key)
);
create index if not exists schedule_signals_project_idx on public.schedule_signals (project_id, status);

-- Every email the scan has judged, delay or not, so Claude never reads the same email twice.
create table if not exists public.schedule_email_checked (
  project_id uuid not null references public.projects(id) on delete cascade,
  message_key text not null,
  found boolean not null default false,
  checked_at timestamptz not null default now(),
  primary key (project_id, message_key)
);

alter table public.schedule_signals enable row level security;
alter table public.schedule_email_checked enable row level security;

create policy "Org staff manage schedule_signals" on public.schedule_signals for all to authenticated
  using (not public.is_consultant(auth.uid()) and project_id in (select id from public.projects where organization_id = public.get_user_organization_id(auth.uid())))
  with check (not public.is_consultant(auth.uid()) and project_id in (select id from public.projects where organization_id = public.get_user_organization_id(auth.uid())));

grant all on public.schedule_signals, public.schedule_email_checked to service_role;
