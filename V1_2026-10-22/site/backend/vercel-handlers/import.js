import { createSupabaseProvider } from "../../src/cms/providers/supabase.mjs";
import { CONTENT_COLLECTIONS, CONTENT_SINGLETONS, decodeContentImportPayload, validateContentImport } from "../content-contract.mjs";
import { validateCollection } from "../../src/cms/validation.mjs";
import { enforceRateLimit, handleError, json, productionCmsUnavailable, requireAdmin, requireMutationProtection } from "../../api/_lib/http.js";

export function prepareContentImport(bundle, current) {
  const groups = validateContentImport(bundle);
  const prepared = {};
  for (const name of CONTENT_COLLECTIONS) {
    const existing = current[name] || [];
    const existingById = new Map(existing.map(record => [record.id, record]));
    const imported = groups[name].map(record => record.status === "published" && existingById.get(record.id)?.status !== "published" ? { ...record, status: "review" } : record);
    const importedIds = new Set(imported.map(record => record.id));
    prepared[name] = [...imported, ...existing.filter(record => !importedIds.has(record.id))];
    const errors = validateCollection(name, prepared[name]);
    if (errors.length) throw Object.assign(new Error(errors.join("\n")), { status: 422, errors });
  }
  return { singletons: bundle.singletons, collections: prepared, importedRecords: bundle.records.length };
}

export async function importContentBundle(bundle, { provider, actorId }) {
  // Validate the entire payload and merged content before the first write.
  const current = await provider.loadAll();
  const prepared = prepareContentImport(bundle, current);
  for (const name of CONTENT_SINGLETONS) await provider.save(name, prepared.singletons[name], actorId);
  for (const name of CONTENT_COLLECTIONS) await provider.save(name, prepared.collections[name], actorId);
  return prepared;
}

export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
    requireMutationProtection(request);
    await enforceRateLimit(request, "import", 5, 3600);
    const session = await requireAdmin(request, ["owner"]);
    let bundle;
    try { bundle = decodeContentImportPayload(await request.json()); validateContentImport(bundle); }
    catch (error) { return json({ ok: false, error: error.message }, 422); }
    const provider = createSupabaseProvider();
    const result = await importContentBundle(bundle, { provider, actorId: session.user.id });
    return json({ ok: true, message: `Imported ${result.importedRecords} working records. Newly imported published records were set to review; current records absent from the backup were retained. The public site was not changed. Review the restored content and publish explicitly when ready.` });
  } catch (error) { return handleError(error); }
} };
