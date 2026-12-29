import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const require=createRequire(import.meta.url);
const { chromium }=require("playwright");
const root=fileURLToPath(new URL("..",import.meta.url));
const output=join(root,"qa-artifacts","archive-architecture","screenshots");
await mkdir(output,{recursive:true});
const systemChromeCandidates=process.platform==="win32"?[join(process.env.PROGRAMFILES||"C:\\Program Files","Google","Chrome","Application","chrome.exe"),join(process.env["PROGRAMFILES(X86)"]||"C:\\Program Files (x86)","Google","Chrome","Application","chrome.exe")]:[];
const executablePath=process.env.VIRSAPUR_BROWSER_PATH||systemChromeCandidates.find(existsSync);
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{}),args:["--disable-gpu"]});
const report={startedAt:new Date().toISOString(),screenshots:[],responsive:[],interactions:[],consoleErrors:[],expectedConsoleNotices:[]};

async function openPage(path,width=1440,height=1000){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
  page.on("console",message=>{const text=message.text();if(message.type()!=="error")return;if(/^Failed to load resource: (?:net::ERR_NETWORK_ACCESS_DENIED|the server responded with a status of 401 \(Unauthorized\))$/.test(text)){report.expectedConsoleNotices.push({path,width,message:text});return;}if(!/^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/.test(text))report.consoleErrors.push({path,width,message:text});});
  const response=await page.goto(`http://127.0.0.1:4173${path}`,{waitUntil:"load"});
  if(!response?.ok())throw new Error(`${path} returned ${response?.status()}`);
  return page;
}
async function capture(name,path,{width=1440,height=1000,selector,fullPage=true}={}){
  const page=await openPage(path,width,height);const target=join(output,`${name}.png`);
  await page.evaluate(async()=>{const images=[...document.images];for(const image of images)image.loading="eager";await Promise.all(images.map(image=>image.complete?Promise.resolve():new Promise(resolve=>{image.addEventListener("load",resolve,{once:true});image.addEventListener("error",resolve,{once:true});})));});
  await page.evaluate(async()=>{for(let y=0;y<document.documentElement.scrollHeight;y+=Math.max(300,innerHeight*.72)){scrollTo(0,y);await new Promise(resolve=>setTimeout(resolve,55));}scrollTo(0,0);await new Promise(resolve=>setTimeout(resolve,80));});
  await page.evaluate(()=>document.querySelectorAll(".reveal-item").forEach(item=>item.classList.add("is-revealed")));
  await page.waitForTimeout(700);
  if(selector){await page.locator(selector).scrollIntoViewIfNeeded();await page.waitForTimeout(120);}
  if(selector)await page.locator(selector).screenshot({path:target});else await page.screenshot({path:target,fullPage});
  report.screenshots.push({name,path,width,height,selector:selector||null,file:target});await page.close();
}

if(process.env.VIRSAPUR_QA_SKIP_SCREENSHOTS!=="1"){
  await capture("01-home-desktop-full","/preview/",{height:1100});
  await capture("02-archives-desktop-full","/preview/archives/",{height:1000});
  await capture("03-category-desktop-full","/preview/archives/category/archaeology-and-ancient-civilisations/",{height:1000});
  await capture("04-archives-all-desktop-full","/preview/archives/all/",{height:1000});
  await capture("05-story-desktop-full","/preview/archives/demo-courtyard-notes/",{height:1000});
  await capture("06-programmes-desktop-full","/preview/programmes/",{height:1000});
  await capture("07-programmes-mobile-full","/preview/programmes/",{width:375,height:812});
  await capture("08-home-themes-desktop","/preview/",{selector:".theme-band",fullPage:false});
  await capture("09-home-purpose-desktop","/preview/",{selector:".home-purpose",fullPage:false});
  await capture("10-global-header-desktop","/preview/",{selector:".site-header",fullPage:false});
  await capture("11-cultural-events-mobile","/preview/programmes/",{width:375,height:812,selector:".editorial-panel--programme:last-child",fullPage:false});
}

