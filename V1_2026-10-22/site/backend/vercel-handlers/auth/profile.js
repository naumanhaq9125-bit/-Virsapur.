import { handleError, json, productionCmsUnavailable, requireMember, requireSameOrigin, requestMemberEmailChange, updateMemberAuth } from '../../../api/_lib/http.js';
import { isValidPersonName } from '../../../src/input-validation.mjs';
import { provider, readJson } from '../../hosted-members.mjs';

export default { async fetch(request) {
  const unavailable=productionCmsUnavailable();if(unavailable)return unavailable;
  if(request.method!=='PATCH')return json({ok:false,error:'Method not allowed.'},405);
  try {
    requireSameOrigin(request);
    const {user,token}=await requireMember(request),input=await readJson(request,2048);
    if(!input||typeof input!=='object'||Array.isArray(input))return json({ok:false,error:'Enter a name or email address.'},422);
    const keys=Object.keys(input);
    if(keys.length!==1||!['fullName','email'].includes(keys[0]))return json({ok:false,error:'Update your name and email separately.'},422);
    if(keys[0]==='email'){
      const email=String(input.email||'').trim().toLowerCase();
      if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))return json({ok:false,error:'Enter a valid email address.'},422);
      if(email===String(user.email||'').toLowerCase())return json({ok:false,error:'This is already your account email.'},422);
      const updated=await requestMemberEmailChange(token,email);
      const emailChanged=String(updated.email||'').toLowerCase()===email;
      return json({ok:true,emailChanged,pendingEmail:emailChanged?null:email,user:{id:user.id,fullName:user.user_metadata?.full_name||'',email:emailChanged?email:user.email}});
    }
    const fullName=String(input.fullName||'').trim();
    if(fullName.length<2||fullName.length>80||!isValidPersonName(fullName))return json({ok:false,error:'Enter a valid name (2–80 characters).'},422);
    await updateMemberAuth(token,fullName);
    const cms=provider(),now=new Date().toISOString();
    const profile=await cms.request('/rest/v1/member_profiles',{method:'POST',query:{on_conflict:'user_id'},body:{user_id:user.id,full_name:fullName,updated_at:now},headers:{Prefer:'resolution=merge-duplicates,return=representation'}});
    if(!Array.isArray(profile)||profile.length!==1||profile[0]?.user_id!==user.id||profile[0]?.full_name!==fullName)throw Object.assign(new Error('The database did not confirm your profile update. Reload your profile and try again.'),{status:503});
    return json({ok:true,user:{id:user.id,fullName,email:user.email}});
  } catch(e) { return handleError(e); }
} };
