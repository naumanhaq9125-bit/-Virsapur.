import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { cmsConfig } from '../src/cms/config.mjs';
import { createSupabaseProvider } from '../src/cms/providers/supabase.mjs';
import { isValidDateOnly, isValidEmailAddress, isValidPersonName, isValidOptionalPhone } from '../src/input-validation.mjs';
import { eligibleTourPlace, MAX_ITINERARY_PLACES } from '../src/tour-contract.mjs';
import { isTripStartDateFuture } from '../src/schedule-visibility.mjs';
import { json, methodNotAllowed, requireSameOrigin, requireMutationProtection, enforceRateLimit, requireMember, requireAdmin } from '../api/_lib/http.js';

const error=(message,status)=>Object.assign(new Error(message),{status});
const responseError=e=>{const status=e?.status>=400&&e.status<=599?e.status:500;if(status>=500)console.error('Hosted member API request failed',{name:e?.name||'Error',status,upstreamStatus:e?.upstreamStatus,code:e?.code,message:String(e?.message||'').slice(0,240)});return json({ok:false,error:status<500||e?.publicMessage===true?e.message:'The account service could not complete this request.'},status);};
const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,159}$/.test(value);
const emailValid=value=>isValidEmailAddress(value);
const bookingRecord=row=>({id:row.id,tripId:row.trip_id,tripSlug:row.trip_slug,tripTitle:row.trip_title,fullName:row.full_name,email:row.email,phone:row.phone,seats:row.seats,status:row.status,paymentStatus:row.payment_status||'not_required',paymentAmount:row.payment_amount,paymentCurrency:row.payment_currency||'PKR',createdAt:row.created_at,paidAt:row.paid_at});

async function readJson(request,max=262144){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))throw error('Send application/json.',415);
  if(Number(request.headers.get('content-length'))>max)throw error('Request is too large.',413);
  if(!request.body)throw error('A request body is required.',400);
  const reader=request.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw error('Request is too large.',413);}chunks.push(value);}}
  catch(e){if(e.status)throw e;throw error('Could not read request body.',400);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw error('Invalid JSON body.',400);}
}

function provider(env=process.env,fetcher=globalThis.fetch){return createSupabaseProvider({config:cmsConfig(env),fetch:fetcher});}
async function livePlaceRows(cms,ids){
  if(!ids.length)return [];
  return cms.request('/rest/v1/cms_live_snapshots',{query:{select:'record_id,data',content_kind:'eq.record',collection:'eq.heritagePlaces',record_id:`in.(${ids.join(',')})`,limit:String(ids.length)}});
}
async function liveTrip(cms,id){
  const rows=await cms.request('/rest/v1/cms_live_snapshots',{query:{select:'data',content_kind:'eq.record',collection:'eq.events',record_id:`eq.${id}`,limit:'1'}});
  const trip=rows[0]?.data;
  // Membership in cms_live_snapshots is the publication decision. Legacy
  // snapshots may still carry the working record's old draft JSON status.
  if(!trip||trip.scheduleType!=='heritage-trip'||trip.demo)throw error('This official trip is not available.',404);
  const working=await cms.request('/rest/v1/cms_records',{query:{select:'status',collection:'eq.events',id:`eq.${id}`,limit:'1'}});
  if(working[0]?.status==='archived')throw error('This official trip is no longer available for booking.',409);
  if(!Number.isFinite(Date.parse(trip.start))||!Number.isFinite(Date.parse(trip.end))||Date.parse(trip.end)<=Date.parse(trip.start))throw error('This trip schedule is invalid.',409);
  if(!['open','closed','cancelled','draft'].includes(trip.registrationState))throw error('This trip registration setting is invalid.',409);
  if(trip.capacity!=null&&(!Number.isInteger(Number(trip.capacity))||Number(trip.capacity)<1||Number(trip.capacity)>100000))throw error('This trip capacity is invalid.',409);
  return trip;
}
async function profileFor(cms,user){
  const rows=await cms.request('/rest/v1/member_profiles',{query:{select:'user_id,full_name,created_at,updated_at',user_id:`eq.${user.id}`,limit:'1'}});
  return rows[0]||null;
}
const publicMember=(user,profile)=>({id:user.id,fullName:profile?.full_name||user.user_metadata?.full_name||user.user_metadata?.name||'',email:user.email||'',createdAt:profile?.created_at||user.created_at});

