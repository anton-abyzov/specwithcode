import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
const mock = fileURLToPath(new URL("./mocks.tsx", import.meta.url));
const src = fileURLToPath(new URL("../../src/", import.meta.url));
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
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
