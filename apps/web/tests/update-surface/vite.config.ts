import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

// Settings > Machines > Updates over fictional machines (1730): no server, no desktop shell.
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const mocks = NodePath.resolve(fixture, "mocks.tsx");
// Everything that would reach a server, the router or the desktop shell reads these stand-ins.
// The update card, its pause and pre-release rows and the desktop switches stay the app's own.
const stubs = new Set(
  [
    "state/environments",
    "state/server",
    "state/session",
    "state/use-atom-command",
    "state/managedUpdates",
    "state/query",
    "state/desktopUpdate",
    "hooks/useSettings",
    "studio/machineNickname",
    "components/ServerUpdateAction",
    "components/serviceUpdateFlow",
    "components/sidebar/restartToUpdateRequests",
    "components/settings/settingsLayout",
  ].map((path) => NodePath.resolve(appSource, path)),
);
export default defineConfig({
  root: fixture,
  plugins: [
    {
      name: "isolated-update-surface",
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
    outDir: "../../../../.artifacts/update-surface/site",
    emptyOutDir: true,
  },
});
