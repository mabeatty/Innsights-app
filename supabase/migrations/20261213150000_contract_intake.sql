-- Log of contract, purchase order, change order and proposal files found in Drive and in the connected inboxes:
-- what each one says and where it landed. The contract-intake function writes this; staff can read it.
-- Signed contracts and POs land on the project's Contracts tab, change orders on its Change Orders tab (as
-- "Proposed", so no budget moves until a person approves), proposals and quotes on its bid tabulation.

create table if not exists public.contract_intake_docs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  external_id text not null,
  file_name text not null,
  link text,
  mailbox text,
  sha256 text,
  project_id uuid references public.projects(id) on delete set null,
  kind text check (kind in ('contract', 'purchase_order', 'change_order', 'quote', 'other')),
  vendor text,
  amount numeric,
  extracted jsonb,
  -- read: waiting to be placed; applied: added to the project; filed: already there, or not something to add;
  -- unsigned: a contract or PO that isn't signed yet, so it is not a commitment; unmatched: no project or
  -- vendor could be found; unreadable: the file couldn't be read
  status text not null default 'read' check (status in ('read', 'applied', 'filed', 'unsigned', 'unmatched', 'unreadable')),
  note text,
  contract_id uuid references public.contracts(id) on delete set null,
  change_order_id uuid references public.change_orders(id) on delete set null,
  quote_id uuid references public.vendor_quotes(id) on delete set null,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  unique (organization_id, external_id)
);

create index if not exists contract_intake_docs_project_idx on public.contract_intake_docs(project_id);
create index if not exists contract_intake_docs_sha_idx on public.contract_intake_docs(organization_id, sha256);

alter table public.contract_intake_docs enable row level security;
create policy "Org staff read contract_intake_docs" on public.contract_intake_docs
  for select to authenticated
  using (
    not public.is_consultant(auth.uid())
    and organization_id = public.get_user_organization_id(auth.uid())
  );

-- Where a contract came from. Null means someone entered it by hand.
alter table public.contracts add column if not exists source text check (source in ('email', 'drive'));
