-- Deferred fees: earned (counted as cost) but not paid until released.
-- A release is a line with no cost and a negative deferred amount, so it is payable.
alter table public.invoices            add column if not exists deferred_amount numeric(14,2) not null default 0;
alter table public.invoice_line_items  add column if not exists deferred_amount numeric(14,2) not null default 0;
alter table public.budget_transactions add column if not exists deferred_amount numeric(14,2) not null default 0;

create or replace function public.set_net_after_deferred() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.deferred_amount <> 0 or (tg_op = 'UPDATE' and old.deferred_amount <> 0) then
    new.net_amount := coalesce(new.amount, 0) - coalesce(new.retainage_amount, 0) - new.deferred_amount;
  end if;
  return new;
end $$;

drop trigger if exists net_after_deferred on public.invoices;
create trigger net_after_deferred before insert or update on public.invoices
  for each row execute function public.set_net_after_deferred();
drop trigger if exists net_after_deferred on public.invoice_line_items;
create trigger net_after_deferred before insert or update on public.invoice_line_items
  for each row execute function public.set_net_after_deferred();
drop trigger if exists net_after_deferred on public.budget_transactions;
create trigger net_after_deferred before insert or update on public.budget_transactions
  for each row execute function public.set_net_after_deferred();
