import { randomUUID } from "node:crypto";
import { cmsConfig } from "../../src/cms/config.mjs";
import { createSupabaseProvider } from "../../src/cms/providers/supabase.mjs";
import { enforceRateLimit, handleError, json, productionCmsUnavailable, requireAdmin, requireMutationProtection } from "../../api/_lib/http.js";
import { readJson } from "../hosted-members.mjs";

const allowed = new Map([["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"]]);

async function upload(config, path, bytes, contentType) {
  const response = await fetch(`${config.supabaseUrl}/storage/v1/object/${config.privateStorageBucket}/${path}`, { method: "POST", headers: { apikey: config.supabaseSecretKey, authorization: `Bearer ${config.supabaseSecretKey}`, "content-type": contentType, "cache-control": "private, max-age=0", "x-upsert": "false" }, body: bytes });
  if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.message || `Storage upload failed (${response.status}).`); }
}
async function uploadPublic(config, path, bytes) {
  const response = await fetch(`${config.supabaseUrl}/storage/v1/object/${config.publicStorageBucket}/${path}`, { method: "POST", headers: { apikey: config.supabaseSecretKey, authorization: `Bearer ${config.supabaseSecretKey}`, "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable", "x-upsert": "false" }, body: bytes });
  if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.message || `Public media upload failed (${response.status}).`); }
}

export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    if (request.method !== "POST") return json({ ok: false, error: "Media deletion is disabled in Admin; archive references and use the documented recovery procedure." }, 405);
    requireMutationProtection(request);
    await enforceRateLimit(request, "media", 30, 3600);
    const session = await requireAdmin(request);
    const { default: sharp } = await import("sharp");
    const payload = await readJson(request, 4_000_000);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return json({ ok: false, error: "Choose an image and add its details." }, 422);
    const tripPhotoOwned = payload.tripPhotoOwned === true;
    const ownedPhoto = tripPhotoOwned || payload.ownedPhoto === true;
    const collaboratorLogo = ownedPhoto && payload.assetKind === "logo";
    const mime = String(payload.mime || "").toLowerCase();
    const extension = allowed.get(mime);
    if (!extension) return json({ ok: false, error: "Upload a JPG, PNG, or WebP image." }, 415);
    if (typeof payload.data !== "string" || !payload.data.startsWith(`data:${mime};base64,`)) return json({ ok: false, error: "The image data does not match its selected file type." }, 422);
    const encoded = payload.data.slice(`data:${mime};base64,`.length);
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return json({ ok: false, error: "The image file data is invalid. Choose the photo again." }, 422);
    const bytes = Buffer.from(encoded, "base64");
    if (!bytes.length || bytes.length > 2_900_000) return json({ ok: false, error: "Optimized image is empty or larger than 3 MB. Choose the photo again." }, 413);
    const alt = typeof payload.alt === "string" ? payload.alt.trim() : "";
    const caption = typeof payload.caption === "string" ? payload.caption.trim() : "";
    const credit = typeof payload.credit === "string" ? payload.credit.trim() : "";
    const focalX = Number(payload.focalX ?? 50), focalY = Number(payload.focalY ?? 50);
    if (!alt || alt.length > 180 || caption.length > 500 || credit.length > 240 || !Number.isFinite(focalX) || focalX < 0 || focalX > 100 || !Number.isFinite(focalY) || focalY < 0 || focalY > 100) return json({ ok: false, error: "Check the image alt text, caption, credit and focal point values." }, 422);
    const image = sharp(bytes).rotate();
    const meta = await image.metadata();
    if (!meta.width || !meta.height) return json({ ok: false, error: "Image dimensions could not be read." }, 422);
    if (meta.format !== ({ "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" })[mime]) return json({ ok: false, error: "The image contents do not match the selected file type." }, 415);
    const id = `media-${randomUUID()}`;
    const originalPath = `original/${id}.${extension}`;
    const derivative640 = `derived/${id}-640.webp`;
    const derivative1280 = `derived/${id}-1280.webp`;
    const small = await image.clone().resize({ width: 640, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    const large = await image.clone().resize({ width: 1280, withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
    const config = cmsConfig();
    await Promise.all([upload(config, originalPath, bytes, mime), uploadPublic(config, derivative640, small), uploadPublic(config, derivative1280, large)]);
    const publicBase = `${config.supabaseUrl}/storage/v1/object/public/${config.publicStorageBucket}`;
    for (const path of [derivative640, derivative1280]) {
      const publicResponse = await fetch(`${publicBase}/${path}`, { method: "GET", headers: { range: "bytes=0-0" }, cache: "no-store" });
      await publicResponse.body?.cancel();
      if (!publicResponse.ok) throw new Error(`Uploaded image cannot be viewed publicly (${publicResponse.status}). Check the public Storage bucket before saving this image.`);
    }
    const item = { id, type: "image", status: "draft", src: `${publicBase}/${derivative1280}`, derivatives: { webp640: `${publicBase}/${derivative640}`, webp1280: `${publicBase}/${derivative1280}` }, storage: { visibility: "public", bucket: config.publicStorageBucket, originalBucket: config.privateStorageBucket, originalPath, derivativePaths: [derivative640, derivative1280] }, width: meta.width, height: meta.height, alt, caption, credit: collaboratorLogo ? "Logo provided by collaborator" : ownedPhoto ? "Photo provided by Virsapur" : credit, ...(ownedPhoto ? { license: collaboratorLogo ? "Logo submitted with permission for Virsapur publication" : "Photograph submitted with permission for Virsapur publication", sourceUrl: `${config.supabaseUrl}/storage/v1/object/authenticated/${config.privateStorageBucket}/${originalPath}`, approvedUsage: payload.approvedUsage || (tripPhotoOwned ? "Virsapur official trip pages" : "Virsapur website publication"), productionCleared: true } : {}), focalX, focalY, createdAt: new Date().toISOString(), createdBy: session.user.id };
    const provider = createSupabaseProvider();
    const content = await provider.loadAll();
    await provider.save("media", [item, ...(content.media || [])], session.user.id);
    return json({ ok: true, item }, 201);
  } catch (error) { return handleError(error); }
} };
