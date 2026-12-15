-- Apply after 20261202210000_repair_live_trip_reservations.sql.
-- Expiring a local timer is not proof that a payment provider did not collect payment.
begin;

alter table public.official_trip_bookings drop constraint if exists official_trip_bookings_status_check;
alter table public.official_trip_bookings add constraint official_trip_bookings_status_check
  check (status in ('pending','pending_payment','confirmed','payment_review','declined','cancelled'));
create index if not exists official_trip_bookings_due_holds_idx
  on public.official_trip_bookings(trip_id,hold_expires_at)
  where status='pending_payment';

create or replace function public.official_trip_seats_used(p_trip_id text) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  return (select coalesce(sum(seats),0)::integer from public.official_trip_bookings
    where trip_id=p_trip_id and status in ('pending','confirmed','pending_payment'));
end; $$;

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

-- Called only after the server verifies a signed webhook or retrieves the
-- Checkout Session from Stripe. The same trip lock protects paid confirmation
-- from a concurrent new reservation taking the final seat.
create or replace function public.reconcile_official_trip_checkout(
  p_booking_id text,p_session_id text,p_outcome text,p_payment_matches boolean,
  p_payment_intent_id text,p_amount integer,p_currency text
) returns setof public.official_trip_bookings
language plpgsql security definer set search_path=public,pg_temp as $$
declare booking public.official_trip_bookings%rowtype;
        booking_trip_id text; trip jsonb; capacity integer; booked integer; matches_payment boolean;
begin
  if p_outcome not in ('paid','expired','failed','open') then
    raise exception 'Invalid checkout outcome' using errcode='22023';
  end if;
  select trip_id into booking_trip_id from public.official_trip_bookings where id=p_booking_id;
  if not found then raise exception 'Booking not found' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtext('official-trip:'||booking_trip_id));
  select * into booking from public.official_trip_bookings where id=p_booking_id for update;
  if not found or booking.trip_id<>booking_trip_id or booking.stripe_session_id is distinct from p_session_id then
    raise exception 'Checkout does not match booking' using errcode='22023';
  end if;

  if p_outcome='paid' and booking.payment_status<>'paid' then
    matches_payment:=coalesce(p_payment_matches,false)
      and p_amount is not null and p_amount=booking.payment_amount
      and upper(coalesce(p_currency,''))=booking.payment_currency;
    select data into trip from public.cms_live_snapshots
      where content_kind='record' and collection='events' and record_id=booking.trip_id limit 1;
    if trip is null or trip->>'scheduleType'<>'heritage-trip' or coalesce(trip->>'demo','false')='true'
       or trip->>'registrationState'='cancelled' then
      matches_payment:=false;
    end if;
    capacity:=nullif(trip->>'capacity','')::integer;
    select coalesce(sum(seats),0) into booked from public.official_trip_bookings
      where trip_id=booking.trip_id and id<>booking.id
        and status in ('pending','confirmed','pending_payment');
    if capacity is not null and booked+booking.seats>capacity then
      matches_payment:=false;
    end if;
    update public.official_trip_bookings
      set status=case when matches_payment then 'confirmed' else 'payment_review' end,
          payment_status=case when matches_payment then 'paid' else 'paid_needs_review' end,
          payment_intent_id=coalesce(p_payment_intent_id,payment_intent_id),
          paid_at=coalesce(paid_at,now()),hold_expires_at=null
      where id=booking.id;
  elsif p_outcome in ('expired','failed') and booking.status='pending_payment'
        and booking.payment_status='checkout_pending' then
    update public.official_trip_bookings
      set status='cancelled',payment_status=p_outcome,hold_expires_at=null
      where id=booking.id;
  end if;
  return query select * from public.official_trip_bookings where id=booking.id;
end; $$;

revoke all on function public.official_trip_seats_used(text) from public,anon,authenticated;
grant execute on function public.official_trip_seats_used(text) to service_role;
revoke all on function public.create_official_trip_booking(text,text,text,text,uuid,text,text,text,integer,text)
  from public,anon,authenticated;
grant execute on function public.create_official_trip_booking(text,text,text,text,uuid,text,text,text,integer,text)
  to service_role;
revoke all on function public.reconcile_official_trip_checkout(text,text,text,boolean,text,integer,text)
  from public,anon,authenticated;
grant execute on function public.reconcile_official_trip_checkout(text,text,text,boolean,text,integer,text)
  to service_role;
commit;