const routes=["/preview/","/preview/archives/","/preview/archives/all/","/preview/archives/category/archaeology-and-ancient-civilisations/","/preview/archives/demo-courtyard-notes/","/preview/programmes/","/preview/service/cultural-events-and-collaborations/","/preview/whats-on/","/preview/our-work/","/preview/projects/demo-courtyard-recording/","/preview/why-virsapur/","/preview/heritage-map/","/preview/tours/","/preview/tours/custom/","/preview/trips/official-trip-1795439902076/","/preview/search/","/preview/login/","/preview/signup/","/preview/profile/","/preview/profile/enquiries/","/preview/image-credits/","/preview/contact/"];
const widths=[320,360,375,390,430,768,1024,1280,1440,1920];
for(const path of routes){
  const page=await openPage(path,1920,900);
  await page.waitForTimeout(300); // Let client-side canonical/auth redirects settle before viewport measurements.
  const buttonStyleCheck=await page.evaluate(()=>{const controls=[...document.querySelectorAll('button:not(:disabled):not([aria-disabled="true"]),input[type="button"]:not(:disabled),input[type="submit"]:not(:disabled),input[type="reset"]:not(:disabled),[role="button"]:not([aria-disabled="true"]),.button:not(:disabled):not([aria-disabled="true"])')].filter(element=>{const rect=element.getBoundingClientRect(),style=getComputedStyle(element);return rect.width>0&&rect.height>0&&style.display!=="none"&&style.visibility!=="hidden"});const missing=controls.filter(element=>getComputedStyle(element).cursor!=="pointer").map(element=>(element.innerText||element.getAttribute("aria-label")||element.title||"Action control").trim().slice(0,80));return {checked:controls.length,missing};});
  report.interactions.push({name:`Action button styling ${path}`,passed:buttonStyleCheck.missing.length===0,...buttonStyleCheck});
  for(const width of widths){
    await page.setViewportSize({width,height:width<600?812:900});
    const metrics=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,h1s:document.querySelectorAll("h1").length,header:Boolean(document.querySelector(".site-header"))}));
    report.responsive.push({path,width,passed:metrics.documentWidth<=metrics.viewport+1&&metrics.bodyWidth<=metrics.viewport+1&&metrics.h1s===1&&metrics.header,metrics});
  }
  await page.close();
}
{
  const page=await openPage("/studio/",1920,900);
  for(const width of widths){
    await page.setViewportSize({width,height:width<600?812:900});
    const metrics=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,workspace:Boolean(document.querySelector("#workspace")),title:Boolean(document.querySelector(".topbar h1"))}));
    report.responsive.push({path:"/studio/",width,passed:metrics.documentWidth<=metrics.viewport+1&&metrics.bodyWidth<=metrics.viewport+1&&metrics.workspace&&metrics.title,metrics});
  }
  const studioViews=await page.locator('.sidebar [data-view]:not([hidden])').evaluateAll(nodes=>nodes.map(node=>node.dataset.view));
  let adminButtonCount=0;const adminStyleIssues=[];const adminNavigationIssues=[];
  for(const view of studioViews){
    await page.locator(`.sidebar [data-view="${view}"]`).click();
    const activeView=await page.locator(`.sidebar [data-view="${view}"]`).getAttribute("aria-current");
    if(activeView!=="page")adminNavigationIssues.push({view,activeView});
    for(const width of [320,375,768,1440]){
      await page.setViewportSize({width,height:width<500?812:900});
      const metrics=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,workspace:Boolean(document.querySelector("#workspace")),title:Boolean(document.querySelector(".topbar h1"))}));
      report.responsive.push({path:`/studio/${view}`,width,passed:metrics.documentWidth<=metrics.viewport+1&&metrics.bodyWidth<=metrics.viewport+1&&metrics.workspace&&metrics.title,metrics});
    }
    const controls=await page.evaluate(()=>[...document.querySelectorAll('button:not(:disabled):not([aria-disabled="true"]),input[type="button"]:not(:disabled),input[type="submit"]:not(:disabled),input[type="reset"]:not(:disabled),[role="button"]:not([aria-disabled="true"]),.button:not(:disabled):not([aria-disabled="true"])')].filter(element=>{const rect=element.getBoundingClientRect(),style=getComputedStyle(element);return rect.width>0&&rect.height>0&&style.display!=="none"&&style.visibility!=="hidden"}).map(element=>({label:(element.innerText||element.getAttribute("aria-label")||element.title||"Action control").trim().slice(0,80),pointer:getComputedStyle(element).cursor==="pointer"})));
    adminButtonCount+=controls.length;for(const control of controls)if(!control.pointer&&adminStyleIssues.length<20)adminStyleIssues.push({view,label:control.label});
  }
  report.interactions.push({name:"Admin action button styling",passed:adminStyleIssues.length===0,checked:adminButtonCount,missing:adminStyleIssues});
  report.interactions.push({name:"Admin sidebar navigation activates every view",passed:adminNavigationIssues.length===0,checked:studioViews.length,missing:adminNavigationIssues});
  await page.setViewportSize({width:375,height:812});
  const mobileToggle=page.locator('[data-sidebar-toggle]'),mobileNav=page.locator('#studio-navigation');
  const collapsedInitially=await mobileToggle.getAttribute('aria-expanded')==='false'&&!await mobileNav.isVisible();
  const workspaceTop=await page.locator('.workspace').evaluate(element=>element.getBoundingClientRect().top);
  await mobileToggle.click();
  const opens=await mobileToggle.getAttribute('aria-expanded')==='true'&&await mobileNav.isVisible();
  await page.locator('.sidebar [data-view="media"]').click();
  const closesOnSelection=await mobileToggle.getAttribute('aria-expanded')==='false'&&!await mobileNav.isVisible();
  const mediaSelected=await page.locator('.sidebar [data-view="media"]').getAttribute('aria-current')==='page';
  report.interactions.push({name:"Mobile Admin menu collapses, opens and closes after navigation",passed:collapsedInitially&&workspaceTop<350&&opens&&closesOnSelection&&mediaSelected,detail:{collapsedInitially,workspaceTop,opens,closesOnSelection,mediaSelected}});
  await page.close();
}

