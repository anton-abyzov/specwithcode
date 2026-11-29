import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";
import * as NodePath from "node:path";

const root = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const app = NodePath.resolve(root, "../../src");
const mocks = NodePath.resolve(root, "mocks.tsx");
/** App modules that reach a server or a live store; the fixture stands in for them. */
const stubs = new Set(
  [
    "state/environments",
    "state/session",
    "state/entities",
    "state/query",
    "state/device",
    "state/use-atom-command",
    "studio/projectWorkspace",
    "studio/machineNickname",
    "studio/mcpSignIn",
    "components/studio/RemoteFolderBrowser",
    "components/settings/SettingsScopeContext",
    "components/settings/useNamedEnvironments",
    "components/settings/useScopedSettings",
  ].map((path) => NodePath.resolve(app, path)),
);
const aliased = ["components/settings/", "components/device/"].map(
  (folder) => NodePath.resolve(app, folder) + NodePath.sep,
);

export default defineConfig({
  root,
  plugins: [
    {
      name: "isolated-integrations-layout",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer) return;
        // The "~" alias has already turned its imports into absolute paths here. They
        // are replaced only in the tabs and the device rows: the app's own hooks keep
        // the real stores, which are empty in a fixture.
        const target = source.startsWith(".")
          ? NodePath.resolve(NodePath.dirname(importer), source)
          : NodePath.isAbsolute(source) && aliased.some((folder) => importer.startsWith(folder))
            ? source
            : null;
        // The Preview tab asks whether it runs in the desktop app; the fixture answers.
        if (
          target?.replace(/\.(tsx?|jsx?)$/, "") === NodePath.resolve(app, "env") &&
          importer.endsWith("PreviewRecordingTab.tsx")
        )
          return NodePath.resolve(root, "desktop.ts");
        if (target && stubs.has(target.replace(/\.(tsx?|jsx?)$/, ""))) return mocks;
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { "~": app } },
  build: { outDir: "../../../../.artifacts/integrations-layout/site", emptyOutDir: true },
});
