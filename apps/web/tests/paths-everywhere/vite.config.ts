import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";

const here = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

// Only host reads and machine state are swapped; chips, the viewer, its
// not-found notice and the toasts are the app's own.
const FILE_READS = { "../files/projectFilesQueryState": here("./stubs/projectFilesQueryState.ts") };
const MACHINES = {
  "../../state/machineReach": here("./stubs/machines.ts"),
  "../../studio/machineIdentity": here("./stubs/machines.ts"),
  "../../state/environments": here("./stubs/machines.ts"),
};
const STUBS: Record<string, Record<string, string>> = {
  "/components/chat/useExistingFileLinks.ts": {
    "@specweave-studio/client-runtime/state/runtime": here("./stubs/runtime.ts"),
    "../../state/projects": here("./stubs/projects.ts"),
  },
  "/components/chat/ViewerLinkedPane.tsx": FILE_READS,
  "/components/chat/MarkdownDocumentReader.tsx": FILE_READS,
  "/components/chat/ThreadArtifacts.tsx": FILE_READS,
  "/components/chat/ArtifactViewer.tsx": FILE_READS,
  "/components/chat/fileMachines.ts": MACHINES,
};

export default defineConfig({
  root: here("."),
  plugins: [
    {
      name: "paths-everywhere-stubs",
      enforce: "pre",
      resolveId(source, importer) {
        for (const [suffix, stubs] of Object.entries(STUBS)) {
          if (importer?.endsWith(suffix) && stubs[source]) return stubs[source];
        }
        return null;
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { "~": here("../../src") } },
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/paths-everywhere/site",
    emptyOutDir: true,
  },
});
