// Offline synthetic contract tests: never connects, builds, publishes or writes content.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createSupabaseProvider} from '../src/cms/providers/supabase.mjs';
import {cmsConfig} from '../src/cms/config.mjs';
import {CONTENT_COLLECTIONS,createContentExport,createWorkingSeedSql} from '../backend/content-contract.mjs';
import {createHostedQuoteHandlers,readQuoteJson} from '../backend/custom-tour-quotes.mjs';
import {readSavedCollection,readSavedSingleton} from '../backend/vercel-handlers/content.js';
import {renderRecordPreview} from '../backend/vercel-handlers/preview.js';

const tests=[];
async function test(name,fn){await fn();tests.push(name);}
const env={PRODUCTION_CMS_ENABLED:'true',CUSTOM_TOUR_QUOTES_ENABLED:'true',SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'offline-only'};
const json=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
const content={site:{navigation:[{id:'home',route:'/'}]},homepage:{},...Object.fromEntries(CONTENT_COLLECTIONS.map(name=>[name,[]]))};
await test('Admin readback verifies collections beyond the first 200 records',async()=>{
  const rows=Array.from({length:420},(_,index)=>({id:`story-${String(index).padStart(3,'0')}`,data:{id:`story-${index}`,featuredImage:{mediaId:`photo-${index}`}}}));
  const offsets=[];
  const stored=await readSavedCollection({request:async(_path,{query})=>{offsets.push(Number(query.offset));return rows.slice(Number(query.offset),Number(query.offset)+Number(query.limit));}},'stories');
  assert.equal(stored.length,420);assert.deepEqual(offsets,[0,200,400]);
});
content.heritagePlaces=Array.from({length:606},(_,i)=>({id:`place-${i}`,title:`Place ${i}`,slug:`place-${i}`,status:'draft',recordType:'place',heritageDomain:'cultural-tangible'}));
content.stories=Array.from({length:420},(_,i)=>({id:`story-${i}`,title:`Story ${i}`,slug:`story-${i}`,status:'draft'}));
content.archiveCategories=[{id:'category-one',title:'Architecture',status:'draft'}];
content.collaborators=[{id:'collaborator-one',name:'Institution',status:'draft'}];
const working=CONTENT_COLLECTIONS.flatMap(collection=>content[collection].map(data=>({collection,id:data.id,status:data.status,data})));
const live=working.map(row=>({...row,content_kind:'record',record_id:row.id}));
const calls=[];
const fakeFetch=async(address,options={})=>{
  const url=new URL(address),table=url.pathname.split('/').at(-1);calls.push({url,options});
  if(options.method&&options.method!=='GET')return table==='cms_records'&&options.headers?.Prefer?.includes('return=representation')?json(JSON.parse(options.body)):new Response(null,{status:204});
  let rows=table==='cms_records'?working:table==='cms_singletons'?[{key:'site',data:content.site},{key:'homepage',data:{}}]:table==='cms_live_snapshots'?(url.searchParams.get('content_kind')==='eq.singleton'?[{record_id:'site',data:content.site},{record_id:'homepage',data:{}}]:live):[];
  const collection=url.searchParams.get('collection');if(collection)rows=rows.filter(row=>row.collection===collection.slice(3));
  const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||200);
  return json(rows.slice(offset,offset+limit));
};
const provider=createSupabaseProvider({config:cmsConfig(env),fetch:fakeFetch});
await test('working and live pagination: 606 heritage + 420 stories + categories/collaborators',async()=>{
  for(const publishedOnly of [false,true]){const result=await provider.loadAll({publishedOnly});assert.equal(result.heritagePlaces.length,606);assert.equal(result.stories.length,420);assert.equal(result.archiveCategories.length,1);assert.equal(result.collaborators.length,1);}
  assert(calls.filter(c=>c.url.pathname.endsWith('cms_records')).every(c=>Number(c.url.searchParams.get('limit'))===200));
});
await test('save paginates existing records, writes only changed rows in bounded batches',async()=>{
  calls.length=0;await provider.save('heritagePlaces',content.heritagePlaces,'actor');
  assert.equal(calls.filter(c=>c.options.method==='POST'&&c.url.pathname.endsWith('cms_records')).length,0);
  calls.length=0;await provider.save('heritagePlaces',content.heritagePlaces.map(p=>({...p,title:p.title+' changed'})),'actor');
  const writes=calls.filter(c=>c.options.method==='POST'&&c.url.pathname.endsWith('cms_records'));
  assert.equal(writes.length,7);assert.equal(writes.reduce((n,c)=>n+JSON.parse(c.options.body).length,0),606);
  assert(writes.every(c=>Buffer.byteLength(c.options.body)<=524288&&JSON.parse(c.options.body).length<=100));
  assert(writes.every(c=>c.options.headers.Prefer.includes('return=representation')));
  await assert.rejects(()=>provider.save('heritagePlaces',content.heritagePlaces.slice(1),'actor'),/Archive records/);
});
await test('media save requires database confirmation',async()=>{
  const noConfirmation=createSupabaseProvider({config:cmsConfig(env),fetch:async(address,options={})=>options.method==='POST'&&new URL(address).pathname.endsWith('/cms_records')?json([]):fakeFetch(address,options)});
  await assert.rejects(()=>noConfirmation.save('media',[{id:'media-new',status:'draft',src:'assets/example.webp',alt:'Example'}],'actor'),/did not confirm/);
});
await test('homepage and site settings require exact database confirmation',async()=>{
  for(const name of ['site','homepage']){
    let saved;
    const persistedProvider=createSupabaseProvider({config:cmsConfig(env),fetch:async(address,options={})=>{
      const url=new URL(address),table=url.pathname.split('/').at(-1);
      if(table==='cms_revisions')return new Response(null,{status:204});
      if(table==='cms_singletons'&&options.method==='POST'){const body=JSON.parse(options.body);saved={key:body.key,data:body.data,status:body.status};return json([saved]);}
      if(table==='cms_singletons'){const key=url.searchParams.get('key');return json(saved&&(!key||key===`eq.${saved.key}`)?[saved]:[]);}
      if(table==='cms_records')return json([]);
      return new Response(null,{status:204});
    }});
    const value=structuredClone(name==='homepage'?content.homepage:content.site);
    if(name==='homepage')Object.assign(value,{seo:{title:'QA homepage',description:'Homepage persistence check'},quickDiscovery:[{id:'archive',eyebrow:'Read',title:'Archive',route:'/archives'},{id:'map',eyebrow:'Explore',title:'Map',route:'/heritage-map'}],modules:[{id:'hero',type:'hero',enabled:true},{id:'quick-discovery',type:'quickDiscovery',enabled:false},{id:'projects',type:'projects',enabled:true}],experiences:{programmeIds:['programme-b','programme-a'],featuredProgrammeId:'programme-b',categoryLabels:{'programme-b':'Walks'}},hero:{image:{src:'https://mock.supabase.co/home-hero.webp',mediaId:'home-hero'}}});
    else Object.assign(value,{name:'QA Virsapur',navigation:[{id:'home',route:'/'}]});
    await persistedProvider.save(name,value,'actor');
    assert.deepEqual(await readSavedSingleton(persistedProvider,name),value);
    if(name==='homepage'){
      const reloaded=(await persistedProvider.loadAll()).homepage;
      assert.deepEqual(reloaded.quickDiscovery.map(item=>item.id),['archive','map']);
      assert.deepEqual(reloaded.modules.map(item=>item.id),['hero','quick-discovery','projects']);
      assert.deepEqual(reloaded.experiences.programmeIds,['programme-b','programme-a']);
      assert.equal(reloaded.hero.image.mediaId,'home-hero');
    }
  }
  const missing=await assert.rejects(()=>readSavedSingleton({request:async()=>[]},'homepage'),/did not confirm/);
  assert.equal(missing,undefined);
});
  await test('uploaded media links survive save and database reload for every image-bearing CMS editor',async()=>{
  const rows=[];
  const singletons=[];
  const persistedFetch=async(address,options={})=>{
    const url=new URL(address),table=url.pathname.split('/').at(-1);
    if(options.method==='POST'&&table==='cms_records'){
      const saved=JSON.parse(options.body);
      for(const row of saved){const index=rows.findIndex(item=>item.collection===row.collection&&item.id===row.id);if(index<0)rows.push(row);else rows[index]=row;}
      return json(saved);
    }
    if(table==='cms_singletons'&&options.method==='POST'){
      const saved=JSON.parse(options.body),index=singletons.findIndex(item=>item.key===saved.key);
      if(index<0)singletons.push(saved);else singletons[index]=saved;
      return json([saved]);
    }
    if(options.method&&options.method!=='GET')return new Response(null,{status:204});
    if(table==='cms_records'){
      const collection=url.searchParams.get('collection')?.replace(/^eq\./,'');
      return json(rows.filter(row=>!collection||row.collection===collection).slice(Number(url.searchParams.get('offset')||0),Number(url.searchParams.get('offset')||0)+Number(url.searchParams.get('limit')||200)));
    }
    if(table==='cms_singletons')return json(singletons.filter(item=>!url.searchParams.get('key')||item.key===url.searchParams.get('key').replace(/^eq\./,'')));
    return json([]);
  };
  const db=createSupabaseProvider({config:cmsConfig(env),fetch:persistedFetch});
  const media={id:'media-cover-qa',status:'draft',src:'https://mock.supabase.co/storage/v1/object/public/virsapur-public/derived/media-cover-qa-1280.webp',alt:'Heritage building',credit:'Virsapur',license:'Virsapur photograph',sourceUrl:'https://mock.supabase.co/storage/v1/object/authenticated/virsapur-private/original/media-cover-qa.webp',productionCleared:true};
  const cover={...media,mediaId:media.id};
  await db.save('media',[media],'actor');
  await db.save('projects',[{id:'project-cover-qa',status:'draft',title:'Heritage project',slug:'heritage-project',summary:'A project.',featuredImage:cover}],'actor');
  await db.save('archiveCategories',[{id:'category-cover-qa',status:'draft',title:'Architecture',slug:'architecture',summary:'A category.',featuredImage:cover}],'actor');
  await db.save('stories',[{id:'story-cover-qa',status:'draft',title:'Heritage story',slug:'heritage-story',summary:'A story.',featuredImage:cover,body:[{type:'image',image:cover},{type:'gallery',images:[cover]}]}],'actor');
  await db.save('programmes',[{id:'programme-cover-qa',status:'draft',title:'Heritage programme',slug:'heritage-programme',summary:'A programme.',featuredImage:cover}],'actor');
  await db.save('events',[{id:'event-cover-qa',status:'draft',title:'Official trip',slug:'official-trip',scheduleType:'heritage-trip',image:cover,seo:{image:cover.src}}],'actor');
  await db.save('heritagePlaces',[{id:'place-cover-qa',status:'draft',title:'Heritage place',slug:'heritage-place',recordType:'place',image:cover.src,imageAlt:cover.alt,components:[{id:'place-component-cover-qa',name:'Main detail image',latitude:null,longitude:null,coordinateStatus:'missing-at-source',image:cover,images:[cover]}]}],'actor');
  await db.save('collaborators',[{id:'collaborator-logo-qa',status:'draft',name:'Heritage partner',logo:media.src,logoMediaId:media.id}],'actor');
  await db.save('testimonials',[{id:'testimonial-photo-qa',status:'draft',quote:'A thoughtful heritage experience.',attribution:'QA visitor',image:cover}],'actor');
  await db.save('people',[{id:'person-photo-qa',type:'person',status:'draft',name:'QA profile',role:'Founder',slug:'qa-profile',biography:'A test profile.',image:cover,sortOrder:1}],'actor');
  const homepage={seo:{title:'QA homepage',description:'Image persistence check'},hero:{image:cover},about:{images:[cover]},finalAction:{image:cover},modules:[]};
  await db.save('homepage',homepage,'actor');
  const reloaded=await db.loadAll();
  assert.equal(reloaded.projects[0].featuredImage.mediaId,media.id);
  assert.equal(reloaded.archiveCategories[0].featuredImage.src,media.src);
  assert.equal(reloaded.stories[0].featuredImage.mediaId,media.id);
  assert.equal(reloaded.stories[0].body[0].image.mediaId,media.id);
  assert.equal(reloaded.stories[0].body[1].images[0].mediaId,media.id);
  assert.equal(reloaded.programmes[0].featuredImage.mediaId,media.id);
  assert.equal(reloaded.events[0].image.mediaId,media.id);
  assert.equal(reloaded.events[0].seo.image,media.src);
  assert.equal(reloaded.heritagePlaces[0].image,media.src);
  assert.equal(reloaded.heritagePlaces[0].components[0].image.mediaId,media.id);
  assert.equal(reloaded.heritagePlaces[0].components[0].images[0].mediaId,media.id);
  assert.equal(reloaded.collaborators[0].logoMediaId,media.id);
  assert.equal(reloaded.collaborators[0].logo,media.src);
  assert.equal(reloaded.testimonials[0].image.mediaId,media.id);
  assert.equal(reloaded.testimonials[0].image.src,media.src);
  assert.equal(reloaded.people[0].image.mediaId,media.id);
  assert.equal(reloaded.people[0].image.src,media.src);
  assert.equal(reloaded.media[0].id,media.id);
  assert.deepEqual(await readSavedSingleton(db,'homepage'),homepage);
});
await test('Restore as draft creates a safety revision and leaves live publication untouched',async()=>{
  const safetyRevisions=[];
  let current={collection:'stories',id:'story-restore-qa',slug:'current-story',status:'published',data:{id:'story-restore-qa',slug:'current-story',status:'published',title:'Current story',summary:'Current working version.'}};
  const prior={id:'revision-restore-qa',collection:'stories',record_id:current.id,status:'published',data:{id:current.id,slug:'earlier-story',status:'published',title:'Earlier story',summary:'Earlier saved version.'}};
  const restoreProvider=createSupabaseProvider({config:cmsConfig(env),fetch:async(address,options={})=>{
    const url=new URL(address),table=url.pathname.split('/').at(-1);
    if(table==='cms_revisions'&&options.method==='POST'){safetyRevisions.push(JSON.parse(options.body));return new Response(null,{status:204});}
    if(table==='cms_revisions')return json([prior]);
    if(table==='cms_records'&&options.method==='PATCH'){current={...current,...JSON.parse(options.body)};return json([current]);}
    if(table==='cms_records')return json([current]);
    return new Response(null,{status:204});
  }});
  const result=await restoreProvider.restoreRevision(prior.id,'actor-restore-qa');
  assert.equal(result.record.title,'Earlier story');assert.equal(result.record.status,'draft');
  assert.equal(current.status,'draft');assert.equal(current.data.title,'Earlier story');
  assert.equal(safetyRevisions.length,1);assert.equal(safetyRevisions[0].reason,'pre-restore');assert.equal(safetyRevisions[0].data.title,'Current story');
});
await test('authenticated record previews render each editor content type and nested images safely',async()=>{
  const image={src:'https://mock.supabase.co/storage/v1/object/public/virsapur-public/draft.webp',alt:'Draft building'};
  const story=renderRecordPreview({title:'Draft story',summary:'Story summary',featuredImage:image,body:[{type:'image',image,caption:'Detail view'}]},'stories');
  assert(story.includes('Draft story')&&story.includes('Draft building')&&story.includes('Detail view'));
  const category=renderRecordPreview({title:'Draft category',summary:'Category summary',description:'Category detail'},'archiveCategories');assert(category.includes('Category detail'));
  const project=renderRecordPreview({title:'Draft project',summary:'Project overview',featuredImage:image,body:[{type:'heading',text:'Project detail'}]},'projects');assert(project.includes('Project case study')&&project.includes('Project overview')&&project.includes('Project detail')&&project.includes('draft.webp'));
  const programme=renderRecordPreview({title:'Draft programme',summary:'Programme overview',kind:'Learning programme',featuredImage:image},'programmes');assert(programme.includes('Learning programme')&&programme.includes('Programme overview')&&programme.includes('draft.webp'));
  const event=renderRecordPreview({title:'Draft event',start:'2026-12-23',end:'2026-12-24',location:'Lahore'},'events');assert(event.includes('Scheduled activity')&&event.includes('2026-12-23')&&event.includes('Lahore'));
  const person=renderRecordPreview({name:'Draft person',role:'Researcher',biography:'Profile biography',image},'people');assert(person.includes('Draft person')&&person.includes('Profile biography')&&person.includes('draft.webp'));
  const quote=renderRecordPreview({quote:'Visitor quote',attribution:'Ayesha',role:'Participant',image},'testimonials');assert(quote.includes('Visitor quote')&&quote.includes('Ayesha')&&quote.includes('Participant'));
  const place=renderRecordPreview({title:'Draft place',components:[{name:'Main gate',latitude:31,longitude:74,image}]},'heritagePlaces');assert(place.includes('Main gate')&&place.includes('31, 74')&&place.includes('draft.webp'));
  const collaborator=renderRecordPreview({name:'Partner',logo:image.src,url:'https://partner.example.invalid'},'collaborators');assert(collaborator.includes('Partner')&&collaborator.includes('draft.webp'));
  const localLogo=renderRecordPreview({name:'Global Shapers Community',logo:'assets/collaborators/global-shapers-community.png'},'collaborators');assert(localLogo.includes('/assets/collaborators/global-shapers-community.png'));
  const linkedLogo=renderRecordPreview({name:'Linked partner',logo:{src:'https://mock.supabase.co/logo.webp',alt:'Partner logo',derivatives:{webp1280:'https://mock.supabase.co/logo-preview.webp'}}},'collaborators');assert(linkedLogo.includes('https://mock.supabase.co/logo-preview.webp'));
  const handler=await readFile(new URL('../backend/vercel-handlers/preview.js',import.meta.url),'utf8');
  assert(handler.includes('<style>${previewStyles}</style>')&&handler.includes('class="preview-toolbar"')&&handler.includes('Not published'));
  assert(handler.includes('@media(max-width:700px)')&&handler.includes('class="authenticated-preview"'));
  assert(handler.includes('background:#fffdfa;color:#30343b')&&!handler.includes('background:#282b31;color:#fff'));
  const studioCss=await readFile(new URL('../studio/studio.css',import.meta.url),'utf8');
  assert(studioCss.includes('.preview-shell{background:#f8f5ef')&&studioCss.includes('border-radius:7px;box-shadow:0 8px 28px'));
});
await test('permanent record deletion is owner-only, audited, and blocked while live',async()=>{
  const endpoint=await readFile(new URL('../backend/vercel-handlers/admin/content-record-delete.js',import.meta.url),'utf8');
  const studio=await readFile(new URL('../studio/studio.js',import.meta.url),'utf8');
  assert(endpoint.includes('requireAdmin(request, ["owner"])'));
  assert(endpoint.includes('cms_live_snapshots'));
  assert(endpoint.includes('reason: "permanent-delete"'));
  assert(endpoint.includes('official_trip_bookings'));
  assert(studio.includes('Delete permanently'));
  assert(studio.includes('record.status==="published")return'));
  assert(studio.includes('permanent-delete-zone'));
  assert(studio.includes('window.scrollTo({top:0,behavior:"smooth"})'));
  assert(studio.includes('Deleted “${name}”. ${result.message}'));
  assert(studio.includes('form.querySelector(".preview-link")?.remove()'));
});
await test('People section preview opens its styled public route and profile upload links saved media',async()=>{
  const studio=await readFile(new URL('../studio/studio.js',import.meta.url),'utf8');
  assert(studio.includes('const previewPageHref = route => isProduction ? route : `/preview${route}`'));
  assert(studio.includes('Preview People section'));
  const people=studio.slice(studio.indexOf('function peopleView(){'),studio.indexOf('function simpleCollection('));
  assert(people.includes('await uploadOwnedImage(form,"people")'));
  assert(people.includes('image:media?{...media,mediaId:media.id}:current.image'));
  assert(people.includes('save("people",next)'));
  const testimonials=studio.slice(studio.indexOf('function testimonialsView(){'),studio.indexOf('async function contactEnquiriesView('));
  assert(testimonials.includes('await uploadOwnedImage(form,"testimonials")'));
  assert(testimonials.includes('image:media?{...media,mediaId:media.id}:current.image'));
  assert(testimonials.includes('save("testimonials",next)'));
  const mediaUpload=studio.slice(studio.indexOf('async function uploadOwnedImage('),studio.indexOf('function drawDirectImagePreview('));
  assert(mediaUpload.includes('request("/api/media"')&&mediaUpload.includes('ownedPhoto:true'));
});
await test('transport and collection boundary',async()=>{
  const before=calls.length;await assert.rejects(()=>provider.request('/anything',{method:'POST',body:{body:'x'.repeat(1048576)}}),e=>e.status===413);assert.equal(calls.length,before);
  await assert.rejects(()=>provider.save('custom_tour_quote_requests',[],'actor'),e=>e.status===422);
});
await test('export allowlist, fixture/secret screening, deterministic checksum and unapplied seed',async()=>{
  const extra={...content,custom_tour_quote_requests:[{email:'private@example.invalid'}],secret:'never exported'};
  const bundle=createContentExport(extra,{exportedAt:'2026-10-22T00:00:00Z'});
  assert.equal(bundle.counts.records,1028);assert(!JSON.stringify(bundle.records).includes('private@example.invalid'));
  assert.equal(createContentExport(content).checksum,bundle.checksum);
  await assert.rejects(async()=>createContentExport(content,{fixtureIds:['story-0']}),/demo fixture/);
  await assert.rejects(async()=>createContentExport({...content,site:{...content.site,apiKey:'secret'}}),/secret-like/);
  const withQuote=structuredClone(bundle);withQuote.records[0].data.title="Pakistan's heritage";
  const sql=createWorkingSeedSql(withQuote);assert(sql.includes("Pakistan''s heritage"));
  assert(!/insert into public\.(?:cms_live_snapshots|custom_tour_quote_requests|admin_profiles)/i.test(sql));assert(sql.includes('on conflict(collection,id) do nothing'));
});
await test('hidden backup controls stay owner-only and both hosted endpoints enforce backup safety',async()=>{
  const [exportHandler,importHandler,studio,css,router]=await Promise.all([
    readFile(new URL('../backend/vercel-handlers/export.js',import.meta.url),'utf8'),
    readFile(new URL('../backend/vercel-handlers/import.js',import.meta.url),'utf8'),
    readFile(new URL('../studio/studio.js',import.meta.url),'utf8'),
    readFile(new URL('../studio/studio.css',import.meta.url),'utf8'),
    readFile(new URL('../api/[...path].js',import.meta.url),'utf8')
  ]);
  assert(exportHandler.includes('request.method !== "GET"')&&exportHandler.includes('requireAdmin(request, ["owner"])')&&exportHandler.includes('content-disposition'));
  assert(importHandler.includes('request.method !== "POST"')&&importHandler.includes('requireMutationProtection(request)')&&importHandler.includes('requireAdmin(request, ["owner"])')&&importHandler.includes('decodeContentImportPayload'));
  assert(router.includes('["/api/export"')&&router.includes('["/api/import"'));
  assert(studio.includes('const showBackupTools = false;')&&studio.includes('if(!isProduction||!showBackupTools||session?.role!=="owner")return ""'));
  assert(studio.includes('href="/api/export" download')&&studio.includes('request("/api/import"')&&studio.includes('25_000_000')&&studio.includes('4_000_000'));
  assert(css.includes('.backup-tool-card{display:grid')&&css.includes('.backup-tools-content{display:grid'));
});
await test('completed tour history is view-only until the member reopens it',async()=>{
  const [tripUi,builder,hosted,local]=await Promise.all([
    readFile(new URL('../components/profile-trips.js',import.meta.url),'utf8'),
    readFile(new URL('../src/site-builder.mjs',import.meta.url),'utf8'),
    readFile(new URL('../backend/hosted-members.mjs',import.meta.url),'utf8'),
    readFile(new URL('../studio/server.mjs',import.meta.url),'utf8')
  ]);
  assert(tripUi.includes("const editAction=completed?'':")&&tripUi.includes('trip.status==="completed"?"":`<a class="button secondary"'));
  assert(tripUi.includes("if(original?.status==='completed')")&&tripUi.includes('planner.dataset.tripViewUrl'));
  assert(builder.includes('data-trip-view-url="${href(route,"/profile/trips/view")}"')&&builder.includes('member-trip-links-v3'));
  assert(hosted.includes("if(existing?.status==='completed')")&&hosted.includes('if(!reopening)return null;'));
  assert(local.includes("if(existing?.status==='completed')")&&local.includes('if(!reopening)return null;'));
});

