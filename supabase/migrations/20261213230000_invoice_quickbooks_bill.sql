-- QuickBooks bill + payment status carried on the Innsights invoice (bill creation now; payment sync follows).
alter table public.invoices
  add column if not exists qb_bill_id text,
  add column if not exists qb_sync_status text,        -- pending | in_quickbooks | error | not_connected (payment sync adds partially_paid | paid | cleared | voided)
  add column if not exists qb_bill_balance numeric,
  add column if not exists qb_amount_paid numeric,
  add column if not exists qb_payment_method text,
  add column if not exists qb_cleared_date date,
  add column if not exists qb_last_synced_at timestamptz,
  add column if not exists qb_sync_error text;
create index if not exists invoices_qb_bill_id_idx on public.invoices (qb_bill_id) where qb_bill_id is not null;

-- Maps Innsights divisions to this company's QuickBooks accounts: {"0310": "<QB account id>", "default": "<QB account id>"}.
alter table public.quickbooks_connections add column if not exists account_map jsonb not null default '{}'::jsonb;
