-- Remember which Google permissions each connected inbox actually granted, so a future feature can tell
-- whether an inbox needs to reconnect instead of failing partway through.
alter table public.google_connections add column if not exists granted_scopes text;
