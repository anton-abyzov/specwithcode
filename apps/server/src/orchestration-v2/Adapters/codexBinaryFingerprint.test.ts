// @effect-diagnostics nodeBuiltinImport:off -- Test fixture temp directories.
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import {
  CODEX_BINARY_UPDATED_REASON,
  codexBinaryReplacement,
  readCodexBinaryFingerprint,
} from "./codexBinaryFingerprint.ts";

it.effect("detects staged wrapper replacement and symlink retargeting on disk", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const tmpDir = yield* Effect.promise(() =>
      fs.mkdtemp(path.join(os.tmpdir(), "codex-fp-test-")),
    );
    try {
      const wrapperPath = path.join(tmpDir, "codex");
      yield* Effect.promise(() =>
        fs.writeFile(wrapperPath, '#!/bin/sh\nexec /releases/codex-0.172.0/bin/codex.js "$@"\n'),
      );
      const initial = yield* readCodexBinaryFingerprint(fileSystem, wrapperPath, {});
      assert.isNotNull(initial);
      const unchanged = yield* readCodexBinaryFingerprint(fileSystem, wrapperPath, {});
      assert.isNull(codexBinaryReplacement(initial, unchanged));

      // Atomic replacement of staged wrapper (same path, updated target version)
      const tempWrapper = path.join(tmpDir, ".codex-next");
      yield* Effect.promise(() =>
        fs.writeFile(tempWrapper, '#!/bin/sh\nexec /releases/codex-0.177.1/bin/codex.js "$@"\n'),
      );
      yield* Effect.promise(() => fs.rename(tempWrapper, wrapperPath));
      const updated = yield* readCodexBinaryFingerprint(fileSystem, wrapperPath, {});
      assert.strictEqual(codexBinaryReplacement(initial, updated), CODEX_BINARY_UPDATED_REASON);

      // Symlink retargeting (Homebrew / npm global bin style)
      const binDir = path.join(tmpDir, "bin");
      const v1 = path.join(tmpDir, "cellar-0.172.0");
      const v2 = path.join(tmpDir, "cellar-0.177.1");
      const linkPath = path.join(binDir, "codex");
      yield* Effect.promise(async () => {
        await fs.mkdir(binDir, { recursive: true });
        await fs.writeFile(v1, "binary-v1");
        await fs.writeFile(v2, "binary-v2");
        await fs.symlink(v1, linkPath);
      });
      const linkInitial = yield* readCodexBinaryFingerprint(fileSystem, "codex", {
        PATH: binDir,
      });
      assert.isNotNull(linkInitial);
      yield* Effect.promise(async () => {
        await fs.unlink(linkPath);
        await fs.symlink(v2, linkPath);
      });
      const linkUpdated = yield* readCodexBinaryFingerprint(fileSystem, "codex", {
        PATH: binDir,
      });
      assert.strictEqual(
        codexBinaryReplacement(linkInitial, linkUpdated),
        CODEX_BINARY_UPDATED_REASON,
      );

      // Missing binary returns null without throwing
      assert.isNull(
        yield* readCodexBinaryFingerprint(fileSystem, path.join(tmpDir, "does-not-exist"), {}),
      );
    } finally {
      yield* Effect.promise(() => fs.rm(tmpDir, { recursive: true, force: true }));
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
