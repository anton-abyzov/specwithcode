import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

// The real provider cards and Tracks page over fictional providers (1804): no server, no accounts.
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const mocks = NodePath.resolve(fixture, "mocks.tsx");
// Everything that would reach a server, the router or the desktop shell reads these stand-ins.
const stubs = new Set(
  [
    "state/environments",
    "state/server",
    "state/use-atom-command",
    "localApi",
    "components/settings/SettingsScopeContext",
    "components/settings/useScopedSettings",
    "components/settings/settingsLayout",
    "components/chat/ProviderModelPicker",
  ].map((path) => NodePath.resolve(appSource, path)),
);
export default defineConfig({
  root: fixture,
  plugins: [
    {
      name: "isolated-model-usage-cards",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer || importer === mocks) return;
        if (source === "@tanstack/react-router") return mocks;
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
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/model-usage-cards/site",
    emptyOutDir: true,
  },
});
