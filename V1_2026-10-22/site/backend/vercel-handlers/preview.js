import { createSupabaseProvider } from "../../src/cms/providers/supabase.mjs";
import { hydratePrivateMediaPreviews, resolveMediaReferences } from "../../src/cms/private-media.mjs";
import { handleError, json, productionCmsUnavailable, requireAdmin } from "../../api/_lib/http.js";

const esc = (value = "") => String(value).replace(/[&<>\"]/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" })[char]);
const safeUrl = value => /^(?:https?:\/\/[^\s]+|\/(?!\/)[^\s]*)$/i.test(String(value || '')) ? String(value) : '';
const imageSrc = image => {
  if (!image) return "";
  if (image.derivatives?.webp1280) return safeUrl(image.derivatives.webp1280);
  if (/^https?:\/\//.test(image.src || image)) return safeUrl(image.src || image);
  const item = typeof image === "string" ? { src: image } : image;
  if (!item.src || !/^\/?assets\/[a-z0-9_./-]+$/i.test(item.src) || item.src.includes('..')) return '';
  if (/^\/?assets\/collaborators\/[a-z0-9._/-]+$/i.test(item.src)) return `/${item.src.replace(/^\//, "")}`;
  const stem = item.optimizedStem || item.src.replace(/^assets\//, "").replace(/\.[^.]+$/, "").replace(/_/g, "-");
  return `/assets/optimized/${stem}-${Math.min(item.width || 1280, 1280)}.webp`;
};
// Critical preview styles stay inline so draft pages remain polished even if
// the public stylesheet has not loaded or is served from a stale deployment.
const previewStyles = `
*{box-sizing:border-box}body[data-mode="preview"]{margin:0;background:#f5f1e9;color:#252a31;font-family:Inter,"Segoe UI",Arial,sans-serif;line-height:1.6}
body[data-mode="preview"] .preview-toolbar{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:12px clamp(18px,5vw,72px);background:#fffdfa;color:#30343b;border-bottom:1px solid #e1d8cc}
.preview-wordmark{color:#30343b;text-decoration:none;font:700 18px/1 Georgia,serif;letter-spacing:.08em}.preview-state{display:flex;align-items:center;gap:12px;color:#666970;font-size:12px}.preview-state strong{padding:5px 10px;border:1px solid #e3c9b8;border-radius:999px;background:#faf2eb;color:#934c37;font-size:10px;letter-spacing:.07em;text-transform:uppercase}
.authenticated-preview{width:min(100% - 40px,1200px);margin:0 auto;padding:clamp(24px,5vw,64px) 0 80px;min-height:calc(100vh - 58px)}
.authenticated-preview .page-hero,.authenticated-preview .people-preview,.authenticated-preview .collaborator-preview,.authenticated-preview .testimonial-community-card{overflow:hidden;border:1px solid #e1d8cc;border-radius:16px;background:#fff;box-shadow:0 12px 40px rgba(43,38,32,.06)}
.authenticated-preview .page-hero{display:grid;grid-template-columns:minmax(0,1fr);gap:28px;margin:0 auto 34px;padding:clamp(24px,5vw,64px)}.authenticated-preview .page-hero.has-image{grid-template-columns:minmax(0,1fr) minmax(280px,.9fr);align-items:center}
.authenticated-preview .overline{margin:0 0 12px;color:#a45138;font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}.authenticated-preview h1{margin:0 0 18px;color:#242a32;font:600 clamp(34px,5vw,64px)/1.08 Georgia,"Times New Roman",serif;letter-spacing:-.025em}
.authenticated-preview .page-hero>div>p:not(.overline){max-width:68ch;color:#62666d;font-size:clamp(16px,1.6vw,19px);line-height:1.75}.authenticated-preview .page-hero-image{display:block;width:100%;height:clamp(260px,35vw,460px);border-radius:10px;background:#eee8df;object-fit:cover}
.authenticated-preview .story-longform{width:min(100%,900px);margin:0 auto}.authenticated-preview .story-body{padding:0 clamp(8px,2vw,20px);font-size:17px;line-height:1.85}.authenticated-preview .story-body h2,.authenticated-preview .story-body h3{margin:1.8em 0 .55em;font-family:Georgia,"Times New Roman",serif;line-height:1.2}.authenticated-preview .story-body figure{margin:34px 0}.authenticated-preview .story-body figure img{display:block;width:100%;max-height:620px;border-radius:10px;object-fit:cover}.authenticated-preview .story-body figcaption{margin-top:8px;color:#686b70;font-size:13px}.authenticated-preview blockquote{margin:24px 0;padding:18px 22px;border-left:4px solid #b56a4c;background:#faf7f2}.authenticated-preview .story-references{margin-top:44px;padding-top:20px;border-top:1px solid #e1d8cc}
.authenticated-preview .people-preview{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(280px,.85fr);align-items:stretch;gap:0}.authenticated-preview .people-preview>img{width:100%;height:clamp(380px,56vw,680px);object-fit:cover;object-position:center 28%;background:#eee8df}.authenticated-preview .people-preview>div{align-self:center;padding:clamp(24px,5vw,64px)}.authenticated-preview .people-preview>div>p:last-child{color:#62666d;font-size:17px;line-height:1.8}
.authenticated-preview .collaborator-preview{display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,.85fr);align-items:center;gap:clamp(24px,5vw,64px);padding:clamp(24px,5vw,64px)}.authenticated-preview .collaborator-preview>img{width:100%;height:clamp(240px,34vw,400px);padding:28px;border:1px solid #eee8df;border-radius:10px;background:#faf8f4;object-fit:contain}.authenticated-preview .collaborator-preview a{display:inline-flex;align-items:center;min-height:44px;color:#9b4d37;font-weight:650;text-underline-offset:4px}
.authenticated-preview .testimonial-community{max-width:940px;margin:0 auto}.authenticated-preview .testimonial-community-card{display:grid;grid-template-columns:minmax(130px,210px) minmax(0,1fr);align-items:center;gap:clamp(22px,5vw,58px);padding:clamp(24px,6vw,70px)}.authenticated-preview .testimonial-community-card>img{width:100%;aspect-ratio:1;border-radius:50%;object-fit:cover;background:#eee8df}.authenticated-preview .testimonial-community blockquote{margin:0}.authenticated-preview .testimonial-community blockquote p{margin:0 0 24px;color:#30343b;font:500 clamp(25px,3.6vw,42px)/1.3 Georgia,"Times New Roman",serif}.authenticated-preview .testimonial-community footer{display:grid;gap:3px;color:#62666d}.authenticated-preview .testimonial-community footer strong{color:#252a31}
.authenticated-preview dl{display:flex;flex-wrap:wrap;gap:12px;margin:24px 0 0}.authenticated-preview dl>div{min-width:150px;padding:12px 15px;border:1px solid #e1d8cc;border-radius:8px;background:#faf8f4}.authenticated-preview dt{color:#777;font-size:11px;letter-spacing:.08em;text-transform:uppercase}.authenticated-preview dd{margin:3px 0 0;font-weight:650}.authenticated-preview .story-longform>section{margin:36px auto;padding:24px;border:1px solid #e1d8cc;border-radius:12px;background:#fff}.authenticated-preview .story-longform>section ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px;margin:0;padding:0;list-style:none}.authenticated-preview .story-longform>section li{display:grid;gap:8px}.authenticated-preview .story-longform>section li img{width:100%;height:160px;border-radius:8px;object-fit:cover}
@media(max-width:700px){.preview-state{flex-direction:column;align-items:flex-end;gap:3px}.authenticated-preview{width:min(100% - 28px,1200px);padding:22px 0 48px}.authenticated-preview .page-hero,.authenticated-preview .page-hero.has-image,.authenticated-preview .people-preview,.authenticated-preview .collaborator-preview{grid-template-columns:minmax(0,1fr)}.authenticated-preview .page-hero{padding:24px;gap:20px}.authenticated-preview .page-hero-image{height:auto;max-height:360px;aspect-ratio:4/3}.authenticated-preview .people-preview>img{height:auto;max-height:520px;aspect-ratio:4/3}.authenticated-preview .people-preview>div{padding:24px}.authenticated-preview .collaborator-preview{padding:24px}.authenticated-preview .collaborator-preview>img{height:260px}.authenticated-preview .testimonial-community-card{grid-template-columns:minmax(0,1fr);justify-items:start;padding:26px}.authenticated-preview .testimonial-community-card>img{width:88px}.authenticated-preview .story-body{font-size:16px}.authenticated-preview .story-longform>section{padding:18px}}
`;

function bodyHtml(body) {
  if (typeof body === "string") return `<p>${esc(body)}</p>`;
  return (body || []).map(block => block.type === "heading" ? `<h${Number(block.level) === 3 ? 3 : 2}>${esc(block.text)}</h${Number(block.level) === 3 ? 3 : 2}>`
    : block.type === "quote" ? `<blockquote><p>“${esc(block.text)}”</p>${block.attribution ? `<footer>${esc(block.attribution)}</footer>` : ""}</blockquote>`
    : block.type === "callout" ? `<aside class="story-callout">${block.title ? `<strong>${esc(block.title)}</strong>` : ""}<p>${esc(block.text)}</p></aside>`
    : block.type === "image" ? (imageSrc(block.image||block) ? `<figure><img src="${esc(imageSrc(block.image||block))}" alt="${esc(block.alt||block.image?.alt||"")}">${block.caption||block.image?.caption ? `<figcaption>${esc(block.caption||block.image?.caption)}</figcaption>` : ""}</figure>` : '')
    : block.type === "gallery" ? `<div class="story-gallery">${(block.images || []).filter(image => imageSrc(image)).map(image => `<img src="${esc(imageSrc(image))}" alt="${esc(image.alt || "")}">`).join("")}</div>`
    : block.type === "references" ? `<section class="story-references"><h2>References</h2><ol>${(block.references || block.sources || []).map(ref => { const source = typeof ref === 'string' ? {title:ref} : ref; const url = safeUrl(source.url || source.sourceUrl); return `<li>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(source.title || source.sourceTitle || url)}</a>` : esc(source.title || source.sourceTitle || '')}${source.publisher ? ` — ${esc(source.publisher)}` : ''}</li>`; }).join('')}</ol></section>`
    : block.type === "embed" && safeUrl(block.url) ? `<p class="story-embed"><a href="${esc(safeUrl(block.url))}" target="_blank" rel="noopener noreferrer">${esc(block.title || "Open referenced media")} ↗</a></p>`
    : `<p>${esc(block.text || "")}</p>`).join("");
}
export function renderRecordPreview(record, collection) {
  const image = record.featuredImage || record.image || (record.logo ? (typeof record.logo === "object" ? record.logo : {src:record.logo,alt:`${record.name||"Collaborator"} logo`}) : null);
  if (collection === "collaborators" && image?.alt) image.alt = image.alt.replace(/\s+logo$/i, "");
  const previewImage = imageSrc(image);
  const eyebrow = collection === "stories" ? record.category || "Story" : collection === "projects" ? "Project case study" : collection === "events" ? "Scheduled activity" : record.kind || "Programme";
  if(collection==="testimonials")return `<article class="testimonial-community"><div class="testimonial-community-card">${previewImage?`<img src="${esc(previewImage)}" alt="${esc(image.alt||record.attribution||"")}">`:""}<blockquote><p>“${esc(record.quote||"")}”</p><footer><strong>${esc(record.attribution||"")}</strong>${record.role?`<span>${esc(record.role)}</span>`:""}</footer></blockquote></div></article>`;
  if(collection==="people")return `<article class="people-preview">${previewImage?`<img src="${esc(previewImage)}" alt="${esc(image.alt||record.name||"")}">`:""}<div><p class="overline">${esc(record.role||"Virsapur team")}</p><h1>${esc(record.name||record.title||"")}</h1><p>${esc(record.biography||record.summary||"")}</p></div></article>`;
  if(collection==="collaborators")return `<article class="collaborator-preview">${previewImage?`<img src="${esc(previewImage)}" alt="${esc(image.alt||record.name||"")} logo">`:""}<h1>${esc(record.name||"")}</h1>${record.url?safeUrl(record.url)?`<a href="${esc(record.url)}" rel="noopener noreferrer">Visit collaborator website ↗</a>`:"":""}</article>`;
  const components=collection==="heritagePlaces"?(record.components||[]).map(component=>{const source=component.image||component.images?.[0],src=imageSrc(source);return `<li>${src?`<img src="${esc(src)}" alt="${esc(source?.alt||component.name||"")}">`:""}<strong>${esc(component.name||"Heritage component")}</strong>${Number.isFinite(Number(component.latitude))&&Number.isFinite(Number(component.longitude))?` <span>${esc(component.latitude)}, ${esc(component.longitude)}</span>`:""}</li>`;}).join(""):"";
  const description=collection==="archiveCategories"?record.description:collection==="heritagePlaces"?record.summary:record.summary;
  const facts=collection==="events"?`<dl>${record.start?`<div><dt>Starts</dt><dd>${esc(record.start)}</dd></div>`:""}${record.end?`<div><dt>Ends</dt><dd>${esc(record.end)}</dd></div>`:""}${record.location?`<div><dt>Location</dt><dd>${esc(record.location)}</dd></div>`:""}</dl>`:"";
  const placeComponents=components?`<section><h2>Map components</h2><ul>${components}</ul></section>`:"";
  return `<section class="page-hero${previewImage ? ' has-image' : ''}"><div><p class="overline">${esc(eyebrow)}</p><h1>${esc(record.title)}</h1><p>${esc(description||record.summary||"")}</p>${facts}</div>${previewImage ? `<img class="page-hero-image" src="${esc(previewImage)}" alt="${esc(image.alt || "")}">` : ""}</section><article class="story-longform"><div class="story-body">${bodyHtml(record.body)}</div>${placeComponents}</article>`;
}
export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    await requireAdmin(request);
    if (request.method !== "GET") return json({ ok: false, error: "Method not allowed." }, 405);
    const url = new URL(request.url);
    const collection = url.searchParams.get("collection");
    const id = url.searchParams.get("id");
    const requestedRoute = url.searchParams.get("route") || "/";
    if (!/^\/(?!\/)[a-z0-9/_-]*$/i.test(requestedRoute)) return json({ ok: false, error: "Preview route must be a local public path." }, 400);
    const route = requestedRoute;
    const content = await hydratePrivateMediaPreviews(await createSupabaseProvider().loadAll());
    const record = collection && id ? content[collection]?.find(item => item.id === id) : null;
    if (record) {
      resolveMediaReferences(record, content.media);
      if (collection === "collaborators" && record.logoMediaId) {
        const logoMedia = content.media?.find(item => item.id === record.logoMediaId);
        if (logoMedia) record.logo = logoMedia;
      }
    }
    if (collection && id && !record) return json({ ok: false, error: "Preview record not found." }, 404);
    const main = record ? renderRecordPreview(record, collection) : `<section class="page-hero"><div><p class="overline">Authenticated preview</p><h1>Public route preview</h1><p>This frame shows the current live route. Open a record from its editor to preview the saved draft.</p><a class="button" href="${esc(route)}">Open ${esc(route)}</a></div></section><iframe src="${esc(route)}" title="Current public route" style="width:100%;height:75vh;border:0"></iframe>`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(record?.title || "Virsapur preview")}</title><link rel="stylesheet" href="/styles.css"><style>${previewStyles}</style></head><body data-mode="preview"><header class="preview-toolbar"><a class="preview-wordmark" href="/">VIRSAPUR</a><div class="preview-state"><span>Authenticated preview</span><strong>Not published</strong></div></header><main id="main" class="authenticated-preview">${main}</main></body></html>`;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "content-security-policy": "frame-ancestors 'self'" } });
  } catch (error) { return handleError(error); }
} };
