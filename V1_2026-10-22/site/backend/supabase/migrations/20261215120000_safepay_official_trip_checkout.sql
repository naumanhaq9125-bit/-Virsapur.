-- Apply after 20261203010000_reconcile_stripe_before_releasing_seats.sql.
-- Keep the legacy Stripe columns for historical records; new paid bookings use Safepay trackers.
begin;

alter table public.official_trip_bookings add column if not exists safepay_tracker_id text;
create unique index if not exists official_trip_bookings_safepay_tracker_idx
  on public.official_trip_bookings(safepay_tracker_id)
  where safepay_tracker_id is not null;

drop function if exists public.reconcile_official_trip_checkout(text,text,text,boolean,text,integer,text);
create function public.reconcile_official_trip_checkout(
  p_booking_id text,p_tracker_id text,p_outcome text,p_payment_matches boolean,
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
  if not found or booking.trip_id<>booking_trip_id or booking.safepay_tracker_id is distinct from p_tracker_id then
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

revoke all on function public.reconcile_official_trip_checkout(text,text,text,boolean,text,integer,text)
  from public,anon,authenticated;
grant execute on function public.reconcile_official_trip_checkout(text,text,text,boolean,text,integer,text)
  to service_role;
notify pgrst, 'reload schema';
commit;
