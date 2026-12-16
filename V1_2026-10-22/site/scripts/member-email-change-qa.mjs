import assert from 'node:assert/strict';
import profile from '../backend/vercel-handlers/auth/profile.js';

const originalFetch=globalThis.fetch;
const keys=['PRODUCTION_CMS_ENABLED','CMS_DATA_MODE','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SECRET_KEY'];
const original=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
Object.assign(process.env,{PRODUCTION_CMS_ENABLED:'true',CMS_DATA_MODE:'production',SUPABASE_URL:'https://supabase.example',SUPABASE_PUBLISHABLE_KEY:'qa-public',SUPABASE_SECRET_KEY:'qa-secret'});
let confirmed=false,updates=[],profileRow=null;
const user={id:'qa-member',email:'old@example.com',user_metadata:{full_name:'QA Member'}};
globalThis.fetch=async(address,options={})=>{
  const url=new URL(address),path=url.pathname;
  if(path==='/rest/v1/member_profiles'){
    if(options.method==='POST'){profileRow=JSON.parse(options.body);return Response.json([profileRow]);}
    return Response.json(profileRow?[profileRow]:[]);
  }
  assert.equal(path,'/auth/v1/user');
  if(options.method==='PUT'){
    const body=JSON.parse(options.body);updates.push(body);
    return Response.json({...user,email:confirmed?body.email:user.email,email_change:confirmed?'':body.email});
  }
  return Response.json(user);
};
const request=body=>new Request('https://virsapur.example/api/auth/profile',{method:'PATCH',headers:{origin:'https://virsapur.example',cookie:'__Host-virsapur_access=qa-token','content-type':'application/json'},body:JSON.stringify(body)});
try{
  let response=await profile.fetch(request({email:'new@example.com'}));
  assert.equal(response.status,200);
  let result=await response.json();assert.equal(result.emailChanged,false);assert.equal(result.pendingEmail,'new@example.com');assert.equal(result.user.email,user.email);
  confirmed=true;
  response=await profile.fetch(request({email:'changed@example.com'}));result=await response.json();
  assert.equal(result.emailChanged,true);assert.equal(result.user.email,'changed@example.com');
  response=await profile.fetch(request({email:'not-email'}));assert.equal(response.status,422);
  response=await profile.fetch(request({fullName:'QA',email:'both@example.com'}));assert.equal(response.status,422);
  response=await profile.fetch(request({fullName:'Updated QA Member'}));result=await response.json();assert.equal(response.status,200);assert.equal(result.user.fullName,'Updated QA Member');assert.equal(profileRow.full_name,'Updated QA Member');
  assert.deepEqual(updates,[{email:'new@example.com'},{email:'changed@example.com'},{data:{full_name:'Updated QA Member'}}]);
  console.log(JSON.stringify({ok:true,hostedAuthMock:true,checks:6}));
} finally {
  globalThis.fetch=originalFetch;
  for(const key of keys)if(original[key]===undefined)delete process.env[key];else process.env[key]=original[key];
}
