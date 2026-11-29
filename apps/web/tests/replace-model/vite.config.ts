import { defineConfig, type Plugin } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";

const here = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

// The production Replace a model dialog over fixture stores: only the modules
// that read live app state are swapped, so the dialog, Select, Radio and
// preview render as shipped.
function fixtureStores(): Plugin {
  const stubs: Record<string, string> = {
    "./useNamedEnvironments": here("./stubs/namedEnvironments.ts"),
    "../../state/session": here("./stubs/session.ts"),
    "../../state/entities": here("./stubs/entities.ts"),
    "../../hooks/useSettings": here("./stubs/settings.ts"),
    "./useScopedSettings": here("./stubs/scopedSettings.ts"),
    "../../state/server": here("./stubs/server.ts"),
    "../../state/use-atom-command": here("./stubs/atomCommand.ts"),
  };
  return {
    name: "replace-model-fixture-stores",
    enforce: "pre",
    resolveId(id, importer) {
      if (!importer || !/components\/settings\/ReplaceModelDialog\.tsx$/.test(importer))
        return null;
      return stubs[id] ?? null;
    },
  };
}

export default defineConfig({
  root: here("."),
  plugins: [fixtureStores(), react(), tailwindcss()],
  resolve: { alias: { "~": here("../../src") } },
  build: { outDir: "../../../../.artifacts/replace-model/site", emptyOutDir: true },
});
