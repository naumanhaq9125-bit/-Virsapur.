(() => {
  const panel = document.querySelector("[data-panel]");
  const title = document.querySelector("[data-title]");
  const context = document.querySelector("[data-context]");
  const saveState = document.querySelector("[data-save-state]");
  const editorTemplate = document.querySelector("#record-editor-template");
  const isProduction = location.pathname.startsWith("/admin");
  const assetPath = file => isProduction ? `/admin/${file}` : file;
  const previewBase = isProduction ? "/api/preview" : "/preview/";
  let session = null;
  let data = {};
  let view = "dashboard";
  let selected = null;
  let tripFeedback = "";
  let showPastOfficialTrips = false;
  let showRemovedOfficialTrips = false;
  let localProductionStatus = null;
  let activePublishJobId = null;
  let autoRemovingJobId = null;
  let previewPollGeneration = 0;
  let sessionRefreshPromise = null;
  const unsavedRecordIds = new Set();
  const showBackupTools = false;

  const esc = value => String(value ?? "").replace(/[&<>\"]/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" })[char]);
  const slugify = value => String(value || "").toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  const displayDateTime = value => {const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString("en-PK",{dateStyle:"medium",timeStyle:"short"}):"Not saved yet";};
  function restrictDirectPublishing(select,currentStatus){
    if(!isProduction||currentStatus==="published"||!select)return;
    const option=[...select.options].find(item=>item.value==="published");
    if(option)option.disabled=true;
  }
  const request = async (url, options = {}) => {
    const send = () => {
      const csrf=document.cookie.split(";").map(value=>value.trim()).find(value=>value.startsWith("__Host-virsapur_admin_csrf="))?.split("=").slice(1).join("=");
      return fetch(url, { ...options, headers: { "content-type":"application/json", ...(options.method&&options.method!=="GET"&&csrf?{"x-virsapur-csrf":decodeURIComponent(csrf)}:{}), ...(options.headers || {}) } });
    };
    let response = await send();
    if(isProduction&&response.status===401&&url!=="/api/auth-session"){
      if(!sessionRefreshPromise)sessionRefreshPromise=fetch("/api/auth-session",{credentials:"same-origin",cache:"no-store"}).finally(()=>{sessionRefreshPromise=null;});
      const renewed=await sessionRefreshPromise;
      if(renewed.ok)response=await send();
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.errors?.join("\n") || result.error || "Studio request failed");
    return result;
  };
  async function load(){
    if(!window.VirsapurMediaEditor)await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=assetPath('media-editor.js');script.onload=resolve;script.onerror=reject;document.head.append(script);});
    if(!window.VirsapurLocalEditor)for(const file of ["local-tools.js","local-editor.js"])await new Promise((resolve,reject)=>{const script=document.createElement("script");script.src=assetPath(file)+(file==="local-editor.js"?"?v=editorial-review-v11":"");script.onload=resolve;script.onerror=()=>reject(new Error("Local editor module could not load."));document.head.append(script);});
    if(!window.VirsapurRelationshipEditor)await new Promise((resolve,reject)=>{const script=document.createElement("script");script.src=assetPath("relationship-editor.js");script.onload=resolve;script.onerror=()=>reject(new Error("Relationship editor could not load."));document.head.append(script);});
    if(isProduction){
      const sessionResult=await request("/api/auth-session");session=sessionResult;
      document.querySelector("[data-studio-name]").textContent="Production Admin";
      document.querySelector("[data-environment]").innerHTML=`PRODUCTION CMS<br><small>${esc(sessionResult.profile.role)} · authenticated</small>`;
      document.querySelectorAll("[data-local-only]").forEach(element=>element.hidden=true);
      document.querySelector("[data-logout]").hidden=false;
      document.querySelector("[data-site-link]").href="/";
      document.querySelector("[data-site-link]").textContent="Public website ↗";
      const result=await request("/api/content");data=result.content;data.adminCapabilities=result.capabilities||{};data.publicationEvents=result.publicationEvents;session=result.session;saveState.textContent=`Signed in as ${session.displayName||session.email}`;
      pollPublishStatus();
    }else{
      document.querySelectorAll('[data-hosted-only]').forEach(element=>element.hidden=true);
      const [contentResult,statusResult]=await Promise.all([request("/api/content"),request("/api/local-production-status")]);
      data=contentResult;localProductionStatus=statusResult.status;
      document.querySelector("[data-site-link]").href="/production/";
      document.querySelector("[data-studio-name]").textContent="Local Editing Studio";
      document.querySelector("[data-environment]").innerHTML="STUDIO · LOCAL EDITING<br><small>localhost only</small>";
      saveState.textContent="Local working content loaded";
    }
    data._hosted=isProduction;
    enhanceNavigation();
    unsavedRecordIds.clear();
    render();
  }
  function monitorPreviewBuild(){
    const generation=++previewPollGeneration;
    const check=async()=>{if(generation!==previewPollGeneration)return;try{const result=await request("/api/preview-build-status");if(result.status.state==="building"){saveState.textContent="Saved successfully · Preview rebuilding…";setTimeout(check,900);return;}if(result.status.state==="failed"){saveState.textContent="Saved, but Preview rebuild failed";return;}saveState.textContent="Saved successfully · Preview rebuilt";}catch{saveState.textContent="Saved successfully · Preview is updating";}};
    setTimeout(check,250);
  }
  async function save(name, value){
    window.scrollTo({top:0,behavior:"smooth"});
    saveState.textContent=isProduction?"Saving draft...":"Saving trip...";
    try{const result=await request(isProduction?"/api/content":`/api/content/${name}`,{method:"PUT",body:JSON.stringify(isProduction?{name,value}:value)});data[name]=result.value||value;if(isProduction)saveState.textContent="Saved successfully · public site unchanged";else monitorPreviewBuild();return true;}
    catch(error){saveState.textContent="Save blocked";alert(error.message);return false;}
  }
  async function publishLocalProduction(){
    if(isProduction)return false;
    if(!confirm("Publish the current local content to Local Production? Only records marked published will appear. Preview drafts and demo fixtures will remain excluded."))return false;
    const buttons=document.querySelectorAll("[data-local-publish],[data-publish-local-action]");buttons.forEach(button=>button.disabled=true);
    window.scrollTo({top:0,behavior:"smooth"});
    saveState.textContent="Validating and building Local Production…";
    try{
      const result=await request("/api/publish-local",{method:"POST",body:"{}"});localProductionStatus=result.status;
      saveState.textContent=`Local Production published successfully · ${new Date(result.status.publishedAt).toLocaleString()}`;
      document.querySelector("[data-publish-state]").hidden=false;document.querySelector("[data-publish-state]").textContent="Published successfully";
      if(view==="dashboard")dashboard();return true;
    }catch(error){saveState.textContent="Local Production was not changed";alert(error.message);return false;}
    finally{buttons.forEach(button=>button.disabled=false);}
  }
  async function publishRecord(collection,id,unpublish=false){
    if(!isProduction){alert("Live publishing is available only in Production Admin. Local Studio saves and rebuilds the development preview.");return false;}
    if(unsavedRecordIds.has(id)){alert("Save this record as a draft or review item before publishing it.");return false;}
    if(panel.querySelector('form[data-local-dirty="true"]')){alert("Save your changes before publishing this record.");return false;}
    if(!confirm(`Build a production candidate to ${unpublish?"unpublish":"publish"} this record? After verification, use Promote Live to finish.`))return false;
    window.scrollTo({top:0,behavior:"smooth"});
    saveState.textContent=unpublish?"Starting unpublish deployment…":"Validating and starting deployment…";
    try{const result=await request("/api/publish",{method:"POST",body:JSON.stringify({collection,id,unpublish})});activePublishJobId=result.job.id;saveState.textContent=result.message;await load();await pollPublishStatus();return true;}catch(error){saveState.textContent="Publishing needs attention";alert(error.message);return false;}
  }
  async function completeTripRemoval(jobId){
    try{
      for(let attempt=0;attempt<60;attempt++){
        const result=await request(`/api/publish-status?jobId=${encodeURIComponent(jobId)}`);
        if(result.readyToPromote){
          saveState.textContent="Verified removal; promoting to the live site…";
          const outcome=await request("/api/publish-finalize",{method:"POST",body:JSON.stringify({jobId})});
          activePublishJobId=null;autoRemovingJobId=null;selected=null;tripFeedback="Trip removed from the live site and Studio schedule.";saveState.textContent=outcome.message;await load();return;
        }
        if(["failed","promotion_uncertain"].includes(result.job?.state))throw Error(result.job.error||"Live removal needs attention. Use the publishing status control to review it.");
        await new Promise(resolve=>setTimeout(resolve,3000));
      }
      throw Error("Live removal is still building. Leave this page open or use the publishing status control when it shows Verified.");
    }catch(error){autoRemovingJobId=null;tripFeedback=`Trip is archived, but live removal needs attention: ${error.message}`;if(view==="events")officialTripsView();saveState.textContent="Live removal needs attention";await pollPublishStatus();}
  }
  async function publishSingleton(id){
    if(!isProduction||session?.role!=="owner")return;
    if(!confirm(`Build and verify a versioned production candidate for ${id}? Nothing becomes live until you explicitly promote it.`))return;
    window.scrollTo({top:0,behavior:"smooth"});
    try{const result=await request("/api/publish",{method:"POST",body:JSON.stringify({contentKind:"singleton",collection:"singletons",id})});activePublishJobId=result.job.id;saveState.textContent=result.message;pollPublishStatus();}catch(error){saveState.textContent="Publishing needs attention";alert(error.message);}
  }
  async function pollPublishStatus(){
    if(!isProduction)return;const pill=document.querySelector("[data-publish-state]");
    const statusUrl=activePublishJobId?`/api/publish-status?jobId=${encodeURIComponent(activePublishJobId)}`:"/api/publish-status";
    try{
      const result=await request(statusUrl);
      if(!result.job){pill.hidden=true;pill.disabled=true;return;}
      const job=result.job, uncertain=job.state==="promotion_uncertain", autoRemoving=job.id===autoRemovingJobId;
      activePublishJobId=job.id;
      pill.hidden=false;
      pill.disabled=autoRemoving||!(result.readyToPromote||uncertain);
      const publishMessage=result.readyToPromote?(autoRemoving?"Verified · removing trip from live site…":"Verified · click to promote live"):uncertain?"Promotion uncertain · click to recheck":`Deployment: ${job.state}`;
      pill.textContent=publishMessage;
      document.querySelectorAll("[data-record-publish-status]").forEach(note=>{note.textContent=publishMessage;note.className=`notice record-publish-status record-publish-status--${job.state}`;});
      pill.title=job.error||job.deployment_url||"Exact versioned publishing job";
      pill.style.cursor=!autoRemoving&&(result.readyToPromote||uncertain)?"pointer":"default";
      pill.onclick=!autoRemoving&&(result.readyToPromote||uncertain)?async()=>{
        if(!confirm(uncertain?"Recheck the exact candidate and Production domain, and retry its promotion only if safe?":"Promote this exact verified deployment to the public website?"))return;
        pill.onclick=null;pill.textContent=uncertain?"Checking promotion…":"Promoting…";
        try{
          const outcome=await request(uncertain?"/api/publish-reconcile":"/api/publish-finalize",{method:"POST",body:JSON.stringify({jobId:job.id,retry:uncertain})});
          activePublishJobId=null;saveState.textContent=outcome.message;await load();
        }catch(error){saveState.textContent="Publishing needs attention";alert(error.message);await pollPublishStatus();}
      }:null;
    }catch{pill.hidden=true;}
  }
  function setHeading(kicker, heading){ context.textContent=kicker; title.textContent=heading; }
  async function importRequestBody(file){
    if(typeof CompressionStream!=="function"){
      const compact=JSON.stringify(JSON.parse(await file.text()));
      if(new TextEncoder().encode(compact).length>3_500_000)throw Error("This browser cannot compress the backup for upload. Open Production Admin in a current Chrome or Edge browser.");
      return compact;
    }
    const compressed=new Uint8Array(await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
    let binary="";for(let offset=0;offset<compressed.length;offset+=32768)binary+=String.fromCharCode(...compressed.subarray(offset,offset+32768));
    return JSON.stringify({format:"virsapur-compressed-import/v1",data:btoa(binary)});
  }
  function enhanceNavigation(){
    const nav=document.querySelector('.sidebar nav');
    if(!nav||nav.dataset.grouped)return;
    const groups=[
      ['Overview',['dashboard','preview']],
      ['Site content',['homepage','archiveCategories','stories','projects','programmes','people','testimonials','collaborators','media','heritagePlaces']],
      ['Operations',['quotes','contactEnquiries','events','tripBookings']],
      ['Configuration',['navigation','site','seo','orders']]
    ];
    const buttons=new Map([...nav.querySelectorAll('[data-view]')].map(button=>[button.dataset.view,button]));
    nav.replaceChildren();
    for(const [label,views] of groups){
      const group=document.createElement('div');group.className='nav-group';
      const heading=document.createElement('span');heading.className='nav-group-label';heading.textContent=label;group.append(heading);
      for(const viewName of views){const button=buttons.get(viewName);if(button)group.append(button);}
      if(group.querySelector('[data-view]'))nav.append(group);
    }
    nav.dataset.grouped='true';
  }

  function dashboard(){
    setHeading("Dashboard","Content overview");
    const statuses = ["draft","review","published","archived"];
    const all = [...data.archiveCategories,...data.stories,...data.projects,...data.programmes,...data.events,...data.collaborators];
    panel.innerHTML = `<div class="dashboard-grid">${statuses.map(status=>`<article class="metric"><strong>${all.filter(item=>item.status===status).length}</strong><span>${status} records</span></article>`).join("")}</div>
      <section class="surface"><h2>Quick actions</h2><div class="quick-actions"><button class="primary" data-go="stories" data-create>Create story</button><button data-go="archiveCategories" data-create>Create Archive Category</button><button data-go="projects" data-create>Create project</button><button data-go="events" data-create>Create official trip</button><button data-go="homepage">Edit homepage</button><button data-go="preview">Open Preview</button>${!isProduction?'<a class="button-link" href="/production/" target="_blank">Open Local Production ↗</a><button data-publish-local-action>Publish to Local Production</button>':""}${isProduction&&showBackupTools?'<a class="button-link" href="/api/export">Export backup</a>':""}</div>${isProduction&&showBackupTools&&session?.role==="owner"?'<form data-import-backup style="margin-top:16px"><label>Restore working content from a Virsapur export <input type="file" accept="application/json" required></label><button type="submit">Validate and import</button><p data-import-message></p></form>':""}</section>
      ${!isProduction?`<section class="surface"><h2>Local environment flow</h2><div class="environment-flow"><div class="environment-step"><p class="step-number">1 · Studio</p><strong>Local editing</strong><span>Save content and settings here. Saving never changes Local Production.</span></div><div class="environment-step"><p class="step-number">2 · Preview</p><strong>Local sandbox</strong><span>Rebuilds after every save and includes drafts, review records, and clearly marked demo fixtures.</span></div><div class="environment-step"><p class="step-number">3 · Production</p><strong>Local clean release</strong><span>Contains published, non-demo content only. It changes only when you choose Publish to Local Production.</span></div></div><p class="notice" data-local-production-summary>${localProductionStatus?.publishedAt?`Last local publication: ${esc(new Date(localProductionStatus.publishedAt).toLocaleString())} · ${localProductionStatus.indexableRoutes} indexable routes.`:"Local Production has not yet been published from this Studio."}</p></section>`:""}
      <section class="surface"><h2>Production safety</h2><p class="notice">${isProduction?"Save updates the working draft only. Publish validates the selected revision and starts a Vercel deployment; the public site changes only after that deployment succeeds.":"The local publisher builds and validates a temporary release first. If validation fails, the last good Local Production remains unchanged. No hosted service is contacted."}</p><p>${data.stories.length} current Archive records and ${data.projects.length} current Project records are available to edit. Their stable IDs and publication states are preserved.</p></section>
      <section class="surface dashboard-panel"><header class="dashboard-panel-heading"><div><p class="dashboard-kicker">Content history</p><h2>Recent revisions</h2></div><span class="dashboard-panel-icon" aria-hidden="true">↺</span></header><div data-revisions>Loading revisions…</div></section>${isProduction?'<section class="surface dashboard-panel"><header class="dashboard-panel-heading"><div><p class="dashboard-kicker">System log</p><h2>Operational activity</h2></div><span class="dashboard-panel-icon" aria-hidden="true">◷</span></header><div data-activity>Loading activity…</div></section>':""}`;
    panel.querySelectorAll("[data-go]").forEach(button=>button.addEventListener("click",()=>{view=button.dataset.go;selected=button.hasAttribute("data-create")?"new":null;syncNav();render();}));
    panel.querySelector("[data-publish-local-action]")?.addEventListener("click",publishLocalProduction);
    loadRevisions(panel.querySelector("[data-revisions]"));
    if(isProduction){loadActivity(panel.querySelector("[data-activity]"));const importForm=panel.querySelector("[data-import-backup]");importForm?.addEventListener("submit",async event=>{event.preventDefault();const message=importForm.querySelector("[data-import-message]");const file=importForm.querySelector("input[type=file]").files[0];if(!file)return;if(!confirm("Import this backup into working content? Current records will be revisioned; the public site will not redeploy automatically."))return;message.textContent="Validating import…";try{const result=await request("/api/import",{method:"POST",body:await importRequestBody(file)});await load();panel.querySelector("[data-import-message]").textContent=result.message;}catch(error){message.textContent=error.message;}});}
  }

  function recordDefaults(type){return {...recordDefaultsBase(type),relatedHeritageIds:[]};}
  function recordDefaultsBase(type){
    const singular={stories:"story",projects:"project",programmes:"programme",events:"official trip"}[type];
    const id=`${singular}-${Date.now()}`;
    if(type==="events") return {id,type:"occurrence",scheduleType:"heritage-trip",slug:`official-trip-${Date.now()}`,status:"draft",title:"New official heritage trip",summary:"",programmeId:data.programmes.find(item=>item.tour?.enabled)?.id||data.programmes[0]?.id||"",start:"",end:"",location:"",registrationState:"draft",capacity:null,officialTrip:{transportation:"",tripType:"",budget:null,travelPace:"",travelerCount:null},relatedHeritageIds:[],commerce:{enabled:false,mode:"enquiry",currency:"PKR",amount:null,label:"Contact about this trip"},image:{src:"",alt:"",focalX:50,focalY:50}};
    const primaryCategoryId=type==="stories"?(data.archiveCategories.find(category=>category.status!=="archived")?.id||""):undefined;
    return {id,type:singular,slug:`new-${singular}`,status:"draft",title:`New ${singular}`,summary:"",category:"",...(type==="stories"?{primaryCategoryId,categoryIds:primaryCategoryId?[primaryCategoryId]:[],editorialReviewRequired:true}:{}),province:"",district:"",author:"",publishedAt:"",body:[],featuredImage:null,seo:{title:"",description:"",image:""},previousSlugs:[]};
  }
  const publicRecordPath = (type,item) => type==="stories"?`/archives/${item.slug}/`:type==="projects"?`/projects/${item.slug}/`:type==="programmes"?`/service/${item.slug}/`:`/whats-on/#${item.slug}`;
  const recordRoute = (type,item) => isProduction?`${previewBase}?collection=${encodeURIComponent(type)}&id=${encodeURIComponent(item.id)}`:`/preview${publicRecordPath(type,item)}`;
  function normalizeBlocks(value){if(typeof value==="string")return value?[{type:"paragraph",text:value}]:[];return Array.isArray(value)?structuredClone(value):[];}
  function blockFields(block){
    if(block.type==="image")return `<label>Image URL or asset path<input data-block-field="src" value="${esc(block.src||block.image?.src||"")}"></label><label>Alt text<input data-block-field="alt" value="${esc(block.alt||block.image?.alt||"")}"></label><label>Caption<input data-block-field="caption" value="${esc(block.caption||"")}"></label>`;
    if(block.type==="gallery"){const images=Array.isArray(block.images)?block.images.map(image=>typeof image==="string"?image:image.src).join("\n"):String(block.images||"");return `<label>Image URLs or asset paths (one per line)<textarea data-block-field="images" rows="4">${esc(images)}</textarea></label>`;}
    if(block.type==="heading")return `<label>Heading<input data-block-field="text" value="${esc(block.text||"")}"></label><label>Level<select data-block-field="level"><option value="2">Heading 2</option><option value="3"${Number(block.level)===3?" selected":""}>Heading 3</option></select></label>`;
    if(block.type==="quote")return `<label>Quote<textarea data-block-field="text" rows="4">${esc(block.text||"")}</textarea></label><label>Attribution<input data-block-field="attribution" value="${esc(block.attribution||"")}"></label>`;
    if(block.type==="embed")return `<label>Embed URL<input type="url" data-block-field="url" value="${esc(block.url||"")}"></label><label>Accessible title<input data-block-field="title" value="${esc(block.title||"")}"></label>`;
    return `<label>${block.type==="callout"?"Callout":"Text"}<textarea data-block-field="text" rows="5">${esc(block.text||"")}</textarea></label>`;
  }
  function renderBlockEditor(form,initial){
    if(window.VirsapurLocalEditor)return window.VirsapurLocalEditor.blocks(form,initial,data.media||[]);
    const editor=form.querySelector("[data-block-editor]");let blocks=normalizeBlocks(initial);const list=editor.querySelector("[data-block-list]");
    const draw=()=>{list.innerHTML=blocks.length?blocks.map((block,index)=>`<article class="content-block" data-block-index="${index}"><div class="content-block-head"><select data-block-type aria-label="Block type"><option value="paragraph">Paragraph</option><option value="heading">Heading</option><option value="quote">Quote</option><option value="image">Image</option><option value="gallery">Gallery</option><option value="callout">Callout</option><option value="embed">Embed</option></select><div class="content-block-actions"><button type="button" data-block-up ${index===0?"disabled":""}>↑</button><button type="button" data-block-down ${index===blocks.length-1?"disabled":""}>↓</button><button type="button" data-block-remove>Remove</button></div></div><div class="content-block-fields">${blockFields(block)}</div></article>`).join(""):'<p class="empty">No body blocks yet. Add a paragraph, heading, quote, image, gallery, callout, or embed.</p>';
      list.querySelectorAll("[data-block-index]").forEach(card=>{const index=Number(card.dataset.blockIndex);const select=card.querySelector("[data-block-type]");const sync=()=>{card.querySelectorAll("[data-block-field]").forEach(field=>{blocks[index][field.dataset.blockField]=field.value;});};select.value=blocks[index].type||"paragraph";select.addEventListener("change",()=>{blocks[index]={type:select.value};draw();});card.querySelectorAll("[data-block-field]").forEach(field=>field.addEventListener("input",sync));card.querySelector("[data-block-up]")?.addEventListener("click",()=>{sync();[blocks[index-1],blocks[index]]=[blocks[index],blocks[index-1]];draw();});card.querySelector("[data-block-down]")?.addEventListener("click",()=>{sync();[blocks[index+1],blocks[index]]=[blocks[index],blocks[index+1]];draw();});card.querySelector("[data-block-remove]")?.addEventListener("click",()=>{blocks.splice(index,1);draw();});});
    };
    editor.querySelector("[data-add-block]").addEventListener("click",()=>{blocks.push({type:"paragraph",text:""});draw();});editor._collect=()=>[...list.querySelectorAll("[data-block-index]")].map(card=>{const type=card.querySelector("[data-block-type]").value;const block={type};card.querySelectorAll("[data-block-field]").forEach(field=>{block[field.dataset.blockField]=field.value;});if(type==="heading")block.level=Number(block.level||2);if(type==="gallery")block.images=String(block.images||"").split("\n").map(src=>src.trim()).filter(Boolean).map(src=>({src,alt:""}));return block;});draw();
  }
  function tripCoverImageField(item,data){
    const options=(data.media||[]).filter(media=>media.productionCleared===true).map(media=>`<option value="${esc(media.id)}">${esc(media.caption||media.alt||media.id)}</option>`).join("");
    return `<div class="field-grid trip-cover-image-field"><label class="wide">Trip photo for the card and detail page<select name="tripCoverImage"><option value="">Use the first destination’s photo automatically</option><option value="__keep">Keep the current cover photo</option>${options}<option value="__upload">Upload your own photo…</option></select></label><div class="wide trip-photo-upload" data-trip-photo-upload hidden><p>Choose a JPG, PNG or WebP photograph. It will be added to the Media library when you save the trip.</p><label>Photo file<input type="file" name="tripPhotoFile" accept="image/jpeg,image/png,image/webp"></label><label><input type="checkbox" name="tripPhotoRights"> I own this photograph or have written permission to publish it on Virsapur.</label><p data-trip-photo-status role="status"></p></div></div>`;
  }
  async function uploadTripPhoto(form){
    if(form.elements.tripCoverImage.value!=="__upload")return;
    const file=form.elements.tripPhotoFile?.files?.[0];
    if(!file)throw Error("Choose a photo file to upload, or select another trip photo option.");
    if(!["image/jpeg","image/png","image/webp"].includes(file.type))throw Error("Choose a JPG, PNG or WebP trip photo.");
    const alt="Trip photograph";
    if(!form.elements.tripPhotoRights.checked)throw Error("Confirm you have permission to publish the photograph.");
    const status=form.querySelector("[data-trip-photo-status]");status.textContent="Processing and uploading the trip photo…";
    let upload=file;
    if(typeof createImageBitmap==="function"){
      const bitmap=await createImageBitmap(file);
      const ratio=Math.min(1,1920/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
      for(const quality of [.85,.7,.55]){upload=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",quality));if(upload?.size<=2_800_000)break;}
    }
    if(!upload||upload.size>2_800_000)throw Error("This photograph is too large to upload. Choose one under 3 MB or resize it first.");
    const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error("Could not read the trip photo."));reader.readAsDataURL(upload);});
    const uploadName=upload.type==="image/webp"?file.name.replace(/\.[^.]+$/,".webp"):file.name;
    const result=await request("/api/media",{method:"POST",body:JSON.stringify({name:uploadName,mime:upload.type,data:encoded,alt,tripPhotoOwned:true})});
    data.media=[result.item,...(data.media||[])];
    const option=document.createElement("option");option.value=result.item.id;option.textContent="Uploaded trip photo";form.elements.tripCoverImage.append(option);form.elements.tripCoverImage.value=result.item.id;
    form.elements.tripPhotoFile.value="";status.textContent="Photo uploaded. Save the trip, then publish its changes to show the photo on the public site.";
  }
  function directImageUploadMarkup(type){const label={archiveCategories:"category",stories:"story",programmes:"experience",projects:"project",heritagePlaces:"heritage place"}[type]||"content";return `<fieldset class="wide local-metadata direct-image-upload"><legend>${label[0].toUpperCase()+label.slice(1)} cover photograph</legend><p>Upload one photo from your computer. It appears on the card and detail page after publication.</p><div class="cover-image-preview" data-direct-image-preview></div><label>Describe this photograph (alt text)<input name="directImageAlt" maxlength="180" placeholder="For example, carved stone entrance at Rohtas Fort"></label><label>Choose JPG, PNG or WebP<input type="file" name="directImageFile" accept="image/jpeg,image/png,image/webp"></label><label class="local-check"><input type="checkbox" name="directImageRights"> I own this image or have written permission to publish it.</label><button type="button" data-direct-image-upload>Upload photo and save ${label}</button><p data-direct-image-status role="status" aria-live="polite"></p></fieldset>`;}
  function applyImageMetadata(form,media){
    if(!media)return;
    const fields={imageCredit:media.credit||"",imageSourceUrl:media.sourceUrl||"",imageLicense:media.license||"",imageClearanceStatus:media.clearanceStatus||"cleared",imageApprovedUsage:media.approvedUsage||""};
    for(const [name,value] of Object.entries(fields)){const field=form.querySelector(`[data-local-field="${name}"]`);if(field)field.value=value;}
    const cleared=form.querySelector('[data-local-field="productionCleared"]');if(cleared)cleared.checked=media.productionCleared===true;
    form.dispatchEvent(new Event('input',{bubbles:true}));
  }
  async function uploadOwnedImage(form,type){const file=form.elements.directImageFile?.files?.[0];if(!file)return null;if(!["image/jpeg","image/png","image/webp"].includes(file.type))throw Error("Choose a JPG, PNG or WebP image.");if(!form.elements.directImageRights?.checked)throw Error("Confirm you have permission to publish this image.");const imageAlt=form.elements.directImageAlt?.value.trim();if(!imageAlt)throw Error("Add descriptive alt text for this image.");const status=form.querySelector("[data-direct-image-status]");status.textContent="Processing and uploading image…";let upload=file;if(typeof createImageBitmap==="function"){const bitmap=await createImageBitmap(file);const ratio=Math.min(1,1920/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();for(const quality of [.85,.7,.55]){upload=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",quality));if(upload?.size<=2_800_000)break;}}if(!upload||upload.size>2_800_000)throw Error("This image is too large. Choose one under 3 MB or resize it first.");const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error("Could not read the image."));reader.readAsDataURL(upload);});const name=upload.type==="image/webp"?file.name.replace(/\.[^.]+$/,".webp"):file.name;const result=await request("/api/media",{method:"POST",body:JSON.stringify({name,mime:upload.type,data:encoded,alt:imageAlt,ownedPhoto:true,assetKind:type==="collaborators"?"logo":"photograph",approvedUsage:`Virsapur ${type} publication`})});data.media=[result.item,...(data.media||[])];form.dataset.uploadedMediaId=result.item.id;const heritageImage=form.querySelector('[data-local-field="image"]');if(heritageImage)heritageImage.value=result.item.src;const heritageAlt=form.querySelector('[data-local-field="imageAlt"]');if(heritageAlt)heritageAlt.value=result.item.alt;applyImageMetadata(form,result.item);if(form.elements.directImageFile)form.elements.directImageFile.value="";if(form.elements.directImageRights)form.elements.directImageRights.checked=false;status.textContent=type==="collaborators"?"Logo added to the Media Library. Save the collaborator to link it, then publish.":"Photo added to the Media Library. Save the record to link it, then publish.";return result.item;}
  function drawDirectImagePreview(form,value){
    const preview=form.querySelector('[data-direct-image-preview]');if(!preview)return;
    preview.replaceChildren();const image=typeof value==='string'?{src:value}:value||{};
    if(!image.src){preview.textContent='No cover uploaded yet.';return;}
    const photo=document.createElement('img');photo.src=image.src.startsWith('assets/')?`/${image.src}`:image.src;photo.alt=image.alt||'Current cover';photo.loading='lazy';
    const label=document.createElement('span');label.textContent=image.alt||'Current cover';preview.append(photo,label);
  }
  function attachDirectImageUpload(form,type,item){
    if(type==="events")return;
    const anchor=form.querySelector("[data-block-editor]")||form.querySelector(".form-actions");if(!anchor)return;
    const holder=document.createElement("div");holder.innerHTML=directImageUploadMarkup(type);const node=holder.firstElementChild;anchor.before(node);
    const button=node.querySelector('[data-direct-image-upload]'),status=node.querySelector('[data-direct-image-status]');
    const current=item?.featuredImage||item?.image||{};
    drawDirectImagePreview(form,current);
    button.addEventListener('click',async()=>{
      if(!form.elements.directImageFile?.files?.[0]){status.textContent='Choose a photo before uploading.';return;}
      if(!form.checkValidity()){form.reportValidity();status.textContent='Complete the required form fields before uploading and saving.';return;}
      if(['stories','projects','programmes','archiveCategories'].includes(type)){form.requestSubmit();return;}
      const actions=[...form.querySelectorAll('.form-actions button')].map(control=>[control,control.disabled]);
      button.disabled=true;actions.forEach(([control])=>control.disabled=true);
      let uploaded=false;
      try{const media=await uploadOwnedImage(form,type);drawDirectImagePreview(form,media);uploaded=true;}
      catch(error){status.textContent=error.message;}
      finally{button.disabled=false;actions.forEach(([control,disabled])=>control.disabled=disabled);}
      if(uploaded){status.textContent='Photo uploaded. Saving its link to this record…';form.requestSubmit();}
    });
  }
  function officialTripFields(item,data){
    return `<div class="field-grid"><input type="hidden" name="scheduleType" value="heritage-trip"><input type="hidden" name="programmeId" value="${esc(item.programmeId||"")}"><label>Trip availability<select name="registrationState"><option value="draft">To be announced</option><option value="open">Places available</option><option value="closed">Full</option><option value="cancelled">Cancelled</option></select></label><label>Start date &amp; time<input name="start" type="datetime-local"></label><label>End date &amp; time<input name="end" type="datetime-local"></label><label class="wide">Meeting point / location<input name="location" placeholder="City or meeting point"></label><label>Seat price per person (PKR)<input name="seatPrice" type="number" min="0" step="0.01" placeholder="Leave blank for free booking"></label><label>Available seats<input name="capacity" type="number" min="1" max="100000" placeholder="Leave blank for unlimited"></label><p class="field-help">Set the trip capacity here. Leave blank for unlimited seats. Seat price is charged per person; estimated travel budget is informational.</p><details class="wide trip-optional-details"><summary>Travel preferences (needed to publish)</summary><div class="field-grid"><label>Transportation<select name="transportation"><option value="">Choose transport</option><option>Car</option><option>Bike</option><option>Public transport</option></select></label><label>Trip type<select name="tripType"><option value="">Choose trip type</option><option>Solo</option><option>Family</option><option>Friends</option><option>Educational</option></select></label><label>Travel pace<select name="travelPace"><option value="">Choose a pace</option><option>Relaxed</option><option>Moderate</option><option>Fast</option></select></label><label>Travelers per group<input name="travelerCount" type="number" min="1" max="100"></label><label>Estimated budget per traveler (PKR)<input name="budget" type="number" min="0" step="1000"></label></div></details></div><p class="notice">Next, search for the heritage places included in this trip. Their order becomes the itinerary.</p>`;
  }
  function addSpecificFields(form,type,item){
    const grid=form.querySelector(".field-grid");
    const before=grid.querySelector("[data-block-editor]");
    const holder=document.createElement("div");holder.className="wide specific-fields";
    if(type==="stories"){
      form.querySelector("[data-generic-category]").hidden=true;
      const categories=data.archiveCategories.filter(category=>category.status!=="archived").sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999));
      holder.innerHTML=`<div class="field-grid"><label class="wide">Primary category<select name="primaryCategoryId" required><option value="">Choose a category</option>${categories.map(category=>`<option value="${esc(category.id)}"${category.id===item.primaryCategoryId?" selected":""}>${esc(category.title)}</option>`).join("")}</select></label><fieldset class="wide category-choices"><legend>Additional categories</legend><div>${categories.map(category=>`<label><input type="checkbox" name="categoryIds" value="${esc(category.id)}" ${(item.categoryIds||[]).includes(category.id)?"checked":""}>${esc(category.title)}</label>`).join("")}</div></fieldset><label class="wide local-check"><input type="checkbox" name="editorialReviewComplete" ${item.editorialReviewRequired===true?"":"checked"}> Editorial review completed</label><p class="wide field-help">Review the article and its sources, then tick this box and save before publishing.</p></div>`;
    }
    if(type==="events") holder.innerHTML=`<fieldset class="wide trip-schedule-fields"><legend>Trip details</legend>${officialTripFields(item,data)}${tripCoverImageField(item,data)}</fieldset>`;
    if(type==="programmes") holder.innerHTML=`<div class="field-grid"><p class="wide field-help">This page describes a programme. Manage dated official trips in Official Trips / What’s On and personal itineraries in Custom Tour Requests.</p><label>Programme kind<select name="kind"><option>experience</option><option>workshop</option><option>course</option><option>event</option><option>project programme</option></select></label><label>CTA label<input name="ctaLabel"></label><label>Audience<input name="audience"></label><label>Format<input name="format"></label><label>Duration<input name="duration"></label><label>Availability<input name="availability"></label></div>`;
    if(type==="projects") holder.innerHTML=`<div class="field-grid"><label class="wide">Project location<input name="location"></label><label>Start date<input name="dateStart"></label><label>End date<input name="dateEnd"></label><label class="wide">Partners (one per line)<textarea name="partners"></textarea></label><label class="wide">Outcomes (one per line)<textarea name="outcomes"></textarea></label></div>`;
    if(holder.innerHTML) grid.insertBefore(holder,before);
  }
  function fillForm(form,type,item){
    const fields={...item,seoTitle:item.seo?.title||"",seoDescription:item.seo?.description||"",ctaLabel:item.tour?.enabled&&item.cta?.target?.startsWith("/tours/custom")?"See official trips":item.cta?.label||"",audience:item.practical?.audience||"",format:item.practical?.format||"",duration:item.practical?.duration||"",availability:item.practical?.availability||"",dateStart:item.dates?.start||"",dateEnd:item.dates?.end||"",partners:(item.partners||[]).join("\n"),outcomes:(item.outcomes||[]).join("\n"),commerceMode:item.commerce?.mode||"registration",amount:item.commerce?.amount??"",seatPrice:item.commerce?.amount??"",scheduleType:item.scheduleType||"heritage-trip",transportation:item.officialTrip?.transportation||"",tripType:item.officialTrip?.tripType||"",budget:item.officialTrip?.budget??"",travelPace:item.officialTrip?.travelPace||"",travelerCount:item.officialTrip?.travelerCount??""};
    for(const [name,value] of Object.entries(fields)){const input=form.elements[name];if(input)input.value=typeof value==="string"||typeof value==="number"?value:"";}
    restrictDirectPublishing(form.elements.status,item.status);
    if(type==="events"){form.elements.start.value=String(item.start||"").slice(0,16);form.elements.end.value=String(item.end||"").slice(0,16);form.elements.registrationState.value=item.registrationState||"draft";form.elements.scheduleType.value=item.scheduleType||"heritage-trip";const cover=form.elements.tripCoverImage;if(cover){const src=typeof item.image==="string"?item.image:item.image?.src||"";const current=(data.media||[]).find(media=>media.id===item.image?.mediaId||media.src===src);const generic=!src||/(?:^|\/)hero-badshahi(?:-\d+)?\.(?:jpg|jpeg|webp|png)$/i.test(src);cover.value=current?.id||(!generic?"__keep":"");}const optional=form.querySelector(".trip-optional-details");if(optional)optional.open=true;}
    if(type==="events"){
      const cover=form.elements.tripCoverImage,upload=form.querySelector("[data-trip-photo-upload]");
      if(cover&&upload){const sync=()=>{upload.hidden=cover.value!=="__upload";};cover.addEventListener("change",sync);sync();}
    }
    attachDirectImageUpload(form,type,item);
    renderBlockEditor(form,item.body);
    if(window.VirsapurLocalEditor)window.VirsapurLocalEditor.metadata(form,type,item,data);
    if(window.VirsapurRelationshipEditor)window.VirsapurRelationshipEditor(form,type,item,data);
    form.querySelector("[data-record-preview]").href=recordRoute(type,item);
  }
  function coverImageFromFields(form,currentValue){
    const current=typeof currentValue==='string'?{src:currentValue}:currentValue||{};
    const mediaId=form.dataset.uploadedMediaId;
    if(!mediaId)return current;
    const media=(data.media||[]).find(item=>item.id===mediaId);
    if(!media)throw Error('The uploaded cover is missing from the Media Library. Upload it again before saving.');
    return {...media,mediaId:media.id};
  }
  function collectForm(form,type,original){
    const fd=new FormData(form); const oldSlug=original.slug; const body=form.querySelector("[data-block-editor]")._collect();
    const title=String(fd.get("title")||"").trim(),summary=String(fd.get("summary")||"").trim();
    const enteredSlug=String(fd.get("slug")||"").trim(),slug=enteredSlug&&!/^new-(?:story|project|programme)$/.test(enteredSlug)?enteredSlug:slugify(title);
    const featuredImage=coverImageFromFields(form,original.featuredImage||original.image);
    const base={...original,id:fd.get("id")||original.id,title,slug,status:fd.get("status"),summary,category:fd.get("category"),province:fd.get("province"),district:fd.get("district"),districtId:fd.get("districtId"),author:fd.get("author"),publishedAt:fd.get("publishedAt"),body,featuredImage,seo:{...(original.seo||{}),title:String(fd.get("seoTitle")||"").trim()||`${title} | Virsapur`,description:String(fd.get("seoDescription")||"").trim()||summary,image:featuredImage.src}};
    if(original.status==="published"&&oldSlug&&oldSlug!==base.slug)base.previousSlugs=[...new Set([...(original.previousSlugs||[]),oldSlug])];
    if(type==="stories"){
      base.primaryCategoryId=fd.get("primaryCategoryId");
      base.editorialReviewRequired=fd.get("editorialReviewComplete")!=="on";
      base.categoryIds=[...new Set([base.primaryCategoryId,...fd.getAll("categoryIds")].filter(Boolean))];
      const category=data.archiveCategories.find(item=>item.id===base.primaryCategoryId);
      base.category=category?.shortTitle||category?.title||original.category||"";
    }
    if(type==="events"){base.type="occurrence";base.scheduleType=fd.get("scheduleType")||"heritage-trip";base.programmeId=fd.get("programmeId");base.start=fd.get("start");base.end=fd.get("end");base.location=fd.get("location");base.registrationState=fd.get("registrationState");base.capacity=fd.get("capacity")?Number(fd.get("capacity")):null;base.officialTrip={...(original.officialTrip||{}),transportation:fd.get("transportation")||"",tripType:fd.get("tripType")||"",budget:fd.get("budget")===""?null:Number(fd.get("budget")),travelPace:fd.get("travelPace")||"",travelerCount:fd.get("travelerCount")===""?null:Number(fd.get("travelerCount"))};const seatPrice=fd.get("seatPrice")===""?null:Number(fd.get("seatPrice"));base.commerce={...(original.commerce||{}),enabled:seatPrice!==null&&seatPrice>0,mode:"registration",currency:"PKR",amount:seatPrice,label:seatPrice!==null&&seatPrice>0?"Pay & book":"Reserve seats"};base.image=base.featuredImage;const coverId=fd.get("tripCoverImage");if(coverId==="__keep")base.image=original.image||base.image;else if(coverId){const photo=(data.media||[]).find(media=>media.id===coverId);if(!photo)throw Error("Choose a valid trip photo from the Media library.");base.image={...photo,mediaId:photo.id,alt:photo.alt||"",caption:photo.caption||"",focalX:Number(photo.focalX??50),focalY:Number(photo.focalY??50)};}else base.image={src:"",alt:"",focalX:50,focalY:50};base.seo={...(base.seo||{}),image:base.image.src||""};delete base.featuredImage;base.createdAt=original.createdAt||new Date().toISOString();base.updatedAt=new Date().toISOString();}
    if(type==="programmes"){base.kind=fd.get("kind");base.practical={...(original.practical||{}),audience:fd.get("audience"),format:fd.get("format"),duration:fd.get("duration"),availability:fd.get("availability")};const official=original.tour?.enabled===true||original.id==="programme-heritage-tours";const label=String(fd.get("ctaLabel")||"").trim();const oldTarget=original.cta?.target||"";const contactTarget=`/contact?type=Programme%20or%20experience&programme=${encodeURIComponent(base.slug)}`;base.cta={...(original.cta||{}),label:official&&/custom itinerary|custom tour/i.test(label)?"See official trips":label,target:official?"/whats-on":oldTarget.startsWith("/tours/custom")?contactTarget:oldTarget||contactTarget,type:"enquiry"};}
    if(type==="projects"){base.location=fd.get("location");base.dates={start:fd.get("dateStart"),end:fd.get("dateEnd")};base.partners=String(fd.get("partners")||"").split("\n").map(v=>v.trim()).filter(Boolean);base.outcomes=String(fd.get("outcomes")||"").split("\n").map(v=>v.trim()).filter(Boolean);}
    if(form._collectRelationships)Object.assign(base,form._collectRelationships());
    if(form._collectLocalMetadata)form._collectLocalMetadata(base);
    return base;
  }

  function officialTripsView(){
    setHeading("Official Trips / Schedule","Create public heritage trip cards");
    const items=data.events||[];
    const liveIds=new Set((Array.isArray(data.publicationEvents)?data.publicationEvents:[]).map(item=>item.id));
    const listedItems=items.filter(item=>showRemovedOfficialTrips||item.status!=="archived"||!Array.isArray(data.publicationEvents)||liveIds.has(item.id));
    const today=new Date();today.setHours(0,0,0,0);
    const isCurrentOrUpcoming=item=>{const value=item.start;if(!value)return true;const date=new Date(value);if(!Number.isFinite(date.getTime()))return true;date.setHours(0,0,0,0);return date>=today;};
    const visibleItems=showPastOfficialTrips?listedItems:listedItems.filter(isCurrentOrUpcoming);
    const feedback=tripFeedback;tripFeedback="";
    if(selected!=="new"&&!listedItems.some(item=>item.id===selected))selected=visibleItems[0]?.id||null;
    const creating=selected==="new";
    const current=creating?recordDefaults("events"):items.find(item=>item.id===selected)||null;
    panel.innerHTML=`<div class="official-trip-admin"><header class="official-trip-admin-heading"><div><h2>Official heritage trips</h2><p>Add one trip at a time. Drafts stay in Preview; published trips appear on the visitor site.</p></div><button class="primary" type="button" data-trip-create>Create official trip</button></header>${feedback?`<p class="notice official-trip-feedback" role="status" aria-live="polite">${esc(feedback)}</p>`:""}<div class="official-trip-editor-host" data-trip-editor></div><section class="surface official-trip-saved"><div class="official-trip-saved-heading"><div><h2>Trips in your schedule</h2><p>${listedItems.length} saved ${listedItems.length===1?"trip":"trips"}</p></div></div><div class="official-trip-list" data-official-trip-list>${listedItems.length?listedItems.map(item=>`<article class="official-trip-row"><div><strong>${esc(item.title||"Untitled trip")}</strong><span class="official-trip-status official-trip-status--${esc(item.status||"draft")}">${esc(item.status||"draft")}</span><small>${item.start?esc(new Date(item.start).toLocaleString("en-PK",{dateStyle:"medium",timeStyle:"short"})):"Date not set"}${item.location?" · "+esc(item.location):""}</small><small>Last saved: ${esc(displayDateTime(item.updatedAt))}</small></div><button type="button" data-trip-edit="${esc(item.id)}">Edit trip</button></article>`).join(""):'<p class="empty">No trips yet. Choose “Create official trip” to add the first one.</p>'}</div></section></div>`;
    const bookingLabel={draft:"Booking not started",open:"Bookings open",closed:"Fully booked",cancelled:"Bookings cancelled"};
    panel.querySelectorAll(".official-trip-row").forEach((row,index)=>{
      const item=listedItems[index],status=row.querySelector(".official-trip-status"),meta=row.querySelector("div");
      if(status){status.textContent=item.status==="published"?"Published":item.status==="archived"?"Archived":"Draft";status.title="Publication status";}
      if(meta){const booking=document.createElement("small");booking.className="official-trip-booking-state";booking.textContent=`${bookingLabel[item.registrationState]||"Booking not configured"}${item.capacity?` · Capacity ${item.capacity}`:" · Unlimited capacity"}${Number(item.commerce?.amount)>0?` · PKR ${Number(item.commerce.amount).toLocaleString("en-PK")} per seat`:""}`;meta.append(booking);}
    });
    if(isProduction&&Array.isArray(data.publicationEvents)){
      const liveById=new Map((data.publicationEvents||[]).map(record=>[record.id,record]));
      panel.querySelectorAll(".official-trip-row").forEach((row,index)=>{
        const item=listedItems[index],live=liveById.get(item.id),note=document.createElement("small");
        note.className="official-trip-publication-note";
        note.textContent=live?(live.demo?"Live CMS snapshot is marked demo; public build excludes it":live.status!=="published"?`Live CMS snapshot · legacy ${live.status||"missing"} status · rebuilt as published`:isCurrentOrUpcoming(live)?"Live CMS snapshot · scheduled":"Live CMS snapshot · past schedule"):(item.status==="published"?"Working status says published; no live CMS snapshot":"Not published to the public CMS");
        row.querySelector("div")?.append(note);
      });
    }
    const savedHeading=panel.querySelector(".official-trip-saved-heading");
    savedHeading.querySelector("p").textContent=`${visibleItems.length} ${showPastOfficialTrips?"shown":"current or upcoming"} · ${listedItems.length} total`;
    if(listedItems.some(item=>!isCurrentOrUpcoming(item))){const toggle=document.createElement("button");toggle.type="button";toggle.textContent=showPastOfficialTrips?"Hide past trips":"Show past trips";toggle.addEventListener("click",()=>{showPastOfficialTrips=!showPastOfficialTrips;officialTripsView();});savedHeading.append(toggle);}
    if(isProduction&&Array.isArray(data.publicationEvents)&&items.some(item=>item.status==="archived"&&!liveIds.has(item.id))){const toggle=document.createElement("button");toggle.type="button";toggle.textContent=showRemovedOfficialTrips?"Hide removed trips":"Show removed trips";toggle.addEventListener("click",()=>{showRemovedOfficialTrips=!showRemovedOfficialTrips;officialTripsView();});savedHeading.append(toggle);}
    const visibleIds=new Set(visibleItems.map(item=>item.id));
    for(const edit of panel.querySelectorAll("[data-trip-edit]")){
      const id=edit.dataset.tripEdit,row=edit.closest(".official-trip-row");
      if(!visibleIds.has(id)){row.remove();continue;}
      const actions=document.createElement("div");actions.className="official-trip-row-actions";edit.replaceWith(actions);actions.append(edit);
      if(!isProduction||session?.role==="owner"){const remove=document.createElement("button");remove.type="button";remove.dataset.tripDelete=id;remove.textContent=isProduction&&items.find(item=>item.id===id)?.status==="archived"?"Finish live removal":"Delete trip";actions.append(remove);}
    }
    const list=panel.querySelector("[data-official-trip-list]");
    if(!visibleItems.length&&items.length)list.innerHTML='<p class="empty">No current or upcoming trips. Past trips are hidden.</p>';
    panel.querySelectorAll("[data-trip-delete]").forEach(button=>button.addEventListener("click",async()=>{
      if(!window.VirsapurLocalEditor.canLeave(panel))return;
      const id=button.dataset.tripDelete,trip=items.find(item=>item.id===id);if(!trip)return;
      if(isProduction){
        if(!window.confirm(`Remove “${trip.title||"Untitled trip"}” from Studio and the live site? Trips with booking history cannot be removed. A live trip remains public until you promote its verified removal candidate.`))return;
        button.disabled=true;
        try{
          const result=await request("/api/admin/official-trips-delete",{method:"POST",body:JSON.stringify({id})});
          if(result.liveRemovalRequired){
            const staged=await request("/api/publish",{method:"POST",body:JSON.stringify({collection:"events",id,unpublish:true})});
            activePublishJobId=staged.job.id;
            autoRemovingJobId=staged.job.id;
            tripFeedback="Live removal is building. Keep this page open while Studio verifies and promotes it automatically.";
          }else{selected=null;tripFeedback=`${trip.title||"Trip"} was removed from the schedule.`;}
          await load();
          if(result.liveRemovalRequired)void completeTripRemoval(activePublishJobId);
        }catch(error){tripFeedback=`Removal needs attention: ${error.message}. Retry Delete if the trip still appears.`;officialTripsView();}
        return;
      }
      if(!window.confirm(`Delete “${trip.title||"Untitled trip"}” from the schedule? This cannot be undone. Trips with booking history cannot be deleted.`))return;
      button.disabled=true;const next=items.filter(item=>item.id!==id);
      if(await save("events",next)){
        if(selected===id)selected=next.find(isCurrentOrUpcoming)?.id||null;
        tripFeedback=`${trip.title||"Trip"} was removed from the schedule.`;officialTripsView();
      }
    }));
    const editor=panel.querySelector("[data-trip-editor]");
    if(current){
      const fragment=editorTemplate.content.cloneNode(true),form=fragment.querySelector("form");
      form.classList.add("official-trip-form");addSpecificFields(form,"events",current);fillForm(form,"events",current);
      for(const name of ["slug","category","province","district","districtId","author","publishedAt","imageSrc","imageAlt","focalX","focalY","seoTitle","seoDescription"]){const control=form.elements[name];if(control?.closest("label"))control.closest("label").hidden=true;}
      form.querySelector("[data-generic-category]")?.setAttribute("hidden","");
      form.querySelector("[data-block-editor]").hidden=true;
      form.querySelector("[data-record-history]").hidden=true;
      form.elements.title.closest("label").childNodes[0].textContent="Trip name";
      form.elements.summary.closest("label").childNodes[0].textContent="Short public description";
      form.elements.status.closest("label").childNodes[0].textContent=isProduction?"Working status":"Publication status";
      form.querySelector('[type="submit"]').textContent="Save trip";
      form.querySelector("[data-duplicate]").hidden=true;form.querySelector("[data-record-preview]").hidden=true;
      form.querySelector("[data-archive]").textContent="Archive trip";
      if(creating)form.querySelector("[data-archive]").hidden=true;
      const note=document.createElement("p");note.className="notice official-trip-save-note";note.textContent=isProduction?"Save as Draft or Review first. Publish builds a candidate; when it is verified, choose Promote Live to show the trip to visitors.":"Save keeps the trip in Preview. Publish to Local Production makes it public; open seat reservations are saved in the booking database.";form.querySelector(".form-actions").before(note);
      if(!isProduction){const publishButton=document.createElement("button");publishButton.type="button";publishButton.className="primary";publishButton.textContent="Publish to Local Production";publishButton.addEventListener("click",async()=>{const validation=form.querySelector("[data-validation]");publishButton.disabled=true;try{await uploadTripPhoto(form);const updated={...collectForm(form,"events",current),status:"published"};const next=creating?[updated,...items]:items.map(item=>item.id===current.id?updated:item);if(await save("events",next)){selected=updated.id;if(await publishLocalProduction()){tripFeedback=`Local Production published successfully at ${displayDateTime(localProductionStatus?.publishedAt)}.`;officialTripsView();}}}catch(error){validation.textContent=error.message;}finally{publishButton.disabled=false;}});form.querySelector(".form-actions").append(publishButton);}
      editor.append(fragment);
      form.addEventListener("submit",async event=>{event.preventDefault();const validation=form.querySelector("[data-validation]");const submit=form.querySelector('[type="submit"]');submit.disabled=true;try{await uploadTripPhoto(form);const updated=collectForm(form,"events",current);const next=creating?[updated,...items]:items.map(item=>item.id===current.id?updated:item);if(await save("events",next)){const saved=data.events.find(item=>item.id===updated.id);selected=updated.id;tripFeedback=isProduction?`Trip saved at ${displayDateTime(saved?.updatedAt)}. The public site is unchanged. Use Publish to build a candidate.`:`Trip saved successfully at ${displayDateTime(saved?.updatedAt)}. Preview is rebuilding in the background; Local Production is unchanged.`;officialTripsView();panel.querySelector(`[data-trip-edit="${CSS.escape(updated.id)}"]`)?.focus();}}catch(error){validation.textContent=error.message;}finally{submit.disabled=false;}});
      if(!isProduction){form.querySelector("[data-publish]").hidden=true;form.querySelector("[data-unpublish]").hidden=true;}if(isProduction){form.querySelector("[data-publish]").hidden=session?.role!=="owner"||creating;form.querySelector("[data-publish]").textContent=current.status==="published"?"Publish changes":"Publish trip";form.querySelector("[data-unpublish]").hidden=session?.role!=="owner"||current.status!=="published";form.querySelector("[data-publish]").addEventListener("click",()=>publishRecord("events",current.id,false));form.querySelector("[data-unpublish]").addEventListener("click",()=>publishRecord("events",current.id,true));}
      form.querySelector("[data-archive]").addEventListener("click",async()=>{if(creating)return;if(!window.confirm(`Archive “${current.title||"Untitled trip"}”? It will leave the active schedule and can be restored from its revision history.`))return;const next=items.map(item=>item.id===current.id?{...item,status:"archived",updatedAt:new Date().toISOString()}:item);if(await save("events",next)){selected=current.id;tripFeedback=`${current.title||"Trip"} was archived. The public site is unchanged until you publish the change.`;officialTripsView();}});
      if(isProduction)loadRecordHistory(form.querySelector("[data-record-history]"),"events",current);
    }else editor.innerHTML='<div class="official-trip-empty"><h3>Manage official trips here</h3><p>Create a trip to add its public dates, itinerary and travel details.</p><button class="primary" type="button" data-trip-create-empty>Create official trip</button></div>';
    const create=()=>{if(!window.VirsapurLocalEditor.canLeave(panel))return;selected="new";officialTripsView();panel.querySelector("[data-trip-editor]").scrollIntoView({behavior:"smooth",block:"start"});panel.querySelector('[name="title"]')?.focus({preventScroll:true});};
    panel.querySelector("[data-trip-create]").addEventListener("click",create);
    panel.querySelector("[data-trip-create-empty]")?.addEventListener("click",create);
    panel.querySelectorAll("[data-trip-edit]").forEach(button=>button.addEventListener("click",()=>{if(!window.VirsapurLocalEditor.canLeave(panel))return;selected=button.dataset.tripEdit;officialTripsView();panel.querySelector("[data-trip-editor]")?.scrollIntoView({behavior:"smooth",block:"start"});panel.querySelector("[name=title]")?.focus({preventScroll:true});}));
  }

  function recordsView(type){
    if(type==="events")return officialTripsView();
    const labels={stories:["Stories","Archive records"],projects:["Projects","Project case studies"],programmes:["Programmes","Experiences and programmes"],events:["Official Trip Schedule / What’s On","Official heritage trips and public schedule entries"]};setHeading(...labels[type]);
    if(selected==="new"){const fresh=recordDefaults(type);data[type]=[fresh,...data[type]];selected=fresh.id;unsavedRecordIds.add(fresh.id);}
    const items=data[type]; if(!selected)selected=items[0]?.id; const current=items.find(i=>i.id===selected)||items[0];
    const singular={stories:"story",projects:"project",programmes:"programme",events:"official trip"}[type];
    panel.innerHTML=`<div class="toolbar"><button class="primary" data-new>Create ${singular}</button><span>${items.length} records · ${isProduction?"Working content · saving does not publish":"Local Production includes published records only"}</span></div><div class="record-layout"><aside data-local-list></aside><div data-editor></div></div>`;
    window.VirsapurLocalEditor.collection(panel,{type,items,data,hosted:isProduction,currentId:current?.id,onSelect:id=>{selected=id;recordsView(type);},onBulk:async next=>{const ok=await save(type,next);if(ok)setTimeout(()=>recordsView(type),0);return ok;}});
    panel.querySelector("[data-new]").addEventListener("click",()=>{if(!window.VirsapurLocalEditor.canLeave(panel))return;selected="new";recordsView(type);});
    panel.querySelectorAll("[data-select]").forEach(button=>button.addEventListener("click",()=>{selected=button.dataset.select;recordsView(type);}));
    if(!current){panel.querySelector("[data-editor]").innerHTML='<p class="empty">Create the first record.</p>';return;}
    const fragment=editorTemplate.content.cloneNode(true);const form=fragment.querySelector("form");addSpecificFields(form,type,current);fillForm(form,type,current);panel.querySelector("[data-editor]").append(fragment);
    if(isProduction){const note=document.createElement("p");note.className="notice record-publish-status";note.dataset.recordPublishStatus="";note.setAttribute("role","status");note.setAttribute("aria-live","polite");note.textContent="Save this record first. Publish builds a verified candidate; then use the Promote Live control above.";form.querySelector(".form-actions")?.before(note);}
    let autosaveTimer,autosaveInFlight=Promise.resolve();
    form.addEventListener("submit",async event=>{event.preventDefault();clearTimeout(autosaveTimer);const validation=form.querySelector("[data-validation]");const submit=form.querySelector('[type="submit"]');submit.disabled=true;try{await autosaveInFlight;if(form.elements.directImageFile?.files?.[0]){const media=await uploadOwnedImage(form,type);drawDirectImagePreview(form,media);clearTimeout(autosaveTimer);}const updated=collectForm(form,type,current);const index=items.findIndex(i=>i.id===current.id);const next=[...items];next[index]=updated;if(await save(type,next)){unsavedRecordIds.delete(current.id);selected=updated.id;recordsView(type);}else if(form.dataset.uploadedMediaId)form.querySelector('[data-direct-image-status]').textContent='Photo uploaded, but its link was not saved. Retry Save draft.';}catch(error){validation.textContent=error.message;form.querySelector('[data-direct-image-status]').textContent=error.message;}finally{submit.disabled=false;}});
    if(isProduction&&type!=="projects"){form.addEventListener("input",()=>{clearTimeout(autosaveTimer);saveState.textContent="Unsaved draft changes";if(form.elements.directImageFile?.files?.length){saveState.textContent="Photo selected ? save to upload and link it";return;}autosaveTimer=setTimeout(()=>{if(!form.isConnected)return;autosaveInFlight=(async()=>{try{const updated=collectForm(form,type,current);if(current.status!=="published"&&updated.status==="published"){saveState.textContent="Use Publish to move a draft live";return;}const index=items.findIndex(item=>item.id===current.id);const next=[...items];next[index]=updated;await request("/api/content",{method:"PUT",body:JSON.stringify({name:type,value:next})});if(!form.isConnected)return;data[type]=next;saveState.textContent="Draft autosaved · public site unchanged";}catch(error){if(form.isConnected)saveState.textContent=`Autosave blocked: ${error.message}`;}})();},2500);});}
    if(isProduction&&type==="projects")form.addEventListener("input",()=>{saveState.textContent="Unsaved project changes - click Save draft";});
    form.querySelector("[data-duplicate]").addEventListener("click",async()=>{if(!window.VirsapurLocalEditor.canLeave(panel))return;const copy=structuredClone(current);copy.id=`${copy.type}-${Date.now()}`;copy.title=`${copy.title} — copy`;copy.slug=isProduction?`${copy.slug}-copy`:`${copy.slug}-copy-${Date.now()}`;copy.status="draft";if(!isProduction)copy.previousSlugs=[];if(await save(type,[copy,...items])){selected=copy.id;recordsView(type);}});
    form.querySelector("[data-archive]").addEventListener("click",async()=>{const next=items.map(i=>i.id===current.id?{...i,status:"archived"}:i);if(await save(type,next))recordsView(type);});
    form.querySelector("[data-publish]").hidden=!isProduction||session?.role!=="owner"||unsavedRecordIds.has(current.id);form.querySelector("[data-publish]").textContent=current.status==="published"?"Publish changes":"Publish";form.querySelector("[data-publish]").addEventListener("click",()=>publishRecord(type,current.id,false));
    form.querySelector("[data-unpublish]").hidden=!isProduction||session?.role!=="owner"||current.status!=="published";form.querySelector("[data-unpublish]").addEventListener("click",()=>publishRecord(type,current.id,true));
    if(isProduction)loadRecordHistory(form.querySelector("[data-record-history]"),type,current);
  }

  function archiveCategoriesView(){
    setHeading("Archive Categories","Collection taxonomy");
    let items=[...data.archiveCategories].sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999));
    if(selected==="new"){
      const id=`archive-category-${Date.now()}`;
      const fresh={id,slug:"new-archive-category",status:"draft",title:"New Archive Category",shortTitle:"New Category",summary:"",description:"",featuredImage:null,sortOrder:items.length+1,homepageOrder:items.length+1,featured:false,showOnHomepage:false,seo:{title:"",description:""}};
      items.push(fresh);data.archiveCategories=items;selected=id;unsavedRecordIds.add(id);
    }
    if(!selected)selected=items[0]?.id;const current=items.find(item=>item.id===selected)||items[0];
    panel.innerHTML=`<div class="toolbar"><button class="primary" data-new-category>Create category</button><span>${items.length} categories · routes are generated from published records</span></div><div class="record-layout"><ul class="record-list">${items.map((item,index)=>`<li><button data-select-category="${esc(item.id)}" aria-current="${item.id===current?.id}"><strong>${esc(item.title)}</strong><small>${esc(item.status)} · /archives/category/${esc(item.slug)}/</small></button><span class="record-order"><button type="button" data-category-up="${index}" ${index===0?"disabled":""}>↑</button><button type="button" data-category-down="${index}" ${index===items.length-1?"disabled":""}>↓</button></span></li>`).join("")}</ul><div data-category-editor></div></div>`;
    panel.querySelector("[data-new-category]").addEventListener("click",()=>{selected="new";archiveCategoriesView();});
    panel.querySelectorAll("[data-select-category]").forEach(button=>button.addEventListener("click",()=>{selected=button.dataset.selectCategory;archiveCategoriesView();}));
    const reorder=async(from,to)=>{[items[from],items[to]]=[items[to],items[from]];items=items.map((item,index)=>({...item,sortOrder:index+1}));data.archiveCategories=items;if(await save("archiveCategories",items)){selected=items[to].id;archiveCategoriesView();}};
    panel.querySelectorAll("[data-category-up]").forEach(button=>button.addEventListener("click",()=>reorder(Number(button.dataset.categoryUp),Number(button.dataset.categoryUp)-1)));
    panel.querySelectorAll("[data-category-down]").forEach(button=>button.addEventListener("click",()=>reorder(Number(button.dataset.categoryDown),Number(button.dataset.categoryDown)+1)));
    if(!current){panel.querySelector("[data-category-editor]").innerHTML='<p class="empty">Create the first Archive Category.</p>';return;}
    const image=current.featuredImage||{};
    panel.querySelector("[data-category-editor]").innerHTML=`<form class="editor-form" data-category-form><div class="field-grid"><label class="wide">Title<input name="title" value="${esc(current.title)}" required></label><label>Short title<input name="shortTitle" value="${esc(current.shortTitle||"")}"></label><label>Slug<input name="slug" value="${esc(current.slug)}" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required></label><label>Status<select name="status"><option>draft</option><option>review</option><option>published</option><option>archived</option></select></label><label>Homepage order<input name="homepageOrder" type="number" min="1" value="${current.homepageOrder??current.sortOrder??1}"></label><label class="wide">Short summary<textarea name="summary" rows="3">${esc(current.summary)}</textarea></label><label class="wide">Full description<textarea name="description" rows="6">${esc(current.description)}</textarea></label><div class="category-visibility-options"><label><input name="featured" type="checkbox" ${current.featured?"checked":""}> Featured collection</label><label><input name="showOnHomepage" type="checkbox" ${current.showOnHomepage?"checked":""}> Show on homepage</label></div><label class="wide">SEO title<input name="seoTitle" value="${esc(current.seo?.title||"")}"></label><label class="wide">SEO description<textarea name="seoDescription" rows="3">${esc(current.seo?.description||"")}</textarea></label></div><div class="form-actions"><button class="primary" type="submit">Save category</button><button type="button" data-archive-category>Archive</button><a class="button-link" href="/preview/archives/category/${esc(current.slug)}/" target="_blank">Preview category ↗</a>${!isProduction?'<button type="button" data-publish-category>Publish to Local Production</button>':""}</div></form>`;
    const form=panel.querySelector("[data-category-form]");attachDirectImageUpload(form,"archiveCategories",current);form.elements.status.value=current.status||"draft";restrictDirectPublishing(form.elements.status,current.status);form.addEventListener('input',()=>form.dataset.localDirty='true');form.addEventListener('change',()=>form.dataset.localDirty='true');
    if(isProduction&&session?.role==="owner"){
      const actions=form.querySelector(".form-actions");
      const publish=document.createElement("button");publish.type="button";publish.className="primary";publish.textContent=current.status==="published"?"Publish changes":"Publish";publish.hidden=unsavedRecordIds.has(current.id);publish.addEventListener("click",()=>publishRecord("archiveCategories",current.id,false));actions.append(publish);
      if(current.status==="published"){const unpublish=document.createElement("button");unpublish.type="button";unpublish.textContent="Unpublish";unpublish.addEventListener("click",()=>publishRecord("archiveCategories",current.id,true));actions.append(unpublish);}
    }
    form.addEventListener("submit",async event=>{
      event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
      try{
      if(form.elements.directImageFile?.files?.[0]){const media=await uploadOwnedImage(form,"archiveCategories");drawDirectImagePreview(form,media);}
      const fd=new FormData(form);const oldSlug=current.slug;
      const featuredImage=coverImageFromFields(form,image),title=String(fd.get("title")||"").trim(),summary=String(fd.get("summary")||"").trim();
      const enteredSlug=String(fd.get("slug")||"").trim(),slug=enteredSlug&&enteredSlug!=="new-archive-category"?enteredSlug:slugify(title);
      const updated={...current,title,shortTitle:fd.get("shortTitle")||title,slug,status:fd.get("status"),summary,description:String(fd.get("description")||"").trim()||summary,featured:fd.get("featured")==="on",showOnHomepage:fd.get("showOnHomepage")==="on",homepageOrder:Number(fd.get("homepageOrder")||current.sortOrder||1),featuredImage,seo:{...(current.seo||{}),title:String(fd.get("seoTitle")||"").trim()||`${title} | Virsapur`,description:String(fd.get("seoDescription")||"").trim()||summary}};
      if(current.status==="published"&&oldSlug!==updated.slug)updated.previousSlugs=[...new Set([...(current.previousSlugs||[]),oldSlug])];
      const next=items.map(item=>item.id===current.id?updated:item);if(await save("archiveCategories",next)){unsavedRecordIds.delete(current.id);selected=updated.id;archiveCategoriesView();}else if(form.dataset.uploadedMediaId)form.querySelector('[data-direct-image-status]').textContent='Photo uploaded, but its category link was not saved. Retry Save category.';
      }catch(error){form.querySelector('[data-direct-image-status]').textContent=error.message;}finally{submit.disabled=false;}
    });
    form.querySelector("[data-archive-category]").addEventListener("click",async()=>{const next=items.map(item=>item.id===current.id?{...item,status:"archived"}:item);if(await save("archiveCategories",next))archiveCategoriesView();});

    form.querySelector("[data-publish-category]")?.addEventListener("click",publishLocalProduction);
  }

  function collaboratorsView(){
    setHeading("Collaborators","Institutional collaborators");
    let items=[...data.collaborators].sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999));
    if(selected==="new"){
      const fresh={id:`collaborator-${Date.now()}`,name:"New collaborator",logo:"",logoMediaId:null,url:"",width:320,height:240,sortOrder:items.length+1,status:"draft",featured:false,showOnHomepage:false};
      items.push(fresh);data.collaborators=items;selected=fresh.id;unsavedRecordIds.add(fresh.id);
    }
    if(!selected)selected=items[0]?.id;
    const current=items.find(item=>item.id===selected)||items[0];
    panel.innerHTML=`<div class="toolbar"><button class="primary" data-new-collaborator>Add collaborator</button><span>${items.length} collaborator records</span></div><div class="record-layout"><ul class="record-list">${items.map((item,index)=>`<li><button data-select-collaborator="${esc(item.id)}" aria-current="${item.id===current?.id}"><strong>${esc(item.name)}</strong><small>${esc(item.status)} · ${item.showOnHomepage?"homepage":"not on homepage"}</small></button><span class="record-order"><button type="button" data-collaborator-up="${index}" ${index===0?"disabled":""} aria-label="Move ${esc(item.name)} up">↑</button><button type="button" data-collaborator-down="${index}" ${index===items.length-1?"disabled":""} aria-label="Move ${esc(item.name)} down">↓</button></span></li>`).join("")}</ul><div data-collaborator-editor></div></div>`;
    panel.querySelector("[data-new-collaborator]").addEventListener("click",()=>{selected="new";collaboratorsView();});
    panel.querySelectorAll("[data-select-collaborator]").forEach(button=>button.addEventListener("click",()=>{selected=button.dataset.selectCollaborator;collaboratorsView();}));
    const reorder=async(from,to)=>{[items[from],items[to]]=[items[to],items[from]];items=items.map((item,index)=>({...item,sortOrder:index+1}));data.collaborators=items;if(await save("collaborators",items)){selected=items[to].id;collaboratorsView();}};
    panel.querySelectorAll("[data-collaborator-up]").forEach(button=>button.addEventListener("click",()=>reorder(Number(button.dataset.collaboratorUp),Number(button.dataset.collaboratorUp)-1)));
    panel.querySelectorAll("[data-collaborator-down]").forEach(button=>button.addEventListener("click",()=>reorder(Number(button.dataset.collaboratorDown),Number(button.dataset.collaboratorDown)+1)));
    if(!current){panel.querySelector("[data-collaborator-editor]").innerHTML='<p class="empty">Add the first collaborator.</p>';return;}
    panel.querySelector("[data-collaborator-editor]").innerHTML=`<form class="editor-form" data-collaborator-form><div class="field-grid"><label class="wide">Name<input name="name" value="${esc(current.name)}" required></label><label class="wide">Website URL (optional)<input name="url" type="url" value="${esc(current.url||"")}"></label><label>Status<select name="status"><option>draft</option><option>review</option><option>published</option><option>archived</option></select></label><label><input name="featured" type="checkbox" ${current.featured?"checked":""}> Featured</label><label><input name="showOnHomepage" type="checkbox" ${current.showOnHomepage?"checked":""}> Show on homepage</label><fieldset class="wide local-metadata direct-image-upload"><legend>Collaborator logo</legend><p>Choose a JPG, PNG or WebP logo from your computer. Save to upload and link it to this collaborator.</p><div class="cover-image-preview" data-direct-image-preview></div><input type="hidden" name="directImageAlt"><label>Logo file<input type="file" name="directImageFile" accept="image/jpeg,image/png,image/webp"></label><label class="local-check"><input type="checkbox" name="directImageRights"> I have permission to display this collaborator logo.</label><p data-direct-image-status role="status" aria-live="polite"></p></fieldset></div><div class="form-actions"><button class="primary" type="submit">Save collaborator</button><button type="button" data-archive-collaborator>Archive</button>${!isProduction?'<button type="button" data-publish-collaborators>Publish to Local Production</button>':""}</div></form>`;
    const form=panel.querySelector("[data-collaborator-form]");
    form.elements.status.value=current.status||"draft";
    restrictDirectPublishing(form.elements.status,current.status);
    drawDirectImagePreview(form,{src:current.logo,alt:current.name});
    form.addEventListener("input",()=>form.dataset.localDirty="true");
    form.addEventListener("change",()=>form.dataset.localDirty="true");
    if(isProduction&&session?.role==="owner"){
      const actions=form.querySelector(".form-actions");
      const publish=document.createElement("button");publish.type="button";publish.className="primary";publish.textContent=current.status==="published"?"Publish changes":"Publish";publish.hidden=unsavedRecordIds.has(current.id);publish.addEventListener("click",()=>publishRecord("collaborators",current.id,false));actions.append(publish);
      if(current.status==="published"){const unpublish=document.createElement("button");unpublish.type="button";unpublish.textContent="Unpublish";unpublish.addEventListener("click",()=>publishRecord("collaborators",current.id,true));actions.append(unpublish);}
    }
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      const submit=form.querySelector('[type="submit"]'),status=form.querySelector('[data-direct-image-status]');
      submit.disabled=true;
      try{
        if(form.elements.directImageFile?.files?.[0]){
          form.elements.directImageAlt.value=String(form.elements.name.value||"").trim();
          const media=await uploadOwnedImage(form,"collaborators");
          drawDirectImagePreview(form,{src:media.src,alt:form.elements.name.value});
        }
        const fd=new FormData(form),mediaId=form.dataset.uploadedMediaId;
        const media=mediaId?(data.media||[]).find(item=>item.id===mediaId):null;
        if(mediaId&&!media)throw Error("The uploaded logo is missing from the Media Library. Upload it again.");
        const updated={...current,name:String(fd.get("name")||"").trim(),logo:media?.src||current.logo||"",logoMediaId:media?.id||current.logoMediaId||null,url:String(fd.get("url")||"").trim(),status:fd.get("status"),width:media?.width||current.width||320,height:media?.height||current.height||240,featured:fd.get("featured")==="on",showOnHomepage:fd.get("showOnHomepage")==="on"};
        const next=items.map(item=>item.id===current.id?updated:item);
        if(await save("collaborators",next)){unsavedRecordIds.delete(current.id);selected=updated.id;collaboratorsView();}
        else if(mediaId)status.textContent="Logo uploaded, but its collaborator link was not saved. Retry Save collaborator.";
      }catch(error){status.textContent=error.message;}finally{submit.disabled=false;}
    });
    form.querySelector("[data-archive-collaborator]").addEventListener("click",async()=>{const next=items.map(item=>item.id===current.id?{...item,status:"archived"}:item);if(await save("collaborators",next))collaboratorsView();});
    form.querySelector("[data-publish-collaborators]")?.addEventListener("click",publishLocalProduction);
  }

  function homepageView(){
    setHeading("Homepage","Modules and curation");const page=structuredClone(data.homepage);
    const orderRecords=(records,ids=[])=>{const byId=new Map(records.map(item=>[item.id,item]));const selectedIds=[...new Set(ids)].filter(id=>byId.has(id));return [...selectedIds.map(id=>byId.get(id)),...records.filter(item=>!selectedIds.includes(item.id))];};
    const picker=(key,title,records,ids,featuredId,labelMap={})=>{const ordered=orderRecords(records,ids);return `<section class="homepage-curation"><h2>${esc(title)}</h2><p>Check records to show them. Their row order becomes their homepage order. If none are selected, the public page falls back to published content order.</p><label>Featured record<select data-featured-for="${key}"><option value="">Automatic / none</option>${records.map(item=>`<option value="${esc(item.id)}"${item.id===featuredId?" selected":""}>${esc(item.title)}</option>`).join("")}</select></label><div class="module-list" data-picker="${key}">${ordered.map((item,index)=>`<div class="module-row curation-row" data-pick-row="${esc(item.id)}"><input type="checkbox" ${(ids||[]).includes(item.id)?"checked":""} aria-label="Show ${esc(item.title)}"><strong>${esc(item.title)}<small>${esc(item.status||"")}</small></strong>${key==="programmes"?`<input data-programme-label="${esc(item.id)}" aria-label="Homepage label for ${esc(item.title)}" value="${esc(labelMap[item.id]||item.kind||"")}">`:""}<button type="button" data-pick-up ${index===0?"disabled":""}>Move up</button><button type="button" data-pick-down ${index===ordered.length-1?"disabled":""}>Move down</button></div>`).join("")||'<p class="empty">No records in this collection yet.</p>'}</div></section>`;};
    const quickRows=()=>page.quickDiscovery.map((item,index)=>`<div class="quick-edit-row" data-quick-row="${esc(item.id)}"><label>Eyebrow<input data-quick="eyebrow" value="${esc(item.eyebrow)}"></label><label>Title<input data-quick="title" value="${esc(item.title)}"></label><label>Destination<input data-quick="route" value="${esc(item.route)}"></label><span><button type="button" data-quick-up="${index}" ${index===0?"disabled":""}>↑</button><button type="button" data-quick-down="${index}" ${index===page.quickDiscovery.length-1?"disabled":""}>↓</button><button type="button" data-quick-remove="${index}">Remove</button></span></div>`).join("");
    panel.innerHTML=`<form class="editor-form plain-form" data-homepage-form><div class="field-grid"><label class="wide">SEO title<input name="seoTitle" value="${esc(page.seo.title)}"></label><label class="wide">SEO description<textarea name="seoDescription">${esc(page.seo.description)}</textarea></label><label class="wide">Hero eyebrow<input name="heroEyebrow" value="${esc(page.hero.eyebrow)}"></label><label class="wide">Hero title<input name="heroTitle" value="${esc(page.hero.title)}"></label><label class="wide">Hero summary<textarea name="heroSummary">${esc(page.hero.summary)}</textarea></label></div><section class="homepage-curation"><h2>Quick Discovery</h2><p>Add, remove, edit and reorder the visitor pathways beneath the hero.</p><div class="quick-edit-list">${quickRows()}</div><button type="button" data-add-quick>Add Quick Discovery item</button></section>${picker("programmes","Homepage Programmes",data.programmes,page.experiences?.programmeIds,page.experiences?.featuredProgrammeId,page.experiences?.categoryLabels)}${picker("stories","Homepage Stories",data.stories,page.stories?.storyIds,page.stories?.featuredStoryId)}${picker("projects","Homepage Projects",data.projects,page.projects?.projectIds,page.projects?.featuredProjectId)}${picker("events","Homepage What’s On",data.events,page.current?.eventIds,page.current?.featuredEventId)}<section class="homepage-curation homepage-testimonial-setting"><h2>Homepage testimonial</h2><p>Displayed in the About section, beside the “Why Virsapur” link. Only published testimonials can appear.</p><label>Choose testimonial<select name="testimonialId"><option value="">No testimonial</option>${(data.testimonials||[]).map(item=>`<option value="${esc(item.id)}" ${page.about?.testimonialId===item.id?"selected":""}>${esc(item.attribution||"Untitled quote")} · ${esc(item.status||"draft")}</option>`).join("")}</select></label><a class="button-link" href="#" data-manage-testimonials>Manage testimonials</a></section><section class="homepage-curation"><h2>Explore by Theme</h2><p>Theme links now come directly from Archive Categories. Choose visibility and order in Archive Categories; no duplicate theme list is stored here.</p><a class="button-link" href="#" data-open-categories>Manage Archive Categories</a></section><section class="homepage-curation"><h2>Homepage module order</h2><p>Move modules into the exact public-page order. Disabled modules are omitted.</p><div class="module-list" data-home-modules>${page.modules.map((module,index)=>`<div class="module-row" data-module="${module.id}"><input type="checkbox" ${module.enabled?"checked":""} aria-label="Show ${module.type}"><strong>${esc(module.type)}</strong><button type="button" data-up="${index}" ${index===0?"disabled":""}>Move up</button><button type="button" data-down="${index}" ${index===page.modules.length-1?"disabled":""}>Move down</button></div>`).join("")}</div></section><div class="form-actions"><button class="primary">Save homepage</button>${isProduction&&session?.role==="owner"?'<button type="button" data-publish-singleton="homepage">Build candidate</button>':""}<a class="button-link" href="/preview/" target="_blank">Preview homepage ↗</a>${!isProduction?'<button type="button" data-publish-homepage>Publish to Local Production</button>':""}</div></form>`;
    const form=panel.querySelector("form");
    const capture=()=>{page.seo.title=form.elements.seoTitle.value;page.seo.description=form.elements.seoDescription.value;page.hero.eyebrow=form.elements.heroEyebrow.value;page.hero.title=form.elements.heroTitle.value;page.hero.summary=form.elements.heroSummary.value;page.quickDiscovery=[...form.querySelectorAll("[data-quick-row]")].map((row,index)=>({id:row.dataset.quickRow||`quick-${Date.now()}-${index}`,eyebrow:row.querySelector('[data-quick="eyebrow"]').value,title:row.querySelector('[data-quick="title"]').value,route:row.querySelector('[data-quick="route"]').value}));const collectIds=key=>[...form.querySelectorAll(`[data-picker="${key}"] [data-pick-row]`)].filter(row=>row.querySelector('input[type="checkbox"]').checked).map(row=>row.dataset.pickRow);page.experiences.programmeIds=collectIds("programmes");page.experiences.featuredProgrammeId=form.querySelector('[data-featured-for="programmes"]').value;page.experiences.categoryLabels=Object.fromEntries([...form.querySelectorAll("[data-programme-label]")].map(input=>[input.dataset.programmeLabel,input.value]).filter(([,value])=>value));page.stories.storyIds=collectIds("stories");page.stories.featuredStoryId=form.querySelector('[data-featured-for="stories"]').value;page.projects.projectIds=collectIds("projects");page.projects.featuredProjectId=form.querySelector('[data-featured-for="projects"]').value;page.current ||= {};page.current.eventIds=collectIds("events");page.current.featuredEventId=form.querySelector('[data-featured-for="events"]').value;page.about ||= {};page.about.testimonialId=form.elements.testimonialId.value;const moduleById=new Map(page.modules.map(module=>[module.id,module]));page.modules=[...form.querySelectorAll("[data-home-modules] [data-module]")].map(row=>({...moduleById.get(row.dataset.module),enabled:row.querySelector('input[type="checkbox"]').checked}));};
    const moveRow=(button,direction)=>{const row=button.closest(".module-row");const sibling=direction<0?row.previousElementSibling:row.nextElementSibling;if(!sibling)return;const container=row.parentElement;if(direction<0)container.insertBefore(row,sibling);else container.insertBefore(sibling,row);const rows=[...container.querySelectorAll(":scope > .module-row")];rows.forEach((item,index)=>{const up=item.querySelector("[data-pick-up], [data-up]");const down=item.querySelector("[data-pick-down], [data-down]");if(up)up.disabled=index===0;if(down)down.disabled=index===rows.length-1;});};
    form.querySelectorAll("[data-pick-up]").forEach(button=>button.addEventListener("click",()=>moveRow(button,-1)));form.querySelectorAll("[data-pick-down]").forEach(button=>button.addEventListener("click",()=>moveRow(button,1)));
    form.querySelectorAll("[data-up]").forEach(button=>button.addEventListener("click",()=>moveRow(button,-1)));form.querySelectorAll("[data-down]").forEach(button=>button.addEventListener("click",()=>moveRow(button,1)));
    form.querySelectorAll("[data-quick-up]").forEach(button=>button.addEventListener("click",()=>{capture();const i=Number(button.dataset.quickUp);[page.quickDiscovery[i-1],page.quickDiscovery[i]]=[page.quickDiscovery[i],page.quickDiscovery[i-1]];data.homepage=page;homepageView();}));form.querySelectorAll("[data-quick-down]").forEach(button=>button.addEventListener("click",()=>{capture();const i=Number(button.dataset.quickDown);[page.quickDiscovery[i+1],page.quickDiscovery[i]]=[page.quickDiscovery[i],page.quickDiscovery[i+1]];data.homepage=page;homepageView();}));form.querySelectorAll("[data-quick-remove]").forEach(button=>button.addEventListener("click",()=>{capture();page.quickDiscovery.splice(Number(button.dataset.quickRemove),1);data.homepage=page;homepageView();}));form.querySelector("[data-add-quick]").addEventListener("click",()=>{capture();page.quickDiscovery.push({id:`quick-${Date.now()}`,eyebrow:"Explore",title:"New pathway",route:"/archives"});data.homepage=page;homepageView();});
    form.querySelector("[data-open-categories]").addEventListener("click",event=>{event.preventDefault();capture();data.homepage=page;view="archiveCategories";selected=null;render();});
    form.querySelector("[data-manage-testimonials]").addEventListener("click",event=>{event.preventDefault();capture();data.homepage=page;view="testimonials";selected=null;render();});
    form.addEventListener("submit",async event=>{event.preventDefault();capture();if(await save("homepage",page))homepageView();});
    form.querySelector("[data-publish-singleton]")?.addEventListener("click",()=>publishSingleton("homepage"));form.querySelector("[data-publish-homepage]")?.addEventListener("click",publishLocalProduction);
  }

  function heritagePlacesView(){
    setHeading("Map Heritage","Heritage Places and spatial assignments");
    if(window.VirsapurLocalEditor){window.VirsapurLocalEditor.heritage(panel,{data,selected,save,hosted:isProduction,onSelected:id=>{selected=id;heritagePlacesView();},rerender:heritagePlacesView,publish:isProduction&&session?.role==="owner"?(id,unpublish=false)=>publishRecord("heritagePlaces",id,unpublish):null});const form=panel.querySelector('[data-heritage-editor] form');if(form)attachDirectImageUpload(form,"heritagePlaces",data.heritagePlaces.find(item=>item.id===selected)||{});return;}
    let items=[...(data.heritagePlaces||[])].sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999));
    if(selected==="new"){
      const id=`heritage-${Date.now()}`;
      const fresh={id,slug:"new-heritage-place",status:"draft",title:"New heritage place",shortTitle:"",summary:"",recordType:"place",heritageDomain:"cultural-tangible",designationType:"none",designationName:"",provinceRegionIds:[],districtIds:[],components:[{id:`${id}-001`,name:"Primary location",latitude:null,longitude:null,coordinateStatus:"missing-at-source",coordinateNote:"Coordinate not yet supplied."}],image:null,imageAlt:"",placeholderImage:true,sourceAuthority:"",sourceUrl:"",externalReference:"",inscriptionYear:null,criteria:[],featured:false,sortOrder:items.length+1,detailsPageStatus:"future"};
      items.push(fresh);data.heritagePlaces=items;selected=id;
    }
    if(!selected)selected=items[0]?.id;const current=items.find(item=>item.id===selected)||items[0];
    panel.innerHTML=`<div class="toolbar"><button class="primary" data-new-heritage>Add heritage record</button><span>${items.length} records · location assignments are derived from coordinates</span></div><div class="record-layout"><ul class="record-list">${items.map(item=>`<li><button data-select-heritage="${esc(item.id)}" aria-current="${item.id===current?.id}"><strong>${esc(item.shortTitle||item.title)}</strong><small>${esc(item.status)} · ${esc(item.designationName||item.designationType)}</small></button></li>`).join("")}</ul><div data-heritage-editor></div></div>`;
    panel.querySelector("[data-new-heritage]").addEventListener("click",()=>{selected="new";heritagePlacesView();});
    panel.querySelectorAll("[data-select-heritage]").forEach(button=>button.addEventListener("click",()=>{selected=button.dataset.selectHeritage;heritagePlacesView();}));
    if(!current){panel.querySelector("[data-heritage-editor]").innerHTML='<p class="empty">Create the first heritage record.</p>';return;}
    const assignments=(current.components||[]).map(component=>`<tr><td>${esc(component.name)}</td><td>${esc(component.regionId||"Not assigned")}</td><td>${esc(component.districtId||"Not assigned")}</td><td>${esc(component.assignmentStatus||"Pending save")}</td></tr>`).join("");
    const componentRows=(current.components||[]).map((component,index)=>`<fieldset class="wide content-block" data-heritage-component="${index}"><legend>Component ${index+1}</legend><div class="field-grid"><label>Stable component ID<input data-component-field="id" value="${esc(component.id)}" required></label><label>Name<input data-component-field="name" value="${esc(component.name)}" required></label><label>Latitude<input data-component-field="latitude" type="number" step="any" value="${component.latitude??""}"></label><label>Longitude<input data-component-field="longitude" type="number" step="any" value="${component.longitude??""}"></label><label>Coordinate status<select data-component-field="coordinateStatus"><option value="verified-source">Verified source</option><option value="verified-unesco">Verified UNESCO</option><option value="missing-at-source">Missing at source</option></select></label><label class="wide">Coordinate note<input data-component-field="coordinateNote" value="${esc(component.coordinateNote||"")}"></label></div><button type="button" data-remove-component>Remove component</button></fieldset>`).join("");
    panel.querySelector("[data-heritage-editor]").innerHTML=`<form class="editor-form" data-heritage-form><div class="field-grid"><label class="wide">Official title<input name="title" value="${esc(current.title)}" required></label><label>Short title<input name="shortTitle" value="${esc(current.shortTitle||"")}"></label><label>Slug<input name="slug" value="${esc(current.slug)}" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required></label><label>Status<select name="status"><option>draft</option><option>review</option><option>published</option><option>archived</option></select></label><label>Record type<select name="recordType"><option>place</option><option>practice</option><option>landscape</option><option>collection</option></select></label><label>Heritage domain<select name="heritageDomain"><option>cultural-tangible</option><option>natural</option><option>intangible</option></select></label><label>Designation type<select name="designationType"><option>unesco-world-heritage</option><option>national</option><option>provincial</option><option>none</option></select></label><label>Designation name<input name="designationName" value="${esc(current.designationName||"")}"></label><label>Inscription year<input name="inscriptionYear" type="number" value="${current.inscriptionYear??""}"></label><label>Dossier / reference<input name="externalReference" value="${esc(current.externalReference||"")}"></label><label class="wide">Summary<textarea name="summary" rows="4">${esc(current.summary||"")}</textarea></label><label class="wide">Source authority<input name="sourceAuthority" value="${esc(current.sourceAuthority||"")}" required></label><label class="wide">Source URL<input name="sourceUrl" type="url" value="${esc(current.sourceUrl||"")}" required></label><label class="wide">Image or Media asset path<input name="image" value="${esc(current.image||"")}"></label><label class="wide">Image alt text<input name="imageAlt" value="${esc(current.imageAlt||"")}"></label><label>Criteria (comma-separated)<input name="criteria" value="${esc((current.criteria||[]).join(", "))}"></label><label>Sort order<input name="sortOrder" type="number" value="${current.sortOrder??1}"></label><label><input name="featured" type="checkbox" ${current.featured?"checked":""}> Featured in map index</label><div class="wide" data-component-list>${componentRows}</div><button type="button" data-add-component>Add component</button><section class="wide surface"><h3>Derived spatial review</h3><p>Province and district values below are read-only results from the verified component coordinates and the current authoritative district polygons.</p><table><thead><tr><th>Component</th><th>Region</th><th>District</th><th>Method</th></tr></thead><tbody>${assignments||'<tr><td colspan="4">Save valid coordinates to derive assignments.</td></tr>'}</tbody></table></section></div><div class="form-actions"><button class="primary">Validate and save</button><a class="button-link" href="/preview/heritage-map/" target="_blank">Preview map ↗</a></div></form>`;
    const form=panel.querySelector("[data-heritage-form]");
    for(const name of ["status","recordType","heritageDomain","designationType"])form.elements[name].value=current[name]||form.elements[name].value;
    form.querySelectorAll("[data-heritage-component]").forEach((row,index)=>row.querySelector('[data-component-field="coordinateStatus"]').value=current.components[index]?.coordinateStatus||"verified-source");
    const collectComponents=()=>[...form.querySelectorAll("[data-heritage-component]")].map(row=>{const get=name=>row.querySelector(`[data-component-field="${name}"]`).value;const latitude=get("latitude");const longitude=get("longitude");return {id:get("id"),name:get("name"),latitude:latitude===""?null:Number(latitude),longitude:longitude===""?null:Number(longitude),coordinateStatus:get("coordinateStatus"),coordinateNote:get("coordinateNote")};});
    form.querySelectorAll("[data-remove-component]").forEach(button=>button.addEventListener("click",()=>{button.closest("[data-heritage-component]").remove();}));
    form.querySelector("[data-add-component]").addEventListener("click",()=>{const components=collectComponents();components.push({id:`${current.id}-${String(components.length+1).padStart(3,"0")}`,name:"New component",latitude:null,longitude:null,coordinateStatus:"missing-at-source",coordinateNote:""});current.components=components;data.heritagePlaces=items.map(item=>item.id===current.id?current:item);heritagePlacesView();});
    form.addEventListener("submit",async event=>{event.preventDefault();const fd=new FormData(form);const updated={...current,title:fd.get("title"),shortTitle:fd.get("shortTitle"),slug:fd.get("slug")||slugify(fd.get("title")),status:fd.get("status"),recordType:fd.get("recordType"),heritageDomain:fd.get("heritageDomain"),designationType:fd.get("designationType"),designationName:fd.get("designationName"),inscriptionYear:fd.get("inscriptionYear")?Number(fd.get("inscriptionYear")):null,externalReference:fd.get("externalReference"),summary:fd.get("summary"),sourceAuthority:fd.get("sourceAuthority"),sourceUrl:fd.get("sourceUrl"),image:fd.get("image")||null,imageAlt:fd.get("imageAlt"),criteria:String(fd.get("criteria")||"").split(",").map(value=>value.trim()).filter(Boolean),sortOrder:Number(fd.get("sortOrder")||1),featured:fd.get("featured")==="on",components:collectComponents()};const next=items.map(item=>item.id===current.id?updated:item);if(await save("heritagePlaces",next)){selected=updated.id;heritagePlacesView();}});
  }

  function simpleCollection(name,label){setHeading(label,"Local content records");panel.innerHTML=`<form class="editor-form"><p>Edit this small collection as structured JSON. This preserves every field while the dedicated visual editor remains focused on core content types.</p><textarea name="json" rows="28" spellcheck="false">${esc(JSON.stringify(data[name],null,2))}</textarea><div class="form-actions"><button class="primary">Validate and save</button></div></form>`;panel.querySelector("form").addEventListener("submit",async event=>{event.preventDefault();try{const value=JSON.parse(event.currentTarget.elements.json.value);if(await save(name,value))simpleCollection(name,label);}catch(error){alert(`Invalid JSON: ${error.message}`);}});}
  function testimonialsView(){
    setHeading("Testimonials","Manage quotes shown on the homepage");
    const items=[...(data.testimonials||[])].sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999));
    if(selected==="new"){const id=`testimonial-${Date.now()}`;items.push({id,status:"draft",quote:"",attribution:"",role:"",sortOrder:items.length+1});data.testimonials=items;selected=id;unsavedRecordIds.add(id);}
    const current=items.find(item=>item.id===selected)||items[0];
    panel.innerHTML=`<section class="testimonial-guidance"><div><p class="dashboard-kicker">Public placement</p><h2>Homepage · About section</h2><p>Published testimonials appear in the quote block beside the “Why Virsapur” link. Choose which one is displayed in <a href="#" data-testimonial-homepage>Homepage settings</a>. Only one quote is shown at a time.</p></div><span aria-hidden="true">“ ”</span></section><div class="testimonial-admin-layout"><aside class="testimonial-admin-list"><div class="testimonial-list-heading"><h2>All testimonials</h2><button type="button" class="primary" data-testimonial-create>Add testimonial</button></div>${items.length?`<ul class="record-list">${items.map(item=>`<li><button type="button" data-testimonial-select="${esc(item.id)}" aria-current="${item.id===current?.id}"><strong>${esc(item.attribution||"Untitled quote")}</strong><small>${esc(item.status||"draft")} · ${esc((item.quote||"").slice(0,72))}${(item.quote||"").length>72?"…":""}</small></button></li>`).join("")}</ul>`:'<p class="empty">No testimonials yet. Add one to get started.</p>'}</aside><div class="testimonial-admin-editor">${current?`<form class="editor-form" data-testimonial-form><p class="form-intro">Add the exact quote and its speaker. Save as a draft while preparing it; publish when it is ready for visitors.</p><div class="field-grid"><label class="wide">Testimonial quote<textarea name="quote" rows="5" maxlength="1200" placeholder="Enter the approved testimonial quote" required>${esc(current.quote||"")}</textarea></label><label>Speaker or organisation<input name="attribution" value="${esc(current.attribution||"")}" placeholder="e.g. Ayesha Khan" required></label><label>Role or context<input name="role" value="${esc(current.role||"")}" placeholder="e.g. Programme participant"></label><label>Status<select name="status"><option value="draft">Draft</option><option value="review">In review</option><option value="published">Published</option><option value="archived">Archived</option></select></label><label>Display order<input name="sortOrder" type="number" min="1" value="${current.sortOrder??1}"></label></div><div class="testimonial-live-preview"><span class="dashboard-kicker">Preview</span><blockquote><p data-testimonial-preview-quote>${esc(current.quote||"Your testimonial quote will preview here.")}</p><footer><strong data-testimonial-preview-name>${esc(current.attribution||"Speaker name")}</strong><span data-testimonial-preview-role>${esc(current.role||"")}</span></footer></blockquote></div><div class="form-actions"><button class="primary" type="submit">Save testimonial</button>${!isProduction?'<button type="button" data-testimonial-publish-local>Publish to Local Production</button>':""}</div></form>`:'<div class="editor-form testimonial-empty"><h2>Select or add a testimonial</h2><p>Write a short approved quote and identify the speaker.</p></div>'}</div></div>`;
    panel.querySelector("[data-testimonial-create]").addEventListener("click",()=>{selected="new";testimonialsView();});
    panel.querySelectorAll("[data-testimonial-select]").forEach(button=>button.addEventListener("click",()=>{selected=button.dataset.testimonialSelect;testimonialsView();}));
    panel.querySelector("[data-testimonial-homepage]").addEventListener("click",event=>{event.preventDefault();view="homepage";selected=null;render();});
    const form=panel.querySelector("[data-testimonial-form]");if(!form)return;
    form.elements.status.value=current.status||"draft";restrictDirectPublishing(form.elements.status,current.status);
    const syncPreview=()=>{form.querySelector("[data-testimonial-preview-quote]").textContent=form.elements.quote.value||"Your testimonial quote will preview here.";form.querySelector("[data-testimonial-preview-name]").textContent=form.elements.attribution.value||"Speaker name";form.querySelector("[data-testimonial-preview-role]").textContent=form.elements.role.value;};
    form.addEventListener("input",syncPreview);form.addEventListener("change",()=>{form.dataset.localDirty="true";});form.addEventListener("input",()=>{form.dataset.localDirty="true";});
    form.addEventListener("submit",async event=>{event.preventDefault();const fd=new FormData(form);const updated={...current,quote:String(fd.get("quote")||"").trim(),attribution:String(fd.get("attribution")||"").trim(),role:String(fd.get("role")||"").trim(),status:String(fd.get("status")||"draft"),sortOrder:Number(fd.get("sortOrder")||1)};const next=items.map(item=>item.id===current.id?updated:item);if(await save("testimonials",next)){unsavedRecordIds.delete(current.id);selected=updated.id;testimonialsView();} });
    if(isProduction&&session?.role==="owner"){const publish=document.createElement("button");publish.type="button";publish.className="primary";publish.textContent=current.status==="published"?"Publish changes":"Publish";publish.hidden=unsavedRecordIds.has(current.id);publish.addEventListener("click",()=>publishRecord("testimonials",current.id,false));form.querySelector(".form-actions").append(publish);if(current.status==="published"){const unpublish=document.createElement("button");unpublish.type="button";unpublish.textContent="Unpublish";unpublish.addEventListener("click",()=>publishRecord("testimonials",current.id,true));form.querySelector(".form-actions").append(unpublish);}}
    form.querySelector("[data-testimonial-publish-local]")?.addEventListener("click",publishLocalProduction);
  }
  function navigationView(){setHeading("Navigation","Desktop and mobile navigation");const site=structuredClone(data.site);const renderRows=()=>site.navigation.map((item,index)=>`<div class="module-row" data-nav="${item.id}"><input type="checkbox" ${item.visible!==false?"checked":""} ${item.required?"disabled":""} aria-label="Show ${item.label}"><input value="${esc(item.label)}" aria-label="Label"><input value="${esc(item.route)}" aria-label="Destination"><span><button type="button" data-nav-up="${index}" ${index===0?"disabled":""}>↑</button><button type="button" data-nav-down="${index}" ${index===site.navigation.length-1?"disabled":""}>↓</button></span></div>`).join("");panel.innerHTML=`<form class="editor-form"><p class="notice">Home is protected so the website cannot accidentally lose its principal route.</p><div class="module-list">${renderRows()}</div><button class="primary">Save navigation</button></form>`;const rerender=()=>{data.site=site;navigationView();};panel.querySelectorAll("[data-nav-up]").forEach(b=>b.addEventListener("click",()=>{const i=Number(b.dataset.navUp);[site.navigation[i-1],site.navigation[i]]=[site.navigation[i],site.navigation[i-1]];rerender();}));panel.querySelectorAll("[data-nav-down]").forEach(b=>b.addEventListener("click",()=>{const i=Number(b.dataset.navDown);[site.navigation[i+1],site.navigation[i]]=[site.navigation[i],site.navigation[i+1]];rerender();}));panel.querySelector("form").addEventListener("submit",async event=>{event.preventDefault();panel.querySelectorAll("[data-nav]").forEach((row,i)=>{site.navigation[i].visible=row.querySelector('input[type="checkbox"]').checked;site.navigation[i].label=row.querySelectorAll("input")[1].value;site.navigation[i].route=row.querySelectorAll("input")[2].value;});if(await save("site",site))navigationView();});}
  function siteView(seoOnly=false){setHeading(seoOnly?"SEO":"Site Settings",seoOnly?"Default search and social metadata":"Canonical Virsapur settings");const site=structuredClone(data.site);const fields=seoOnly?["productionDomain"]:["name","tagline","purpose","mission","vision","email","phone","address","defaultTourOrigin","productionDomain"];panel.innerHTML=`<form class="editor-form plain-form"><div class="field-grid">${fields.map(key=>`<label class="${["purpose","mission","vision"].includes(key)?"wide":""}">${key.replace(/([A-Z])/g," $1")}<${["purpose","mission","vision"].includes(key)?"textarea":"input"} name="${key}">${["purpose","mission","vision"].includes(key)?esc(site[key]||""):""}${["purpose","mission","vision"].includes(key)?`</textarea>`:""}</label>`).join("")}${seoOnly?`<label class="wide">Default SEO image path<input name="seoImage" value="${esc(site.defaultSeoImage.src)}"></label><label class="wide">Default image alt<input name="seoAlt" value="${esc(site.defaultSeoImage.alt)}"></label>`:""}</div><div class="form-actions"><button class="primary">Save settings</button></div></form>`;for(const key of fields){const input=panel.querySelector(`[name="${key}"]`);if(input&&!input.value)input.value=site[key]||"";}panel.querySelector("form").addEventListener("submit",async event=>{event.preventDefault();for(const key of fields)site[key]=event.currentTarget.elements[key].value;if(seoOnly){site.defaultSeoImage.src=event.currentTarget.elements.seoImage.value;site.defaultSeoImage.alt=event.currentTarget.elements.seoAlt.value;}if(await save("site",site))siteView(seoOnly);});}
  async function mediaView(){setHeading("Media","Images, metadata and focal points");if(window.VirsapurMediaEditor)return window.VirsapurMediaEditor(panel,{data,save,request,hosted:isProduction,reload:load});const items=data.media;panel.innerHTML=`<form class="editor-form" data-upload><h2>Upload image</h2><p>Studio creates 640px and 1280px WebP derivatives. ${isProduction?"Files and metadata are stored in the production media library.":"Images remain local."}</p><div class="field-grid"><label class="wide">Image file<input type="file" name="file" accept="image/jpeg,image/png,image/webp" required></label><label class="wide">Alt text<input name="alt" required></label><label>Caption<input name="caption"></label><label>Credit<input name="credit"></label><label>Focal point X<input name="focalX" type="number" min="0" max="100" value="50"></label><label>Focal point Y<input name="focalY" type="number" min="0" max="100" value="50"></label></div><button class="primary">Upload and process</button></form><div class="media-grid" style="margin-top:24px">${items.length?items.map(item=>`<article class="media-card"><img src="${esc(item.derivatives?.webp640||(isProduction?item.src:`/preview/assets/optimized/${item.optimizedStem}-${Math.min(640,item.width)}.webp`))}" alt="${esc(item.alt)}"><div><strong>${esc(item.alt||"Alt text needed")}</strong><p>${item.width}×${item.height}</p><code>${esc(item.src)}</code><p>Focal point ${item.focalX}, ${item.focalY}</p></div></article>`).join(""):'<p class="empty">No Studio uploads yet. Existing project imagery remains available by its asset path.</p>'}</div>`;panel.querySelector("[data-upload]").addEventListener("submit",async event=>{event.preventDefault();const form=event.currentTarget;const file=form.elements.file.files[0];if(!file)return;saveState.textContent="Processing image…";const reader=new FileReader();reader.onload=async()=>{try{await request("/api/media",{method:"POST",body:JSON.stringify({name:file.name,mime:file.type,data:reader.result,alt:form.elements.alt.value,caption:form.elements.caption.value,credit:form.elements.credit.value,focalX:Number(form.elements.focalX.value),focalY:Number(form.elements.focalY.value)})});saveState.textContent="Image uploaded and derivatives created";await load();view="media";mediaView();}catch(error){alert(error.message);}};reader.readAsDataURL(file);});}
  async function contactEnquiriesView(){
    setHeading("Contact enquiries","Read messages, update status and reply in the member dashboard");
    panel.innerHTML='<p class="notice" role="status">Loading enquiries…</p>';
    try{
      const items=[];
      for(let page=0;page<1000;page++){const result=await request(`/api/contact-enquiries?page=${page}`);items.push(...result.items||[]);if(result.nextPage===null)break;}
      const byId=new Map(items.map(item=>[item.id,item]));
      const labels={new:'Received',reviewing:'Under review',replied:'Replied',closed:'Closed'};
      panel.innerHTML=`<section class="surface contact-inbox"><header class="contact-inbox-heading"><div><p class="dashboard-kicker">Member support</p><h2>Contact enquiries</h2><p>Manage each message, update its status, and post a reply to the member’s dashboard.</p></div><span class="contact-inbox-total" data-contact-total>${items.length} ${items.length===1?'enquiry':'enquiries'}</span></header><div class="contact-inbox-summary" data-contact-summary></div><div class="contact-inbox-controls"><label class="contact-inbox-search">Search enquiries<input type="search" data-contact-search placeholder="Name, email, subject, message or reference" autocomplete="off"></label><label class="contact-inbox-filter">Filter by status<select data-contact-filter><option value="all">All statuses</option><option value="new">Received</option><option value="reviewing">Under review</option><option value="replied">Replied</option><option value="closed">Closed</option></select></label></div><p class="contact-inbox-help">Status and private notes save separately. Reply text is sent only when you choose <strong>Send reply to member dashboard</strong>; reply drafts are not saved.</p><p class="contact-inbox-results" data-contact-results role="status" aria-live="polite"></p>${items.length?items.map(item=>`<article class="surface contact-enquiry-card" data-contact-card="${esc(item.status)}" data-contact-search="${esc([item.name,item.email,item.subject,item.message,item.id,item.enquiryType].join(' ').toLowerCase())}" data-contact-id="${esc(item.id)}"><header><div><p class="overline">${esc(item.enquiryType)} · ${esc(item.id)}</p><h3>${esc(item.subject||'(No subject)')}</h3><small>${esc(item.name)} · ${esc(item.email)} · ${item.memberUserId?'Member account':'Legacy guest enquiry'}</small></div><span class="contact-enquiry-status" data-contact-current>${esc(labels[item.status]||item.status)}</span></header><div class="contact-enquiry-timeline"><span>Received: ${esc(displayDateTime(item.createdAt))}</span><span>Last updated: <time data-contact-updated>${esc(displayDateTime(item.updatedAt))}</time></span><span>Reply: <span data-contact-replied>${item.repliedAt?esc(displayDateTime(item.repliedAt)):'Not sent'}</span></span></div><div class="contact-enquiry-message"><strong>Member’s message</strong><p>${esc(item.message)}</p></div><label>Status<select data-contact-status="${esc(item.id)}"><option value="new" ${item.status==='new'?'selected':''}>Received</option><option value="reviewing" ${item.status==='reviewing'?'selected':''}>Under review</option><option value="replied" ${item.status==='replied'?'selected':''} ${!item.memberUserId&&item.status!=='replied'?'disabled':''}>Replied${!item.memberUserId&&item.status!=='replied'?' · member account required':''}</option><option value="closed" ${item.status==='closed'?'selected':''}>Closed</option></select></label><label>Private notes<textarea data-contact-notes="${esc(item.id)}" rows="3" maxlength="10000" placeholder="Only Admin can see these notes.">${esc(item.internalNotes||'')}</textarea></label><div class="contact-enquiry-reply"><label>Reply to member<textarea data-contact-reply="${esc(item.id)}" rows="4" maxlength="10000" placeholder="Write the response the member will see in My enquiries." ${item.memberUserId?'':'disabled'}>${esc(item.reply||'')}</textarea></label>${item.memberUserId?`<p class="form-note">Sending publishes this reply immediately in the member dashboard. You can update it later.</p>`:'<p class="notice">This legacy enquiry is not linked to a member account, so it cannot receive a dashboard reply.</p>'}</div><div class="contact-enquiry-actions"><button type="button" data-contact-save="${esc(item.id)}">Save status and private notes</button>${item.memberUserId?`<button type="button" class="primary" data-contact-send="${esc(item.id)}">${item.reply?'Update member reply':'Send reply to member dashboard'}</button>`:''}</div><p role="status" aria-live="polite" data-contact-feedback="${esc(item.id)}"></p></article>`).join(''):'<p class="empty">No contact enquiries yet.</p>'}<p class="empty contact-inbox-no-results" data-contact-no-results hidden>No enquiries match your search and filter.</p></section>`;
      const filter=panel.querySelector('[data-contact-filter]'),search=panel.querySelector('[data-contact-search]'),results=panel.querySelector('[data-contact-results]'),noResults=panel.querySelector('[data-contact-no-results]');
      const applyFilter=()=>{let visible=0;const term=search.value.trim().toLowerCase();panel.querySelectorAll('[data-contact-card]').forEach(card=>{const show=(filter.value==='all'||card.dataset.contactCard===filter.value)&&(!term||card.dataset.contactSearch.includes(term));card.hidden=!show;if(show)visible++;});noResults.hidden=items.length===0||visible>0;results.textContent=items.length?`Showing ${visible} of ${items.length} enquiries.`:'';};
      filter?.addEventListener('change',applyFilter);search?.addEventListener('input',applyFilter);
      const drawSummary=()=>{const summary=panel.querySelector('[data-contact-summary]');if(summary)summary.innerHTML=['new','reviewing','replied','closed'].map(status=>`<span><strong>${items.filter(item=>item.status===status).length}</strong> ${labels[status]}</span>`).join('');const total=panel.querySelector('[data-contact-total]');if(total)total.textContent=`${items.length} ${items.length===1?'enquiry':'enquiries'}`;};
      drawSummary();applyFilter();
      const update=async(button,sendReply)=>{
        const id=button.dataset.contactSend||button.dataset.contactSave,item=byId.get(id),card=button.closest('[data-contact-card]');
        const statusInput=card.querySelector('[data-contact-status]'),notes=card.querySelector('[data-contact-notes]'),reply=card.querySelector('[data-contact-reply]'),feedback=card.querySelector('[data-contact-feedback]');
        if(sendReply&&!reply.value.trim()){feedback.textContent='Write a reply before sending it.';reply.focus();return;}
        if(!sendReply&&statusInput.value==='replied'&&item.status!=='replied'&&!item.reply?.trim()&&!reply.value.trim()){feedback.textContent=item.memberUserId?'Write a reply, then use “Send reply to member dashboard” before marking this enquiry as Replied.':'This legacy enquiry has no member account for a dashboard reply; choose Under review or Closed.';if(item.memberUserId)reply.focus();return;}
        const payload={status:sendReply?'replied':statusInput.value,internalNotes:notes.value};
        if(sendReply)payload.reply=reply.value;
        button.disabled=true;feedback.textContent=sendReply?'Sending reply…':'Saving status and notes…';
        try{
          const result=await request(`/api/contact-enquiries?id=${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(payload)});
          Object.assign(item,result.item);card.dataset.contactCard=item.status;statusInput.value=item.status;
          card.querySelector('[data-contact-current]').textContent=labels[item.status]||item.status;
          card.querySelector('[data-contact-updated]').textContent=displayDateTime(item.updatedAt);
          card.querySelector('[data-contact-replied]').textContent=item.repliedAt?displayDateTime(item.repliedAt):'Not sent';
          if(sendReply)button.textContent='Update reply in dashboard';
          feedback.textContent=sendReply?'Reply sent. The member can read it in My enquiries.':'Status and private notes saved. Any unsent reply text remains a draft on this page.';
          drawSummary();applyFilter();
        }catch(error){feedback.textContent=error.message;}
        finally{button.disabled=false;}
      };
      panel.querySelectorAll('[data-contact-save]').forEach(button=>button.addEventListener('click',()=>update(button,false)));
      panel.querySelectorAll('[data-contact-send]').forEach(button=>button.addEventListener('click',()=>update(button,true)));
    }catch(error){panel.innerHTML=`<div class="notice contact-inbox-error" role="alert"><strong>Enquiries could not be loaded.</strong><p>${esc(error.message)}</p><button type="button" data-contact-retry>Try again</button></div>`;panel.querySelector('[data-contact-retry]')?.addEventListener('click',contactEnquiriesView);}
  }
  async function ordersView(){setHeading("Mock Orders","Studio-only test transactions");const orders=await request("/api/orders");panel.innerHTML=`<p class="notice">These are local test records. No real payment credentials or financial details are collected.</p><section class="surface">${orders.length?orders.map(order=>`<article class="order"><div><strong>${esc(order.title)}</strong><small>${esc(order.id)} · ${new Date(order.createdAt).toLocaleString()}</small></div><span>${order.quantity} × PKR ${order.amount}</span><strong>PKR ${order.total}</strong><span>${esc(order.status)}</span></article>`).join(""):'<p class="empty">Complete the mock checkout in the demo preview to create an order.</p>'}</section>`;}
  async function tripBookingsView(notificationMessage=""){
    setHeading("Trip Bookings","Review requests, payments and seat confirmations");
    if(isProduction&&!data.adminCapabilities?.tripBookings){panel.innerHTML='<p class="notice" role="status">Trip Bookings are off in Vercel Production. Set TRIP_BOOKINGS_ENABLED=true and redeploy to receive booking requests.</p>';return;}
    let result;
    try{result=await request("/api/admin/trip-bookings");}catch(error){panel.innerHTML=`<p class="notice" role="alert">Trip Bookings could not load: ${esc(error.message)}</p>`;return;}
    const items=result.items||[];
    const statuses=["pending_payment","pending","confirmed","payment_review","declined","cancelled"];
    const labels={pending_payment:"Checkout in progress",pending:"Awaiting review",confirmed:"Confirmed",payment_review:"Payment under review",declined:"Declined",cancelled:"Cancelled"};
    const counts=Object.fromEntries(statuses.map(status=>[status,items.filter(item=>item.status===status).length]));
    panel.innerHTML=`${notificationMessage?`<p class="notice official-trip-feedback" role="status">${esc(notificationMessage)}</p>`:""}<div class="notice booking-admin-guidance"><strong>Booking and payment handling</strong><p>Requests awaiting review hold their seats. Declining or cancelling releases them. Checkout in progress is verified by Safepay; paid bookings cannot be changed here. For a payment under review, check the Safepay transaction before updating the booking.</p></div><div class="booking-admin-summary">${statuses.map(status=>`<div class="booking-admin-count"><span>${labels[status]}</span><strong>${counts[status]}</strong></div>`).join("")}</div><div class="booking-admin-controls"><label class="booking-admin-search">Search bookings<input type="search" data-booking-search placeholder="Trip, member, email or reference" autocomplete="off"></label><label class="booking-admin-filter">Filter by status<select data-booking-filter><option value="all">All bookings (${items.length})</option>${statuses.map(status=>`<option value="${status}">${labels[status]} (${counts[status]})</option>`).join("")}</select></label></div><p class="booking-admin-results" data-booking-results role="status"></p><section class="surface trip-bookings-list">${items.length?items.map(item=>{const protectedPayment=["paid","paid_needs_review"].includes(item.paymentStatus),locked=protectedPayment||item.status==="pending_payment",amount=(item.paymentAmount!=null&&item.paymentCurrency)?new Intl.NumberFormat("en-PK",{style:"currency",currency:item.paymentCurrency,maximumFractionDigits:2}).format(item.paymentAmount/100):"",paymentLabel=item.paymentStatus==="paid"?`Paid${amount?` · ${amount}`:""}`:item.paymentStatus==="paid_needs_review"?`Payment received · review needed${amount?` · ${amount}`:""}`:item.paymentStatus==="checkout_pending"?"Safepay checkout in progress":item.paymentStatus==="expired"?"Checkout expired":item.paymentStatus==="failed"?"Payment failed":"No online payment",searchText=[item.tripTitle,item.fullName,item.email,item.id].join(" ").toLowerCase();return `<article class="trip-booking-row" data-booking-row data-booking-status="${esc(item.status)}" data-booking-search="${esc(searchText)}"><div class="booking-row-trip"><span class="booking-field-label">Official trip</span><strong>${esc(item.tripTitle)}</strong><small>${esc(item.id)} · ${new Date(item.createdAt).toLocaleString()}</small></div><div><span class="booking-field-label">Member</span><strong>${esc(item.fullName)}</strong><small><a href="mailto:${encodeURIComponent(item.email)}">${esc(item.email)}</a>${item.phone?` · ${esc(item.phone)}`:""}</small></div><div><span class="booking-field-label">Seats and payment</span><strong>${Number(item.seats)} ${Number(item.seats)===1?"seat":"seats"}</strong><small>${esc(paymentLabel)}</small></div><div><span class="booking-field-label">Booking status</span><span class="official-trip-status official-trip-status--${esc(item.status)}">${labels[item.status]||esc(item.status)}</span><small>${item.paymentStatus==="paid"?"Safepay payment verified":item.paymentStatus==="paid_needs_review"?"Check Safepay payment":`Updated ${new Date(item.createdAt).toLocaleDateString()}`}</small></div><div class="booking-admin-actions"><label for="booking-status-${esc(item.id)}">Change status</label><select id="booking-status-${esc(item.id)}" data-booking-next-status="${esc(item.id)}" data-original-status="${esc(item.status)}" ${locked?"disabled":""}>${["pending_payment","pending","confirmed","payment_review","declined","cancelled"].map(status=>`<option value="${status}" ${status==="pending_payment"?"disabled":""} ${status===item.status?"selected":""}>${labels[status]}</option>`).join("")}</select><button type="button" class="primary" data-booking-save="${esc(item.id)}" ${locked?"disabled":""}>Save status</button><small role="status" data-booking-feedback="${esc(item.id)}">${locked?(protectedPayment?"Payment bookings are protected from manual status changes.":"Wait for Safepay payment confirmation or expiry."):""}</small></div></article>`;}).join(""):'<p class="empty">No booking requests yet. Requests from published trips will appear here.</p>'}<p class="empty" data-booking-empty-filter hidden>No bookings match these search and filter settings.</p></section>`;
    const search=panel.querySelector("[data-booking-search]"),filter=panel.querySelector("[data-booking-filter]"),empty=panel.querySelector("[data-booking-empty-filter]"),results=panel.querySelector("[data-booking-results]");
    const applyFilters=()=>{const term=search.value.trim().toLowerCase(),selected=filter.value;let visible=0;panel.querySelectorAll("[data-booking-row]").forEach(row=>{const matchesStatus=selected==="all"||row.dataset.bookingStatus===selected,matchesSearch=!term||row.dataset.bookingSearch.includes(term),show=matchesStatus&&matchesSearch;row.hidden=!show;if(show)visible++;});empty.hidden=items.length===0||visible!==0;results.textContent=items.length?`Showing ${visible} of ${items.length} bookings.`:"";};
    search.addEventListener("input",applyFilters);filter.addEventListener("change",applyFilters);applyFilters();
    panel.querySelectorAll("[data-booking-save]").forEach(button=>button.addEventListener("click",async()=>{const id=button.dataset.bookingSave,feedback=panel.querySelector(`[data-booking-feedback="${id}"]`),select=panel.querySelector(`[data-booking-next-status="${id}"]`),status=select.value,previous=select.dataset.originalStatus;if(status===previous){feedback.textContent="Choose a different status before saving.";return;}if(["declined","cancelled"].includes(status)&&!window.confirm(`${status==="declined"?"Decline":"Cancel"} this booking and release its held seats?`))return;button.disabled=true;select.disabled=true;feedback.textContent="Saving booking status…";try{const result=await request(`/api/admin/trip-bookings/${encodeURIComponent(id)}`,{method:"PATCH",body:JSON.stringify({status})});let message="Booking status saved.";if(result.notification?.sent)message="Booking confirmed and email sent to the visitor.";else if(result.notification?.reason==="not_configured")message="Booking confirmed, but no email was sent. Configure SMTP_USER and SMTP_PASS in the project .env file.";else if(result.notification?.reason==="send_failed")message="Booking confirmed, but email delivery failed. Check SMTP settings and the server log.";await tripBookingsView(message);}catch(error){feedback.textContent=error.message;button.disabled=false;select.disabled=false;}}));
  }
  function previewView(){setHeading("Preview",isProduction?"Authenticated draft preview":"Local sandbox using the exact public templates");panel.innerHTML=`<div class="preview-tools"><button data-width="desktop" class="primary">Desktop</button><button data-width="tablet">Tablet</button><button data-width="mobile">Mobile</button><span>${isProduction?"Draft preview · noindex":"Sandbox · drafts + review + published + demo"}</span></div><div class="preview-shell" data-preview-shell data-width="desktop"><iframe name="preview-frame" src="${isProduction?"/api/preview?route=%2F":"/preview/"}" title="Virsapur local sandbox preview"></iframe></div>`;panel.querySelectorAll("[data-width]").forEach(button=>button.addEventListener("click",()=>panel.querySelector("[data-preview-shell]").dataset.width=button.dataset.width));}
  async function loadRevisions(target){const result=await request("/api/revisions");const revisions=isProduction?result.revisions:result;target.innerHTML=revisions.length?`<ul class="revisions">${revisions.slice(0,10).map(revision=>{const label=isProduction?`${revision.collection}/${revision.record_id} · ${revision.reason} · ${new Date(revision.created_at).toLocaleString()}`:revision;return `<li><code>${esc(label)}</code>${isProduction?"":`<button data-restore="${esc(revision)}">Restore</button>`}</li>`;}).join("")}</ul>`:`<p class="dashboard-empty">No revisions yet. A revision is created before every save and publication transition.</p>`;target.querySelectorAll("[data-restore]").forEach(button=>button.addEventListener("click",async()=>{if(!confirm("Restore this local revision? The current file will be backed up first."))return;await request("/api/revisions/restore",{method:"POST",body:JSON.stringify({file:button.dataset.restore})});await load();}));}
  async function loadRecordHistory(target,type,current){
    const result=await request(`/api/revisions?collection=${encodeURIComponent(type)}&id=${encodeURIComponent(current.id)}`);const revisions=result.revisions||[];target.innerHTML=`<h3>Revision history</h3>${revisions.length?revisions.slice(0,8).map(revision=>{const changed=[...new Set([...Object.keys(current),...Object.keys(revision.data||{})])].filter(key=>JSON.stringify(current[key])!==JSON.stringify(revision.data?.[key]));return `<div class="history-row"><div><strong>${esc(revision.reason)}</strong><small>${new Date(revision.created_at).toLocaleString()} · ${esc(revision.status)}</small><p>${changed.length?`Changed fields: ${changed.map(esc).join(", ")}`:"No top-level differences from the current draft."}</p></div><button type="button" data-restore-revision="${esc(revision.id)}">Restore as draft</button></div>`;}).join(""):"<p>No earlier revisions for this record.</p>"}`;target.querySelectorAll("[data-restore-revision]").forEach(button=>button.addEventListener("click",async()=>{if(!confirm("Restore this revision into the working draft? Published content will remain unchanged until you publish again."))return;await request("/api/revisions",{method:"POST",body:JSON.stringify({revisionId:button.dataset.restoreRevision})});await load();view=type;selected=current.id;recordsView(type);}));
  }
  async function loadActivity(target){try{const result=await request("/api/activity");target.innerHTML=result.activity.length?`<ul class="revisions dashboard-activity-list">${result.activity.slice(0,8).map(item=>{const detail=Object.entries(item.detail||{}).map(([key,value])=>`${key}: ${value}`).join(" · ");return `<li class="dashboard-activity-item"><span class="dashboard-activity-mark" aria-hidden="true">✓</span><div class="dashboard-activity-copy"><strong>${esc(item.action)}</strong>${detail?`<small>${esc(detail)}</small>`:""}<time datetime="${esc(item.created_at)}">${esc(displayDateTime(item.created_at))}</time></div></li>`;}).join("")}</ul>`:'<p class="dashboard-empty">No production activity recorded yet.</p>';}catch(error){target.innerHTML=`<p class="dashboard-error" role="status">Activity could not be loaded: ${esc(error.message)}</p>`;}}
  function syncNav(){document.querySelectorAll("[data-view]").forEach(button=>button.setAttribute("aria-current",String(button.dataset.view===view?"page":"false")));}
  async function quotesView(){title.textContent='Custom Tour Requests';context.textContent=isProduction?'Private requests · authenticated':'Private local requests';if(isProduction&&!data.adminCapabilities?.customTourQuotes){panel.innerHTML='<p class="notice" role="status">Custom Tour Requests are off in Vercel Production. Set CUSTOM_TOUR_QUOTES_ENABLED=true and redeploy to receive tour requests.</p>';return;}try{if(!window.VirsapurQuotesView)await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=assetPath('quotes.js')+'?v=admin-approval-console-v2';script.onload=resolve;script.onerror=reject;document.head.append(script);});if(view==='quotes')await window.VirsapurQuotesView(panel,request,data,{hosted:isProduction});}catch{panel.textContent='The requests interface could not load.';}}
  function attachGlobalPublish(){if(!isProduction||session?.role!=="owner"||!["navigation","site","seo"].includes(view))return;const form=panel.querySelector("form");if(!form||form.querySelector("[data-publish-singleton]"))return;const button=document.createElement("button");button.type="button";button.dataset.publishSingleton="site";button.textContent="Build site-settings candidate";button.addEventListener("click",()=>publishSingleton("site"));(form.querySelector(".form-actions")||form).append(button);}
  function render(){panel.replaceChildren();if(view==="dashboard")dashboard();else if(["stories","projects","programmes","events"].includes(view))recordsView(view);else if(view==="archiveCategories")archiveCategoriesView();else if(view==="collaborators")collaboratorsView();else if(view==="homepage")homepageView();else if(view==="heritagePlaces")heritagePlacesView();else if(view==="people")simpleCollection("people","People");else if(view==="testimonials")testimonialsView();else if(view==="media")mediaView();else if(view==="navigation")navigationView();else if(view==="site")siteView(false);else if(view==="seo")siteView(true);else if(view==="orders")ordersView();else if(view==="tripBookings")tripBookingsView();else if(view==="quotes")quotesView();else if(view==="contactEnquiries")contactEnquiriesView();else if(view==="preview")previewView();attachGlobalPublish();syncNav();}
  document.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",()=>{if(window.VirsapurLocalEditor&&!window.VirsapurLocalEditor.canLeave(panel))return;view=button.dataset.view;selected=null;render();document.querySelector("#workspace").focus();}));
  document.querySelector("[data-local-publish]")?.addEventListener("click",publishLocalProduction);
  document.querySelector("[data-logout]").addEventListener("click",async event=>{const button=event.currentTarget;button.disabled=true;button.textContent="Signing out…";try{await request("/api/auth-logout",{method:"POST",body:"{}"});location.replace("/admin/login/");}catch(error){button.disabled=false;button.textContent="Sign out";saveState.textContent=`Sign out failed: ${error.message}`;}});
  if(isProduction)setInterval(pollPublishStatus,15000);
  load().catch(error=>panel.innerHTML=`<p class="notice">Studio could not load: ${esc(error.message)}</p>`);
})();
