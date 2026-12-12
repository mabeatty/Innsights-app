alter table public.intake_items add column if not exists lines jsonb, add column if not exists lines_project_id uuid;
