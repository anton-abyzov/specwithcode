import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";

const here = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

// Only the viewer's entry point is swapped; the frame, its wrapper, link script and relay are real.
// The alias may already have turned `~/lib/openInFront` into an absolute path.
const OPEN_IN_FRONT = /(?:^~|\/src)\/lib\/openInFront(?:\.ts)?$/;

export default defineConfig({
  root: here("."),
  plugins: [
    {
      name: "file-links-stubs",
      enforce: "pre",
      resolveId(source, importer) {
        return importer?.endsWith("/components/files/BrowserDocumentFrame.tsx") &&
          OPEN_IN_FRONT.test(source)
          ? here("./stubs/openInFront.ts")
          : null;
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { "~": here("../../src") } },
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/file-links/site",
    emptyOutDir: true,
  },
});
