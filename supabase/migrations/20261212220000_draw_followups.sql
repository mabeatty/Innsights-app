-- A record that someone emailed about an open item, so the team can see it was followed up.
-- Written only by the send-draw-email function after Gmail accepts the message.
create table public.draw_followups (
  id uuid primary key default gen_random_uuid(),
  draw_cycle_id uuid not null references public.draw_cycles(id) on delete cascade,
  flag_id uuid references public.draw_flags(id) on delete cascade,
  vendor text, -- set for lien waiver follow-ups; keyed by name so it survives a waiver list refresh
  sent_by text not null,
  sent_to text[] not null,
  subject text not null,
  sent_at timestamptz not null default now(),
  check ((flag_id is not null) <> (vendor is not null))
);
create index draw_followups_cycle_idx on public.draw_followups(draw_cycle_id, sent_at desc);

alter table public.draw_followups enable row level security;
-- Staff can read. There is no insert, update or delete policy: only the send function writes, and history is not rewritten.
create policy "Org staff read draw_followups" on public.draw_followups for select to authenticated
  using (draw_cycle_id in (select id from public.draw_cycles));
