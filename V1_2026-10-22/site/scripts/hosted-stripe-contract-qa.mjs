import assert from 'node:assert/strict';
import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {createHostedMemberHandlers} from '../backend/hosted-members.mjs';

const signingSecret='whsec_qa_hosted_booking';
const env={PRODUCTION_CMS_ENABLED:'true',TRIP_BOOKINGS_ENABLED:'true',PAYMENT_MODE:'stripe',STRIPE_SECRET_KEY:'sk_test_qa',STRIPE_WEBHOOK_SECRET:signingSecret,SUPABASE_URL:'https://supabase.example',SUPABASE_PUBLISHABLE_KEY:'qa-publishable',SUPABASE_SECRET_KEY:'qa-secret'};
const bookings=[];
const sessions=new Map();
let reconciliations=0;
const booking=(overrides={})=>({id:`VT-${randomUUID()}`,trip_id:'qa-trip',trip_title:'QA trip',user_id:'qa-user',stripe_session_id:`cs_test_${randomUUID().replaceAll('-','')}`,status:'pending_payment',payment_status:'checkout_pending',payment_amount:5000,payment_currency:'PKR',seats:1,hold_expires_at:new Date(Date.now()+1800000).toISOString(),created_at:new Date().toISOString(),...overrides});
const sessionFor=(row,overrides={})=>({id:row.stripe_session_id,object:'checkout.session',client_reference_id:row.id,metadata:{bookingId:row.id,tripId:row.trip_id,userId:row.user_id},payment_status:'paid',status:'complete',amount_total:row.payment_amount,currency:'pkr',payment_intent:'pi_qa',...overrides});
const add=(row,session)=>{bookings.push(row);sessions.set(row.stripe_session_id,session);return row;};
const filterRows=url=>bookings.filter(row=>['id','stripe_session_id','trip_id','status','payment_status','user_id'].every(key=>{
  const filter=url.searchParams.get(key);return !filter||filter.startsWith('eq.')&&row[key]===filter.slice(3);
})).filter(row=>!url.searchParams.get('hold_expires_at')||Date.parse(row.hold_expires_at)<=Date.parse(url.searchParams.get('hold_expires_at').slice(4)));
const fetcher=async(input,options={})=>{
  const url=new URL(input);
  if(url.pathname==='/rest/v1/official_trip_bookings')return Response.json(filterRows(url));
  if(url.pathname==='/rest/v1/cms_live_snapshots')return Response.json([{data:{id:'qa-trip',scheduleType:'heritage-trip',registrationState:'open',start:new Date(Date.now()+86400000).toISOString(),end:new Date(Date.now()+172800000).toISOString(),capacity:10,commerce:{amount:50,currency:'PKR'}}}]);
  if(url.pathname==='/rest/v1/cms_records')return Response.json([{status:'published'}]);
  if(url.pathname==='/rest/v1/rpc/official_trip_seats_used')return Response.json(bookings.filter(row=>['pending','confirmed','pending_payment'].includes(row.status)).reduce((sum,row)=>sum+row.seats,0));
  if(url.pathname==='/rest/v1/rpc/reconcile_official_trip_checkout'){
    const body=JSON.parse(options.body),row=bookings.find(item=>item.id===body.p_booking_id);
    assert.ok(row);assert.equal(row.stripe_session_id,body.p_session_id);reconciliations++;
    if(body.p_outcome==='paid'&&row.payment_status!=='paid'){
      const matches=body.p_payment_matches&&body.p_amount===row.payment_amount&&body.p_currency===row.payment_currency;
      const occupied=bookings.filter(item=>item.id!==row.id&&['pending','confirmed','pending_payment'].includes(item.status)).reduce((sum,item)=>sum+item.seats,0);
      row.status=matches&&occupied+row.seats<=10?'confirmed':'payment_review';row.payment_status=row.status==='confirmed'?'paid':'paid_needs_review';row.hold_expires_at=null;
    }else if(['expired','failed'].includes(body.p_outcome)&&row.status==='pending_payment'&&row.payment_status==='checkout_pending'){
      row.status='cancelled';row.payment_status=body.p_outcome;row.hold_expires_at=null;
    }
    return Response.json([row]);
  }
  throw new Error(`Unexpected request: ${url.pathname}`);
};
const stripeClient={checkout:{sessions:{retrieve:async id=>{const session=sessions.get(id);if(session instanceof Error)throw session;if(!session)throw new Error('Unknown QA checkout');return session;}}},webhooks:{constructEvent:(raw,signature,secret)=>{
  assert.equal(secret,signingSecret);const parts=Object.fromEntries(signature.split(',').map(part=>part.split('=')));
  const expected=createHmac('sha256',secret).update(`${parts.t}.${raw.toString()}`).digest('hex');
  assert.ok(timingSafeEqual(Buffer.from(parts.v1,'hex'),Buffer.from(expected,'hex')));
  return JSON.parse(raw.toString());
}}};
const handlers=createHostedMemberHandlers({env,fetcher,stripeClient,member:async()=>({user:{id:'qa-user'}}),rateLimit:async()=>{}});
const send=async(row,type='checkout.session.completed')=>{
  const body=JSON.stringify({id:`evt_${randomUUID()}`,object:'event',type,data:{object:{id:row.stripe_session_id,metadata:{bookingId:row.id}}}}),timestamp=Math.floor(Date.now()/1000),signature=createHmac('sha256',signingSecret).update(`${timestamp}.${body}`).digest('hex');
  const response=await handlers.stripeWebhook(new Request('https://virsapur.example/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':`t=${timestamp},v1=${signature}`,'content-type':'application/json'},body}));
  return {status:response.status,body:await response.json()};
};
const list=async()=>{
  const response=await handlers.memberBookings(new Request('https://virsapur.example/api/member/trip-bookings'));
  assert.equal(response.status,200);return (await response.json()).items;
};

