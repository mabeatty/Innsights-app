create table if not exists public.ai_usage_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  function_name text not null,
  model text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  organization_id uuid
);
create index if not exists ai_usage_log_created_idx on public.ai_usage_log (created_at desc);
create table if not exists public.ai_budget (
  id boolean primary key default true check (id),
  daily_token_cap bigint not null default 3000000,
  paused boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.ai_budget (id) values (true) on conflict do nothing;
create table if not exists public.draw_email_verdicts (
  candidate_id text primary key,
  confirms boolean not null,
  summary text,
  created_at timestamptz not null default now()
);
alter table public.ai_usage_log enable row level security;
alter table public.ai_budget enable row level security;
alter table public.draw_email_verdicts enable row level security;
create policy "Org members read ai_usage_log" on public.ai_usage_log for select to authenticated
  using (organization_id = public.get_user_organization_id(auth.uid()));
create policy "Authenticated read ai_budget" on public.ai_budget for select to authenticated using (true);
grant all on public.ai_usage_log, public.ai_budget, public.draw_email_verdicts to service_role;
