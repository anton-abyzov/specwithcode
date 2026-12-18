import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
// The real Persi Jarvis first-call hint and steps, anchored to a stand-in launcher button.
// Built outside the checkout: pass --outDir, e.g. --outDir /tmp/persi-first-call/site.
export default defineConfig({
  root: fixture,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "~": appSource } },
  build: { target: "esnext", emptyOutDir: true },
});
