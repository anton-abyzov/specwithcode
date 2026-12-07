import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as NodeURL from "node:url";

const { fileURLToPath } = NodeURL;
const mock = fileURLToPath(new URL("./mocks.tsx", import.meta.url));
const shells = fileURLToPath(new URL("./shells.ts", import.meta.url));
const src = fileURLToPath(new URL("../../src/", import.meta.url));
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^~\/state\/entities$/, replacement: shells },
      { find: /^~\//, replacement: src },
      { find: /.*\/hooks\/useSettings$/, replacement: mock },
      { find: /.*\/studio\/voiceCallAudio$/, replacement: mock },
      { find: /^\.\/VoiceSettings$/, replacement: mock },
      { find: /^\.\/CoordinatorQuestionCard$/, replacement: mock },
      { find: /^\.\.\/\.\.\/env$/, replacement: mock },
      { find: /^\.\.\/env$/, replacement: mock },
    ],
  },
  build: {
    target: "esnext",
    outDir: "../../../../.artifacts/voice-finder-search",
    emptyOutDir: true,
  },
});
