-- Check/payment registers emailed by the bookkeeper: each PDF and each check on it, and which invoice it paid.
create table if not exists public.payment_register_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  external_id text not null,
  file_name text not null,
  mailbox text,
  sha256 text,
  payment_date date,
  status text not null default 'read',   -- read | unreadable | filed
  note text,
  created_at timestamptz not null default now(),
  unique (organization_id, external_id)
);
create table if not exists public.payment_register_rows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  file_id uuid references public.payment_register_files(id) on delete cascade,
  payment_date date,
  company text,
  bank_account text,
  vendor text not null,
  check_number text,
  amount numeric not null,
  status text not null default 'unmatched',   -- matched | ambiguous | unmatched | skipped
  invoice_id uuid references public.invoices(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);
create unique index if not exists payment_register_rows_check_uidx
  on public.payment_register_rows (organization_id, bank_account, check_number, vendor, amount) where check_number is not null;
alter table public.payment_register_files enable row level security;
alter table public.payment_register_rows enable row level security;
create policy "Org members read payment_register_files" on public.payment_register_files for select to authenticated
  using (organization_id = public.get_user_organization_id(auth.uid()));
create policy "Org members read payment_register_rows" on public.payment_register_rows for select to authenticated
  using (organization_id = public.get_user_organization_id(auth.uid()));
grant all on public.payment_register_files, public.payment_register_rows to service_role;
