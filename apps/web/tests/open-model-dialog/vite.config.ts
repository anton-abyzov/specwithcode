import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const fixture = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const appSource = NodePath.resolve(fixture, "../../src");
const mocks = NodePath.resolve(fixture, "mocks.tsx");
// What the open model dialog would ask a server for. Of each module below, the
// names listed come from mocks.tsx and everything else from the module itself.
const overrides: Record<string, readonly string[]> = {
  "hooks/useSettings": ["useEnvironmentSettings", "usePersistEnvironmentProviderInstanceMutation"],
  "state/server": ["serverEnvironment"],
  "state/session": ["useEnvironmentScope", "readEnvironmentScope"],
  "state/use-atom-command": ["useAtomCommand"],
};
const stubbed = new Map(
  Object.entries(overrides).map(([path, names]) => [NodePath.resolve(appSource, path), names]),
);
const STUB = "\0open-model-dialog:";
export default defineConfig({
  root: fixture,
  plugins: [
    {
      name: "isolated-open-model-dialog",
      enforce: "pre",
      async resolveId(source, importer) {
        // The stand-in's own imports reach the real module and the mocks.
        if (!importer || importer === mocks || importer.startsWith(STUB)) return;
        const target = source.startsWith("~/")
          ? NodePath.resolve(appSource, source.slice(2))
          : source.startsWith(".")
            ? NodePath.resolve(NodePath.dirname(importer), source)
            : source;
        const key = target.replace(/\.(tsx?|jsx?)$/, "");
        if (!stubbed.has(key)) return;
        const real = await this.resolve(source, importer, { skipSelf: true });
        if (real) return `${STUB}${real.id}`;
      },
      load(id) {
        if (!id.startsWith(STUB)) return;
        const real = id.slice(STUB.length);
        const names = stubbed.get(real.replace(/\.(tsx?|jsx?)$/, "")) ?? [];
        return [
          `export * from ${JSON.stringify(real)};`,
          `export { ${names.join(", ")} } from ${JSON.stringify(mocks)};`,
        ].join("\n");
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { "~": appSource } },
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/open-model-dialog/site",
    emptyOutDir: true,
  },
});
