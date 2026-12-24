import assert from "node:assert/strict";
import { createSupabaseProvider } from "../src/cms/providers/supabase.mjs";
import { readFile } from "node:fs/promises";

const trip = { id: "trip-qa", title: "QA trip", scheduleType: "heritage-trip", status: "published", registrationState: "open" };
let bookings = [{ id: "booking-qa" }], live = [{ record_id: trip.id }], writes = [];
const provider = createSupabaseProvider({
  config: { productionCmsEnabled: true, supabaseUrl: "https://supabase.example", supabaseSecretKey: "qa-secret" },
  fetch: async (input, options = {}) => {
    const url = new URL(input), path = url.pathname, method = options.method || "GET";
    if (method === "GET" && path.endsWith("/cms_records")) return Response.json([{ collection: "events", id: trip.id, status: trip.status, data: { ...trip } }]);
    if (method === "GET" && path.endsWith("/official_trip_bookings")) return Response.json(bookings);
    if (method === "GET" && path.endsWith("/cms_live_snapshots")) return Response.json(live);
    writes.push({ path, method, body: JSON.parse(options.body) });
    if(method==="PATCH"&&path.endsWith("/cms_records")){Object.assign(trip,JSON.parse(options.body).data);return Response.json([{id:trip.id,status:trip.status,data:{...trip}}]);}
    return Response.json([]);
  }
});

await assert.rejects(provider.archiveOfficialTrip(trip.id, "owner-qa"), /booking history/);
assert.equal(writes.length, 0, "Trips with bookings must remain unchanged.");

bookings = [];
assert.deepEqual(await provider.archiveOfficialTrip(trip.id, "owner-qa"), { liveRemovalRequired: true });
assert.equal(writes.filter(item => item.path.endsWith("/cms_revisions")).length, 1);
const patch = writes.find(item => item.path.endsWith("/cms_records"));
assert.equal(patch.body.status, "archived");
assert.equal(patch.body.data.registrationState, "cancelled");
assert.equal(patch.body.data.status, "archived");

trip.status = "archived";
writes = [];
live = [];
assert.deepEqual(await provider.archiveOfficialTrip(trip.id, "owner-qa"), { liveRemovalRequired: false });
assert.equal(writes.length, 0, "Retrying an archived trip must not create another revision.");

const studioSource = await readFile(new URL("../studio/studio.js", import.meta.url), "utf8");
assert.match(studioSource, /current\.status==="archived"\?"Unarchive trip":"Archive trip"/, "Archived trips must expose Unarchive when selected.");
assert.match(studioSource, /status:restoring\?"draft":"archived"/);
assert.match(studioSource, /restoring\?\{registrationState:"draft"\}:\{\}/, "Restored trips must remain unavailable until deliberately configured and published.");
assert.match(studioSource, /if\(!restoring\)showRemovedOfficialTrips=true/, "Archiving a trip must leave it visible for immediate restore.");
for (const [label, selector] of [["content", "archiveButton.textContent=current.status===\"archived\"?\"Unarchive\":\"Archive\""], ["categories", "current.status===\"archived\"?\"Unarchive\":\"Archive\""], ["collaborators", "current.status===\"archived\"?\"Unarchive\":\"Archive\""], ["people", "current.status===\"archived\"?\"Unarchive profile\":\"Archive profile\""]]) {
  assert.ok(studioSource.includes(selector), `${label} editor must show Unarchive only for an archived selection.`);
}
console.log("Official trip and CMS archive checks passed: booking guard, archive, restore-as-draft controls, live removal signal, retry.");
