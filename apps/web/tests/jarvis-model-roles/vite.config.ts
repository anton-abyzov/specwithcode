import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
// Who does what in Settings > Persi Jarvis. The block reads no live state, so nothing is stubbed.
export default defineConfig({
  root: fixture,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "~": appSource } },
  // Built outside the checkout: pass --outDir, e.g. --outDir /tmp/persi-jarvis-model-roles/site.
  build: { target: "esnext", emptyOutDir: true },
});
