import { defineConfig, type Plugin } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const stubs = NodePath.resolve(fixture, "stubs.ts");
// The live stores the picker reads; the fixture hands it everything as props instead.
const STUBBED = ["state/server", "state/presentation", "studio/actionMachine", "hooks/useSettings"];
const stubLiveStores: Plugin = {
  name: "stub-live-stores",
  enforce: "pre",
  async resolveId(source, importer) {
    if (!importer?.startsWith(appSource) || !source.startsWith(".")) return null;
    const target = NodePath.resolve(NodePath.dirname(importer), source);
    return STUBBED.some((path) => target === NodePath.join(appSource, path)) ? stubs : null;
  },
};
export default defineConfig({
  root: fixture,
  plugins: [stubLiveStores, react(), tailwindcss()],
  resolve: { alias: { "~": appSource } },
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/model-picker-names/site",
    emptyOutDir: true,
  },
});
