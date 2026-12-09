import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";

const here = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

// The real Accounts section of Settings > Connect admin, with the relay, the
// Usage section and the Settings frame swapped for fixtures.
export default defineConfig({
  root: here("."),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: "~/cloud/connectAdminState", replacement: here("./fakeRelay.ts") },
      { find: /^\.\/ConnectAdminUsage$/, replacement: here("./stubs.tsx") },
      { find: /^\.\/settingsLayout$/, replacement: here("./stubs.tsx") },
      { find: "~", replacement: here("../../src") },
    ],
  },
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/connect-admin-filters/site",
    emptyOutDir: true,
  },
});
