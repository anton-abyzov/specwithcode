import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const mocks = NodePath.resolve(fixture, "mocks.tsx");
// The live readers behind the pill and the leaderboard; the fixture passes the views
// their state itself.
const stubs = new Set(
  [
    "hooks/useOpenChat",
    "lib/machineResourcesState",
    "state/environments",
    "state/session",
    "state/server",
    "state/use-atom-command",
    "localApi",
    "components/sidebar/SidebarWindowMachine",
    "state/entities",
    "components/settings/useSettingsProjectGroups",
    "studio/standaloneChats",
  ].map((path) => NodePath.resolve(appSource, path)),
);
const bareStubs = new Set([
  "@tanstack/react-router",
  "@specweave-studio/client-runtime/state/runtime",
]);
const containers = new Set([
  ...["MachineResourcePill.tsx", "MachineResourceLeaderboard.tsx", "OwnerActions.tsx"].map((file) =>
    NodePath.resolve(appSource, "components/machineResources", file),
  ),
  NodePath.resolve(appSource, "components/processes/LiveProcessesByWork.tsx"),
]);
export default defineConfig({
  root: fixture,
  plugins: [
    {
      name: "isolated-machine-resources",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer || !containers.has(importer.split("?")[0])) return;
        if (bareStubs.has(source)) return mocks;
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
    outDir: "../../../../.artifacts/machine-resources/site",
    emptyOutDir: true,
  },
});
