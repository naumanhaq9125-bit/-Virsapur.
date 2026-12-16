import {deriveHeritageAssignments} from "../../src/heritage-spatial.mjs";
import {hostedDistrictCollections,hostedHeritageContext} from "../../src/generated/hosted-heritage.mjs";
import {hostedQuotesEnabled} from "../custom-tour-quotes.mjs";
import { createSupabaseProvider } from "../../src/cms/providers/supabase.mjs";
import { hydratePrivateMediaPreviews } from "../../src/cms/private-media.mjs";
import { handleError, json, productionCmsUnavailable, requireAdmin, requireMutationProtection } from "../../api/_lib/http.js";
import { isDeepStrictEqual } from "node:util";

export async function readSavedCollection(provider,name) {
  const rows=[];
  for(let offset=0;offset<=10000;offset+=200){
    const page=await provider.request("/rest/v1/cms_records",{query:{select:"id,data",collection:`eq.${name}`,order:"id.asc",limit:"200",offset:String(offset)}});
    if(!Array.isArray(page)||page.length>200)throw new Error("The database did not confirm the saved collection. Reload Admin before publishing.");
    rows.push(...page);
    if(page.length<200)return rows;
  }
  throw new Error("The saved collection is too large to verify. Reload Admin before publishing.");
}
export async function readSavedSingleton(provider,name) {
  const rows=await provider.request("/rest/v1/cms_singletons",{query:{select:"key,data",key:`eq.${name}`,limit:"1"}});
  if(!Array.isArray(rows)||rows.length!==1||rows[0]?.key!==name)throw new Error("The database did not confirm the saved settings. Reload the editor before publishing.");
  return rows[0].data;
}
export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    const session = await requireAdmin(request);
    const provider = createSupabaseProvider();
    if (request.method === "GET") { const [workingContent, liveTripRows]=await Promise.all([provider.loadAll(),provider.request("/rest/v1/cms_live_snapshots",{query:{select:"record_id,content_version,data",content_kind:"eq.record",collection:"eq.events",limit:"1000"}}).catch(error=>{console.error("Live trip snapshot lookup failed",{message:error.message});return null;})]);const content=await hydratePrivateMediaPreviews(workingContent);content.heritagePlaces=deriveHeritageAssignments(content.heritagePlaces,hostedDistrictCollections).records;content.heritageContext=hostedHeritageContext;const publicationEvents=Array.isArray(liveTripRows)?liveTripRows.map(row=>({id:row.record_id,title:row.data?.title||"",start:row.data?.start||"",end:row.data?.end||"",status:row.data?.status||"",demo:!!row.data?.demo,contentVersion:row.content_version})):null;return json({ok:true,content,mode:"production",capabilities:{customTourQuotes:hostedQuotesEnabled(process.env),tripBookings:process.env.TRIP_BOOKINGS_ENABLED==="true"},publicationEvents,session:{email:session.user.email,role:session.profile.role,displayName:session.profile.display_name}}); }
    if (request.method === "PUT") {
      requireMutationProtection(request);
      const { name, value:input } = await request.json();
      const value=name==="heritagePlaces"&&Array.isArray(input)?deriveHeritageAssignments(input,hostedDistrictCollections).records:input;
      if (["site", "homepage", "navigation", "seo"].includes(name) && session.profile.role !== "owner") return json({ ok: false, error: "Only an owner can change global site, homepage, navigation, or SEO settings." }, 403);
      await provider.save(name, value, session.user.id);
      let storedValue=value;
      if(Array.isArray(value)){
        const rows=await readSavedCollection(provider,name);
        if(!Array.isArray(rows)||rows.length!==value.length)throw new Error("The database did not confirm the saved collection. Reload Admin before publishing.");
        const byId=new Map(rows.map(row=>[row.id,row.data]));
        for(const submitted of value){
          const stored=byId.get(submitted.id);
          if(!stored||!isDeepStrictEqual(stored,submitted))throw new Error(`The ${name} record was not retained in the database. Retry Save before publishing.`);
        }
        storedValue=rows.map(row=>row.data);
      }else{storedValue=await readSavedSingleton(provider,name);if(!isDeepStrictEqual(storedValue,JSON.parse(JSON.stringify(value))))throw new Error(`The ${name} settings were not retained in the database. Retry Save before publishing.`);}
      return json({ ok: true, value:storedValue, message: `${name} draft saved. Public content is unchanged until Publish completes.` });
    }
    return json({ ok: false, error: "Method not allowed." }, 405);
  } catch (error) { return handleError(error); }
} };
