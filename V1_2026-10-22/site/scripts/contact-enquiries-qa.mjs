import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import handler from '../backend/vercel-handlers/contact-enquiries.js';

const migration=await readFile(new URL('../backend/supabase/migrations/20261208190000_contact_enquiries.sql',import.meta.url),'utf8');
for(const required of ['create table if not exists public.contact_enquiries','enable row level security','grant select, insert, update on public.contact_enquiries to service_role',"notify pgrst, 'reload schema'"])assert.ok(migration.includes(required));

process.env.PRODUCTION_CMS_ENABLED='true';
process.env.SUPABASE_URL='https://synthetic.supabase.co';
process.env.SUPABASE_SECRET_KEY='synthetic-test-key';
const originalFetch=globalThis.fetch;
const calls=[];
let tableAvailable=true;
globalThis.fetch=async (url,options)=>{
  calls.push({url:String(url),method:options?.method,body:options?.body});
  if(String(url).endsWith('/rpc/consume_cms_rate_limit'))return new Response('true',{status:200,headers:{'content-type':'application/json'}});
  if(String(url).endsWith('/contact_enquiries'))return tableAvailable
    ? new Response(null,{status:201})
    : new Response(JSON.stringify({code:'PGRST205',message:"Could not find the table 'public.contact_enquiries' in the schema cache"}),{status:404,headers:{'content-type':'application/json'}});
  throw new Error(`Unexpected request: ${url}`);
};
try{
  const request=()=>new Request('https://virsapur.test/api/contact-enquiries',{method:'POST',headers:{origin:'https://virsapur.test','content-type':'application/json'},body:JSON.stringify({name:'Test Visitor',email:'visitor@example.test',type:'General',message:'This is a synthetic test enquiry.'})});
  const success=await handler.fetch(request());
  assert.equal(success.status,201);
  assert.match((await success.json()).receipt.id,/^CE-/);
  const insert=calls.find(call=>call.url.endsWith('/contact_enquiries'));
  assert.equal(JSON.parse(insert.body).enquiry_type,'General');
  tableAvailable=false;
  const unavailable=await handler.fetch(request());
  assert.equal(unavailable.status,503);
  assert.match((await unavailable.json()).error,/email virsapur@gmail.com/);
}finally{globalThis.fetch=originalFetch;}
console.log('Contact enquiry checks passed: secure insert, missing-table response, migration contract.');
