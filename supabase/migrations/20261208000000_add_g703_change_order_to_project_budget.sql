alter table public.project_budget add column if not exists g703_change_order numeric not null default 0;
comment on column public.project_budget.g703_change_order is 'Amount shown in the G703 Change Order column. Changes the line''s revised value on the G703 only, not the G702 contract sum.';