function cleanTrip(input,existing,allowedPlaceIds){
  if(existing?.status==='completed'){
    const {adminRequest,...submitted}=input||{};
    if(isDeepStrictEqual(submitted,existing))return existing;
    const core=value=>{const copy={...value};delete copy.adminRequest;delete copy.status;delete copy.completedAt;delete copy.updatedAt;return copy;};
    const reopening=!Object.hasOwn(submitted,'status')&&!Object.hasOwn(submitted,'completedAt')&&isDeepStrictEqual(core(submitted),core(existing));
    if(!reopening)return null;
  }
  if(!input||typeof input!=='object'||!validId(input.id)||typeof input.tripName!=='string'||input.tripName.trim().length<1||input.tripName.trim().length>100||typeof input.startingLocation!=='string'||!input.startingLocation.trim()||input.startingLocation.length>120)return null;
  if(!isValidDateOnly(input.startDate)||!isValidDateOnly(input.endDate)||input.endDate<input.startDate)return null;
  if(!Number.isInteger(Number(input.travelerCount))||Number(input.travelerCount)<1||Number(input.travelerCount)>100)return null;
  const choices={travelerGroup:['Solo','Couple','Family','Group'],transportation:['Car','Bike','Public transport'],tripType:['Solo','Family','Friends','Educational'],travelPace:['Relaxed','Moderate','Fast']};
  for(const [key,values] of Object.entries(choices))if(!values.includes(input[key]))return null;
  if(input.budget!=null&&input.budget!==''&&(!Number.isFinite(Number(input.budget))||Number(input.budget)<0||Number(input.budget)>100000000))return null;
  if(!Array.isArray(input.destinations)||input.destinations.length>120||input.destinations.some(stop=>!stop||!allowedPlaceIds.has(stop.id)||!Number.isInteger(Number(stop.day))||Number(stop.day)<1||Number(stop.day)>60))return null;
  if(input.status!==undefined&&input.status!=='completed')return null;
  if(input.completedAt!==undefined&&(!input.status||!Number.isFinite(Date.parse(input.completedAt))))return null;
  const now=new Date().toISOString();
  return {id:input.id,tripName:input.tripName.trim(),startingLocation:input.startingLocation.trim(),startDate:input.startDate,endDate:input.endDate,travelerGroup:input.travelerGroup,travelerCount:Number(input.travelerCount),transportation:input.transportation,tripType:input.tripType,budget:input.budget==null||input.budget===''?null:Number(input.budget),travelPace:input.travelPace,destinations:input.destinations.map(stop=>({id:stop.id,day:Number(stop.day)})),...(input.status==='completed'?{status:'completed',completedAt:input.completedAt||now}:{}),createdAt:existing?.createdAt||now,updatedAt:now};
}