{
  const page=await openPage("/preview/archives/all/",1440,900);
  const archiveData=JSON.parse(await page.locator("[data-archive-index]").textContent());
  const totalStories=archiveData.records.length;
  await page.locator('[data-archive-form] input[name="q"]').fill("wells");
  await page.waitForTimeout(350);
  const result=await page.locator("[data-archive-count]").innerText();
  const visible=await page.locator("[data-archive-grid] .editorial-panel--story h3").allTextContents();
  report.interactions.push({name:"Archive keyword filter",passed:visible.length>0&&!/^No stories match/i.test(result),result,visible});
  await page.locator('[data-archive-form] input[name="q"]').fill("");
  await page.waitForTimeout(350);
  await page.locator('[data-archive-form] select[name="category"]').selectOption("archive-category-sacred-heritage");
  await page.waitForTimeout(100);
  const sacredCount=await page.locator("[data-archive-count]").innerText();
  report.interactions.push({name:"Archive category filter",passed:!/^No stories match/i.test(sacredCount),detail:sacredCount});
  await page.locator('[data-archive-form] button[type="reset"]').click();await page.waitForTimeout(100);
  const resetCount=await page.locator("[data-archive-count]").innerText();
  report.interactions.push({name:"Archive filter reset",passed:resetCount.toLowerCase().includes(`of ${totalStories} ${totalStories===1?'story':'stories'}`),detail:resetCount});
  await page.close();
}
{
  const page=await openPage("/preview/programmes/",375,812);
  const longCard=page.locator(".editorial-panel--programme").last();
  const titleMetrics=await longCard.locator("h3").evaluate(element=>({clientWidth:element.clientWidth,scrollWidth:element.scrollWidth,height:element.getBoundingClientRect().height,lineHeight:getComputedStyle(element).lineHeight,overflowWrap:getComputedStyle(element).overflowWrap}));
  const programmeImage=page.locator(".editorial-panel--programme img").first();
  await programmeImage.scrollIntoViewIfNeeded();
  const imageMetrics=await programmeImage.evaluate(async element=>{element.loading="eager";if(!element.complete)await new Promise(resolve=>{element.addEventListener("load",resolve,{once:true});element.addEventListener("error",resolve,{once:true});});const box=element.getBoundingClientRect();return {width:box.width,height:box.height,ratio:box.width/box.height,objectFit:getComputedStyle(element).objectFit,naturalWidth:element.naturalWidth};});
  report.interactions.push({name:"Long programme title wraps safely",passed:titleMetrics.scrollWidth<=titleMetrics.clientWidth+1&&titleMetrics.height>50,detail:titleMetrics});
  report.interactions.push({name:"Programme card image loads and crops consistently",passed:imageMetrics.naturalWidth>0&&imageMetrics.width>0&&imageMetrics.height>0&&imageMetrics.objectFit==="cover",detail:imageMetrics});
  await page.close();
}
{
  const page=await openPage("/preview/programmes/",1440,900);
  const titleMetrics=await page.locator(".editorial-panel--programme").last().locator("h3").evaluate(element=>({clientWidth:element.clientWidth,scrollWidth:element.scrollWidth,height:element.getBoundingClientRect().height,text:element.textContent}));
  report.interactions.push({name:"Long programme title stays inside its desktop panel",passed:titleMetrics.scrollWidth<=titleMetrics.clientWidth+1,detail:titleMetrics});
  await page.close();
}
{
  const page=await openPage("/preview/",1440,900);
  const imageSources=await page.locator("main img").evaluateAll(images=>images.map(image=>image.currentSrc||image.src).filter(source=>!source.includes("collaborators/")));
  const duplicates=[...new Set(imageSources.filter((source,index)=>imageSources.indexOf(source)!==index))];
  report.interactions.push({name:"Homepage editorial photography does not repeat",passed:duplicates.length===0,detail:{images:imageSources.length,duplicates}});
  await page.close();
}
{
  const page=await openPage("/preview/whats-on/",375,812);
  const cards=await page.locator("[data-record]").count();
  await page.locator("[data-collection-search]").fill("architecture");await page.waitForTimeout(100);
  const count=await page.locator("[data-collection-count]").innerText();
  report.interactions.push({name:"What\u2019s On remains data-driven and filterable",passed:cards>0&&/^1 (?:activity|result)/i.test(count),detail:{cards,count}});
  await page.close();
}

report.finishedAt=new Date().toISOString();
const substantiveConsoleErrors=report.consoleErrors.filter(item=>!/^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/.test(item.message));
report.passed=report.responsive.every(item=>item.passed)&&report.interactions.every(item=>item.passed)&&substantiveConsoleErrors.length===0;
await writeFile(join(root,"qa-artifacts","archive-architecture","visual-responsive-report.json"),`${JSON.stringify(report,null,2)}\n`);
await browser.close();
console.log(JSON.stringify({passed:report.passed,screenshots:report.screenshots.length,responsiveChecks:report.responsive.length,responsiveFailures:report.responsive.filter(item=>!item.passed),interactionChecks:report.interactions,consoleErrors:report.consoleErrors,expectedConsoleNoticeCount:report.expectedConsoleNotices.length},null,2));
if(!report.passed)process.exitCode=1;
