-- Lets a project be taken off the Draw Overview list without touching its draw history.
alter table public.projects add column if not exists show_on_draws boolean not null default true;
