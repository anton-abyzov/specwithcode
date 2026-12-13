// @effect-diagnostics nodeBuiltinImport:off - tests simulate concurrent OS-level mutations inside async probeOpenFiles callbacks.
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as EffectVitest from "@effect/vitest";
import { describe, expect } from "@effect/vitest";
import { GitCommandError } from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import { retireOrphanWorktree } from "./worktreeCleanupRemoval.ts";
import { onlyRebuildableIgnoresWithSnapshot } from "./worktreeCleanupWalks.ts";

const layerGit = GitVcsDriver.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-retire-orphan-" })),
  Layer.provideMerge(NodeServices.layer),
);

const withGitWorktree = <A, E>(
  body: (ctx: {
    readonly git: GitVcsDriver.GitVcsDriver["Service"];
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly platform: NodeJS.Platform;
    readonly mainCheckout: string;
    readonly worktreePath: string;
    readonly target: string;
  }) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const git = yield* GitVcsDriver.GitVcsDriver;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const platform = yield* HostProcessPlatform;
      const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "retire-orphan-" });
      const mainCheckout = path.join(tempRoot, "repo");
      yield* fs.makeDirectory(mainCheckout, { recursive: true });
      yield* git.execute({
        operation: "test.init",
        cwd: mainCheckout,
        args: ["init", "-b", "main"],
      });
      yield* git.execute({
        operation: "test.user",
        cwd: mainCheckout,
        args: ["config", "user.email", "test@example.com"],
      });
      yield* git.execute({
        operation: "test.name",
        cwd: mainCheckout,
        args: ["config", "user.name", "Test"],
      });
      yield* fs.writeFileString(path.join(mainCheckout, ".gitignore"), "dist/\n.env\n");
      yield* fs.writeFileString(path.join(mainCheckout, "README.md"), "hello\n");
      yield* fs.makeDirectory(path.join(mainCheckout, "src"), { recursive: true });
      yield* fs.writeFileString(
        path.join(mainCheckout, "src", "index.js"),
        "export const ok = 1;\n",
      );
      yield* git.execute({ operation: "test.add", cwd: mainCheckout, args: ["add", "."] });
      yield* git.execute({
        operation: "test.commit",
        cwd: mainCheckout,
        args: ["commit", "-m", "init"],
      });
      const worktreePath = path.join(tempRoot, "wt-orphan");
      yield* git.execute({
        operation: "test.wtAdd",
        cwd: mainCheckout,
        args: ["worktree", "add", "-b", "feature/orphan", worktreePath, "main"],
      });
      const target = path.join(tempRoot, ".wt-orphan.retiring-test");
      return yield* body({ git, fs, path, platform, mainCheckout, worktreePath, target });
    }).pipe(Effect.provide(layerGit)),
  );

