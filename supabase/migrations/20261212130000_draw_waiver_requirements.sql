-- Lien waiver tracking on draws.
-- A draw's waiver list (draw_waivers) is filled from the draw's own lines: every payee paid under a
-- lienable division gets a row. Hard costs (01-33 and HC), FF&E (72), and IT (77) always count; design
-- professionals (62 Architectural & Design, 63 Civil) count only where the project's state gives them
-- lien rights. Nothing here blocks a draw; it only keeps the list complete and organized.

alter table public.projects add column if not exists state text;

-- Which states give design professionals lien rights. Off until a state is added here.
create table if not exists public.lien_state_rules (
  state text primary key,
  design_pro_lien_rights boolean not null default false,
  notes text,
  updated_at timestamptz not null default now()
);
alter table public.lien_state_rules enable row level security;
create policy "Signed-in users read lien_state_rules" on public.lien_state_rules
  for select to authenticated using (true);
create policy "Org admins manage lien_state_rules" on public.lien_state_rules
  for all to authenticated
  using (exists (select 1 from public.organization_members om where om.user_id = auth.uid() and om.access_level = 'admin'))
  with check (exists (select 1 from public.organization_members om where om.user_id = auth.uid() and om.access_level = 'admin'));

alter table public.draw_waivers
  add column if not exists document_url text,
  add column if not exists auto_generated boolean not null default false;

create or replace function public.is_lienable_division(div text, design_pro boolean default false)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when div is null or btrim(div) = '' then false
    when upper(btrim(div)) = 'HC' then true
    else coalesce((
      select case
        when n between 1 and 33 then true
        when n in (72, 77) then true
        when n in (62, 63) then coalesce(design_pro, false)
        else false
      end
      from (select nullif(substring(btrim(div) from '^[0-9]+'), '')::int as n) x
    ), false)
  end
$$;

-- Payee names on draw lines are cut short ("Bay Mechanical & Elect"), so names are compared in a
-- simplified form and a shorter name matches a longer one that starts with it.
create or replace function public.lien_payee_key(p text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g'))
$$;

create or replace function public.lien_payee_match(a text, b text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select a <> '' and b <> '' and (
    a = b or (least(length(a), length(b)) >= 6 and (starts_with(a, b) or starts_with(b, a)))
  )
$$;

-- Adds a waiver row for every lienable payee on the draw that does not have one yet, and keeps the
-- amount on generated rows current. Rows already on the list (including ones marked N/A) are left
-- alone. A payee marked N/A on the prior draw starts as N/A here. Funded draws are never touched.
-- Returns the number of rows added.
create or replace function public.sync_draw_waivers(p_cycle_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  c record;
  design boolean;
  dh_id uuid;
  prev_id uuid;
  r record;
  existing_id uuid;
  prev_status text;
  prev_note text;
  next_sort integer;
  added integer := 0;
begin
  select dc.id, dc.project_id, dc.draw_number, dc.stage, pr.state
    into c
    from draw_cycles dc join projects pr on pr.id = dc.project_id
    where dc.id = p_cycle_id;
  if not found or c.stage = 'funded' then
    return 0;
  end if;

  design := coalesce((select l.design_pro_lien_rights from lien_state_rules l where l.state = upper(btrim(c.state))), false);
  select id into dh_id from draw_history where project_id = c.project_id and draw_number = c.draw_number;
  select id into prev_id from draw_cycles where project_id = c.project_id and draw_number = c.draw_number - 1;
  select coalesce(max(sort_order) + 1, 0) into next_sort from draw_waivers where draw_cycle_id = p_cycle_id;

  for r in
    select min(btrim(bt.payee)) as payee, lien_payee_key(bt.payee) as k, sum(bt.amount) as amt
    from budget_transactions bt
    where bt.project_id = c.project_id
      and coalesce(bt.exclude_from_draw, false) = false
      and (
        (dh_id is not null and bt.draw_id = dh_id)
        or (dh_id is null and bt.draw_id is null and bt.status = 'Approved')
      )
      and is_lienable_division(bt.division_number, design)
      -- not lien holders: owner-side payments, card payments, and draw adjustments
      and lien_payee_key(bt.payee) !~ '(witness development|american express|adjustment|tenant)'
    group by lien_payee_key(bt.payee)
    having sum(bt.amount) > 0 and lien_payee_key(bt.payee) <> ''
    order by sum(bt.amount) desc
  loop
    existing_id := null;
    select w.id into existing_id
      from draw_waivers w
      where w.draw_cycle_id = p_cycle_id and lien_payee_match(lien_payee_key(w.vendor), r.k)
      limit 1;

    if existing_id is not null then
      update draw_waivers set amount = r.amt
        where id = existing_id and (auto_generated or amount is null);
      continue;
    end if;

    prev_status := null;
    prev_note := null;
    if prev_id is not null then
      select w.current_status, w.current_note into prev_status, prev_note
        from draw_waivers w
        where w.draw_cycle_id = prev_id and lien_payee_match(lien_payee_key(w.vendor), r.k)
        limit 1;
    end if;

    insert into draw_waivers (draw_cycle_id, vendor, amount, prior_status, current_status, prior_note, sort_order, auto_generated)
    values (
      p_cycle_id, r.payee, r.amt,
      coalesce(prev_status, 'na'),
      case when prev_status = 'na' then 'na' else 'missing' end,
      prev_note,
      next_sort, true
    );
    next_sort := next_sort + 1;
    added := added + 1;
  end loop;

  return added;
end;
$$;

revoke execute on function public.sync_draw_waivers(uuid) from public, anon;
grant execute on function public.sync_draw_waivers(uuid) to authenticated;
