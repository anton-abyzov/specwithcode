import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const mocks = NodePath.resolve(fixture, "mocks.tsx");
// The live readers behind the views; the fixture passes each view its state itself.
const stubs = new Set(
  [
    "state/entities",
    "state/query",
    "state/session",
    "studio/projectWorkspace",
    "studio/shellModel",
    "components/studio/shell/ModelBadge",
    "rpc/atomRegistry",
  ].map((path) => NodePath.resolve(appSource, path)),
);
const stubPackages = new Set(["@specweave-studio/client-runtime/state/runtime"]);
// Only the views' own files read the stand-ins; anything else they pull in stays real.
const containers = new Set(
  ["components/chat/SkillsUsedMenu.tsx", "components/studio/board/BoardIncrementSkills.tsx"].map(
    (path) => NodePath.resolve(appSource, path),
  ),
);
export default defineConfig({
  root: fixture,
  plugins: [
    {
      name: "isolated-skills-used",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer || !containers.has(importer.split("?")[0]!)) return;
        if (stubPackages.has(source)) return mocks;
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
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/skills-used/site",
    emptyOutDir: true,
  },
});
