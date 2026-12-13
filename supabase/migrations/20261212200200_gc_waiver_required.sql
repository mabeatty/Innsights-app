-- The general contractor must provide a lien waiver on every draw.
-- The GC is the vendor on the project's active Prime contract. sync_draw_waivers now guarantees it a row on every
-- open draw, regardless of the division its lines are coded to, and puts a GC row marked N/A back to missing.
-- Runs once now for every draw that isn't funded.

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
  g record;
  gk text;
  gamt numeric;
  gstatus text;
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
      and lien_payee_key(bt.payee) !~ '(witness development|american express|adjustment|tenant|expens|reimburs|edison|rumpke|waste|dumpster|tidy tim|landmark|equipment share|^(bfs|emm)( |$))'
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


  -- The general contractor always owes a waiver, whatever division its lines are coded to and even when it has
  -- no line on the draw. The GC is the vendor on the project's active Prime contract. A GC row marked N/A is
  -- put back to missing.
  for g in
    select v.name as vendor
    from contracts k join vendors v on v.id = k.vendor_id
    where k.project_id = c.project_id and k.contract_type = 'Prime' and k.status = 'Active' and v.name is not null
  loop
    gk := lien_payee_key(g.vendor);
    if gk = '' then continue; end if;
    existing_id := null;
    select w.id into existing_id
      from draw_waivers w
      where w.draw_cycle_id = p_cycle_id and lien_payee_match(lien_payee_key(w.vendor), gk)
      order by w.sort_order
      limit 1;
    if existing_id is not null then
      update draw_waivers set current_status = 'missing', current_note = null
        where id = existing_id and current_status = 'na';
      continue;
    end if;

    select sum(bt.amount) into gamt
      from budget_transactions bt
      where bt.project_id = c.project_id
        and coalesce(bt.exclude_from_draw, false) = false
        and ((dh_id is not null and bt.draw_id = dh_id) or (dh_id is null and bt.draw_id is null and bt.status = 'Approved'))
        and lien_payee_match(lien_payee_key(bt.payee), gk);

    prev_status := null;
    prev_note := null;
    if prev_id is not null then
      select w.current_status, w.current_note into prev_status, prev_note
        from draw_waivers w
        where w.draw_cycle_id = prev_id and lien_payee_match(lien_payee_key(w.vendor), gk)
        limit 1;
    end if;
    gstatus := case when prev_id is null then 'na' when prev_status in ('received', 'issue') then prev_status else 'missing' end;

    insert into draw_waivers (draw_cycle_id, vendor, amount, prior_status, current_status, prior_note, sort_order, auto_generated)
    values (p_cycle_id, g.vendor, gamt, gstatus, 'missing', case when prev_status in ('received', 'issue') then prev_note end, next_sort, true);
    next_sort := next_sort + 1;
    added := added + 1;
  end loop;

  return added;
end;
$$;

revoke execute on function public.sync_draw_waivers(uuid) from public, anon;
grant execute on function public.sync_draw_waivers(uuid) to authenticated;

select public.sync_draw_waivers(id) from public.draw_cycles where stage <> 'funded';
