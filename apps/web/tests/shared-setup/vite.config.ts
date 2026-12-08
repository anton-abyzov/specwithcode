import { defineConfig, type Plugin } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";

const here = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

// The production shared model setup card over fixture stores: only the
// modules that read live app state are swapped.
function fixtureStores(): Plugin {
  const stubs: Record<string, string> = {
    "./useNamedEnvironments": here("./stubs/namedEnvironments.ts"),
    "../../state/session": here("./stubs/session.ts"),
    "../../hooks/useSettings": here("./stubs/settings.ts"),
    "./useScopedSettings": here("./stubs/scopedSettings.ts"),
  };
  return {
    name: "shared-setup-fixture-stores",
    enforce: "pre",
    resolveId(id, importer) {
      if (!importer || !/components\/settings\/SharedModelSetupCard\.tsx$/.test(importer))
        return null;
      return stubs[id] ?? null;
    },
  };
}

export default defineConfig({
  root: here("."),
  plugins: [fixtureStores(), react(), tailwindcss()],
  resolve: { alias: { "~": here("../../src") } },
  build: { outDir: "../../../../.artifacts/shared-setup/site", emptyOutDir: true },
});
