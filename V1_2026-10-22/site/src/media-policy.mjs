/** Local candidate media policy. Source/editorial Preview records are never changed. */
export const BRAND_MEDIA = new Set(['assets/logo_full_slate.png','assets/logo_full_white.png']);
// These portraits are supplied first-party assets for the People section. They
// are not third-party editorial photography and therefore do not require an
// external licence URL/credit before being included in the production build.
export const FIRST_PARTY_MEDIA = new Set(['assets/founder-ahmad.jpg','assets/founder-altamash.jpeg']);
export function isLocalAsset(value) { return typeof value==='string' && /^assets\/[a-z0-9_./ -]+$/i.test(value) && !value.split('/').includes('..'); }
export function rightsCleared(record) { return !!record && record.productionCleared===true && !!(record.license||record.licence||record.imageLicense) && /^https?:\/\//.test(record.sourceUrl||record.imageSourceUrl||'') && !!(record.creator||record.credit||record.imageCredit); }
const safePath=value=>isLocalAsset(value)||typeof value==='string'&&/^https:\/\/[a-z0-9.-]+\.supabase\.co\/storage\/v1\/object\/public\/[a-z0-9_-]+\/[a-z0-9_./-]+$/i.test(value);
const safePaths=item=>safePath(item.src) && (item.optimizedStem===undefined||typeof item.optimizedStem==='string'&&/^[a-z0-9_-]+$/i.test(item.optimizedStem)) && (!item.derivatives||typeof item.derivatives==='object'&&!Array.isArray(item.derivatives)&&Object.values(item.derivatives).every(safePath));
export function createMediaPolicy({media=[],overrides={},preview=false,defaultImage=null}) {
  const byId=new Map(media.map(item=>[item.id,item]));
  const forPlace=new Map();
  for(const item of media.filter(rightsCleared)) {
    const resolved=resolve(item);
    if(resolved?.allowed)for(const id of Array.isArray(item.relatedHeritageIds)?item.relatedHeritageIds:[])if(!forPlace.has(id))forPlace.set(id,resolved);
  }
  function resolve(value,{placement}={}) {
    let item=typeof value==='string'?(byId.get(value)||{src:value}):(byId.get(value?.mediaId)||value);
    if(!preview) item=byId.get(overrides.placements?.[placement])||byId.get(overrides.replaces?.[item?.src])||item;
    if(!item)return null;
    const brand=BRAND_MEDIA.has(item.src);
    const firstParty=FIRST_PARTY_MEDIA.has(item.src);
    const allowed=preview||(brand||firstParty||rightsCleared(item))&&safePaths(item);
    return {...item,allowed,productionCleared:brand||firstParty||item.productionCleared===true};
  }
  function heritage(records) {
    if(preview)return records;
    return records.map(record=>{
      const cleared=forPlace.get(record.id);
      const own=resolve(typeof record.image==='string'?{src:record.image,productionCleared:record.productionCleared,license:record.imageLicense,sourceUrl:record.imageSourceUrl,credit:record.imageCredit}:record.image);
      const image=cleared||own;
      if(!image?.allowed)return {...record,image:null,imageTemporary:false,imageAlt:'',productionCleared:false};
      return {...record,image:image.derivatives?.webp1280||image.src,imageAlt:image.alt||record.title,imageCredit:image.credit||image.creator,imageLicense:image.license,imageSourceUrl:image.sourceUrl,productionCleared:true,imageTemporary:false};
    });
  }
  return {resolve,heritage,byId};
}
