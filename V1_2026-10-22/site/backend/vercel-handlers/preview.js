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
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(record?.title || "Virsapur preview")}</title><link rel="stylesheet" href="/styles.css"></head><body data-mode="preview"><div class="dev-bar">AUTHENTICATED DRAFT PREVIEW · NOT PUBLIC</div><main id="main" class="authenticated-preview">${main}</main></body></html>`;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "content-security-policy": "frame-ancestors 'self'" } });
  } catch (error) { return handleError(error); }
} };
