// @effect-diagnostics nodeBuiltinImport:off -- the test reads real file modes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect } from "vite-plus/test";

import { writePrivateTempFile } from "./GitManager.ts";

const scratch: string[] = [];
afterEach(() => {
  for (const folder of scratch.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});

describe("pull request body file", () => {
  it.effect("is written at mode 600 inside a private folder, under a loose umask", () =>
    Effect.gen(function* () {
      if (process.platform === "win32") return;
      const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pr-body-tmp-"));
      scratch.push(tempDir);
      const previousMask = process.umask(0o000);
      try {
        const { file, remove } = yield* writePrivateTempFile({
          tempDir,
          prefix: "studio-pr-body-",
          name: "body.md",
          contents: "Body text",
        });
        const folder = NodePath.dirname(file);
        expect(NodePath.dirname(folder)).toBe(tempDir);
        expect(NodeFS.statSync(folder).mode & 0o777).toBe(0o700);
        expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
        expect(NodeFS.readFileSync(file, "utf8")).toBe("Body text");
        yield* remove;
        expect(NodeFS.existsSync(folder)).toBe(false);
      } finally {
        process.umask(previousMask);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
