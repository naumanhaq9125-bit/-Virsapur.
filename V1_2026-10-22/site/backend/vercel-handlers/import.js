import { createSupabaseProvider } from "../../src/cms/providers/supabase.mjs";
import { CONTENT_COLLECTIONS, CONTENT_SINGLETONS, decodeContentImportPayload, validateContentImport } from "../content-contract.mjs";
import { validateCollection } from "../../src/cms/validation.mjs";
import { enforceRateLimit, handleError, json, productionCmsUnavailable, requireAdmin, requireMutationProtection } from "../../api/_lib/http.js";
export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
    requireMutationProtection(request);
    await enforceRateLimit(request, "import", 5, 3600);
    const session = await requireAdmin(request, ["owner"]);
    let bundle, groups;
    try { bundle = decodeContentImportPayload(await request.json()); groups = validateContentImport(bundle); }
    catch (error) { return json({ ok: false, error: error.message }, 422); }
    const provider = createSupabaseProvider();
    const current = await provider.loadAll();
    const prepared = {};
    for (const name of CONTENT_COLLECTIONS) {
      const existing = current[name] || [];
      const existingById = new Map(existing.map(record => [record.id, record]));
      const imported = groups[name].map(record => record.status === "published" && existingById.get(record.id)?.status !== "published" ? { ...record, status: "review" } : record);
      const importedIds = new Set(imported.map(record => record.id));
      prepared[name] = [...imported, ...existing.filter(record => !importedIds.has(record.id))];
      const errors = validateCollection(name, prepared[name]);
      if (errors.length) return json({ ok: false, errors }, 422);
    }
    for (const name of CONTENT_SINGLETONS) await provider.save(name, bundle.singletons[name], session.user.id);
    for (const name of CONTENT_COLLECTIONS) await provider.save(name, prepared[name], session.user.id);
    return json({ ok: true, message: `Imported ${bundle.records.length} working records. New published records were set to review; existing records absent from the backup were retained. Published snapshots were not redeployed. Review changes and use Publish explicitly.` });
  } catch (error) { return handleError(error); }
} };
