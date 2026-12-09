import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContactEnquiryHandler } from '../backend/vercel-handlers/contact-enquiries.js';
import { createMemberContactEnquiryHandler } from '../backend/vercel-handlers/member/contact-enquiries.js';

const base=await readFile(new URL('../backend/supabase/migrations/20261208190000_contact_enquiries.sql',import.meta.url),'utf8');
const upgrade=await readFile(new URL('../backend/supabase/migrations/20261209120000_member_contact_enquiries.sql',import.meta.url),'utf8');
for(const phrase of ['create table if not exists public.contact_enquiries','enable row level security','grant select, insert, update on public.contact_enquiries to service_role'])assert.ok(base.includes(phrase));
for(const phrase of ['member_user_id uuid references auth.users(id)','add column if not exists reply','contact_enquiries_member_date',"notify pgrst, 'reload schema'"])assert.ok(upgrade.includes(phrase));

const user={id:'11111111-1111-4111-8111-111111111111',email:'member@example.test',user_metadata:{full_name:'Signed In Member'}};
const rows=[];
const calls=[];
const provider=()=>({request:async(path,options)=>{
  calls.push({path,options});
  if(options.method==='POST'){rows.push({...options.body,reply:'',replied_at:null,replied_by:null,internal_notes:''});return null;}
  if(options.method==='PATCH'){const row=rows.find(item=>item.id===options.query.id.slice(3));if(!row)return [];Object.assign(row,options.body);return [{...row}];}
  let found=rows.filter(item=>!options.query.member_user_id||item.member_user_id===options.query.member_user_id.slice(3));
  if(options.query.id)found=found.filter(item=>item.id===options.query.id.slice(3));
  return found.slice(Number(options.query.offset||0),Number(options.query.offset||0)+Number(options.query.limit||100)).map(item=>({...item}));
}});
const member=async()=>({user});
const admin=async()=>({user:{id:'22222222-2222-4222-8222-222222222222'}});
const rateLimit=async()=>{};
const handler=createContactEnquiryHandler({member,admin,rateLimit,provider});
const memberHandler=createMemberContactEnquiryHandler({member,provider});
const post=(extra={})=>new Request('https://virsapur.test/api/contact-enquiries',{method:'POST',headers:{origin:'https://virsapur.test','content-type':'application/json'},body:JSON.stringify({name:'Forged Visitor',email:'forged@example.test',type:'General',subject:'A heritage question',message:'Could you share details?',...extra})});
const success=await handler.fetch(post());
assert.equal(success.status,201);
const {receipt}=await success.json();
assert.match(receipt.id,/^CE-[0-9a-f-]{36}$/);
assert.equal(rows[0].member_user_id,user.id);
assert.equal(rows[0].name,'Signed In Member');
assert.equal(rows[0].email,user.email);
assert.equal((await createContactEnquiryHandler({member:async()=>{throw Object.assign(new Error('Sign in required.'),{status:401});},admin,rateLimit,provider}).fetch(post())).status,401);
assert.equal((await handler.fetch(post({subject:'x'}))).status,422);
const missingTable=createContactEnquiryHandler({member,admin,rateLimit,provider:()=>({request:async()=>{throw Object.assign(new Error('schema cache miss'),{code:'PGRST205'});}})});
const unavailable=await missingTable.fetch(post());
assert.equal(unavailable.status,503);
assert.match((await unavailable.json()).error,/database update/);

rows.push({id:'CE-33333333-3333-4333-8333-333333333333',member_user_id:'44444444-4444-4444-8444-444444444444',name:'Other',email:'other@example.test',enquiry_type:'Media',subject:'Other enquiry',message:'Private',status:'new',reply:'',internal_notes:'Private note',created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
const memberResponse=await memberHandler.fetch(new Request('https://virsapur.test/api/member/contact-enquiries'));
assert.equal(memberResponse.status,200);
const memberItems=(await memberResponse.json()).items;
assert.equal(memberItems.length,1);
assert.equal(memberItems[0].id,receipt.id);
assert.equal(memberItems[0].internalNotes,undefined);
const memberQuery=calls.find(call=>call.options.query?.member_user_id);
assert.equal(memberQuery.options.query.member_user_id,`eq.${user.id}`);
assert.ok(!memberQuery.options.query.select.includes('internal_notes'));

const csrf='test-csrf-token';
const patch=input=>new Request(`https://virsapur.test/api/contact-enquiries?id=${receipt.id}`,{method:'PATCH',headers:{origin:'https://virsapur.test','content-type':'application/json','cookie':`__Host-virsapur_admin_csrf=${csrf}`,'x-virsapur-csrf':csrf},body:JSON.stringify(input)});
assert.equal((await handler.fetch(patch({status:'replied',reply:'',internalNotes:''}))).status,422);
const reply=await handler.fetch(patch({status:'replied',reply:'Thank you. We will be in touch.',internalNotes:'Internal only.'}));
assert.equal(reply.status,200);
const replied=(await memberHandler.fetch(new Request('https://virsapur.test/api/member/contact-enquiries'))).json();
assert.equal((await replied).items[0].reply,'Thank you. We will be in touch.');
assert.equal((await (await memberHandler.fetch(new Request('https://virsapur.test/api/member/contact-enquiries'))).json()).items[0].internalNotes,undefined);
assert.equal((await handler.fetch(new Request('https://virsapur.test/api/contact-enquiries'))).status,200);
assert.equal((await createMemberContactEnquiryHandler({member:async()=>{throw Object.assign(new Error('Sign in required.'),{status:401});},provider}).fetch(new Request('https://virsapur.test/api/member/contact-enquiries'))).status,401);
for(let i=0;i<100;i++)rows.push({...rows[0],id:`CE-${String(i).padStart(8,'0')}-3333-4333-8333-333333333333`});
const firstPage=await (await memberHandler.fetch(new Request('https://virsapur.test/api/member/contact-enquiries?page=0'))).json();
const secondPage=await (await memberHandler.fetch(new Request('https://virsapur.test/api/member/contact-enquiries?page=1'))).json();
assert.equal(firstPage.items.length,100);
assert.equal(firstPage.nextPage,1);
assert.equal(secondPage.items.length,1);
assert.equal(secondPage.nextPage,null);
console.log('Contact enquiry checks passed: member sign-in, account ownership, private notes, Admin reply and migration contract.');
