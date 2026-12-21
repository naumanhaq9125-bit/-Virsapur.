import { CONTENT_COLLECTIONS } from "../../content-contract.mjs";
import { createSupabaseProvider } from "../../../src/cms/providers/supabase.mjs";
import { enforceRateLimit, handleError, json, productionCmsUnavailable, requireAdmin, requireMutationProtection } from "../../../api/_lib/http.js";

const deletableCollections = new Set(["archiveCategories", "collaborators", "programmes", "stories", "projects", "people", "testimonials", "heritagePlaces", "events"]);

export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    if (request.method !== "DELETE") return json({ ok: false, error: "Method not allowed." }, 405, { allow: "DELETE" });
    requireMutationProtection(request);
    await enforceRateLimit(request, "cms-record-delete", 10, 3600);
    const session = await requireAdmin(request, ["owner"]);
    const { collection, id } = await request.json();
    if (!CONTENT_COLLECTIONS.includes(collection) || !deletableCollections.has(collection)) return json({ ok: false, error: "This content type cannot be permanently deleted here." }, 422);
    if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,159}$/.test(id)) return json({ ok: false, error: "A valid record ID is required." }, 422);

    const provider = createSupabaseProvider();
    const currentRows = await provider.request("/rest/v1/cms_records", { query: { select: "collection,id,status,data", collection: `eq.${collection}`, id: `eq.${id}`, limit: "1" } });
    const current = currentRows?.[0];
    if (!current) return json({ ok: false, error: "This record no longer exists. Refresh the Admin list." }, 404);

    const live = await provider.request("/rest/v1/cms_live_snapshots", { query: { select: "record_id", content_kind: "eq.record", collection: `eq.${collection}`, record_id: `eq.${id}`, limit: "1" } });
    if (live.length) return json({ ok: false, error: "This record is still live. Unpublish it and promote the verified removal before deleting it permanently." }, 409);
    if (collection === "events" && current.data?.scheduleType === "heritage-trip") {
      const bookings = await provider.request("/rest/v1/official_trip_bookings", { query: { select: "id", trip_id: `eq.${id}`, limit: "1" } });
      if (bookings.length) return json({ ok: false, error: "This trip has booking history and cannot be permanently deleted. Archive it to preserve booking records." }, 409);
    }

    await provider.request("/rest/v1/cms_revisions", { method: "POST", body: { collection, record_id: id, status: current.status, data: current.data, actor_id: session.user.id, reason: "permanent-delete" }, headers: { Prefer: "return=minimal" } });
    const removed = await provider.request("/rest/v1/cms_records", { method: "DELETE", query: { collection: `eq.${collection}`, id: `eq.${id}` }, headers: { Prefer: "return=representation" } });
    if (!Array.isArray(removed) || removed.length !== 1 || removed[0]?.id !== id) throw new Error("The database did not confirm deletion. Reload Admin before retrying.");
    try { await provider.request("/rest/v1/cms_audit_log", { method: "POST", body: { action: "content.permanently_deleted", actor_id: session.user.id, detail: { collection, id } }, headers: { Prefer: "return=minimal" } }); }
    catch (error) { console.error("Content was deleted but its audit entry failed.", { collection, id, message: error.message }); }
    return json({ ok: true, collection, id, message: "Record permanently deleted. Its saved revision remains available for audit." });
  } catch (error) { return handleError(error); }
} };
