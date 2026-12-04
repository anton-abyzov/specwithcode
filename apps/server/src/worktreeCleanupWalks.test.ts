import * as NodeServices from "@effect/platform-node/NodeServices";
import * as EffectVitest from "@effect/vitest";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";

import {
  classifyIgnored,
  isRebuildableBuildOutputDir,
  onlyRebuildableIgnores,
  verifyPrunableDependencyDir,
  verifyRebuildableBuildOutput,
} from "./worktreeCleanupWalks.ts";

const withTempRoot = <A, E>(
  body: (ctx: {
    readonly root: string;
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly writeFile: (rel: string, content?: string) => Effect.Effect<string>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "worktree-walks-" });
      const writeFile = (rel: string, content = "x") =>
        Effect.gen(function* () {
          const full = path.join(root, rel);
          yield* fs.makeDirectory(path.dirname(full), { recursive: true });
          yield* fs.writeFileString(full, content);
          return full;
        }).pipe(Effect.orDie);
      return yield* body({ root, fs, path, writeFile });
    }),
  ).pipe(Effect.provide(NodeServices.layer));

describe("isRebuildableBuildOutputDir", () => {
  it("matches strictly allowlisted build output directories only", () => {
    for (const allowed of [
      "dist/",
      "apps/web/dist/",
      "apps/desktop/dist-electron/",
      "docs-site/.astro/",
      ".build/",
      "packages/native/.build/",
      ".generated/",
      "packages/contracts/.generated/",
      "plugins/specweave/lib/",
      "repositories/anton-abyzov/specweave/plugins/specweave/lib/",
    ]) {
      expect(isRebuildableBuildOutputDir(allowed), allowed).toBe(true);
    }

    for (const blocked of [
      "dist",
      "build/",
      "apps/web/build/",
      ".artifacts/",
      "apps/web/.artifacts/",
      ".artifacts/dist/",
      "reports/dist/",
      ".specweave/dist/",
      ".env/dist/",
      ".env.local/dist/",
      ".git/dist/",
      "reports/plugins/demo/lib/",
      "lib/",
      "src/lib/",
      "plugins/a/b/lib/",
      "reports/",
      ".cache/",
      "dist/sub/",
    ]) {
      expect(isRebuildableBuildOutputDir(blocked), blocked).toBe(false);
    }
  });
});

