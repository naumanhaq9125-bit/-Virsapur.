import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {createHostedMemberHandlers} from '../backend/hosted-members.mjs';

const webhookSecret='qa_safepay_webhook_secret';
const env={PRODUCTION_CMS_ENABLED:'true',TRIP_BOOKINGS_ENABLED:'true',PAYMENT_MODE:'safepay',SAFEPAY_ENV:'sandbox',SAFEPAY_API_KEY:'sec_qa',SAFEPAY_SECRET_KEY:'secret_qa',SAFEPAY_WEBHOOK_SECRET:webhookSecret,SUPABASE_URL:'https://supabase.example',SUPABASE_PUBLISHABLE_KEY:'qa-publishable',SUPABASE_SECRET_KEY:'qa-secret'};
const trip={id:'qa-trip',slug:'qa-trip',title:'QA trip',summary:'A test trip',scheduleType:'heritage-trip',registrationState:'open',start:new Date(Date.now()+86400000).toISOString(),end:new Date(Date.now()+172800000).toISOString(),capacity:10,commerce:{amount:50,currency:'PKR'}};
let row=null,reconciliations=0,lastTracker=null,lastMetadata=null,currentTrackerState='TRACKER_ENDED';
const fakeSafepay={
  payments:{session:{setup:async input=>{assert.equal(input.merchant_api_key,env.SAFEPAY_API_KEY);assert.equal(input.amount,5000);assert.equal(input.currency,'PKR');assert.deepEqual(input.metadata,{order_id:input.metadata.order_id});assert.match(input.metadata.order_id,/^VT-[0-9a-f-]{36}$/i);lastTracker='track_'+randomUUID();lastMetadata=input.metadata;return {data:{tracker:{token:lastTracker}}};}}},
  client:{passport:{create:async()=>({data:'qa-passport-token'})}},
  checkout:{createCheckoutUrl:input=>{assert.equal(input.env,'sandbox');assert.equal(input.source,'hosted');return `https://checkout.example/${input.tracker}`;}},
  reporter:{payments:{fetch:async tracker=>{
    return {data:{token:tracker,client:{api_key:env.SAFEPAY_API_KEY},state:currentTrackerState,metadata:Object.fromEntries(Object.entries(lastMetadata).map(([key,value])=>[key,{value}])),purchase_totals:{quote_amount:{amount:5000,currency:'PKR'}},action:{token:'req_qa'}}};
  }}}
};
const fetcher=async(input,options={})=>{
  const url=new URL(input),path=url.pathname,method=options.method||'GET';
  if(path==='/rest/v1/cms_live_snapshots')return Response.json([{record_id:trip.id,data:trip}]);
  if(path==='/rest/v1/cms_records')return Response.json([{status:'published'}]);
  if(path==='/rest/v1/member_profiles')return Response.json([]);
  if(path==='/rest/v1/rpc/official_trip_seats_used')return Response.json(row&&['pending','confirmed','pending_payment'].includes(row.status)?row.seats:0);
  if(path==='/rest/v1/rpc/create_official_trip_booking'){
    const body=JSON.parse(options.body);row={id:body.p_booking_id,trip_id:body.p_trip_id,trip_slug:body.p_trip_slug,trip_title:body.p_trip_title,user_id:body.p_user_id,full_name:body.p_full_name,email:body.p_email,phone:body.p_phone,seats:body.p_seats,status:body.p_status,payment_status:body.p_status==='pending_payment'?'checkout_pending':'not_required',payment_amount:null,payment_currency:null,hold_expires_at:null,created_at:new Date().toISOString()};return Response.json([row]);
  }
  if(path==='/rest/v1/official_trip_bookings'){
    if(method==='PATCH'){Object.assign(row,JSON.parse(options.body));return Response.json([row]);}
    return Response.json(row&&(url.searchParams.get('safepay_tracker_id')===`eq.${row.safepay_tracker_id}`||url.searchParams.get('user_id')==='eq.qa-user')?[row]:[]);
  }
  if(path==='/rest/v1/rpc/reconcile_official_trip_checkout'){
    const body=JSON.parse(options.body);assert.equal(body.p_tracker_id,row.safepay_tracker_id);assert.equal(body.p_amount,5000);assert.equal(body.p_currency,'PKR');reconciliations++;if(body.p_outcome==='paid'){assert.equal(body.p_payment_matches,true);row.status='confirmed';row.payment_status='paid';}else{assert.equal(body.p_outcome,'expired');row.status='cancelled';row.payment_status='expired';}row.hold_expires_at=null;return Response.json([row]);
  }
  throw new Error(`Unexpected QA request: ${method} ${path}`);
};
const handlers=createHostedMemberHandlers({env,fetcher,safepayClient:fakeSafepay,member:async()=>({user:{id:'qa-user',email:'qa@example.com'}}),rateLimit:async()=>{}});
const invalidPhone=await handlers.tripBooking(new Request('https://virsapur.example/api/trip-bookings',{method:'POST',headers:{origin:'https://virsapur.example','content-type':'application/json'},body:JSON.stringify({tripId:trip.id,fullName:'QA Member',phone:'123',seats:1,bookingAction:'pay'})}));assert.equal(invalidPhone.status,422);assert.equal(row,null);
const request=new Request('https://virsapur.example/api/trip-bookings',{method:'POST',headers:{origin:'https://virsapur.example','content-type':'application/json'},body:JSON.stringify({tripId:trip.id,fullName:'QA Member',phone:'+92 (300) 123-4567',seats:1,bookingAction:'pay'})});
const checkout=await handlers.tripBooking(request),checkoutData=await checkout.json();
assert.equal(checkout.status,201);assert.equal(checkoutData.checkoutUrl.startsWith('https://checkout.example/track_'),true);assert.equal(row.full_name,'QA Member');assert.equal(row.phone,'+92 (300) 123-4567');assert.equal(row.payment_amount,5000);assert.equal(row.payment_currency,'PKR');assert.ok(row.safepay_tracker_id);
const event=JSON.stringify({token:`evt_${randomUUID()}`,type:'payment.succeeded',merchant_api_key:env.SAFEPAY_API_KEY,data:{tracker:row.safepay_tracker_id,amount:5000,currency:'PKR',metadata:{order_id:row.id}}});
const signature=createHmac('sha512',webhookSecret).update(event).digest('hex');
const invalid=await handlers.safepayWebhook(new Request('https://virsapur.example/api/safepay/webhook',{method:'POST',headers:{'x-sfpy-signature':'0'.repeat(128)},body:event}));assert.equal(invalid.status,400);
const webhook=await handlers.safepayWebhook(new Request('https://virsapur.example/api/safepay/webhook',{method:'POST',headers:{'x-sfpy-signature':signature},body:event}));assert.equal(webhook.status,200);assert.equal(row.payment_status,'paid');assert.equal(row.status,'confirmed');assert.equal(reconciliations,1);
const paidBookingConfirmed=row.status==='confirmed'&&row.payment_status==='paid';
currentTrackerState='TRACKER_STARTED';row.status='pending_payment';row.payment_status='checkout_pending';row.hold_expires_at=new Date(Date.now()-1000).toISOString();
const memberBookings=await handlers.memberBookings(new Request('https://virsapur.example/api/member/trip-bookings',{headers:{accept:'application/json'}}));assert.equal(memberBookings.status,200);assert.equal(row.status,'cancelled');assert.equal(row.payment_status,'expired');assert.equal(reconciliations,2);
console.log(JSON.stringify({ok:true,checks:19,checkout:'created',webhookSignature:'verified',phoneValidation:'invalid rejected; international format accepted',paidBooking:paidBookingConfirmed?'confirmed':'failed',expiredHold:'released after Safepay tracker check',syntheticOnly:true},null,2));