describe("retireOrphanWorktree", () => {
  EffectVitest.it.effect("removes a clean verified orphan worktree without force", () =>
    withGitWorktree(({ git, fs, path, platform, mainCheckout, worktreePath, target }) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(path.join(worktreePath, "dist"), { recursive: true });
        yield* fs.writeFileString(path.join(worktreePath, "dist", "bundle.js"), "console.log(1);");

        const removed = yield* retireOrphanWorktree({
          git,
          fs,
          mainCheckout,
          worktreePath,
          target,
          platform,
          stillSafe: Effect.succeed(true),
          probeOpenFiles: async () => [],
          verifyMoved: (movedTarget) =>
            Effect.promise(async (signal) => {
              const snapshot = await onlyRebuildableIgnoresWithSnapshot(
                movedTarget,
                "dist/\0",
                undefined,
                signal,
              );
              return snapshot === null ? null : { snapshot, requireVerifiedHolders: true };
            }),
        });

        expect(removed).toBe(true);
        expect(yield* fs.exists(worktreePath)).toBe(false);
        expect(yield* fs.exists(target)).toBe(false);
      }),
    ),
  );

  EffectVitest.it.effect("rolls back to the original path when git worktree remove refuses", () =>
    withGitWorktree(({ git, fs, path, platform, mainCheckout, worktreePath, target }) =>
      Effect.gen(function* () {
        const refusingGit: GitVcsDriver.GitVcsDriver["Service"] = {
          ...git,
          removeWorktree: () =>
            Effect.fail(
              new GitCommandError({
                operation: "test.removeWorktree",
                command: "git worktree remove",
                cwd: mainCheckout,
                detail: "contains modified or untracked files",
              }),
            ),
        };

        const exit = yield* Effect.exit(
          retireOrphanWorktree({
            git: refusingGit,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async () => [],
            verifyMoved: () => Effect.succeed({ snapshot: [], requireVerifiedHolders: false }),
          }),
        );

        expect(exit._tag).toBe("Failure");
        expect(yield* fs.exists(path.join(worktreePath, "README.md"))).toBe(true);
        expect(yield* fs.exists(target)).toBe(false);
      }),
    ),
  );

  EffectVitest.it.effect(
    "rolls back when a late holder is detected or a file mutates during probeOpenFiles",
    () =>
      withGitWorktree(({ git, fs, path, platform, mainCheckout, worktreePath, target }) =>
        Effect.gen(function* () {
          yield* fs.makeDirectory(path.join(worktreePath, "dist"), { recursive: true });
          yield* fs.writeFileString(path.join(worktreePath, "dist", "bundle.js"), "ok");

          // 1) Late holder detected after verifyMoved restores the worktree.
          const holderRemoved = yield* retireOrphanWorktree({
            git,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async () => ["vim"],
            verifyMoved: (movedTarget) =>
              Effect.promise(async (signal) => {
                const snapshot = await onlyRebuildableIgnoresWithSnapshot(
                  movedTarget,
                  "dist/\0",
                  undefined,
                  signal,
                );
                return snapshot === null ? null : { snapshot, requireVerifiedHolders: true };
              }),
          });
          expect(holderRemoved).toBe(false);
          expect(yield* fs.exists(path.join(worktreePath, "dist", "bundle.js"))).toBe(true);
          expect(yield* fs.exists(target)).toBe(false);

          // 2) Late .env written inside dist/ during probeOpenFiles invalidates the snapshot and rolls back.
          const raceRemoved = yield* retireOrphanWorktree({
            git,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async (dir) => {
              await NodeFSP.writeFile(path.join(dir, "dist", ".env"), "SECRET=keep");
              return [];
            },
            verifyMoved: (movedTarget) =>
              Effect.promise(async (signal) => {
                const snapshot = await onlyRebuildableIgnoresWithSnapshot(
                  movedTarget,
                  "dist/\0",
                  undefined,
                  signal,
                );
                return snapshot === null ? null : { snapshot, requireVerifiedHolders: true };
              }),
          });
          expect(raceRemoved).toBe(false);
          expect(yield* fs.exists(path.join(worktreePath, "dist", ".env"))).toBe(true);
          expect(yield* fs.exists(target)).toBe(false);

          // 3) Late .env written inside dist/ during recheckGit (where `--directory`
          // would still emit `dist/\0`) is caught by the post-Git snapshot check and rolled back.
          yield* fs.remove(path.join(worktreePath, "dist", ".env"));
          const duringGitRemoved = yield* retireOrphanWorktree({
            git,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async () => [],
            verifyMoved: (movedTarget) =>
              Effect.promise(async (signal) => {
                const snapshot = await onlyRebuildableIgnoresWithSnapshot(
                  movedTarget,
                  "dist/\0",
                  undefined,
                  signal,
                );
                return snapshot === null
                  ? null
                  : {
                      snapshot,
                      requireVerifiedHolders: true,
                      recheckGit: Effect.promise(async () => {
                        await NodeFSP.writeFile(
                          path.join(movedTarget, "dist", ".env"),
                          "GIT_WINDOW=keep",
                        );
                        return true;
                      }),
                    };
              }),
          });
          expect(duringGitRemoved).toBe(false);
          expect(yield* fs.exists(path.join(worktreePath, "dist", ".env"))).toBe(true);
          expect(yield* fs.exists(target)).toBe(false);

          // 4) A holder appearing during recheckGit is caught by the final holder scan after recheckGit.
          yield* fs.remove(path.join(worktreePath, "dist", ".env"));
          let orphanProbeCount = 0;
          const lateHolderAfterGitRemoved = yield* retireOrphanWorktree({
            git,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async () => {
              orphanProbeCount += 1;
              return orphanProbeCount === 1 ? [] : ["node"];
            },
            verifyMoved: (movedTarget) =>
              Effect.promise(async (signal) => {
                const snapshot = await onlyRebuildableIgnoresWithSnapshot(
                  movedTarget,
                  "dist/\0",
                  undefined,
                  signal,
                );
                return snapshot === null
                  ? null
                  : {
                      snapshot,
                      requireVerifiedHolders: true,
                      recheckGit: Effect.succeed(true),
                    };
              }),
          });
          expect(orphanProbeCount).toBe(2);
          expect(lateHolderAfterGitRemoved).toBe(false);
          expect(yield* fs.exists(path.join(worktreePath, "dist", "bundle.js"))).toBe(true);
          expect(yield* fs.exists(target)).toBe(false);

          // 5) Late .env at the worktree root (when snapshot is empty) triggers recheckGit rollback.
          const rootRaceRemoved = yield* retireOrphanWorktree({
            git,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async (dir) => {
              await NodeFSP.writeFile(path.join(dir, ".env"), "ROOT=keep");
              return [];
            },
            verifyMoved: (movedTarget) =>
              Effect.succeed({
                snapshot: [],
                requireVerifiedHolders: false,
                recheckGit: fs
                  .exists(path.join(movedTarget, ".env"))
                  .pipe(Effect.map((exists) => !exists)),
              }),
          });
          expect(rootRaceRemoved).toBe(false);
          expect(yield* fs.exists(path.join(worktreePath, ".env"))).toBe(true);
          expect(yield* fs.exists(target)).toBe(false);

          // 6) Late ignored file created in an existing tracked directory (`src/.env`)
          // during the second holder scan (after recheckGit) invalidates the snapshot
          // and rolls back instead of being deleted by `git worktree remove`.
          yield* fs.remove(path.join(worktreePath, ".env"));
          let secondScanProbeCount = 0;
          const lateTrackedDirIgnoredRemoved = yield* retireOrphanWorktree({
            git,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async (dir) => {
              secondScanProbeCount += 1;
              if (secondScanProbeCount === 2) {
                await NodeFSP.writeFile(path.join(dir, "src", ".env"), "SRC_LATE=keep");
              }
              return [];
            },
            verifyMoved: (movedTarget) =>
              Effect.promise(async (signal) => {
                const snapshot = await onlyRebuildableIgnoresWithSnapshot(
                  movedTarget,
                  "dist/\0",
                  undefined,
                  signal,
                );
                return snapshot === null
                  ? null
                  : {
                      snapshot,
                      requireVerifiedHolders: true,
                      recheckGit: Effect.succeed(true),
                    };
              }),
          });
          expect(secondScanProbeCount).toBe(2);
          expect(lateTrackedDirIgnoredRemoved).toBe(false);
          expect(yield* fs.readFileString(path.join(worktreePath, "src", ".env"))).toBe(
            "SRC_LATE=keep",
          );
          expect(yield* fs.exists(target)).toBe(false);
        }),
      ),
  );

  EffectVitest.it.effect("rolls back if interrupted while probing open-file holders", () =>
    withGitWorktree(({ git, fs, path, platform, mainCheckout, worktreePath, target }) =>
      Effect.gen(function* () {
        let releaseEntered!: () => void;
        const enteredProbe = new Promise<void>((resolve) => {
          releaseEntered = resolve;
        });
        const fiber = yield* Effect.forkChild(
          retireOrphanWorktree({
            git,
            fs,
            mainCheckout,
            worktreePath,
            target,
            platform,
            stillSafe: Effect.succeed(true),
            verifyMoved: () => Effect.succeed({ snapshot: [], requireVerifiedHolders: false }),
            probeOpenFiles: () => {
              releaseEntered();
              return new Promise<ReadonlyArray<string>>(() => undefined);
            },
          }),
        );
        yield* Effect.promise(() => enteredProbe);
        yield* Fiber.interrupt(fiber);

        expect(yield* fs.exists(path.join(worktreePath, "README.md"))).toBe(true);
        expect(yield* fs.exists(target)).toBe(false);
      }),
    ),
  );
});