describe("verifyRebuildableBuildOutput & classifyIgnored", () => {
  EffectVitest.it.effect(
    "accepts clean build outputs including compiled secret-named assets, plain .map files, and relative internal symlinks",
    () =>
      withTempRoot(({ root, fs, path, writeFile }) =>
        Effect.gen(function* () {
          yield* writeFile("apps/web/dist/index.html", "<html></html>");
          yield* writeFile("apps/web/dist/assets/useSecretsGate-D8a91c.js", "export {};");
          yield* writeFile("apps/web/dist/assets/useSecretsGate-D8a91c.js.map", "{}");
          yield* writeFile("apps/web/dist/assets/token.map", "{}");
          yield* writeFile("apps/web/dist/assets/credentials-manager.d.ts", "export type X = 1;");
          yield* writeFile("apps/web/dist/assets/favicon.png", "png");
          yield* writeFile("apps/web/dist/assets/chime.mp3", "mp3");
          yield* writeFile("apps/desktop/dist-electron/main.cjs", "module.exports = {};");
          yield* writeFile("docs/.astro/types.d.ts", "export {};");
          yield* writeFile(".generated/schema.js", "export {};");
          yield* writeFile("plugins/specweave/lib/index.js", "export {};");
          yield* writeFile(".build/arm64-apple-macosx/debug/App", "bin");
          // SwiftPM creates relative internal symlinks inside `.build/`.
          yield* fs.symlink("arm64-apple-macosx/debug", path.join(root, ".build", "debug"));
          yield* writeFile("tsconfig.tsbuildinfo", "{}");

          const entries = [
            "apps/web/dist/",
            "apps/desktop/dist-electron/",
            "docs/.astro/",
            ".generated/",
            "plugins/specweave/lib/",
            ".build/",
            "tsconfig.tsbuildinfo",
          ];
          const result = yield* Effect.promise(() => classifyIgnored(root, entries));
          expect(result).toEqual({ other: [], media: [] });
          expect(
            yield* Effect.promise(() => onlyRebuildableIgnores(root, `${entries.join("\0")}\0`)),
          ).toBe(true);
        }),
      ),
  );

  EffectVitest.it.effect(
    "fails closed on .env, keys, non-code secret files, nested repos, forbidden subdirs, and bad symlinks",
    () =>
      withTempRoot(({ root: outside, writeFile: writeOutside }) =>
        Effect.gen(function* () {
          const outsideFile = yield* writeOutside("outside.txt", "keep");

          const cases: ReadonlyArray<{
            readonly name: string;
            readonly setup: (ctx: {
              readonly root: string;
              readonly fs: FileSystem.FileSystem;
              readonly path: Path.Path;
              readonly writeFile: (rel: string, content?: string) => Effect.Effect<string>;
            }) => Effect.Effect<void, PlatformError>;
          }> = [
            {
              name: ".env inside dist",
              setup: ({ writeFile }) =>
                writeFile("dist/.env.local", "SECRET=1").pipe(Effect.asVoid),
            },
            {
              name: "private key inside dist",
              setup: ({ writeFile }) => writeFile("dist/cert.pem", "key").pipe(Effect.asVoid),
            },
            {
              name: "non-code secrets.json inside dist",
              setup: ({ writeFile }) => writeFile("dist/secrets.json", "{}").pipe(Effect.asVoid),
            },
            {
              name: "nested .git dir inside dist",
              setup: ({ writeFile }) =>
                writeFile("dist/sub/.git/HEAD", "ref: refs/heads/main").pipe(Effect.asVoid),
            },
            {
              name: "nested .git file inside dist",
              setup: ({ writeFile }) =>
                writeFile("dist/sub/.git", "gitdir: /tmp/x").pipe(Effect.asVoid),
            },
            {
              name: "nested bare repo inside dist",
              setup: ({ root, fs, path, writeFile }) =>
                Effect.gen(function* () {
                  yield* writeFile("dist/bare/HEAD", "ref: refs/heads/main");
                  yield* fs.makeDirectory(path.join(root, "dist/bare/objects"), {
                    recursive: true,
                  });
                  yield* fs.makeDirectory(path.join(root, "dist/bare/refs"), { recursive: true });
                }),
            },
            {
              name: "reports subdir inside dist",
              setup: ({ writeFile }) =>
                writeFile("dist/reports/out.txt", "report").pipe(Effect.asVoid),
            },
            {
              name: ".specweave subdir inside dist",
              setup: ({ writeFile }) =>
                writeFile("dist/.specweave/spec.md", "spec").pipe(Effect.asVoid),
            },
            {
              name: ".artifacts subdir inside dist",
              setup: ({ writeFile }) =>
                writeFile("dist/.artifacts/keep.bin", "data").pipe(Effect.asVoid),
            },
            {
              name: ".env subdir inside dist",
              setup: ({ writeFile }) =>
                writeFile("dist/.env.d/val.txt", "secret").pipe(Effect.asVoid),
            },
            {
              name: "self-pointing symlink inside dist",
              setup: ({ root, fs, path }) =>
                Effect.gen(function* () {
                  yield* fs.makeDirectory(path.join(root, "dist"), { recursive: true });
                  yield* fs.symlink(".", path.join(root, "dist/self"));
                }),
            },
            {
              name: "escaping relative symlink inside dist",
              setup: ({ root, fs, path, writeFile }) =>
                Effect.gen(function* () {
                  yield* writeFile("escape.txt", "keep");
                  yield* fs.makeDirectory(path.join(root, "dist"), { recursive: true });
                  yield* fs.symlink("../escape.txt", path.join(root, "dist/link.js"));
                }),
            },
            {
              name: "absolute symlink inside dist (even pointing inside dist)",
              setup: ({ root, fs, path, writeFile }) =>
                Effect.gen(function* () {
                  const inner = yield* writeFile("dist/real.js", "export {};");
                  yield* fs.symlink(inner, path.join(root, "dist/abs.js"));
                }),
            },
            {
              name: "broken symlink inside dist",
              setup: ({ root, fs, path }) =>
                Effect.gen(function* () {
                  yield* fs.makeDirectory(path.join(root, "dist"), { recursive: true });
                  yield* fs.symlink("missing.js", path.join(root, "dist/dangling.js"));
                }),
            },
            {
              name: "symlink replacing dist itself",
              setup: ({ root, fs, path }) => fs.symlink(outside, path.join(root, "dist")),
            },
            {
              name: "symlink to external file inside dist",
              setup: ({ root, fs, path }) =>
                Effect.gen(function* () {
                  yield* fs.makeDirectory(path.join(root, "dist"), { recursive: true });
                  yield* fs.symlink(outsideFile, path.join(root, "dist/out.js"));
                }),
            },
          ];

          for (const tc of cases) {
            yield* withTempRoot((ctx) =>
              Effect.gen(function* () {
                yield* tc.setup(ctx);
                expect(
                  yield* Effect.promise(() => verifyRebuildableBuildOutput(ctx.root, "dist/")),
                  tc.name,
                ).toBe(false);
                const classified = yield* Effect.promise(() =>
                  classifyIgnored(ctx.root, ["dist/"]),
                );
                expect(classified.other, tc.name).toEqual(["dist"]);
                expect(
                  yield* Effect.promise(() => onlyRebuildableIgnores(ctx.root, "dist/\0")),
                  tc.name,
                ).toBe(false);
              }),
            );
          }
        }),
      ),
  );

  EffectVitest.it.effect("fails closed when build output exceeds the entry budget", () =>
    withTempRoot(({ root, writeFile }) =>
      Effect.gen(function* () {
        for (let i = 0; i < 6; i += 1) yield* writeFile(`dist/f${i}.js`, "x");
        expect(
          yield* Effect.promise(() =>
            verifyRebuildableBuildOutput(root, "dist/", { remaining: 5 }),
          ),
        ).toBe(false);
        expect(yield* Effect.promise(() => classifyIgnored(root, ["dist/"], 5))).toEqual({
          other: ["dist"],
          media: [],
        });
        expect(yield* Effect.promise(() => onlyRebuildableIgnores(root, "dist/\0", 5))).toBe(false);
      }),
    ),
  );

  EffectVitest.it.effect("fails closed on unreadable build subdirectories", () =>
    withTempRoot(({ root, fs, path, writeFile }) =>
      Effect.gen(function* () {
        if (process.getuid?.() === 0) return;
        const locked = path.join(root, "dist/locked");
        yield* writeFile("dist/locked/index.js", "x");
        yield* fs.chmod(locked, 0o000);
        yield* Effect.gen(function* () {
          expect(yield* Effect.promise(() => verifyRebuildableBuildOutput(root, "dist/"))).toBe(
            false,
          );
          expect(yield* Effect.promise(() => classifyIgnored(root, ["dist/"]))).toEqual({
            other: ["dist"],
            media: [],
          });
        }).pipe(Effect.ensuring(fs.chmod(locked, 0o755).pipe(Effect.ignore)));
      }),
    ),
  );

  EffectVitest.it.effect(
    "keeps .artifacts, arbitrary lib/, secret *.tsbuildinfo, and preserves reports/*.tsbuildinfo as evidence",
    () =>
      withTempRoot(({ root, fs, path, writeFile }) =>
        Effect.gen(function* () {
          yield* writeFile(".artifacts/data.bin", "x");
          yield* writeFile(".artifacts/dist/index.js", "export {};");
          yield* writeFile("lib/index.js", "x");
          yield* writeFile("real.txt", "keep");
          yield* fs.symlink("real.txt", path.join(root, "evil.tsbuildinfo"));
          yield* writeFile(".env.tsbuildinfo", "SECRET=1");
          yield* writeFile("reports/local.tsbuildinfo", "report");

          const classified = yield* Effect.promise(() =>
            classifyIgnored(root, [
              ".artifacts/",
              ".artifacts/dist/",
              "lib/",
              "evil.tsbuildinfo",
              ".env.tsbuildinfo",
              "reports/local.tsbuildinfo",
            ]),
          );
          expect(classified.other).toEqual([
            "data.bin",
            "index.js",
            "index.js",
            "index.js",
            "evil.tsbuildinfo",
            ".env.tsbuildinfo",
          ]);
          expect(classified.media.map((file) => file.relative)).toEqual([
            path.join("reports", "local.tsbuildinfo"),
          ]);
          expect(yield* Effect.promise(() => onlyRebuildableIgnores(root, ".artifacts/\0"))).toBe(
            false,
          );
          expect(
            yield* Effect.promise(() => onlyRebuildableIgnores(root, ".artifacts/dist/\0")),
          ).toBe(false);
          expect(yield* Effect.promise(() => onlyRebuildableIgnores(root, "lib/\0"))).toBe(false);
          expect(
            yield* Effect.promise(() => onlyRebuildableIgnores(root, "evil.tsbuildinfo\0")),
          ).toBe(false);
          expect(
            yield* Effect.promise(() => onlyRebuildableIgnores(root, ".env.tsbuildinfo\0")),
          ).toBe(false);
          expect(
            yield* Effect.promise(() =>
              onlyRebuildableIgnores(root, "reports/local.tsbuildinfo\0"),
            ),
          ).toBe(false);
        }),
      ),
  );
});

