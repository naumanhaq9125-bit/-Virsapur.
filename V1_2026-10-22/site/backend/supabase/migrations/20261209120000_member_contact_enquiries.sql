-- Link new contact enquiries to signed-in members and store dashboard replies.
-- Existing anonymous enquiries remain visible to Admin only.
begin;
alter table public.contact_enquiries
  add column if not exists member_user_id uuid references auth.users(id) on delete set null,
  add column if not exists subject text not null default '' check (length(subject) <= 120),
  add column if not exists reply text not null default '' check (length(reply) <= 10000),
  add column if not exists replied_at timestamptz,
  add column if not exists replied_by uuid references auth.users(id);
create index if not exists contact_enquiries_member_date
  on public.contact_enquiries(member_user_id, created_at desc, id desc)
  where member_user_id is not null;
commit;
notify pgrst, 'reload schema';
