import assert from "node:assert/strict";
import { prepareHostedCmsBuild, assertOfficialTripArtifact } from "../src/cms/publication-artifact.mjs";
import { createSupabaseProvider } from "../src/cms/providers/supabase.mjs";
import { createHostedMemberHandlers } from "../backend/hosted-members.mjs";

const env = { VERCEL: "1", PRODUCTION_CMS_ENABLED: "true", CMS_DATA_MODE: "local" };
prepareHostedCmsBuild(env, null);
assert.equal(env.CMS_DATA_MODE, "production", "Hosted CMS builds must read Supabase, even if a stale local mode is configured.");
assert.throws(() => prepareHostedCmsBuild({ VERCEL: "1", PRODUCTION_CMS_ENABLED: "false", CMS_DATA_MODE: "local" }, { publicationVersion: "test" }), /enabled production CMS/);

const publication = {
  content_kind: "record", collection: "events", record_id: "official-trip-123", action: "publish",
  candidate_data: { id: "official-trip-123", slug: "lahore-trip", status: "published", scheduleType: "heritage-trip", start: "2026-12-03T20:41", end: "2026-12-05T20:41" }
};
const manifest = { routes: [{ route: "/trips/lahore-trip" }] };
const html = '<article data-trip-card-id="official-trip-123" data-record></article>';
const now = Date.parse("2026-12-02T15:00:00Z");
assert.doesNotThrow(() => assertOfficialTripArtifact(publication, manifest, html, now));
assert.throws(() => assertOfficialTripArtifact(publication, { routes: [] }, html, now), /missing its public trip page/);
assert.throws(() => assertOfficialTripArtifact(publication, manifest, html, Date.parse("2026-12-03T00:00:00Z")), /still listed after its start date/, "A trip is removed from the schedule as soon as its Pakistan start day begins.");
assert.throws(() => assertOfficialTripArtifact(publication, manifest, "", now), /missing from What’s On/);
assert.doesNotThrow(() => assertOfficialTripArtifact({ ...publication, candidate_data: { ...publication.candidate_data, status: "draft" } }, manifest, html, now), "A verified publication action supersedes legacy draft JSON status.");
assert.throws(() => assertOfficialTripArtifact({ ...publication, candidate_data: { ...publication.candidate_data, demo: true } }, manifest, html, now), /not eligible/);
assert.doesNotThrow(() => assertOfficialTripArtifact(publication, manifest, "", Date.parse("2026-12-06T15:00:00Z")), "Past trips retain their detail page but leave What’s On.");

const liveVersion = { id: "candidate-123", state: "live", action: "publish", content_kind: "record", collection: "events", record_id: "official-trip-123", content_version: "version-123" };
const config = { productionCmsEnabled: true, supabaseUrl: "https://supabase.example", supabaseSecretKey: "test-secret" };
function promotionProvider(snapshotVersion) {
  return createSupabaseProvider({ config, fetch: async input => {
    const path = new URL(input).pathname;
    const value = path.endsWith("/rpc/promote_cms_publication") ? [liveVersion]
      : path.endsWith("/cms_live_snapshots") ? [{ content_version: snapshotVersion }]
      : null;
    return new Response(value === null ? null : JSON.stringify(value), { status: path.endsWith("/cms_audit_log") ? 201 : 200 });
  } });
}
assert.equal((await promotionProvider(liveVersion.content_version).promotePublication(liveVersion.id, "owner-1")).state, "live");
await assert.rejects(() => promotionProvider("stale-version").promotePublication(liveVersion.id, "owner-1"), /snapshot does not match/);

const legacyTrip = { ...publication.candidate_data, status: "draft", start: new Date(Date.now() + 7 * 86400000).toISOString(), end: new Date(Date.now() + 9 * 86400000).toISOString(), registrationState: "open", capacity: 4 };
const legacyFetch = async input => {
  const url = new URL(input);
  const value = url.pathname.endsWith("/cms_live_snapshots")
    ? url.searchParams.get("content_kind") === "eq.record" ? [{ collection: "events", record_id: legacyTrip.id, data: legacyTrip }] : []
    : url.pathname.endsWith("/rpc/official_trip_seats_used") ? 0 : [];
  return new Response(JSON.stringify(value), { status: 200 });
};
const liveProvider = createSupabaseProvider({ config, fetch: legacyFetch });
assert.equal((await liveProvider.loadAll({ publishedOnly: true })).events[0].status, "published", "A live snapshot must render as published despite legacy draft JSON status.");
const bookingHandlers = createHostedMemberHandlers({ env: { PRODUCTION_CMS_ENABLED: "true", TRIP_BOOKINGS_ENABLED: "true", SUPABASE_URL: config.supabaseUrl, SUPABASE_SECRET_KEY: config.supabaseSecretKey }, rateLimit: async () => {}, fetcher: legacyFetch });
const availability = await bookingHandlers.tripBooking(new Request(`https://site.example/api/trip-bookings?tripId=${legacyTrip.id}`));
assert.equal(availability.status, 200, "A live trip with legacy draft JSON status must allow availability checks.");
assert.equal((await availability.json()).availableSeats, 4);
console.log("Hosted publication artifact checks passed.");
