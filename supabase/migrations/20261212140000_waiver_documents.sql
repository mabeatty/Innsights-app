-- Log of lien waiver files found in Drive: what each one says, how it was checked, and where it landed.
-- The waiver-intake function writes this; staff can read it. The draw's waiver list (draw_waivers)
-- shows the result.

create table if not exists public.waiver_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  external_id text not null,
  file_name text not null,
  link text,
  project_id uuid references public.projects(id) on delete set null,
  draw_number integer,
  waiver_type text check (waiver_type in ('conditional', 'unconditional')),
  claimant text,
  amount numeric,
  extracted jsonb,
  -- read: waiting to be placed; applied: written to a draw's waiver list; pending_draw: its draw hasn't
  -- been started yet; filed: its draw is already funded, so nothing was changed; unmatched: no payee or
  -- draw could be found; unreadable: the file couldn't be read
  status text not null default 'read' check (status in ('read', 'applied', 'pending_draw', 'filed', 'unmatched', 'unreadable')),
  slot text check (slot in ('prior', 'current')),
  draw_waiver_id uuid references public.draw_waivers(id) on delete set null,
  checks jsonb not null default '[]'::jsonb,
  note text,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  unique (organization_id, external_id)
);

create index if not exists waiver_documents_project_idx on public.waiver_documents(project_id);

alter table public.waiver_documents enable row level security;
create policy "Org staff read waiver_documents" on public.waiver_documents
  for select to authenticated
  using (
    not public.is_consultant(auth.uid())
    and organization_id = public.get_user_organization_id(auth.uid())
  );

-- A waiver for the previous draw's payment sits on the "prior" side of the draw it is collected with.
alter table public.draw_waivers add column if not exists prior_document_url text;
