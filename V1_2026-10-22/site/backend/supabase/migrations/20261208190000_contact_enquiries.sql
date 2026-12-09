-- Public contact enquiries. Service-role only; visitors submit through the
-- same-origin server handler and never receive table access.
begin;
create table if not exists public.contact_enquiries (
  id text primary key check (id ~ '^CE-[0-9a-fA-F-]{36}$'),
  name text not null check (length(name) between 2 and 120),
  email text not null check (length(email) between 3 and 254),
  enquiry_type text not null check (length(enquiry_type) between 2 and 80),
  message text not null check (length(message) between 1 and 5000),
  status text not null default 'new' check (status in ('new','reviewing','replied','closed')),
  internal_notes text not null default '' check (length(internal_notes) <= 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
create index if not exists contact_enquiries_status_date on public.contact_enquiries(status, created_at desc, id desc);
alter table public.contact_enquiries enable row level security;
revoke all on public.contact_enquiries from public, anon, authenticated;
grant select, insert, update on public.contact_enquiries to service_role;
commit;
notify pgrst, 'reload schema';
