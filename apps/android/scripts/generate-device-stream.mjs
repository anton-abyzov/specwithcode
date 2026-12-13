// Bundles the shared device stream transport the Expo and iPhone apps embed
// (apps/mobile/src/features/devices/device-stream.browser.ts) into one IIFE that defines
// `StudioDeviceStream`, and writes it where the Android build picks it up as an asset:
// apps/android/app/generated/device-stream/device-stream/device-stream.js (not committed).
// Same build as apps/ios/Tools/generate-device-stream.mjs.
//
// usage: node apps/android/scripts/generate-device-stream.mjs
// Needs the repository's pnpm install (Node 22). SWC_REPO_ROOT points at another checkout of
// the same repository whose node_modules to use, e.g. from a worktree without an install.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const androidRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(process.env.SWC_REPO_ROOT || path.join(androidRoot, "../.."));
const entry = path.join(repoRoot, "apps/mobile/src/features/devices/device-stream.browser.ts");
const destination = path.join(androidRoot, "app/generated/device-stream/device-stream/device-stream.js");

function fail(message) {
  console.error(`generate-device-stream: ${message}`);
  process.exit(1);
}

let build;
try {
  ({ build } = await import(pathToFileURL(path.join(repoRoot, "node_modules/vite-plus/dist/index.js")).href));
} catch {
  fail(`vite-plus is not installed. Run \`pnpm install\` in ${repoRoot} (Node 22, pnpm 11) first, or set SWC_REPO_ROOT.`);
}

const result = await build({
  configFile: false,
  root: repoRoot,
  logLevel: "silent",
  build: { write: false, target: "es2022", minify: true, lib: { entry, name: "StudioDeviceStream", formats: ["iife"] } },
}).catch((error) => fail(`bundling ${path.relative(repoRoot, entry)} failed: ${error.message}`));

const chunk = (Array.isArray(result) ? result : [result])
  .flatMap((bundle) => ("output" in bundle ? bundle.output : []))
  .find((output) => output.type === "chunk");
if (!chunk) fail("the build did not emit a script.");

const contents = `${chunk.code.trimEnd()}\n`;
await fs.mkdir(path.dirname(destination), { recursive: true });
await fs.writeFile(destination, contents);
console.error(`generate-device-stream: ${path.relative(androidRoot, destination)} (${contents.length} bytes)`);
