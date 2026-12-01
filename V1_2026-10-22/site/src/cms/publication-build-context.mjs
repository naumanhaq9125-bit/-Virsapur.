import { cmsConfig } from "./config.mjs";

export async function resolvePublicationBuildContext(env = process.env, fetchRequest = fetch) {
  if (!env.VERCEL_DEPLOYMENT_ID || !env.VERCEL_API_TOKEN) {
    if (!env.CMS_PUBLICATION_VERSION && !env.CMS_CONTENT_VERSION) return null;
    if (env.VERCEL) throw new Error("Hosted publication builds require VERCEL_DEPLOYMENT_ID and VERCEL_API_TOKEN.");
    if (!env.CMS_PUBLICATION_VERSION || !env.CMS_CONTENT_VERSION) throw new Error("Staged build needs both publication and content versions.");
    return { publicationVersion: env.CMS_PUBLICATION_VERSION, contentVersion: env.CMS_CONTENT_VERSION };
  }
  delete env.CMS_PUBLICATION_VERSION;
  delete env.CMS_CONTENT_VERSION;
  const config = cmsConfig(env);
  const team = config.vercelTeamId ? `?teamId=${encodeURIComponent(config.vercelTeamId)}` : "";
  let response;
  try {
    response = await fetchRequest(`https://api.vercel.com/v13/deployments/${encodeURIComponent(env.VERCEL_DEPLOYMENT_ID)}${team}`, {
      headers: { authorization: `Bearer ${config.vercelToken}` },
      signal: AbortSignal.timeout(5000)
    });
  } catch {
    console.warn("Could not inspect Vercel deployment metadata; building current live content.");
    return null;
  }
  if (!response.ok) {
    console.warn(`Could not inspect Vercel deployment metadata (${response.status}); building current live content.`);
    return null;
  }
  const deployment = await response.json();
  if (deployment.id !== env.VERCEL_DEPLOYMENT_ID) throw new Error("Deployment metadata does not match this build.");
  const publicationVersion = deployment.meta?.virsapurPublicationVersion;
  const contentVersion = deployment.meta?.virsapurContentVersion;
  if (!publicationVersion && !contentVersion) return null;
  if (!/^[0-9a-f-]{36}$/i.test(publicationVersion || "") || !/^[0-9a-f]{64}$/i.test(contentVersion || "")) throw new Error("Staged deployment metadata is incomplete.");
  env.CMS_PUBLICATION_VERSION = publicationVersion;
  env.CMS_CONTENT_VERSION = contentVersion;
  return { publicationVersion, contentVersion };
}
