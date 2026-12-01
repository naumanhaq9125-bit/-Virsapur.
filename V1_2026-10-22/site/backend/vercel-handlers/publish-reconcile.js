import { createSupabaseProvider } from "../../src/cms/providers/supabase.mjs";
import { cmsConfig } from "../../src/cms/config.mjs";
import { getExactDeployment, promoteExactDeployment, verifyDeploymentContentVersion, verifyProductionContentVersion } from "../../api/_lib/vercel.js";
import { enforceRateLimit, handleError, json, productionCmsUnavailable, requireAdmin, requireMutationProtection } from "../../api/_lib/http.js";

export default { async fetch(request) {
  const unavailable = productionCmsUnavailable(); if (unavailable) return unavailable;
  try {
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
    requireMutationProtection(request);
    await enforceRateLimit(request, "promote-reconcile", 10, 3600);
    const session = await requireAdmin(request, ["owner"]);
    const { jobId, retry = false } = await request.json();
    if (!jobId) return json({ ok: false, error: "A publishing job is required." }, 422);
    const provider = createSupabaseProvider();
    const job = await provider.publishJob(jobId);
    if (!job || job.state !== "promotion_uncertain" || !job.deployment_id) return json({ ok: false, error: "This job does not need reconciliation." }, 409);
    const version = await provider.publicationVersion(job.publication_version_id);
    if (!version || version.state !== "promotion_uncertain" || version.deployment_id !== job.deployment_id || version.content_version !== job.content_version) return json({ ok: false, error: "The uncertain version does not match this deployment." }, 409);
    const deployment = await getExactDeployment(job.deployment_id);
    if (deployment.id !== job.deployment_id || (deployment.readyState || deployment.state) !== "READY") return json({ ok: false, error: "The exact candidate deployment is not READY." }, 409);
    if (!await verifyDeploymentContentVersion(deployment.url, version.content_version)) {
      const origin = cmsConfig().siteOrigin;
      if (!origin) return json({ ok: false, error: "SITE_ORIGIN is required to reconcile this publication." }, 503);
      const liveDeployment = await getExactDeployment(new URL(origin).hostname);
      if (liveDeployment.id === deployment.id) return json({ ok: false, error: "This candidate is assigned to the Production domain but has no publication marker. Restore a known-good deployment in Vercel before clearing the publishing lock." }, 409);
      const error = "Candidate has no publication marker and is not assigned to the Production domain.";
      await provider.updatePublishJob(job.id, { state: "failed", error, updated_at: new Date().toISOString() });
      await provider.updatePublicationVersion(version.id, { state: "failed", error });
      return json({ ok: true, message: "The unversioned candidate is not live. The blocked job was cleared; you can publish the saved trip again.", job: await provider.publishJob(job.id) });
    }
    let live = await verifyProductionContentVersion(version.content_version, 2);
    if (!live && retry) {
      try { await promoteExactDeployment(job.deployment_id); }
      catch (error) {
        if (!await verifyProductionContentVersion(version.content_version, 2)) throw error;
      }
      live = await verifyProductionContentVersion(version.content_version);
    }
    if (!live) return json({ ok: false, error: "The exact candidate is valid but the Production domain is still serving another deployment. The job remains locked." }, 409);
    await provider.updatePublicationVersion(version.id, { state: "verified", error: null });
    let publication;
    try {
      publication = await provider.promotePublication(version.id, session.user.id);
    } catch (error) {
      await provider.updatePublicationVersion(version.id, { state: "promotion_uncertain", error: error.message });
      throw error;
    }
    const currentJob = await provider.publishJob(job.id);
    return json({ ok: true, message: "Production and the CMS snapshot now match the verified deployment.", job: currentJob, publication });
  } catch (error) { return handleError(error); }
} };
