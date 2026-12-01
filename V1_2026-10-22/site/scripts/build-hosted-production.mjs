import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolvePublicationBuildContext } from "../src/cms/publication-build-context.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const context = await resolvePublicationBuildContext();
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
}
