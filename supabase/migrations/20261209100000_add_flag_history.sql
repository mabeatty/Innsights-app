-- Permanent history of every flag: what was found, what was said, what Claude did, and why it closed.
alter table public.draw_flags
  add column source text not null default 'manual' check (source in ('manual','auto')),
  add column fingerprint text,
  add column evidence jsonb;

-- One automatic flag per finding: re-runs never duplicate it, and a resolved finding is not raised again.
create unique index draw_flags_fingerprint_idx on public.draw_flags(draw_cycle_id, fingerprint) where fingerprint is not null;

create table public.draw_flag_events (
  id uuid primary key default gen_random_uuid(),
  flag_id uuid not null references public.draw_flags(id) on delete cascade,
  kind text not null check (kind in ('raised','comment','claude','action','resolved','reopened')),
  actor text not null,
  body text,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index draw_flag_events_flag_idx on public.draw_flag_events(flag_id, created_at);

alter table public.draw_flag_events enable row level security;
-- Staff can read and add history. There is deliberately no update or delete policy, so history cannot be rewritten.
create policy "Org staff read flag history" on public.draw_flag_events for select to authenticated
  using (flag_id in (select id from public.draw_flags));
create policy "Org staff add flag history" on public.draw_flag_events for insert to authenticated
  with check (flag_id in (select id from public.draw_flags));

-- When the automatic review last looked at each draw's workbook.
create table public.draw_reviews (
  draw_cycle_id uuid primary key references public.draw_cycles(id) on delete cascade,
  file_id text not null,
  file_modified text not null,
  reviewed_at timestamptz not null default now(),
  summary jsonb
);
alter table public.draw_reviews enable row level security;
create policy "Org staff read draw_reviews" on public.draw_reviews for select to authenticated
  using (draw_cycle_id in (select id from public.draw_cycles));

-- Flags that existed before history tracking began.
insert into public.draw_flag_events (flag_id, kind, actor, body, created_at)
  select id, 'raised', 'Innsights', 'Recorded before history tracking began.' || coalesce(' ' || detail, ''), created_at from public.draw_flags;
insert into public.draw_flag_events (flag_id, kind, actor, body, created_at)
  select id, 'resolved', 'Innsights', coalesce(resolution, 'Resolved before history tracking began.'), coalesce(resolved_at, now()) from public.draw_flags where status = 'resolved';