const paid=add(booking(),null);sessions.set(paid.stripe_session_id,sessionFor(paid));
assert.equal((await send(paid)).status,200);assert.equal(paid.status,'confirmed');assert.equal(paid.payment_status,'paid');
const countAfterPaid=reconciliations;assert.equal((await send(paid)).status,200);assert.equal(paid.payment_status,'paid');assert.equal(reconciliations,countAfterPaid+1);

const previouslyExpired=add(booking({status:'cancelled',payment_status:'expired',hold_expires_at:null}),null);sessions.set(previouslyExpired.stripe_session_id,sessionFor(previouslyExpired));
assert.equal((await list()).find(item=>item.id===previouslyExpired.id).status,'confirmed');assert.equal(previouslyExpired.payment_status,'paid');

const wrongAmount=add(booking(),null);sessions.set(wrongAmount.stripe_session_id,sessionFor(wrongAmount,{amount_total:1}));
assert.equal((await send(wrongAmount)).status,200);assert.equal(wrongAmount.status,'payment_review');assert.equal(wrongAmount.payment_status,'paid_needs_review');

const expired=add(booking({hold_expires_at:new Date(Date.now()-60000).toISOString()}),null);sessions.set(expired.stripe_session_id,sessionFor(expired,{payment_status:'unpaid',status:'expired'}));
const availability=await handlers.tripBooking(new Request('https://virsapur.example/api/member/trip-bookings?tripId=qa-trip'));
assert.equal(availability.status,200);assert.equal(expired.status,'cancelled');assert.equal(expired.payment_status,'expired');

const staleExpiry=add(booking(),null);sessions.set(staleExpiry.stripe_session_id,sessionFor(staleExpiry));
assert.equal((await send(staleExpiry,'checkout.session.expired')).status,200);assert.equal(staleExpiry.status,'confirmed');

for(let i=0;i<7;i++)add(booking({status:'pending',payment_status:'not_required',stripe_session_id:null}),null);
const fullTripPayment=add(booking({status:'cancelled',payment_status:'expired',hold_expires_at:null}),null);sessions.set(fullTripPayment.stripe_session_id,sessionFor(fullTripPayment));
assert.equal((await send(fullTripPayment)).status,200);assert.equal(fullTripPayment.status,'payment_review');assert.equal(fullTripPayment.payment_status,'paid_needs_review');

const unavailable=add(booking({status:'cancelled',payment_status:'expired',hold_expires_at:null}),null);sessions.set(unavailable.stripe_session_id,new Error('Stripe unavailable'));
const rendered=(await list()).find(item=>item.id===unavailable.id);assert.equal(rendered.verificationPending,true);assert.equal(unavailable.status,'cancelled');

const disabled=createHostedMemberHandlers({env:{...env,TRIP_BOOKINGS_ENABLED:'false'},fetcher,stripeClient});
assert.equal((await disabled.stripeWebhook(new Request('https://virsapur.example/api/stripe/webhook',{method:'POST'}))).status,404);
console.log(JSON.stringify({ok:true,syntheticOnly:true}));
