-- An invoice cannot be approved (or have an approval step approved) until it has
-- a division line, because approved invoices flow into the AIA.
create or replace function public.require_division_to_approve()
returns trigger language plpgsql set search_path = public as $$
declare inv uuid; ok boolean;
begin
  if tg_table_name = 'invoices' then
    if new.status not in ('Approved','Partially Approved') or old.status is not distinct from new.status then return new; end if;
    inv := new.id;
  else
    if new.status is distinct from 'Approved' or old.status is not distinct from new.status then return new; end if;
    inv := new.invoice_id;
  end if;
  select exists (select 1 from invoice_line_items where invoice_id = inv)
      or exists (select 1 from budget_transactions where invoice_id = inv) into ok;
  if not ok then
    raise exception 'Assign a division to this invoice before approving it.' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists require_division_invoices on public.invoices;
create trigger require_division_invoices before update on public.invoices
  for each row execute function public.require_division_to_approve();
drop trigger if exists require_division_approvals on public.invoice_approvals;
create trigger require_division_approvals before update on public.invoice_approvals
  for each row execute function public.require_division_to_approve();
