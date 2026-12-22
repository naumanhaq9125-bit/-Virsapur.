import { isCurrentSchedule } from "../schedule-visibility.mjs";

export function prepareHostedCmsBuild(env, publicationContext) {
  if (env.VERCEL && env.PRODUCTION_CMS_ENABLED === "true") env.CMS_DATA_MODE = "production";
  if (publicationContext && (env.PRODUCTION_CMS_ENABLED !== "true" || env.CMS_DATA_MODE !== "production")) {
    throw new Error("A staged publication must build from the enabled production CMS.");
  }
}

export function assertOfficialTripArtifact(publication, manifest, whatsOnHtml, now = Date.now()) {
  if (publication?.content_kind !== "record" || publication.collection !== "events") return;
  if (publication.action !== "publish") return;
  const trip = publication.candidate_data;
  const id = String(publication.record_id || "");
  const route = `/trips/${trip?.slug || id}`;
  const routeExists = manifest.routes?.some(item => item.route === route) || false;
  const escapedId = id.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const cardExists = whatsOnHtml.includes(`data-trip-card-id="${escapedId}"`);
  if (trip?.scheduleType !== "heritage-trip") return;
  const publishedTrip = { ...trip, status: "published" };
  if (trip.demo) throw new Error(`Official trip ${id} is not eligible for the public website.`);
  if (!routeExists) throw new Error(`Official trip ${id} is missing its public trip page in the candidate website.`);
  if (isCurrentSchedule(publishedTrip, now) && !cardExists) throw new Error(`Official trip ${id} is missing from What’s On in the candidate website.`);
  if (!isCurrentSchedule(publishedTrip, now) && cardExists) throw new Error(`Official trip ${id} is still listed after its start date in the candidate website.`);
}
