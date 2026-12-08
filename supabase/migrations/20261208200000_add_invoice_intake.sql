-- Invoice intake from Google Drive and Gmail.
-- The first three tables hold secrets: row security is on with no policies, so only the server can read them.
create table public.google_connections (
  organization_id uuid primary key,
  email text not null,
  refresh_token text not null,
  connected_by uuid not null,
  connected_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_error text
);
create table public.google_oauth_states (
  state text primary key,
  organization_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
create table public.intake_config (
  id boolean primary key default true check (id),
  cron_token text not null default (gen_random_uuid()::text || gen_random_uuid()::text)
);
insert into public.intake_config default values;
alter table public.google_connections enable row level security;
alter table public.google_oauth_states enable row level security;
alter table public.intake_config enable row level security;
revoke all on public.google_connections, public.google_oauth_states, public.intake_config from anon, authenticated;

create table public.intake_folders (
  project_id uuid primary key references public.projects(id) on delete cascade,
  folder_id text not null,
  code text not null,
  description text not null
);
alter table public.intake_folders enable row level security;
insert into public.intake_folders (project_id, folder_id, code, description)
select v.project_id::uuid, v.folder_id, v.code, v.description
from (values
  ('236e8998-00aa-4380-876d-fec6b15ddd87', '14ja-wC9NObat0YmRzlpujZgPubZGLfy2', '169', 'Intech TownePlace Suites; GC Integrate Build'),
  ('471ed6bf-a488-442c-81d9-fba95acb88e2', '1e9IVJGoCv5w5fB8Lbd5xRlE7ugocgMlJ', '801', 'Ashland Home2 / Pump House; GC Moment'),
  ('722ea5d4-eb7a-4da2-a6e0-5b2085bc255c', '1JhSaA6yQyKLUFNYsVZtSxffby4DkEHpZ', '217', 'Cleveland AC Hotel, 629 Euclid; CM Venvidici')
) as v(project_id, folder_id, code, description)
where exists (select 1 from public.projects p where p.id = v.project_id::uuid);

create table public.intake_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid references public.projects(id) on delete set null,
  source text not null check (source in ('drive','gmail')),
  external_id text not null,
  file_name text,
  link text,
  document_type text,
  vendor text,
  invoice_number text,
  invoice_date date,
  amount numeric,
  status text not null check (status in ('added','matched','possible_duplicate','not_in_drive','needs_review','ignored','dismissed')),
  match_note text,
  invoice_id uuid references public.invoices(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, external_id)
);
alter table public.intake_items enable row level security;
create policy "Org staff view intake_items" on public.intake_items for select to authenticated
  using (not public.is_consultant(auth.uid()) and organization_id = public.get_user_organization_id(auth.uid()));

select cron.schedule('invoice-intake-hourly', '17 * * * *', $$
  select net.http_post(
    url := 'https://zwkelhwxvfthpdlquill.supabase.co/functions/v1/google-intake',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from public.intake_config)),
    body := '{"action":"scan"}'::jsonb,
    timeout_milliseconds := 150000
  )
$$);
