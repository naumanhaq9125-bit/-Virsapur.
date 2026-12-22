import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHostedMemberHandlers} from '../backend/hosted-members.mjs';

const readJson=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
const [placeRecords,stories,events]=await Promise.all([readJson('../content/data/heritage-places.json'),readJson('../content/data/stories.json'),readJson('../content/data/events.json')]);
const place=placeRecords.find(item=>item.status==='published'&&item.recordType==='place');
const storySource=stories[0];
const story={...storySource,id:'qa-hosted-story-contract',status:'published'};
const legacyPlace={...place,id:'qa-live-place-with-draft-json',status:'draft'};
const legacyStory={...storySource,id:'qa-live-story-with-draft-json',status:'draft'};
const eventSource=events.find(item=>item.status==='published'&&item.scheduleType==='heritage-trip'&&item.registrationState==='open');
assert.ok(place&&story&&eventSource,'Published place, story and official trip fixtures are required.');
const event={...eventSource,id:'qa-hosted-future-trip',start:new Date(Date.now()+7*86400000).toISOString(),end:new Date(Date.now()+9*86400000).toISOString()};

const state={places:[],trips:[],saved:[],quotes:[],bookings:[],bookingRpcError:null,archivedTrips:new Set()};
const user={id:'qa-user-001',email:'qa@example.com',user_metadata:{full_name:'QA Traveler'}};
const env={PRODUCTION_CMS_ENABLED:'true',CMS_DATA_MODE:'production',SUPABASE_URL:'https://supabase.example',SUPABASE_PUBLISHABLE_KEY:'qa-publishable',SUPABASE_SECRET_KEY:'qa-secret',TRIP_BOOKINGS_ENABLED:'true',PAYMENT_MODE:'disabled'};
const fetcher=async(input,options={})=>{
  const url=new URL(input),path=url.pathname,method=options.method||'GET',body=options.body?JSON.parse(options.body):null;
  let value=[];
  if(path==='/rest/v1/cms_live_snapshots'){
    const collection=url.searchParams.get('collection')?.replace(/^eq\./,'');
    const recordFilter=url.searchParams.get('record_id')||'';
    const id=recordFilter.replace(/^eq\./,'');
    const included=recordFilter.startsWith('in.(')?recordFilter.slice(4,-1).split(','):null;
    const rows=collection==='heritagePlaces'?[...placeRecords,legacyPlace]:collection==='stories'?[...stories,story,legacyStory]:collection==='events'?[...events,event]:[];
    value=rows.filter(row=>(!recordFilter||(included?included.includes(row.id):row.id===id))&&(row.status==='published'||row.id===legacyPlace.id||row.id===legacyStory.id)).map(row=>({record_id:row.id,data:row}));
  }else if(path==='/rest/v1/cms_records'){
    const id=url.searchParams.get('id')?.replace(/^eq\./,'');
    value=id?[{status:state.archivedTrips.has(id)?'archived':'published'}]:[];
  }else if(path==='/rest/v1/member_places'){
    const id=url.searchParams.get('place_id')?.replace(/^eq\./,'');
    const kind=url.searchParams.get('list_type')?.replace(/^eq\./,'');
    const userId=url.searchParams.get('user_id')?.replace(/^eq\./,'');
    if(method==='GET')value=state.places.filter(row=>(!userId||row.user_id===userId)&&(!id||row.place_id===id)&&(!kind||row.list_type===kind));
    else if(method==='POST'){for(const row of body||[])if(!state.places.some(item=>item.user_id===row.user_id&&item.place_id===row.place_id&&item.list_type===row.list_type))state.places.push(row);value=[];}
    else {state.places=state.places.filter(row=>row.user_id!==userId||row.place_id!==id||row.list_type!==kind);value=[];}
  }else if(path==='/rest/v1/member_trips'){
    const id=url.searchParams.get('trip_id')?.replace(/^eq\./,'');
    const included=url.searchParams.get('trip_id')?.match(/^in\.\((.*)\)$/)?.[1].split(',');
    const userId=url.searchParams.get('user_id')?.replace(/^eq\./,'');
    if(method==='GET')value=state.trips.filter(row=>(!id||row.trip_id===id)&&(!included||included.includes(row.trip_id))&&(!userId||row.user_id===userId));
    else if(method==='POST'){for(const row of body||[]){const at=state.trips.findIndex(item=>item.trip_id===row.trip_id);if(at<0)state.trips.push(row);else state.trips[at]=row;}value=body||[];}
    else {state.trips=state.trips.filter(row=>row.trip_id!==id);value=[];}
  }else if(path==='/rest/v1/saved_articles'){
    const id=url.searchParams.get('article_id')?.replace(/^eq\./,'');
    if(method==='GET')value=state.saved.filter(row=>!id||row.article_id===id);
    else if(method==='POST'){if(!state.saved.some(row=>row.article_id===body.article_id))state.saved.push({...body,saved_at:new Date().toISOString()});value=[];}
    else {state.saved=state.saved.filter(row=>row.article_id!==id);value=[];}
  }else if(path==='/rest/v1/member_profiles')value=[];
  else if(path==='/rest/v1/custom_tour_quote_requests'){
    if(method==='GET')value=state.quotes;
    else if(method==='POST'){state.quotes.push(body);value=[body];}
    else if(method==='PATCH'){const id=url.searchParams.get('id')?.replace(/^eq\./,'');const row=state.quotes.find(item=>item.id===id);if(row)Object.assign(row,body);value=row?[row]:[];}
  }else if(path==='/rest/v1/rpc/official_trip_seats_used')value=0;
  else if(path==='/rest/v1/rpc/create_official_trip_booking'){
    if(state.bookingRpcError)return new Response(JSON.stringify(state.bookingRpcError),{status:404,headers:{'content-type':'application/json'}});
    const row={id:body.p_booking_id,trip_id:body.p_trip_id,trip_slug:body.p_trip_slug,trip_title:body.p_trip_title,user_id:body.p_user_id,full_name:body.p_full_name,email:body.p_email,phone:body.p_phone,seats:body.p_seats,status:body.p_status,payment_status:body.p_status==='pending_payment'?'checkout_pending':'not_required',created_at:new Date().toISOString()};state.bookings.push(row);value=[row];
  }else if(path==='/rest/v1/official_trip_bookings')value=state.bookings;
  else throw new Error(`Unexpected mock request: ${method} ${path}`);
  return new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json','content-range':`0-${Math.max(0,value.length-1)}/${value.length}`}});
};
const handlers=createHostedMemberHandlers({env,fetcher,rateLimit:async()=>{},member:async()=>({user,token:'qa-token'})});
const request=(path,method='GET',body)=>new Request(`https://virsapur.example${path}`,{method,headers:{origin:'https://virsapur.example','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
const check=async(name,promise,predicate)=>{const response=await promise;const data=await response.json();assert.ok(predicate(response,data),`${name}: ${response.status} ${JSON.stringify(data)}`);return data;};
let checks=0;

await check('feature gate fails closed',createHostedMemberHandlers({env:{...env,PRODUCTION_CMS_ENABLED:'false'},fetcher}).places(request('/api/member/places')), (r)=>r.status===404);checks++;
let places=await check('read empty member places',handlers.places(request('/api/member/places')),(r,d)=>r.ok&&d.wishlist.length===0&&d.visited.length===0);checks++;
places=await check('save wishlist place',handlers.places(request('/api/member/places','POST',{placeId:place.id,listType:'wishlist'})),(r,d)=>r.ok&&d.wishlist.includes(place.id));checks++;
await check('save live place with legacy draft JSON',handlers.places(request('/api/member/places','POST',{placeId:legacyPlace.id,listType:'wishlist'})),(r,d)=>r.ok&&d.wishlist.includes(legacyPlace.id));checks++;
const reloadedHandlers=createHostedMemberHandlers({env,fetcher,rateLimit:async()=>{},member:async()=>({user,token:'qa-token'})});
await check('wishlist survives handler restart',reloadedHandlers.places(request('/api/member/places')),(r,d)=>r.ok&&d.wishlist.includes(legacyPlace.id));checks++;
const otherUserHandlers=createHostedMemberHandlers({env,fetcher,rateLimit:async()=>{},member:async()=>({user:{...user,id:'qa-other-user'},token:'qa-other-token'})});
await check('wishlist is scoped to its account',otherUserHandlers.places(request('/api/member/places')),(r,d)=>r.ok&&d.wishlist.length===0);checks++;
await check('save visited place',handlers.places(request('/api/member/places','POST',{placeId:place.id,listType:'visited'})),(r,d)=>r.ok&&d.visited.includes(place.id));checks++;
await check('visited place survives handler restart',reloadedHandlers.places(request('/api/member/places')),(r,d)=>r.ok&&d.visited.includes(place.id));checks++;
await check('reject unknown wishlist place',handlers.places(request('/api/member/places','POST',{placeId:'not-a-live-place',listType:'wishlist'})),r=>r.status===404);checks++;
await check('remove wishlist place',handlers.places(request('/api/member/places','DELETE',{placeId:place.id,listType:'wishlist'})),(r,d)=>r.ok&&!d.wishlist.includes(place.id)&&d.wishlist.includes(legacyPlace.id));checks++;
await check('remove legacy wishlist place',handlers.places(request('/api/member/places','DELETE',{placeId:legacyPlace.id,listType:'wishlist'})),(r,d)=>r.ok&&d.wishlist.length===0);checks++;

const start=new Date(Date.now()+40*86400000).toISOString().slice(0,10),end=new Date(Date.now()+42*86400000).toISOString().slice(0,10);
const trip={id:'qa-hosted-trip-01',tripName:'Hosted QA itinerary',startingLocation:'Lahore',startDate:start,endDate:end,travelerGroup:'Solo',travelerCount:1,transportation:'Car',tripType:'Solo',budget:null,travelPace:'Relaxed',destinations:[{id:place.id,day:1}]};
await check('reject invalid trip dates',handlers.trips(request('/api/member/trips','POST',{trip:{...trip,startDate:'2026-02-30'}})),r=>r.status===422);checks++;
await check('save hosted trip',handlers.trips(request('/api/member/trips','POST',{trip})),(r,d)=>r.ok&&d.items.some(item=>item.id===trip.id));checks++;
const completedInput={...trip,id:'qa-hosted-completed-trip',status:'completed',completedAt:new Date().toISOString()};
await check('save a completed itinerary',handlers.trips(request('/api/member/trips','POST',{trip:completedInput})),(r,d)=>r.ok&&d.items.some(item=>item.id===completedInput.id&&item.status==='completed'));checks++;
const storedCompleted=structuredClone(state.trips.find(row=>row.trip_id===completedInput.id).trip_data);
await check('completed itinerary accepts an unchanged account save',handlers.trips(request('/api/member/trips','POST',{trip:{...storedCompleted,adminRequest:null}})),(r,d)=>r.ok&&d.items.some(item=>item.id===completedInput.id&&item.status==='completed'));checks++;
await check('completed itinerary rejects edits',handlers.trips(request('/api/member/trips','POST',{trip:{...storedCompleted,tripName:'Changed completed itinerary',adminRequest:null}})),r=>r.status===422);checks++;
const reopened={...storedCompleted};delete reopened.status;delete reopened.completedAt;reopened.updatedAt=new Date().toISOString();
await check('completed itinerary can be explicitly reopened',handlers.trips(request('/api/member/trips','POST',{trip:{...reopened,adminRequest:null}})),(r,d)=>r.ok&&d.items.some(item=>item.id===completedInput.id&&item.status!=='completed'));checks++;
await check('reopened itinerary can be edited',handlers.trips(request('/api/member/trips','POST',{trip:{...reopened,tripName:'Edited after reopening',adminRequest:null}})),(r,d)=>r.ok&&d.items.some(item=>item.id===completedInput.id&&item.tripName==='Edited after reopening'));checks++;
await check('save trip with live legacy destination',handlers.trips(request('/api/member/trips','POST',{trip:{...trip,destinations:[{id:legacyPlace.id,day:1}]}})),(r,d)=>r.ok&&d.items.some(item=>item.destinations.some(stop=>stop.id===legacyPlace.id)));checks++;
let trips=await check('read hosted trip',handlers.trips(request('/api/member/trips')),(r,d)=>r.ok&&d.items.some(item=>item.id===trip.id));checks++;
await check('submit saved itinerary',handlers.submitTrip(request(`/api/member/trips/${trip.id}/submit`,'POST',{})),(r,d)=>r.ok&&d.request.status==='new');checks++;
trips=await check('trip includes admin request status',handlers.trips(request('/api/member/trips')),(r,d)=>r.ok&&d.items.some(item=>item.id===trip.id&&item.adminRequest?.status==='new'));checks++;
await check('delete hosted trip',handlers.tripItem(request(`/api/member/trips/${trip.id}`,'DELETE')),(r,d)=>r.ok);checks++;

await check('save hosted article',handlers.savedArticles(request('/api/saved-articles','POST',{articleId:story.id})),(r,d)=>r.ok&&d.articleId===story.id);checks++;
await check('save live story with legacy draft JSON',handlers.savedArticles(request('/api/saved-articles','POST',{articleId:legacyStory.id})),(r,d)=>r.ok&&d.articleId===legacyStory.id);checks++;
await check('read hosted article',handlers.savedArticles(request('/api/saved-articles')),(r,d)=>r.ok&&d.items.some(item=>item.articleId===story.id));checks++;
await check('remove hosted article',handlers.savedArticle(request(`/api/saved-articles/${story.id}`,'DELETE')),(r,d)=>r.ok&&d.articleId===story.id);checks++;
await check('reject unknown saved article',handlers.savedArticles(request('/api/saved-articles','POST',{articleId:'missing-story'})),r=>r.status===404);checks++;

state.archivedTrips.add(event.id);
await check('archived live trip blocks booking',handlers.tripBooking(request(`/api/trip-bookings?tripId=${encodeURIComponent(event.id)}`)),r=>r.status===409);checks++;
state.archivedTrips.delete(event.id);
await check('trip seat availability',handlers.tripBooking(request(`/api/trip-bookings?tripId=${encodeURIComponent(event.id)}`)),(r,d)=>r.ok&&d.registrationState==='open'&&d.availableSeats!==0);checks++;
const savedStart=event.start,savedEnd=event.end;
const startDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const nextDay=new Date(`${startDay}T12:00:00+05:00`);nextDay.setUTCDate(nextDay.getUTCDate()+1);
event.start=new Date(`${startDay}T10:00:00+05:00`).toISOString();event.end=nextDay.toISOString();
await check('multi-day trip closes when its start date arrives',handlers.tripBooking(request(`/api/trip-bookings?tripId=${encodeURIComponent(event.id)}`)),(r,d)=>r.ok&&d.registrationState==='closed'&&d.availableSeats===0);checks++;
await check('booking is rejected on the trip start date even when the trip ends later',handlers.tripBooking(request('/api/trip-bookings','POST',{tripId:event.id,fullName:user.user_metadata.full_name,email:user.email,phone:'',seats:1,bookingAction:'request'})),r=>r.status===409);checks++;
event.start=savedStart;event.end=savedEnd;
const booking=await check('create pending seat request',handlers.tripBooking(request('/api/trip-bookings','POST',{tripId:event.id,fullName:user.user_metadata.full_name,email:user.email,phone:'',seats:1,bookingAction:'request'})),(r,d)=>r.status===201&&d.booking.status==='pending');checks++;
state.bookingRpcError={code:'P0001',message:'Not enough seats remain for this reservation'};
await check('atomic seat rejection is a booking conflict',handlers.tripBooking(request('/api/trip-bookings','POST',{tripId:event.id,seats:1,bookingAction:'request'})),(r,d)=>r.status===409&&/Not enough seats/.test(d.error));checks++;
state.bookingRpcError={code:'PGRST202',message:'Could not find the function'};
await check('missing booking migration gives a clear service error',handlers.tripBooking(request('/api/trip-bookings','POST',{tripId:event.id,seats:1,bookingAction:'request'})),(r,d)=>r.status===503&&/latest database migration/.test(d.error));checks++;
state.bookingRpcError=null;
await check('member booking history',handlers.memberBookings(request('/api/member/trip-bookings')),(r,d)=>r.ok&&d.items.some(item=>item.id===booking.booking.id&&item.status==='pending'));checks++;
await check('reject unauthorized origin',handlers.places(new Request('https://virsapur.example/api/member/places',{method:'POST',headers:{origin:'https://attacker.example','content-type':'application/json'},body:JSON.stringify({placeId:place.id,listType:'wishlist'})})),r=>r.status===403);checks++;

console.log(JSON.stringify({ok:true,checks,passed:true,syntheticOnly:true,coverage:['hosted wishlist and visited persistence','custom itinerary persistence and admin request linkage','saved article persistence','official booking availability and pending requests','server-side user scoping, validation and same-origin checks','feature flags fail closed']} ,null,2));
