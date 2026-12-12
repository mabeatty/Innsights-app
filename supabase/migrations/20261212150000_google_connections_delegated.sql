-- With domain-wide delegation a watched mailbox needs no saved personal token.
alter table public.google_connections alter column refresh_token drop not null;