describe("verifyPrunableDependencyDir", () => {
  EffectVitest.it.effect(
    "accepts clean node_modules and fails closed on nested repos, secrets, and aborts",
    () =>
      withTempRoot(({ root, fs, path, writeFile }) =>
        Effect.gen(function* () {
          const clean = path.join(root, "clean-nm");
          yield* writeFile("clean-nm/pkg/index.js", "module.exports = 1;");
          yield* fs.symlink("../pkg/index.js", path.join(clean, ".bin-link"));
          expect(
            yield* Effect.promise((signal) => verifyPrunableDependencyDir(clean, signal)),
          ).toBe(true);

          expect(
            yield* Effect.promise(() => verifyPrunableDependencyDir(clean, AbortSignal.abort())),
          ).toBe(false);

          const blockedFiles = [
            "nm-env/pkg/.env",
            "nm-env-local/pkg/.env.local",
            "nm-key/pkg/private.pem",
            "nm-npmrc/pkg/.npmrc",
            "nm-git/pkg/.git/HEAD",
            "nm-env-dir/pkg/.env.d/val.txt",
          ];
          for (const rel of blockedFiles) {
            yield* writeFile(rel, "secret");
            const top = path.join(root, rel.split("/")[0]!);
            expect(
              yield* Effect.promise(() =>
                verifyPrunableDependencyDir(top, new AbortController().signal),
              ),
              rel,
            ).toBe(false);
          }

          yield* writeFile("nm-bare/repo/HEAD", "ref: refs/heads/main");
          yield* fs.makeDirectory(path.join(root, "nm-bare/repo/objects"), { recursive: true });
          yield* fs.makeDirectory(path.join(root, "nm-bare/repo/refs"), { recursive: true });
          expect(
            yield* Effect.promise(() =>
              verifyPrunableDependencyDir(path.join(root, "nm-bare"), new AbortController().signal),
            ),
          ).toBe(false);
        }),
      ),
  );
});
