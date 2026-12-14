-- One QuickBooks company per project entity. A NULL project_id is the organization's own
-- (corporate) connection used for card-expense pushes, chart-of-accounts sync and dev-fee revenue.
alter table public.quickbooks_connections
  add column if not exists project_id uuid references public.projects(id) on delete cascade;
create unique index if not exists quickbooks_connections_org_realm_uidx on public.quickbooks_connections (org_id, realm_id);
create unique index if not exists quickbooks_connections_project_uidx on public.quickbooks_connections (project_id) where project_id is not null;
create unique index if not exists quickbooks_connections_corporate_uidx on public.quickbooks_connections (org_id) where project_id is null;
