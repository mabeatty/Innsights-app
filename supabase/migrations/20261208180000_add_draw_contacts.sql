-- Who to email about a project's draw items. Used by "Draft email" in Draw Overview.
create table public.draw_contacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  company text not null,
  contact_name text,
  email text not null,
  role text not null default 'other' check (role in ('contractor','lender','vendor','other')),
  created_at timestamptz not null default now(),
  unique (project_id, email)
);

alter table public.draw_contacts enable row level security;

create policy "Org staff manage draw_contacts" on public.draw_contacts for all to authenticated
  using (not public.is_consultant(auth.uid()) and project_id in (select id from public.projects where organization_id = public.get_user_organization_id(auth.uid())))
  with check (not public.is_consultant(auth.uid()) and project_id in (select id from public.projects where organization_id = public.get_user_organization_id(auth.uid())));
