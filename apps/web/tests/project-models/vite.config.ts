import { defineConfig, type Plugin } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const here = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));
const appSource = here("../../src");
const stubs = here("./stubs.tsx");
const rowChrome = here("../reviewer-order/stubs/settingsLayout.tsx");

// Project settings > Models as shipped: the page, its part rows, the
// three-way review choice, the track editor and the real write and reset
// plans. Only the stores they read are swapped for fixture machines, and the
// three editors that need a live server (limits, review depth, advisor) are
// short stand-ins, shown only after their Customize button is pressed.
const stubbed = new Map<string, string>(
  [
    "components/settings/SettingsScopeContext",
    "components/settings/useScopedSettings",
    "components/settings/ProviderLimitSettings",
    "components/settings/AdversarialReviewSettings",
    "components/settings/AdvisorSettings",
    "components/settings/FoldedSettingsSection",
    "state/environments",
    "state/server",
    "state/use-atom-command",
    "confirmDialog",
  ].map((path) => [NodePath.resolve(appSource, path), stubs]),
);
stubbed.set(NodePath.resolve(appSource, "components/settings/settingsLayout"), rowChrome);

function fixtureStores(): Plugin {
  return {
    name: "project-models-fixture-stores",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || importer.includes("/tests/")) return null;
      if (!importer.startsWith(appSource)) return null;
      if (source === "@tanstack/react-router")
        return /(ModelTracksSettings|ThreadModelModeSetting)\.tsx$/.test(importer)
          ? here("../reviewer-order/stubs/router.ts")
          : null;
      if (!source.startsWith(".") && !source.startsWith("~/")) return null;
      const target = source.startsWith("~/")
        ? NodePath.resolve(appSource, source.slice(2))
        : NodePath.resolve(NodePath.dirname(importer), source);
      const key = target.replace(/\.(tsx?|jsx?)$/, "");
      const editor = /(ModelTracksSettings|ThreadModelModeSetting)\.tsx$/.test(importer);
      // The row chrome stub re-exports from the real file, so only these importers get it.
      if (key.endsWith("components/settings/settingsLayout")) return editor ? rowChrome : null;
      // Live server atoms: swapped only where the track editor reads them.
      if (/\/state\/(environments|server|use-atom-command)$/.test(key))
        return editor ? stubs : null;
      return stubbed.get(key) ?? null;
    },
  };
}

export default defineConfig({
  root: here("."),
  plugins: [fixtureStores(), react(), tailwindcss()],
  resolve: { alias: { "~": appSource } },
  build: { outDir: "../../../../.artifacts/project-models/site", emptyOutDir: true },
});
