-- Invoice intake can read several mailboxes: one saved connection per organisation and email address.
update public.google_connections set email = lower(email);
alter table public.google_connections drop constraint google_connections_pkey;
alter table public.google_connections add primary key (organization_id, email);
-- Which mailbox an emailed bill came from.
alter table public.intake_items add column mailbox text;
