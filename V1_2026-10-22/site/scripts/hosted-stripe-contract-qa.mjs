import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {createHostedMemberHandlers} from '../backend/hosted-members.mjs';

const signingSecret='whsec_qa_hosted_booking';
const env={PRODUCTION_CMS_ENABLED:'true',TRIP_BOOKINGS_ENABLED:'true',PAYMENT_MODE:'stripe',STRIPE_SECRET_KEY:'sk_test_qa',STRIPE_WEBHOOK_SECRET:signingSecret,SUPABASE_URL:'https://supabase.example',SUPABASE_PUBLISHABLE_KEY:'qa-publishable',SUPABASE_SECRET_KEY:'qa-secret'};
const bookings=[];
let writes=0;
const fetcher=async(input,options={})=>{
  const url=new URL(input);
  assert.equal(url.pathname,'/rest/v1/official_trip_bookings');
  const matches=row=>['id','stripe_session_id','status','payment_status'].every(key=>{
    const filter=url.searchParams.get(key);
    if(!filter)return true;
    if(filter.startsWith('eq.'))return row[key]===filter.slice(3);
    if(filter.startsWith('in.('))return filter.slice(4,-1).split(',').includes(row[key]);
    throw new Error(`Unexpected filter ${key}: ${filter}`);
  });
  let rows=bookings.filter(matches);
  if(options.method==='PATCH'){
    const body=JSON.parse(options.body);
    for(const row of rows)Object.assign(row,body);
    writes+=rows.length;
    if(options.headers.Prefer==='return=minimal')rows=[];
  }
  return new Response(JSON.stringify(rows),{status:200,headers:{'content-type':'application/json'}});
};
const handlers=createHostedMemberHandlers({env,fetcher});
const booking=(overrides={})=>({id:`VT-${randomUUID()}`,trip_id:'qa-trip',user_id:'qa-user',stripe_session_id:`cs_test_${randomUUID()}`,status:'pending_payment',payment_status:'checkout_pending',payment_amount:5000,payment_currency:'PKR',hold_expires_at:new Date(Date.now()+1800000).toISOString(),...overrides});
const eventFor=(row,type='checkout.session.completed',overrides={})=>({id:`evt_${randomUUID()}`,object:'event',type,data:{object:{id:row.stripe_session_id,object:'checkout.session',client_reference_id:row.id,metadata:{bookingId:row.id,tripId:row.trip_id,userId:row.user_id},payment_status:'paid',amount_total:row.payment_amount,currency:'pkr',payment_intent:'pi_qa',...overrides}}});
const send=async event=>{
  const body=JSON.stringify(event),timestamp=Math.floor(Date.now()/1000),signature=createHmac('sha256',signingSecret).update(`${timestamp}.${body}`).digest('hex');
  const response=await handlers.stripeWebhook(new Request('https://virsapur.example/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':`t=${timestamp},v1=${signature}`,'content-type':'application/json'},body}));
  return {status:response.status,body:await response.json()};
};

const paid=booking();bookings.push(paid);
assert.equal((await send(eventFor(paid))).status,200);
assert.equal(paid.status,'confirmed');
assert.equal(paid.payment_status,'paid');
const writesAfterPayment=writes;
assert.equal((await send(eventFor(paid))).status,200);
assert.equal(writes,writesAfterPayment,'A repeated Stripe event must not change a confirmed booking.');

const wrongAmount=booking();bookings.push(wrongAmount);
assert.equal((await send(eventFor(wrongAmount,'checkout.session.completed',{amount_total:1}))).status,200);
assert.equal(wrongAmount.status,'cancelled');
assert.equal(wrongAmount.payment_status,'paid_needs_review');

const expiredHold=booking({hold_expires_at:new Date(Date.now()-60000).toISOString()});bookings.push(expiredHold);
assert.equal((await send(eventFor(expiredHold))).status,200);
assert.equal(expiredHold.payment_status,'paid_needs_review');

const failed=booking();bookings.push(failed);
assert.equal((await send(eventFor(failed,'checkout.session.async_payment_failed'))).status,200);
assert.equal(failed.status,'cancelled');
assert.equal(failed.payment_status,'failed');
assert.equal((await send(eventFor(failed,'checkout.session.async_payment_succeeded'))).status,200);
assert.equal(failed.payment_status,'paid_needs_review');

const disabled=createHostedMemberHandlers({env:{...env,TRIP_BOOKINGS_ENABLED:'false'},fetcher});
assert.equal((await disabled.stripeWebhook(new Request('https://virsapur.example/api/stripe/webhook',{method:'POST'}))).status,404);
console.log(JSON.stringify({ok:true,checks:13,passed:true,syntheticOnly:true}));
