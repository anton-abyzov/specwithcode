import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const settings = NodePath.resolve(appSource, "components/settings");
const mocks = NodePath.resolve(fixture, "mocks.tsx");
// The live readers behind the first-run window; the fixture gives it a stand-in bridge instead.
const stubs = new Set(
  [
    "hooks/useSettings",
    "state/environments",
    "connection/desktopLocal",
    "studio/voiceCallSupport",
    "components/studio/VoiceSettings",
    "components/settings/LiveAgentSettings",
    "components/settings/settingsLayout",
    "teamRules/useTeamRules",
    "teamRules/teamRulesView",
    // The local speech model's host reads; the fixture hands the window a stand-in model.
    "state/entities",
    "state/query",
    "state/server",
    "state/session",
    "state/use-atom-command",
  ].map((path) => NodePath.resolve(appSource, path)),
);
// Only the window's own files read the stand-ins; anything else they pull in stays real.
const containers = new Set([
  ...["HandsWelcome.tsx", "DecisionModelSettings.tsx", "LocalSpeechModel.tsx"].map((file) =>
    NodePath.resolve(settings, file),
  ),
  NodePath.resolve(appSource, "components/sidebar/SidebarHands.tsx"),
  NodePath.resolve(appSource, "components/sidebar/useHandsOnThisMac.ts"),
  NodePath.resolve(appSource, "components/sidebar/SidebarHandsMenu.tsx"),
]);
export default defineConfig({
  root: fixture,
  plugins: [
    {
      name: "isolated-hands-welcome",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer || !containers.has(importer.split("?")[0]!)) return;
        // The sidebar menu's way into Settings: the fixture has no router, so it records the move.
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
  // Built outside the checkout: pass --outDir, e.g. --outDir /tmp/persi-hands-welcome/site.
  build: { target: "esnext", emptyOutDir: true },
});
