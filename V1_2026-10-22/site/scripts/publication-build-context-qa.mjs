import assert from "node:assert/strict";
import { resolvePublicationBuildContext } from "../src/cms/publication-build-context.mjs";
import { verifyDeploymentContentVersion } from "../api/_lib/vercel.js";

const deploymentId = "dpl_qa-candidate";
const publicationVersion = "69f7ab39-9d8d-4d56-9c6a-c20e5d4d59dd";
const contentVersion = "a".repeat(64);
const env = { VERCEL_DEPLOYMENT_ID: deploymentId, VERCEL_API_TOKEN: "test-token", VERCEL_TEAM_ID: "team_test" };
const context = await resolvePublicationBuildContext(env, async (url, options) => {
  assert.match(url, /\/v13\/deployments\/dpl_qa-candidate\?teamId=team_test$/);
  assert.equal(options.headers.authorization, "Bearer test-token");
  return { ok: true, json: async () => ({ id: deploymentId, meta: { virsapurPublicationVersion: publicationVersion, virsapurContentVersion: contentVersion } }) };
});
assert.deepEqual(context, { publicationVersion, contentVersion });
assert.equal(env.CMS_PUBLICATION_VERSION, publicationVersion);
assert.equal(env.CMS_CONTENT_VERSION, contentVersion);

const normal = { VERCEL_DEPLOYMENT_ID: deploymentId, VERCEL_API_TOKEN: "test-token", CMS_PUBLICATION_VERSION: publicationVersion, CMS_CONTENT_VERSION: contentVersion };
assert.equal(await resolvePublicationBuildContext(normal, async () => ({ ok: true, json: async () => ({ id: deploymentId, meta: {} }) })), null);
assert.equal(normal.CMS_PUBLICATION_VERSION, undefined);
assert.equal(normal.CMS_CONTENT_VERSION, undefined);
await assert.rejects(() => resolvePublicationBuildContext({ VERCEL_DEPLOYMENT_ID: deploymentId, VERCEL_API_TOKEN: "test-token" }, async () => ({ ok: true, json: async () => ({ id: deploymentId, meta: { virsapurPublicationVersion: publicationVersion } }) })), /metadata is incomplete/);
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async (url, options) => {
    assert.match(url, /^https:\/\/candidate-123\.vercel\.app\/\?virsapur-release-check=/);
    assert.equal(options.redirect, "manual");
    return { ok: true, text: async () => `<html><meta name="virsapur-content-version" content="${contentVersion}"></html>` };
  };
  assert.equal(await verifyDeploymentContentVersion("candidate-123.vercel.app", contentVersion, 1), true);
  await assert.rejects(() => verifyDeploymentContentVersion("example.com", contentVersion, 1), /URL is invalid/);
} finally { globalThis.fetch = originalFetch; }
console.log("Publication build context checks passed.");