const req=(method='POST',body={},path='/api/custom-tour-quotes',headers={})=>new Request('https://virsapur.test'+path,{method,headers:{origin:'https://virsapur.test','content-type':'application/json',...headers},...(method==='GET'?{}:{body:JSON.stringify(body)})});
const valid={heritagePlaceIds:['place-1'],groupSize:4,customerName:'Example Visitor',email:'visitor@example.invalid',phone:'+92 300 1234567',durationPreference:'One day'};
const quoteCalls=[];let quoteRow;
const quoteFetch=async(address,options={})=>{
  const url=new URL(address);quoteCalls.push({url,options});
  if(url.pathname.endsWith('cms_live_snapshots'))return json(url.searchParams.get('content_kind')==='eq.singleton'?[{data:{defaultTourOrigin:'Lahore'}}]:[{data:{id:'place-1',status:'published',recordType:'place',heritageDomain:'cultural-tangible'}}]);
  if(options.method==='POST'){quoteRow=JSON.parse(options.body);return json([quoteRow]);}
  if(options.method==='PATCH'){quoteRow={...quoteRow,...JSON.parse(options.body)};return json([quoteRow]);}
  return json([quoteRow],200,{'content-range':'0-0/1'});
};
const admin=async()=>({user:{id:'offline-admin'},profile:{role:'owner'}});
const handlers=createHostedQuoteHandlers({env,fetch:quoteFetch,admin,rateLimit:async()=>{}});
await test('hosted quote feature gates fail closed before auth/network',async()=>{
  for(const disabled of [{},{PRODUCTION_CMS_ENABLED:'true'},{CUSTOM_TOUR_QUOTES_ENABLED:'true'}]){
    const no=()=>{throw new Error('must not be called');};const h=createHostedQuoteHandlers({env:disabled,fetch:no,admin:no,rateLimit:no});
    assert.equal((await h.publicRequest(req())).status,404);assert.equal((await h.adminRequest(req('GET'))).status,404);
  }
});
await test('visitor fields only; same-origin, body limits and eligible live places',async()=>{
  assert.equal((await handlers.publicRequest(req('GET'))).status,405);
  assert.equal((await handlers.publicRequest(req('POST',valid,undefined,{origin:'https://evil.invalid'}))).status,403);
  for(const field of ['status','internalNotes','quotedAmount','origin','id'])assert.equal((await handlers.publicRequest(req('POST',{...valid,[field]:'bad'}))).status,422);
  assert.equal((await handlers.publicRequest(req('POST',{...valid,heritagePlaceIds:['place-1),or(x)']}))).status,422);
  assert.equal((await handlers.publicRequest(req('POST',{...valid,notes:'x'.repeat(33000)}))).status,413);
  assert.equal((await handlers.publicRequest(req('POST',{...valid,heritagePlaceIds:['draft-only']}))).status,422);
  assert.equal((await handlers.publicRequest(req('POST',{...valid,requestedDate:'2020-02-31'}))).status,422);
  const response=await handlers.publicRequest(req('POST',valid));assert.equal(response.status,201);
  const result=await response.json();assert.deepEqual(Object.keys(result.receipt).sort(),['createdAt','environment','id']);assert.equal(quoteRow.status,'new');assert.equal(quoteRow.quoted_amount,null);
  assert(quoteCalls.filter(c=>c.url.pathname.endsWith('cms_live_snapshots')).every(c=>Number(c.url.searchParams.get('limit'))<=40));
});
await test('admin auth/CSRF, bounded list, strict manual fields and safe errors',async()=>{
  const denied=createHostedQuoteHandlers({env,fetch:quoteFetch,admin:async()=>{throw Object.assign(new Error('Sign in required'),{status:401});}});
  assert.equal((await denied.adminRequest(req('GET'))).status,401);
  const path='/api/admin-custom-tour-quotes?id='+quoteRow.id;
  assert.equal((await handlers.adminRequest(req('PATCH',{status:'reviewing'},path))).status,403);
  const headers={cookie:'__Host-virsapur_admin_csrf=offline','x-virsapur-csrf':'offline'};
  assert.equal((await handlers.adminRequest(req('PATCH',{email:'rewrite@example.invalid'},path,headers))).status,422);
  assert.equal((await handlers.adminRequest(req('PATCH',{status:'quoted',quotedAmount:15000,quoteCurrency:'PKR',internalNotes:'Manual review'},path,headers))).status,200);
  assert.equal(quoteRow.updated_by,'offline-admin');assert.equal(quoteRow.status,'quoted');
  const normal=await (await handlers.adminRequest(req('GET',null,'/api/admin-custom-tour-quotes'))).json();assert.equal(normal.pageSize,20);
  const listed=await (await handlers.adminRequest(req('GET',null,'/api/admin-custom-tour-quotes?pageSize=500&page=200'))).json();assert.equal(listed.pageSize,50);assert.equal(listed.page,1);assert.equal(listed.total,1);
  const rate=createHostedQuoteHandlers({env,fetch:quoteFetch,rateLimit:async()=>{throw Object.assign(new Error('Rate limit'),{status:429});}});assert.equal((await rate.publicRequest(req('POST',valid))).status,429);
  const broken=createHostedQuoteHandlers({env,fetch:async()=>{throw new Error('private service token: should never leak');},rateLimit:async()=>{}});const failure=await broken.publicRequest(req('POST',valid));assert.equal(failure.status,500);assert(!(await failure.text()).includes('token'));
});
await test('bounded JSON reader rejects non-JSON and invalid input',async()=>{
  await assert.rejects(()=>readQuoteJson(req('POST',{},undefined,{'content-type':'text/plain'})),e=>e.status===415);
  await assert.rejects(()=>readQuoteJson(new Request('https://virsapur.test',{method:'POST',headers:{'content-type':'application/json'},body:'{'})),e=>e.status===400);
});
await test('migration is unapplied, private RLS/service-only and source-derived',async()=>{
  const sql=await readFile(new URL('../backend/supabase/migrations/003_discovery_and_private_quotes.sql',import.meta.url),'utf8');
  for(const table of ['cms_discovery_index','cms_content_relationships','cms_heritage_components','custom_tour_quote_requests'])assert(sql.includes(`alter table public.${table} enable row level security`));
  assert(sql.includes('from public,anon,authenticated'));assert(sql.includes('to service_role'));assert(!/create policy/i.test(sql));
  assert(sql.includes("scope in ('working','live')"));assert(sql.includes('cms_live_discovery'));assert(sql.includes('on delete cascade'));assert(sql.includes('Missing points remain NULL'));
});
console.log(JSON.stringify({ok:true,offline:true,tests:tests.length,passed:tests,syntheticRecords:1028,databaseApplied:false,networkCalls:0},null,2));
