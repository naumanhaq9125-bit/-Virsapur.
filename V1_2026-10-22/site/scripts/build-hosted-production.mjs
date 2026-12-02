import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolvePublicationBuildContext } from "../src/cms/publication-build-context.mjs";
import { prepareHostedCmsBuild, assertOfficialTripArtifact } from "../src/cms/publication-artifact.mjs";
import { createSupabaseProvider } from "../src/cms/providers/supabase.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const context = await resolvePublicationBuildContext();
prepareHostedCmsBuild(process.env, context);
if (context) console.log(`Building Virsapur publication candidate ${context.publicationVersion}.`);

for (const args of [
  ["build.mjs", "--mode=production"],
  ["qa.mjs", "--mode=production"],
  ["scripts/security-qa.mjs"]
]) {
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env: process.env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", value => resolve(value ?? 1));
  });
  if (code !== 0) process.exit(code);
  if (args[0] === "build.mjs" && context) {
    const publication = await createSupabaseProvider().publicationVersion(context.publicationVersion);
    if (!publication || publication.content_version !== context.contentVersion) throw new Error("The candidate CMS publication version does not match this build.");
    const output = new URL("../dist-production/", import.meta.url);
    const manifest = JSON.parse(await readFile(new URL("route-manifest.json", output), "utf8"));
    const whatsOnHtml = await readFile(new URL("whats-on/index.html", output), "utf8");
    assertOfficialTripArtifact(publication, manifest, whatsOnHtml);
  }
}
