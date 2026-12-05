// @effect-diagnostics nodeBuiltinImport:off - mkfifo and FileHandle wrappers test non-blocking opens and bounded chunked reads
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as EffectVitest from "@effect/vitest";
import { describe, expect, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";

import {
  classifyIgnored,
  isRebuildableBuildOutputDir,
  onlyRebuildableIgnores,
  readVerifiedRegularFile,
  verifyPrunableDependencyDir,
  verifyPrunableDependencyDirWithSnapshot,
  verifyRebuildableBuildOutput,
  verifyTreeSnapshotUnchanged,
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
  EffectVitest.it.effect(
    "rejects backslash-bearing paths in build-output, tsbuildinfo, and dependency checks",
    () =>
      withTempRoot(({ root, writeFile }) =>
        Effect.gen(function* () {
          expect(isRebuildableBuildOutputDir("notes\\dist/")).toBe(false);
          expect(isRebuildableBuildOutputDir("apps\\web\\dist/")).toBe(false);
          expect(isRebuildableBuildOutputDir("foo\\dist/")).toBe(false);
          if (HostProcessPlatform.defaultValue() !== "win32") {
            yield* writeFile("notes\\dist/notes.txt", "keep");
            yield* writeFile("apps\\web\\node_modules/pkg/index.js", "module.exports = 1;");
            expect(
              yield* Effect.promise(() =>
                onlyRebuildableIgnores(root, "notes\\dist/\0apps\\web\\node_modules/\0"),
              ),
            ).toBe(false);
            const classified = yield* Effect.promise(() =>
              classifyIgnored(root, ["notes\\dist/", "apps\\web\\node_modules/"]),
            );
            expect(classified.other).toEqual(["notes.txt", "index.js"]);
          }
          expect(
            yield* Effect.promise(() => onlyRebuildableIgnores(root, "a\\b.tsbuildinfo\0")),
          ).toBe(false);
          expect(
            yield* Effect.promise(() => onlyRebuildableIgnores(root, "apps\\web\\node_modules/\0")),
          ).toBe(false);
        }),
      ),
  );
});

const EXPO_ROOT_CERT_PEM =
  "-----BEGIN CERTIFICATE-----\n" +
  "MIIDmTCCAoGgAwIBAgIJHWx235MgyLC8MA0GCSqGSIb3DQEBCwUAMHsxHjAcBgNV\n" +
  "BAMTFUV4cG8gUm9vdCBDZXJ0aWZpY2F0ZTELMAkGA1UEBhMCVVMxEzARBgNVBAgT\n" +
  "CkNhbGlmb3JuaWExEjAQBgNVBAcTCVBhbG8gQWx0bzENMAsGA1UEChMERXhwbzEU\n" +
  "MBIGA1UECxMLRW5naW5lZXJpbmcwHhcNMjIwMzAxMDEzODU5WhcNNDIwMzAxMDEz\n" +
  "ODU5WjB7MR4wHAYDVQQDExVFeHBvIFJvb3QgQ2VydGlmaWNhdGUxCzAJBgNVBAYT\n" +
  "AlVTMRMwEQYDVQQIEwpDYWxpZm9ybmlhMRIwEAYDVQQHEwlQYWxvIEFsdG8xDTAL\n" +
  "BgNVBAoTBEV4cG8xFDASBgNVBAsTC0VuZ2luZWVyaW5nMIIBIjANBgkqhkiG9w0B\n" +
  "AQEFAAOCAQ8AMIIBCgKCAQEAvqB9ve0b8EVnwSMKlwrkI+DAJiI5eNFYzV+ho8vl\n" +
  "3JAtSDJGlOatFq7HE0MRev7JO/u/wsECNwQb6NvtE5qmkb1wXwHszlfID0jn2lZT\n" +
  "KfMOgMTD20VWJ5v4EQeMy5ei8A2+giCrDrOGzpiRQ5+Abg6HrYtMoJhehOpeKB83\n" +
  "GsK9QhzHI3U45Bl9+JDAyqQ+Clgm+wdVkoEobq45quR5RnbtffGhAVIOPfXf0O1t\n" +
  "+GqNI4gFFHTHiIIBHqSVNu2QycE1mvssQdHfqSkWS+8CpvgelxYdXX4CKby4+BTB\n" +
  "2kTVR9014okIUvnccRvbYJ8oUMojJ1mEyAG3UKs1NDvy0wIDAQABoyAwHjAMBgNV\n" +
  "HRMEBTADAQH/MA4GA1UdDwEB/wQEAwIBBjANBgkqhkiG9w0BAQsFAAOCAQEAbpvM\n" +
  "5M6lMdkoaDMamOIRU7SMWFRRYspGIgNmyHNl7kgiIvKQwuOCpMnIYowIb1F+PDdO\n" +
  "Z3kM93c5Aj/gHGPuVe6Nt1K/o/+8D8AQkN2KOfkTaksG9ElNNIUU/7fQ9FzW0xrn\n" +
  "9v6+s5RYThJGQYRU2HrEmPE3uUCfXYwSa7d2FousmxznNsMrU7YPVkL+aCMjtku2\n" +
  "Zs77nzsMNS99uPmy6418yjx4YnoZy4mSMpdI1/2WYMT+6EomLKCiDs/hRLO9cBTr\n" +
  "KCvMkzreu82yIEzqFMPwtzV/cVzw015zDZsB/PecOFLtYxIVW4+X69hVLKrYMoeQ\n" +
  "VSNm7MGC1VmveZSjuw==\n" +
  "-----END CERTIFICATE-----\n";

