-- Exceptions found while syncing bill/payment status back from QuickBooks.
create table if not exists public.qb_sync_exceptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete cascade,
  kind text not null,   -- no_bill | bill_without_invoice | payment_mismatch | voided_after_approval | uncleared_30_days
  ref text not null,    -- invoice id or QuickBooks bill id, so each problem is recorded once
  detail text,
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (project_id, kind, ref)
);
alter table public.qb_sync_exceptions enable row level security;
create policy "Org members read qb_sync_exceptions" on public.qb_sync_exceptions for select to authenticated
  using (org_id = public.get_user_organization_id(auth.uid()));
grant all on public.qb_sync_exceptions to service_role;