export function createHostedMemberHandlers({env=process.env,rateLimit=enforceRateLimit,member=requireMember,fetcher=globalThis.fetch,safepayClient}={}){
  const tripBookingsEnabled=()=>env.PRODUCTION_CMS_ENABLED==='true'&&env.TRIP_BOOKINGS_ENABLED==='true';
  const available=()=>json({ok:false,error:'Not found.'},404);
  let safepayPromise;
  const safepayHost=()=>env.SAFEPAY_ENV==='sandbox'?'https://sandbox.api.getsafepay.com':'https://api.getsafepay.com';
  const safepayEnvironment=()=>env.SAFEPAY_ENV==='sandbox'?'sandbox':'production';
  const safepayFor=()=>safepayPromise??=(safepayClient?Promise.resolve(safepayClient):import('@sfpy/node-core').then(({default:Safepay})=>new Safepay(env.SAFEPAY_SECRET_KEY,{authType:'secret',host:safepayHost()})));
  const safepayReady=()=>env.PAYMENT_MODE==='safepay'&&['sandbox','production'].includes(env.SAFEPAY_ENV)&&['CYBERSOURCE','MPGS'].includes(env.SAFEPAY_INTENT||'CYBERSOURCE')&&Boolean(env.SAFEPAY_API_KEY&&env.SAFEPAY_SECRET_KEY&&env.SAFEPAY_WEBHOOK_SECRET);
  async function reconcileCheckout(cms,booking){
    if(!booking?.safepay_tracker_id)return booking;
    const safepay=await safepayFor(),result=await safepay.reporter.payments.fetch(booking.safepay_tracker_id),data=result?.data||{},tracker=data.tracker||data;
    if(tracker.token!==booking.safepay_tracker_id)throw error('Safepay payment does not match this booking.',502);
    const holdExpired=Date.parse(booking.hold_expires_at)<=Date.now();
    const outcome=tracker.state==='TRACKER_ENDED'?'paid':['TRACKER_CANCELLED','TRACKER_EXPIRED','TRACKER_REVERSED','TRACKER_VOIDED'].includes(tracker.state)||holdExpired?'expired':'open';
    const quote=tracker.purchase_totals?.quote_amount||tracker.purchase_totals?.base_amount||{},amount=Number.isSafeInteger(quote.amount)?quote.amount:null,currency=String(quote.currency||'').toUpperCase(),clientKey=typeof tracker.client==='string'?tracker.client:tracker.client?.api_key,metadataValue=key=>{const value=tracker.metadata?.[key];return typeof value==='string'?value:value?.value;};
    // Safepay's payment-session metadata contract supports order_id. The
    // stored tracker-to-booking relation already binds this checkout to its
    // trip and member, so avoid sending unsupported custom metadata keys.
    const paymentMatches=clientKey===env.SAFEPAY_API_KEY&&Number(tracker.purchase_totals?.quote_amount?.amount)===booking.payment_amount&&currency===booking.payment_currency&&metadataValue('order_id')===booking.id;
    const rows=await cms.rpc('reconcile_official_trip_checkout',{p_booking_id:booking.id,p_tracker_id:tracker.token,p_outcome:outcome,p_payment_matches:paymentMatches,p_payment_intent_id:typeof data.action?.token==='string'?data.action.token:null,p_amount:amount,p_currency:currency});
    return rows?.[0]||booking;
  }
  async function reconcileDueHolds(cms,tripId){
    if(!safepayReady())return;
    const due=await cms.request('/rest/v1/official_trip_bookings',{query:{select:'*',trip_id:`eq.${tripId}`,status:'eq.pending_payment',payment_status:'eq.checkout_pending',hold_expires_at:`lte.${new Date().toISOString()}`,order:'hold_expires_at.asc',limit:'25'}});
    for(const booking of due)if(booking.safepay_tracker_id){
      try{await reconcileCheckout(cms,booking);}catch(e){console.error('Safepay seat hold verification failed',{bookingId:booking.id,status:e?.status||502,name:e?.name||'Error'});throw Object.assign(error('Seat availability is being verified. Please try again shortly.',503),{publicMessage:true});}
    }
  }
  return {
    async places(request){
      if(env.PRODUCTION_CMS_ENABLED!=='true')return available();
      if(!['GET','POST','DELETE'].includes(request.method))return methodNotAllowed(['GET','POST','DELETE']);
      try{
        const auth=await member(request),cms=provider(env,fetcher);
        if(request.method==='GET'){
          const rows=await cms.request('/rest/v1/member_places',{query:{select:'place_id,list_type',user_id:`eq.${auth.user.id}`,order:'created_at.asc,place_id.asc',limit:'2400'}});
          const result={wishlist:[],visited:[]};for(const row of rows)result[row.list_type]?.push(row.place_id);
          return json({ok:true,...result});
        }
        requireSameOrigin(request);
        const input=await readJson(request,120000),items=request.method==='POST'&&Array.isArray(input?.items)?input.items:[input];
        if(items.length>1200||items.some(item=>!item||!validId(item.placeId)||!['wishlist','visited'].includes(item.listType)))throw error('Choose a valid destination and list.',422);
        // Snapshot membership is the publication decision. Older promoted
        // records may still carry their former draft status inside data.
        const ids=[...new Set(items.map(item=>item.placeId))],places=await livePlaceRows(cms,ids),allowed=new Set(places.filter(row=>row.data?.recordType==='place'&&!row.data?.demo).map(row=>row.record_id));
        if(ids.some(id=>!allowed.has(id)))throw error('One or more selected destinations are no longer available.',404);
        if(request.method==='POST'&&items.length)await cms.request('/rest/v1/member_places',{method:'POST',query:{on_conflict:'user_id,place_id,list_type'},body:[...new Map(items.map(item=>[`${item.placeId}:${item.listType}`,{user_id:auth.user.id,place_id:item.placeId,list_type:item.listType}])).values()],headers:{Prefer:'resolution=ignore-duplicates,return=minimal'}});
        if(request.method==='DELETE')for(const item of items)await cms.request('/rest/v1/member_places',{method:'DELETE',query:{user_id:`eq.${auth.user.id}`,place_id:`eq.${item.placeId}`,list_type:`eq.${item.listType}`}});
        const rows=await cms.request('/rest/v1/member_places',{query:{select:'place_id,list_type',user_id:`eq.${auth.user.id}`,order:'created_at.asc,place_id.asc',limit:'2400'}}),result={wishlist:[],visited:[]};for(const row of rows)result[row.list_type]?.push(row.place_id);
        return json({ok:true,...result});
      }catch(e){return responseError(e);}
    },
    async trips(request){
      if(env.PRODUCTION_CMS_ENABLED!=='true')return available();
      if(!['GET','POST'].includes(request.method))return methodNotAllowed(['GET','POST']);
      try{
        const auth=await member(request),cms=provider(env,fetcher);
        if(request.method==='GET'){
          const [rows,requests]=await Promise.all([
            cms.request('/rest/v1/member_trips',{query:{select:'trip_data,created_at,updated_at',user_id:`eq.${auth.user.id}`,order:'updated_at.desc,trip_id.asc',limit:'500'}}),
            cms.request('/rest/v1/custom_tour_quote_requests',{query:{select:'id,status,created_at,updated_at,member_trip_id',member_user_id:`eq.${auth.user.id}`,request_type:'eq.member_custom_trip',status:'neq.closed',limit:'500'}})
          ]);
          const byTrip=new Map(requests.map(item=>[item.member_trip_id,{id:item.id,status:item.status,createdAt:item.created_at,updatedAt:item.updated_at}]));
          return json({ok:true,items:rows.map(row=>({...row.trip_data,adminRequest:byTrip.get(row.trip_data.id)||null}))});
        }
        requireSameOrigin(request);
        const input=await readJson(request),incoming=Array.isArray(input?.items)?input.items:[input?.trip||input];
        if(incoming.length>100)throw error('Too many trips in one request.',413);
        const existingRows=await cms.request('/rest/v1/member_trips',{query:{select:'trip_id,trip_data',user_id:`eq.${auth.user.id}`,limit:'500'}}),existing=new Map(existingRows.map(row=>[row.trip_id,row.trip_data]));
        const allowedPlaces=new Set((await cms.request('/rest/v1/cms_live_snapshots',{query:{select:'record_id,data',content_kind:'eq.record',collection:'eq.heritagePlaces',limit:'2000'}})).filter(row=>row.data?.recordType==='place'&&!row.data?.demo).map(row=>row.record_id));
        const cleaned=incoming.map(item=>cleanTrip(item,existing.get(item?.id),allowedPlaces));if(cleaned.some(item=>!item))throw error('A trip has missing or invalid details. Review the trip fields and destinations.',422);
        const rows=cleaned.map(trip=>({user_id:auth.user.id,trip_id:trip.id,trip_data:trip,created_at:trip.createdAt,updated_at:trip.updatedAt}));
        const saved=rows.length?await cms.request('/rest/v1/member_trips',{method:'POST',query:{on_conflict:'user_id,trip_id'},body:rows,headers:{Prefer:'resolution=merge-duplicates,return=representation'}}):[];
        const savedById=new Map(saved.map(row=>[row.trip_id,row.trip_data]));
        if(saved.length!==rows.length||rows.some(row=>!isDeepStrictEqual(savedById.get(row.trip_id),row.trip_data)))throw error('The database did not confirm your saved trip. Reload your trips and try again.',503);
        return json({ok:true,items:rows.map(row=>savedById.get(row.trip_id))});
      }catch(e){return responseError(e);}
    },
    async tripItem(request){
      if(env.PRODUCTION_CMS_ENABLED!=='true')return available();
      if(request.method!=='DELETE')return methodNotAllowed(['DELETE']);
      try{const auth=await member(request);requireSameOrigin(request);const id=decodeURIComponent(new URL(request.url).pathname.split('/').at(-1)||'');if(!validId(id))throw error('Choose a valid trip.',422);const cms=provider(env,fetcher);await cms.request('/rest/v1/member_trips',{method:'DELETE',query:{user_id:`eq.${auth.user.id}`,trip_id:`eq.${id}`}});const remaining=await cms.request('/rest/v1/member_trips',{query:{select:'trip_id',user_id:`eq.${auth.user.id}`,trip_id:`eq.${id}`,limit:'1'}});if(remaining.length)throw error('The database did not confirm that this trip was removed. Refresh and try again.',503);return json({ok:true});}catch(e){return responseError(e);}
    },
    async submitTrip(request){
      if(env.PRODUCTION_CMS_ENABLED!=='true')return available();
      if(request.method!=='POST')return methodNotAllowed(['POST']);
      try{
        const auth=await member(request);requireSameOrigin(request);const input=await readJson(request,2048);if(Object.keys(input||{}).length)throw error('Submit a saved trip without additional client-supplied details.',422);
        const tripId=decodeURIComponent(new URL(request.url).pathname.split('/').at(-2)||'');if(!validId(tripId))throw error('Choose a valid saved trip.',422);
        const cms=provider(env,fetcher),trips=await cms.request('/rest/v1/member_trips',{query:{select:'trip_data',user_id:`eq.${auth.user.id}`,trip_id:`eq.${tripId}`,limit:'1'}}),trip=trips[0]?.trip_data;
        if(!trip)throw error('This saved trip could not be found in your account.',404);
        if(trip.status==='completed')throw error('Completed trips cannot be submitted as new plans.',422);
        const today=new Date().toISOString().slice(0,10),destinations=Array.isArray(trip.destinations)?trip.destinations:[];
        if(!isValidDateOnly(trip.startDate)||!isValidDateOnly(trip.endDate)||trip.startDate<today||trip.endDate<trip.startDate)throw error('Choose future travel dates before submitting this itinerary.',422);
        if(!destinations.length||destinations.length>MAX_ITINERARY_PLACES||new Set(destinations.map(stop=>stop.id)).size!==destinations.length)throw error('Add 1 to 40 distinct destinations before submitting.',422);
        const placeRows=await livePlaceRows(cms,destinations.map(stop=>stop.id)),eligible=new Map(placeRows.filter(row=>row.data&&!row.data.demo&&eligibleTourPlace({...row.data,status:'published'})).map(row=>[row.record_id,row.data]));
        if(destinations.some(stop=>!eligible.has(stop.id)||!Number.isInteger(Number(stop.day))||Number(stop.day)<1||Number(stop.day)>60))throw error('Your itinerary includes a destination that is no longer eligible.',422);
        const groupSize=Number(trip.travelerCount);if(!Number.isInteger(groupSize)||groupSize<1||groupSize>100)throw error('Traveler count must be between 1 and 100.',422);
        const profile=await profileFor(cms,auth.user),fullName=profile?.full_name||auth.user.user_metadata?.full_name||'',email=auth.user.email||'';
        if(!isValidPersonName(fullName)||!emailValid(email))throw error('Your account needs a valid name and email address.',422);
        const start=Date.parse(`${trip.startDate}T12:00:00Z`),end=Date.parse(`${trip.endDate}T12:00:00Z`),days=Math.floor((end-start)/86400000)+1;
        const customTrip={tripId:trip.id,tripName:trip.tripName,startingLocation:trip.startingLocation,startDate:trip.startDate,endDate:trip.endDate,travelerGroup:trip.travelerGroup,travelerCount:groupSize,transportation:trip.transportation,tripType:trip.tripType,budget:trip.budget,travelPace:trip.travelPace,destinations:destinations.map(stop=>({id:stop.id,title:eligible.get(stop.id).title,day:Number(stop.day)}))};
        const now=new Date().toISOString(),query={select:'id,status,created_at,updated_at',member_user_id:`eq.${auth.user.id}`,member_trip_id:`eq.${trip.id}`,request_type:'eq.member_custom_trip',status:'neq.closed',order:'created_at.desc',limit:'1'},found=await cms.request('/rest/v1/custom_tour_quote_requests',{query}),existing=found[0];
        if(existing&&!['new','reviewing','declined'].includes(existing.status))return json({ok:true,updated:false,request:{id:existing.id,status:existing.status,createdAt:existing.created_at,updatedAt:existing.updated_at}});
        const requestData={requestedDate:trip.startDate,groupSize,durationPreference:`${days} day${days===1?'':'s'}`,heritagePlaceIds:destinations.map(stop=>stop.id),customerName:fullName,email,phone:'Not provided',transportPreference:trip.transportation,specialRequirements:`Trip type: ${trip.tripType}. Travel pace: ${trip.travelPace}. Estimated budget: ${trip.budget==null?'Not set':`PKR ${trip.budget}`}.`,notes:'Submitted from the member dashboard for admin review.'};
        const row={id:existing?.id||`VQ-${randomUUID()}`,request_type:'member_custom_trip',member_user_id:auth.user.id,member_trip_id:trip.id,custom_trip:customTrip,request_data:requestData,origin:'Lahore',status:existing?.status==='declined'?'new':existing?.status||'new',internal_notes:existing?.internal_notes||'',quoted_amount:existing?.quoted_amount??null,quote_currency:existing?.quote_currency||'PKR',created_at:existing?.created_at||now,updated_at:now,updated_by:null};
        const saved=await cms.request('/rest/v1/custom_tour_quote_requests',{method:existing?'PATCH':'POST',...(existing?{query:{id:`eq.${existing.id}`}}:{}),body:row,headers:{Prefer:'return=representation'}});
        if(!Array.isArray(saved)||saved.length!==1||saved[0]?.id!==row.id||saved[0]?.member_user_id!==auth.user.id||saved[0]?.member_trip_id!==trip.id||saved[0]?.status!==row.status||!isDeepStrictEqual(saved[0]?.custom_trip,row.custom_trip))throw error('The database did not confirm your tour request. Reload your trips and try again.',503);
        return json({ok:true,updated:!existing||existing.status==='declined',request:{id:saved[0].id,status:saved[0].status,createdAt:saved[0].created_at,updatedAt:saved[0].updated_at}},existing?200:201);
      }catch(e){return responseError(e);}
    },
    async savedArticles(request){
      if(env.PRODUCTION_CMS_ENABLED!=='true')return available();
      if(!['GET','POST'].includes(request.method))return methodNotAllowed(['GET','POST']);
      try{const auth=await member(request),cms=provider(env,fetcher);if(request.method==='GET'){const rows=await cms.request('/rest/v1/saved_articles',{query:{select:'article_id,saved_at',user_id:`eq.${auth.user.id}`,order:'saved_at.desc,article_id.asc',limit:'2000'}});return json({ok:true,items:rows.map(row=>({articleId:row.article_id,savedAt:row.saved_at}))});}
        requireSameOrigin(request);const input=await readJson(request,2048),id=input?.articleId;if(!validId(id))throw error('Choose a valid article.',422);const rows=await cms.request('/rest/v1/cms_live_snapshots',{query:{select:'record_id,data',content_kind:'eq.record',collection:'eq.stories',record_id:`eq.${id}`,limit:'1'}});if(!rows[0]?.data||rows[0].data?.demo)throw error('This article is no longer available to save.',404);
        await cms.request('/rest/v1/saved_articles',{method:'POST',query:{on_conflict:'user_id,article_id'},body:{user_id:auth.user.id,article_id:id},headers:{Prefer:'resolution=ignore-duplicates,return=minimal'}});const saved=await cms.request('/rest/v1/saved_articles',{query:{select:'user_id,article_id',user_id:`eq.${auth.user.id}`,article_id:`eq.${id}`,limit:'1'}});if(!saved.length||saved[0].user_id!==auth.user.id||saved[0].article_id!==id)throw error('The database did not confirm this saved article. Refresh and try again.',503);return json({ok:true,articleId:id},201);
      }catch(e){return responseError(e);}
    },
    async savedArticle(request){
      if(env.PRODUCTION_CMS_ENABLED!=='true')return available();if(request.method!=='DELETE')return methodNotAllowed(['DELETE']);
      try{const auth=await member(request);requireSameOrigin(request);const id=decodeURIComponent(new URL(request.url).pathname.split('/').at(-1)||'');if(!validId(id))throw error('Choose a valid article.',422);const cms=provider(env,fetcher);await cms.request('/rest/v1/saved_articles',{method:'DELETE',query:{user_id:`eq.${auth.user.id}`,article_id:`eq.${id}`}});const remaining=await cms.request('/rest/v1/saved_articles',{query:{select:'article_id',user_id:`eq.${auth.user.id}`,article_id:`eq.${id}`,limit:'1'}});if(remaining.length)throw error('The database did not confirm that this article was removed. Refresh and try again.',503);return json({ok:true,articleId:id});}catch(e){return responseError(e);}
    },
    async tripBooking(request){
      if(!tripBookingsEnabled())return available();if(!['GET','POST'].includes(request.method))return methodNotAllowed(['GET','POST']);
      try{if(request.method==='POST')requireSameOrigin(request);const cms=provider(env,fetcher),url=new URL(request.url);
        if(request.method==='GET'){
          const tripId=url.searchParams.get('tripId')||'';if(!validId(tripId))throw error('Choose a valid trip.',422);await rateLimit(request,'trip-bookings-availability',60,60);const trip=await liveTrip(cms,tripId);await reconcileDueHolds(cms,tripId);const used=Number(await cms.rpc('official_trip_seats_used',{p_trip_id:tripId})),open=trip.registrationState==='open'&&isTripStartDateFuture(trip)&&Date.parse(trip.end)>=Date.now(),remaining=trip.capacity==null?null:Math.max(0,Number(trip.capacity)-used),amount=Number(trip.commerce?.amount),currency=String(trip.commerce?.currency||'PKR').toUpperCase(),priceValid=Number.isFinite(amount)&&amount>0&&Math.abs(amount*100-Math.round(amount*100))<=1e-6&&currency==='PKR',paymentRequired=env.PAYMENT_MODE==='safepay',paymentConfigured=safepayReady();
          return json({ok:true,availableSeats:open?remaining:0,capacity:trip.capacity??null,registrationState:open?'open':'closed',paymentRequired, paymentConfigured,checkoutEnabled:paymentRequired&&paymentConfigured&&priceValid,seatPrice:priceValid?amount:null,currency});
        }
        const auth=await member(request);await rateLimit(request,'trip-bookings-create',8,3600);const input=await readJson(request,4096);if(!input||Object.keys(input).some(key=>!['tripId','fullName','email','phone','seats','bookingAction'].includes(key)))throw error('Only reservation details can be submitted.',422);
        if(input.bookingAction!==undefined&&!['request','pay'].includes(input.bookingAction))throw error('Choose Request to book or Pay & book.',422);
        const tripId=String(input.tripId||''),profile=await profileFor(cms,auth.user),fullName=String(input.fullName||profile?.full_name||auth.user.user_metadata?.full_name||'').trim(),email=String(auth.user.email||'').trim().toLowerCase(),phone=typeof input.phone==='string'?input.phone.trim():'',seats=input.seats;
        if(!validId(tripId)||fullName.length<2||fullName.length>80||!isValidPersonName(fullName)||!emailValid(email)||!Number.isInteger(seats)||seats<1||seats>10)throw error('Check your account name and number of seats.',422);
        if(!isValidOptionalPhone(phone))throw error('Enter a valid phone number with 7 to 15 digits, or leave it blank.',422);
        const trip=await liveTrip(cms,tripId);if(trip.registrationState!=='open'||!isTripStartDateFuture(trip)||Date.parse(trip.end)<Date.now())throw error('Reservations are closed for this trip.',409);await reconcileDueHolds(cms,tripId);
        const pay=input.bookingAction==='pay';if(pay&&!safepayReady())throw error('Online payment is not configured. Choose Request to book instead.',409);
        const amount=Number(trip.commerce?.amount),currency=String(trip.commerce?.currency||'PKR').toLowerCase();if(pay&&(!Number.isFinite(amount)||amount<=0||Math.abs(amount*100-Math.round(amount*100))>1e-6||amount>999999.99||currency!=='pkr'))throw error('The admin has not set a valid PKR seat price for this trip.',409);
        const bookingId=`VT-${randomUUID()}`;let bookingRows;
        try{bookingRows=await cms.rpc('create_official_trip_booking',{p_booking_id:bookingId,p_trip_id:tripId,p_trip_slug:trip.slug||trip.id,p_trip_title:trip.title,p_user_id:auth.user.id,p_full_name:fullName,p_email:email,p_phone:phone,p_seats:seats,p_status:pay?'pending_payment':'pending'});}
        catch(e){
          if(e.message==='Reservations are closed for this trip'||e.message==='Not enough seats remain for this reservation')throw error(e.message,409);
          if(e.code==='PGRST202')throw Object.assign(error('Booking service needs the latest database migration.',503),{publicMessage:true});
          throw e;
        }
        const booking=bookingRows?.[0];if(!booking)throw error('The reservation was not saved.',503);
        if(pay){
          try{const safepay=await safepayFor(),origin=String(env.SITE_ORIGIN||new URL(request.url).origin).replace(/\/$/,''),payment=await safepay.payments.session.setup({merchant_api_key:env.SAFEPAY_API_KEY,intent:env.SAFEPAY_INTENT||'CYBERSOURCE',mode:'payment',entry_mode:'raw',currency:currency.toUpperCase(),amount:Math.round(amount*100)*seats,metadata:{order_id:bookingId}}),tracker=payment?.data?.tracker?.token;
            if(typeof tracker!=='string'||!/^track_[a-zA-Z0-9-]+$/.test(tracker))throw error('Safepay did not return a valid payment tracker.',502);
            const passport=await safepay.client.passport.create(),tbt=passport?.data;if(typeof tbt!=='string'||!tbt)throw error('Safepay could not authorize the checkout session.',502);
            const checkoutUrl=safepay.checkout.createCheckoutUrl({env:safepayEnvironment(),tracker,tbt,source:'hosted',order_id:bookingId,redirect_url:`${origin}/profile/bookings/?checkout=success`,cancel_url:`${origin}/trips/${encodeURIComponent(trip.slug||trip.id)}/?checkout=cancelled#reserve`});
            const holdExpiresAt=new Date(Date.now()+60*60*1000).toISOString(),paymentAmount=Math.round(amount*100)*seats,paymentCurrency=currency.toUpperCase();const stored=await cms.request('/rest/v1/official_trip_bookings',{method:'PATCH',query:{id:`eq.${bookingId}`,status:'eq.pending_payment'},body:{safepay_tracker_id:tracker,hold_expires_at:holdExpiresAt,payment_amount:paymentAmount,payment_currency:paymentCurrency},headers:{Prefer:'return=representation'}});if(!Array.isArray(stored)||stored.length!==1||stored[0]?.safepay_tracker_id!==tracker||stored[0]?.payment_amount!==paymentAmount||stored[0]?.payment_currency!==paymentCurrency||!stored[0]?.hold_expires_at)throw error('The database did not confirm the Safepay seat hold. Please try again.',503);return json({ok:true,checkoutUrl,booking:{id:booking.id,tripId:booking.trip_id,tripTitle:booking.trip_title,seats:booking.seats,status:booking.status,paymentStatus:'checkout_pending'}},201);
          }catch(e){await cms.request('/rest/v1/official_trip_bookings',{method:'PATCH',query:{id:`eq.${bookingId}`,status:'eq.pending_payment'},body:{status:'cancelled',payment_status:'failed'},headers:{Prefer:'return=minimal'}}).catch(()=>{});throw e;}
        }
        return json({ok:true,booking:{id:booking.id,tripId:booking.trip_id,tripTitle:booking.trip_title,fullName:booking.full_name,email:booking.email,phone:booking.phone,seats:booking.seats,status:booking.status,paymentStatus:booking.payment_status,createdAt:booking.created_at}},201);
      }catch(e){return responseError(e);}
    },
    async memberBookings(request){
      if(!tripBookingsEnabled())return available();if(request.method!=='GET')return methodNotAllowed(['GET']);
      try{const auth=await member(request),cms=provider(env,fetcher),rows=await cms.request('/rest/v1/official_trip_bookings',{query:{select:'*',user_id:`eq.${auth.user.id}`,order:'created_at.desc,id.desc',limit:'500'}});let checked=0;for(let i=0;i<rows.length;i++){
          const row=rows[i];if(!safepayReady()||!row.safepay_tracker_id||!['checkout_pending','expired','failed','paid_needs_review'].includes(row.payment_status)||checked>=10||Date.now()-Date.parse(row.created_at)>7*86400000)continue;
          checked++;try{rows[i]=await reconcileCheckout(cms,row);}catch(e){console.error('Safepay booking verification failed',{bookingId:row.id,status:e?.status||502,name:e?.name||'Error'});rows[i]={...row,verification_pending:true};}
        }return json({ok:true,items:rows.map(row=>({...bookingRecord(row),verificationPending:row.verification_pending===true}))});}catch(e){return responseError(e);}
    },
    async adminBookings(request){
      if(!tripBookingsEnabled())return available();if(!['GET','PATCH'].includes(request.method))return methodNotAllowed(['GET','PATCH']);
      try{const {user}=await requireAdmin(request,['owner','editor']),cms=provider(env,fetcher);if(request.method==='GET'){const rows=await cms.request('/rest/v1/official_trip_bookings',{query:{select:'*',order:'created_at.desc,id.desc',limit:'500'}});return json({ok:true,items:rows.map(bookingRecord)});}
        requireMutationProtection(request);const id=decodeURIComponent(new URL(request.url).pathname.split('/').at(-1)||'');if(!/^VT-[0-9a-f-]{36}$/i.test(id))throw error('Choose a valid booking.',422);const input=await readJson(request,2048);if(!['confirmed','declined','cancelled'].includes(input?.status)||Object.keys(input).some(key=>key!=='status'))throw error('Choose an allowed booking status.',422);const result=await cms.request('/rest/v1/official_trip_bookings',{method:'PATCH',query:{id:`eq.${id}`,status:'in.(pending,confirmed)',payment_status:'not.in.(paid,paid_needs_review)'},body:{status:input.status,reviewed_by:user.id,reviewed_at:new Date().toISOString()},headers:{Prefer:'return=representation'}});if(!result.length)throw error('Booking not found, already changed, or has a Safepay payment requiring separate review.',409);return json({ok:true,items:(await cms.request('/rest/v1/official_trip_bookings',{query:{select:'*',order:'created_at.desc,id.desc',limit:'500'}})).map(bookingRecord)});
      }catch(e){return responseError(e);}
    },
    async safepayWebhook(request){
      if(env.PRODUCTION_CMS_ENABLED!=='true'||!tripBookingsEnabled()||!safepayReady())return available();
      if(request.method!=='POST')return methodNotAllowed(['POST']);
      try{const signature=request.headers.get('x-sfpy-signature');if(!signature)throw error('Missing Safepay signature.',400);const raw=Buffer.from(await request.arrayBuffer());let event;try{const digest=createHmac('sha512',env.SAFEPAY_WEBHOOK_SECRET).update(raw).digest(),rawSignature=signature.trim().replace(/^sha512=/i,'');if(!/^[a-f0-9]{128}$/i.test(rawSignature))throw new Error('malformed signature');const supplied=Buffer.from(rawSignature,'hex');if(!timingSafeEqual(digest,supplied))throw new Error('signature mismatch');event=JSON.parse(raw.toString('utf8'));}catch{throw error('Invalid Safepay webhook signature.',400);}
        if(!['payment.succeeded','payment.failed'].includes(event.type))return json({received:true,ignored:true});
        if(event.merchant_api_key!==env.SAFEPAY_API_KEY)throw error('Safepay webhook account does not match this site.',400);
        const eventData=event.data||{},trackerToken=eventData.tracker?.token||eventData.tracker||eventData.token;if(typeof trackerToken!=='string'||!/^track_[a-zA-Z0-9-]+$/.test(trackerToken))return json({received:true,ignored:true});
        const cms=provider(env,fetcher),rows=await cms.request('/rest/v1/official_trip_bookings',{query:{select:'*',safepay_tracker_id:`eq.${trackerToken}`,limit:'1'}});
        const booking=rows[0];if(!booking)return json({received:true,ignored:true});
        // Re-fetch authoritative tracker data so out-of-order webhook events cannot reverse payment.
        await reconcileCheckout(cms,booking);
        return json({received:true});
      }catch(e){return responseError(e);}
    }
  };
}

export { readJson, publicMember, profileFor, provider, responseError, error };
