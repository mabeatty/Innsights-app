-- Lien waiver list cleanup.
-- 1. Payees that are not lien holders or are de minimis (utilities, trash and toilet service, legal notices, expense
--    reimbursements, Equipment Share, BFS, EMM)
--    no longer get a waiver row, even when their invoice is coded to a lienable division such as 01.
-- 2. A short name ("RWH", "JBC") now matches a longer one that starts with it as whole words
--    ("RWH Construction", "JBC Masonry"), so the list doesn't carry the same payee twice.
-- 3. Generated rows that were added by mistake are removed from draws still open. Only rows nobody has touched
--    (still "missing", no document linked) are removed.

create or replace function public.lien_payee_match(a text, b text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select a <> '' and b <> '' and (
    a = b
    or starts_with(a, b || ' ') or starts_with(b, a || ' ')
    or (least(length(a), length(b)) >= 6 and (starts_with(a, b) or starts_with(b, a)))
  )
$$;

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

  return added;
end;
$$;

revoke execute on function public.sync_draw_waivers(uuid) from public, anon;
grant execute on function public.sync_draw_waivers(uuid) to authenticated;

delete from public.draw_waivers w
using public.draw_cycles dc
where dc.id = w.draw_cycle_id
  and dc.stage <> 'funded'
  and w.current_status = 'missing'
  and w.document_url is null
  and (
    lien_payee_key(w.vendor) ~ '(witness development|american express|adjustment|tenant|expens|reimburs|edison|rumpke|waste|dumpster|tidy tim|landmark|equipment share|^(bfs|emm)( |$))'
    or (
      w.auto_generated
      and exists (
        select 1 from public.draw_waivers o
        where o.draw_cycle_id = w.draw_cycle_id and o.id <> w.id and not o.auto_generated
          and lien_payee_match(lien_payee_key(o.vendor), lien_payee_key(w.vendor))
      )
    )
  );
