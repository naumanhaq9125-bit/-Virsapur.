import { createSupabaseProvider } from "../../../src/cms/providers/supabase.mjs";
import { enforceRateLimit, handleError, json, productionCmsUnavailable, requireAdmin, requireMutationProtection } from "../../../api/_lib/http.js";
import { assertStagedDeploymentConfigured } from "../../../api/_lib/vercel.js";

export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
    requireMutationProtection(request);
    await enforceRateLimit(request, "trip-delete", 10, 3600);
    const session = await requireAdmin(request, ["owner"]);
    const { id } = await request.json();
    if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,159}$/.test(id)) return json({ ok: false, error: "A valid trip ID is required." }, 422);
    const provider = createSupabaseProvider();
    const live = await provider.request("/rest/v1/cms_live_snapshots", { query: { select: "record_id", content_kind: "eq.record", collection: "eq.events", record_id: `eq.${id}`, limit: "1" } });
    if (live.length) assertStagedDeploymentConfigured();
    const { liveRemovalRequired } = await provider.archiveOfficialTrip(id, session.user.id);
    return json({ ok: true, liveRemovalRequired, message: liveRemovalRequired ? "Trip archived. Start the live removal candidate now." : "Trip removed from the working schedule." });
  } catch (error) { return handleError(error); }
} };
