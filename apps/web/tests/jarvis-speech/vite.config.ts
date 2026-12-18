import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const mocks = NodePath.resolve(fixture, "mocks.tsx");
// The settings row reads the environment, session and router; the fixture draws the same row
// markup without them. Jev's saved settings live in memory.
const stubs = new Set(
  [
    "hooks/useSettings",
    "components/settings/settingsLayout",
    // The local speech model's host reads; the fixture hands the row a stand-in model.
    "state/environments",
    "state/entities",
    "state/query",
    "state/server",
    "state/session",
    "state/use-atom-command",
  ].map((path) => NodePath.resolve(appSource, path)),
);
// Only these files read the stand-ins; anything else they pull in stays real.
const containers = new Set([
  ...[
    "LiveAgentSettings.tsx",
    "LiveAgentTextWindowRows.tsx",
    "SpeechBackendChoice.tsx",
    "LocalSpeechModel.tsx",
  ].map((file) => NodePath.resolve(appSource, "components/settings", file)),
  NodePath.resolve(fixture, "main.tsx"),
]);
export default defineConfig({
  root: fixture,
  plugins: [
    {
      name: "isolated-jarvis-speech",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer || !containers.has(importer.split("?")[0]!)) return;
        const target = source.startsWith("~/")
          ? NodePath.resolve(appSource, source.slice(2))
          : source.startsWith(".")
            ? NodePath.resolve(NodePath.dirname(importer), source)
            : source;
        if (stubs.has(target.replace(/\.(tsx?|jsx?)$/, ""))) return mocks;
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { "~": appSource } },
  // Built outside the checkout: pass --outDir, e.g. --outDir /tmp/persi-jarvis-speech/site.
  build: { target: "esnext", emptyOutDir: true },
});
