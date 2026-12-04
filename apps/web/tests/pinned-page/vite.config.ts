import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";
import * as NodeFS from "node:fs";
const here = (p: string) => NodeURL.fileURLToPath(new URL(p, import.meta.url));
// The pinned page check (1626 AC-07): the transcript card's Pin button, the right panel tab,
// a restart, and a page whose attachment is gone. Asset links are fixture-only.
export default defineConfig({
  root: here("."),
  plugins: [
    {
      name: "pinned-page-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (
          ((importer?.endsWith("/HtmlRenderFrame.tsx") ||
            importer?.endsWith("/PinnedPageTab.tsx")) &&
            (source.endsWith("/assets/assetUrls") || source.endsWith("/state/filesystem"))) ||
          (importer?.endsWith("/useHtmlRenderTheme.ts") &&
            (source === "./useTheme" || source === "./useSettings"))
        )
          return here("./stubs.ts");
      },
      configureServer(server) {
        server.middlewares.use("/page.html", async (_req, res) => {
          const mod = await server.ssrLoadModule(
            here("../../../../packages/shared/src/htmlRender.ts"),
          );
          const html = NodeFS.readFileSync(
            here("../../../../docs/reports/report-example.html"),
            "utf8",
          );
          res.setHeader("Content-Type", "text/html");
          res.end(mod.injectHtmlRenderBootstrap(html));
        });
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "~": here("../../src"),
      "@specweave-studio/shared/htmlRender": here("../../../../packages/shared/src/htmlRender.ts"),
    },
  },
  server: { host: "127.0.0.1", port: 5847, strictPort: true },
});
