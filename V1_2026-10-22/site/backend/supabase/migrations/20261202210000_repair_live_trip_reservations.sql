-- Apply after 006_hosted_member_data.sql. A row in cms_live_snapshots is the
-- publication decision; older promoted rows can retain status=draft in data.
begin;

create or replace function public.create_official_trip_booking(
  p_booking_id text,p_trip_id text,p_trip_slug text,p_trip_title text,
  p_user_id uuid,p_full_name text,p_email text,p_phone text,p_seats integer,p_status text
) returns setof public.official_trip_bookings
language plpgsql security definer set search_path=public,pg_temp as $$
declare trip jsonb; booked integer; capacity integer;
begin
  if p_trip_id !~ '^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,159}$' or p_booking_id !~ '^VT-[0-9a-fA-F-]{36}$' then
    raise exception 'Invalid reservation details' using errcode='22023';
  end if;
  if p_status not in ('pending','pending_payment') or length(p_full_name) not between 2 and 80
     or length(p_email) not between 3 and 254 or length(p_phone)>40 or p_seats not between 1 and 10 then
    raise exception 'Check your reservation details' using errcode='22023';
  end if;
  if p_user_id is null then
    raise exception 'Sign in is required to reserve seats' using errcode='28000';
  end if;

  perform pg_advisory_xact_lock(hashtext('official-trip:'||p_trip_id));
  select data into trip from public.cms_live_snapshots
    where content_kind='record' and collection='events' and record_id=p_trip_id limit 1;
  if trip is null or trip->>'scheduleType'<>'heritage-trip' or coalesce(trip->>'demo','false')='true'
     or trip->>'registrationState'<>'open' or nullif(trip->>'end','') is null
     or (trip->>'end')::timestamptz<now() then
    raise exception 'Reservations are closed for this trip' using errcode='P0001';
  end if;

  capacity:=nullif(trip->>'capacity','')::integer;
  update public.official_trip_bookings
    set status='cancelled',payment_status='expired',hold_expires_at=null
    where trip_id=p_trip_id and status='pending_payment'
      and hold_expires_at is not null and hold_expires_at<=now();
  select coalesce(sum(seats),0) into booked from public.official_trip_bookings
    where trip_id=p_trip_id and status in ('pending','confirmed','pending_payment');
  if capacity is not null and booked+p_seats>capacity then
    raise exception 'Not enough seats remain for this reservation' using errcode='P0001';
  end if;

  return query insert into public.official_trip_bookings
    (id,trip_id,user_id,trip_slug,trip_title,full_name,email,phone,seats,status,payment_status,payment_amount,payment_currency)
    values (p_booking_id,p_trip_id,p_user_id,p_trip_slug,p_trip_title,p_full_name,p_email,p_phone,p_seats,
      p_status,case when p_status='pending_payment' then 'checkout_pending' else 'not_required' end,null,null)
    returning *;
end; $$;

revoke all on function public.create_official_trip_booking(text,text,text,text,uuid,text,text,text,integer,text)
  from public,anon,authenticated;
grant execute on function public.create_official_trip_booking(text,text,text,text,uuid,text,text,text,integer,text)
  to service_role;
commit;