describe("verifyPrunableDependencyDir", () => {
  EffectVitest.it.effect(
    "accepts clean node_modules with exact allowlisted fixtures and fails closed on arbitrary secrets, tampering, and aborts",
    () =>
      withTempRoot(({ root, fs, path, writeFile }) =>
        Effect.gen(function* () {
          const clean = path.join(root, "clean-nm");
          yield* writeFile("clean-nm/pkg/index.js", "module.exports = 1;");
          // Published SDKs ship `credentials/` directories and exact allowlisted fixtures.
          yield* writeFile("clean-nm/sdk/lib/credentials/index.js", "module.exports = {};");
          yield* writeFile(
            "clean-nm/expo-updates/package.json",
            JSON.stringify({ name: "expo-updates" }),
          );
          yield* writeFile(
            "clean-nm/expo-updates/android/src/main/certificates/expo-root.pem",
            EXPO_ROOT_CERT_PEM,
          );
          yield* fs.symlink("../pkg/index.js", path.join(clean, ".bin-link"));
          const snapshot = yield* Effect.promise((signal) =>
            verifyPrunableDependencyDirWithSnapshot(clean, signal),
          );
          expect(snapshot).not.toBeNull();
          expect(
            yield* Effect.promise((signal) => verifyTreeSnapshotUnchanged(snapshot!, signal)),
          ).toBe(true);

          // Mutating the tree (adding a file or altering an allowlisted fixture) invalidates the snapshot.
          yield* writeFile("clean-nm/pkg/.env", "SECRET=1");
          expect(
            yield* Effect.promise((signal) => verifyTreeSnapshotUnchanged(snapshot!, signal)),
          ).toBe(false);
          yield* fs.remove(path.join(clean, "pkg", ".env"));

          // Non-directory / symlinked root fails closed.
          yield* fs.symlink(clean, path.join(root, "symlink-nm"));
          expect(
            yield* Effect.promise((signal) =>
              verifyPrunableDependencyDir(path.join(root, "symlink-nm"), signal),
            ),
          ).toBe(false);

          expect(
            yield* Effect.promise(() => verifyPrunableDependencyDir(clean, AbortSignal.abort())),
          ).toBe(false);

          // Tampered allowlisted fixture or wrong package manifest fails closed.
          yield* writeFile(
            "nm-tampered/expo-updates/package.json",
            JSON.stringify({ name: "expo-updates" }),
          );
          yield* writeFile(
            "nm-tampered/expo-updates/android/src/main/certificates/expo-root.pem",
            `${EXPO_ROOT_CERT_PEM}\n`,
          );
          expect(
            yield* Effect.promise((signal) =>
              verifyPrunableDependencyDir(path.join(root, "nm-tampered"), signal),
            ),
          ).toBe(false);

          yield* writeFile(
            "nm-wrong-pkg/expo-updates/package.json",
            JSON.stringify({ name: "other-pkg" }),
          );
          yield* writeFile(
            "nm-wrong-pkg/expo-updates/android/src/main/certificates/expo-root.pem",
            EXPO_ROOT_CERT_PEM,
          );
          expect(
            yield* Effect.promise((signal) =>
              verifyPrunableDependencyDir(path.join(root, "nm-wrong-pkg"), signal),
            ),
          ).toBe(false);

          // Symlinked fixture at an allowlisted path fails closed.
          yield* writeFile("outside-cert.pem", EXPO_ROOT_CERT_PEM);
          yield* writeFile(
            "nm-sym-fixture/expo-updates/package.json",
            JSON.stringify({ name: "expo-updates" }),
          );
          yield* fs.makeDirectory(
            path.join(root, "nm-sym-fixture/expo-updates/android/src/main/certificates"),
            { recursive: true },
          );
          yield* fs.symlink(
            path.join(root, "outside-cert.pem"),
            path.join(
              root,
              "nm-sym-fixture/expo-updates/android/src/main/certificates/expo-root.pem",
            ),
          );
          expect(
            yield* Effect.promise((signal) =>
              verifyPrunableDependencyDir(path.join(root, "nm-sym-fixture"), signal),
            ),
          ).toBe(false);

          const blockedFiles = [
            "nm-arbitrary-pem/expo/test-fixture.pem",
            "nm-env/pkg/.env",
            "nm-env-local/pkg/.env.local",
            "nm-key/pkg/private.key",
            "nm-npmrc/pkg/.npmrc",
            "nm-git-creds/pkg/.git-credentials",
            "nm-id-rsa/pkg/id_rsa",
            "nm-creds-bare/pkg/credentials",
            "nm-creds-json/pkg/credentials.json",
            "nm-secrets-yaml/pkg/secrets.yaml",
            "nm-secret-txt/pkg/secret.txt",
            "nm-token-json/pkg/token.json",
            "nm-token-txt/pkg/token.txt",
            "nm-password-txt/pkg/password.txt",
            "nm-passwords-json/pkg/passwords.json",
            "nm-client-secret/pkg/client_secret_app.json",
            "nm-service-account/pkg/service-account.json",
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

          // Top-level and nested node_modules holding secrets or nested repos fail closed in
          // both whole-worktree classification (`classifyIgnored`) and orphan checks (`onlyRebuildableIgnores`).
          yield* writeFile("node_modules/pkg/.env", "TOKEN=keep");
          expect(yield* Effect.promise(() => classifyIgnored(root, ["node_modules/"]))).toEqual({
            other: ["node_modules"],
            media: [],
          });
          expect(yield* Effect.promise(() => onlyRebuildableIgnores(root, "node_modules/\0"))).toBe(
            false,
          );

          yield* writeFile("scratch-ignored/node_modules/pkg/credentials.json", "{}");
          expect(yield* Effect.promise(() => classifyIgnored(root, ["scratch-ignored/"]))).toEqual({
            other: ["node_modules"],
            media: [],
          });

          // A POSIX FIFO at an allowlisted package's package.json or fixture path must fail
          // closed immediately without blocking past an abort deadline.
          if (HostProcessPlatform.defaultValue() !== "win32") {
            const fifoManifestRoot = path.join(root, "nm-fifo-manifest");
            const fifoManifestPkg = path.join(fifoManifestRoot, "expo-updates");
            yield* writeFile(
              "nm-fifo-manifest/expo-updates/android/src/main/certificates/expo-root.pem",
              EXPO_ROOT_CERT_PEM,
            );
            NodeChildProcess.execFileSync("mkfifo", [path.join(fifoManifestPkg, "package.json")]);
            const fifoManifestResult = yield* Effect.promise(() =>
              verifyPrunableDependencyDirWithSnapshot(fifoManifestRoot, AbortSignal.timeout(2_000)),
            );
            expect(fifoManifestResult).toBeNull();

            const fifoFixtureRoot = path.join(root, "nm-fifo-fixture");
            const fifoFixtureDir = path.join(
              fifoFixtureRoot,
              "expo-updates",
              "android",
              "src",
              "main",
              "certificates",
            );
            yield* writeFile(
              "nm-fifo-fixture/expo-updates/package.json",
              JSON.stringify({ name: "expo-updates" }),
            );
            yield* fs.makeDirectory(fifoFixtureDir, { recursive: true });
            NodeChildProcess.execFileSync("mkfifo", [path.join(fifoFixtureDir, "expo-root.pem")]);
            const fifoFixtureResult = yield* Effect.promise(() =>
              verifyPrunableDependencyDirWithSnapshot(fifoFixtureRoot, AbortSignal.timeout(2_000)),
            );
            expect(fifoFixtureResult).toBeNull();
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

  EffectVitest.it.effect(
    "readVerifiedRegularFile caps bytes read on a growing file and stops on mid-read abort",
    () =>
      withTempRoot(({ path, writeFile }) =>
        Effect.gen(function* () {
          const limit = 128 * 1024;
          const manifestPath = yield* writeFile("growing-package.json", '{"name":"expo-updates"}');
          const origOpen = NodeFSP.open.bind(NodeFSP);

          // 1) File grows to 8 MiB right after fstat: read stops at limit + 1 bytes instead of allocating 8 MiB.
          let totalBytesRead = 0;
          const growingOpen = (async (targetPath, flags) => {
            const handle = await origOpen(targetPath, flags);
            if (String(targetPath) !== manifestPath) return handle;
            const origStat = handle.stat.bind(handle);
            const origRead = handle.read.bind(handle);
            let grew = false;
            handle.stat = (async (...args: Parameters<typeof origStat>) => {
              const stat = await origStat(...args);
              if (!grew) {
                grew = true;
                await NodeFSP.appendFile(manifestPath, "x".repeat(8 * 1024 * 1024));
              }
              return stat;
            }) as typeof handle.stat;
            handle.read = (async (...args: Parameters<typeof origRead>) => {
              const result = await origRead(...args);
              totalBytesRead += result.bytesRead;
              return result;
            }) as typeof handle.read;
            return handle;
          }) as typeof NodeFSP.open;
          const growingResult = yield* Effect.promise(() =>
            readVerifiedRegularFile(manifestPath, limit, new AbortController().signal, growingOpen),
          );
          expect(growingResult).toBeNull();
          expect(totalBytesRead).toBe(limit + 1);

          // 2) Aborting mid-read stops before reading the rest of the file.
          const abortPath = path.join(path.dirname(manifestPath), "abort-mid-read.json");
          yield* Effect.promise(() => NodeFSP.writeFile(abortPath, "y".repeat(64 * 1024)));
          const controller = new AbortController();
          let abortReads = 0;
          const abortOpen = (async (targetPath, flags) => {
            const handle = await origOpen(targetPath, flags);
            if (String(targetPath) !== abortPath) return handle;
            const origRead = handle.read.bind(handle);
            handle.read = (async (...args: Parameters<typeof origRead>) => {
              const result = await origRead(...args);
              abortReads += 1;
              controller.abort();
              return result;
            }) as typeof handle.read;
            return handle;
          }) as typeof NodeFSP.open;
          const abortResult = yield* Effect.promise(() =>
            readVerifiedRegularFile(abortPath, limit, controller.signal, abortOpen),
          );
          expect(abortResult).toBeNull();
          expect(abortReads).toBe(1);
        }),
      ),
  );

  EffectVitest.it.effect(
    "readVerifiedRegularFile rejects same-size in-place rewrite after EOF and verifyTreeSnapshotUnchanged rechecks fixture digests",
    () =>
      withTempRoot(({ path, root, writeFile }) =>
        Effect.gen(function* () {
          const pemPath = yield* writeFile(
            "nm-same-size/expo-updates/android/src/main/certificates/expo-root.pem",
            EXPO_ROOT_CERT_PEM,
          );
          yield* writeFile(
            "nm-same-size/expo-updates/package.json",
            JSON.stringify({ name: "expo-updates" }),
          );
          const origOpen = NodeFSP.open.bind(NodeFSP);

          // 1) Same-size in-place rewrite after EOF and before endStat must fail closed.
          let rewrote = false;
          const rewriteAfterEofOpen = (async (targetPath, flags) => {
            const handle = await origOpen(targetPath, flags);
            if (String(targetPath) !== pemPath) return handle;
            const origRead = handle.read.bind(handle);
            handle.read = (async (...args: Parameters<typeof origRead>) => {
              const result = await origRead(...args);
              if (result.bytesRead === 0 && !rewrote) {
                rewrote = true;
                const writer = await origOpen(pemPath, "r+");
                try {
                  const before = await writer.stat();
                  await writer.write(
                    Buffer.from("Z".repeat(Buffer.byteLength(EXPO_ROOT_CERT_PEM))),
                    0,
                    Buffer.byteLength(EXPO_ROOT_CERT_PEM),
                    0,
                  );
                  await NodeFSP.utimes(
                    pemPath,
                    before.atimeMs / 1000 + 2,
                    before.mtimeMs / 1000 + 2,
                  );
                } finally {
                  await writer.close();
                }
              }
              return result;
            }) as typeof handle.read;
            return handle;
          }) as typeof NodeFSP.open;

          const rewrittenRead = yield* Effect.promise(() =>
            readVerifiedRegularFile(pemPath, 64 * 1024, undefined, rewriteAfterEofOpen),
          );
          expect(rewrote).toBe(true);
          expect(rewrittenRead).toBeNull();

          // 2) Even if stat timestamps matched (e.g., coarse filesystem clocks), contentSha256 catches tampered fixtures.
          yield* Effect.promise(() => NodeFSP.writeFile(pemPath, EXPO_ROOT_CERT_PEM));
          const snapshot = yield* Effect.promise(() =>
            verifyPrunableDependencyDirWithSnapshot(
              path.join(root, "nm-same-size"),
              new AbortController().signal,
            ),
          );
          expect(snapshot).not.toBeNull();
          const pemEntry = snapshot!.find((entry) => entry.path.endsWith("expo-root.pem"));
          expect(pemEntry?.contentSha256).toBeTruthy();
          expect(
            yield* Effect.promise(() =>
              verifyTreeSnapshotUnchanged([{ ...pemEntry!, contentSha256: "0".repeat(64) }]),
            ),
          ).toBe(false);
        }),
      ),
  );

  EffectVitest.it.effect(
    "verifyTreeSnapshotUnchanged bounds directory reads on grown directories and stops on mid-stream abort",
    () =>
      withTempRoot(({ path, root, writeFile }) =>
        Effect.gen(function* () {
          yield* writeFile("grown-nm/pkg-a/index.js", "export const a = 1;\n");
          yield* writeFile("grown-nm/pkg-b/index.js", "export const b = 2;\n");
          const nmRoot = path.join(root, "grown-nm");
          const snapshot = yield* Effect.promise(() =>
            verifyPrunableDependencyDirWithSnapshot(nmRoot, new AbortController().signal),
          );
          expect(snapshot).not.toBeNull();
          const rootEntry = snapshot!.find((entry) => entry.entryCount === 2);
          expect(rootEntry).toBeDefined();

          // Grow the directory to 129 entries; verification must stop at entryCount + 1 (3 reads).
          for (let i = 0; i < 127; i += 1) {
            yield* writeFile(`grown-nm/extra-${i}.js`, "x");
          }
          const origOpenDir = NodeFSP.opendir.bind(NodeFSP);
          let grownReads = 0;
          const countingOpenDir = (async (targetPath, options) => {
            const dir = await origOpenDir(targetPath, options);
            const origRead = dir.read.bind(dir);
            dir.read = (async () => {
              grownReads += 1;
              return origRead();
            }) as typeof dir.read;
            return dir;
          }) as typeof NodeFSP.opendir;

          const grownValid = yield* Effect.promise(() =>
            verifyTreeSnapshotUnchanged([rootEntry!], undefined, countingOpenDir),
          );
          expect(grownValid).toBe(false);
          // Even if lstat mtimeNs didn't change on a coarse clock, the streaming read stops at entryCount + 1.
          const latestStat = yield* Effect.promise(() =>
            NodeFSP.lstat(rootEntry!.path, { bigint: true }),
          );
          grownReads = 0;
          const grownSameClockValid = yield* Effect.promise(() =>
            verifyTreeSnapshotUnchanged(
              [
                {
                  ...rootEntry!,
                  mtimeNs: latestStat.mtimeNs,
                  ctimeNs: latestStat.ctimeNs,
                },
              ],
              undefined,
              countingOpenDir,
            ),
          );
          expect(grownSameClockValid).toBe(false);
          expect(grownReads).toBe(3);

          // Mid-stream abort must stop immediately after the first read.
          const abortRoot = path.join(root, "abort-nm");
          for (let i = 0; i < 12; i += 1) {
            yield* writeFile(`abort-nm/file-${i}.js`, "x");
          }
          const abortSnapshot = yield* Effect.promise(() =>
            verifyPrunableDependencyDirWithSnapshot(abortRoot, new AbortController().signal),
          );
          expect(abortSnapshot).not.toBeNull();
          const abortEntry = abortSnapshot!.find((entry) => entry.entryCount === 12);
          expect(abortEntry).toBeDefined();
          const controller = new AbortController();
          let abortReads = 0;
          const abortOpenDir = (async (targetPath, options) => {
            const dir = await origOpenDir(targetPath, options);
            const origRead = dir.read.bind(dir);
            dir.read = (async () => {
              abortReads += 1;
              controller.abort();
              return origRead();
            }) as typeof dir.read;
            return dir;
          }) as typeof NodeFSP.opendir;
          const abortValid = yield* Effect.promise(() =>
            verifyTreeSnapshotUnchanged([abortEntry!], controller.signal, abortOpenDir),
          );
          expect(abortValid).toBe(false);
          expect(abortReads).toBe(1);
        }),
      ),
  );
});
