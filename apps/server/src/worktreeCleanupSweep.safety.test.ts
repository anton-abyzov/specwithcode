// @effect-diagnostics nodeBuiltinImport:off - tests simulate concurrent OS-level mutations inside async probeOpenFiles callbacks.
import * as NodeFSP from "node:fs/promises";
import { describe, expect } from "@effect/vitest";
import {
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type TerminalSummary,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { createWorktreeSet, resolveWorktreeSetRepositories } from "./git/worktreeSetGit.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import { pruneStagedDependencyInstalls } from "./worktreeCleanupRemoval.ts";
import { reflogOnlyCommits } from "./worktreeCleanupSweep.ts";
import {
  at,
  DAY_MS,
  HOUR_MS,
  NOW_MS,
  sweepFixture,
  sweepTest,
} from "./worktreeCleanupSweep.testkit.ts";
import { worktreeSetManifestPath } from "./worktreeSet.ts";

type Fixture = Effect.Success<typeof sweepFixture>;

/** A worktree set of `repo` (the folder) and `repo/repositories/acme/api` (nested). */
const makeSet = Effect.fn("test.makeSet")(function* (f: Fixture, name: string) {
  yield* f.makeRepo(f.path.join("repo", "repositories", "acme", "api"));
  yield* f.fs.writeFileString(f.path.join(f.repo, ".git", "info", "exclude"), "repositories/\n");
  const folder = f.path.join(f.worktreesRoot, "repo", name);
  yield* createWorktreeSet({
    folder,
    members: yield* resolveWorktreeSetRepositories(f.repo, [], [".", "repositories/acme/api"]),
    branch: `feature/${name}`,
    projectRoot: f.repo,
    baseRef: "main",
    startFromOrigin: false,
    submodules: null,
  });
  return { folder, nested: f.path.join(folder, "repositories", "acme", "api") };
});

/** A set of `repo` alone, whose manifest then lists one more member of `repo`. */
const setWithExtraMember = Effect.fn("test.setWithExtraMember")(function* (
  f: Fixture,
  name: string,
  relativePath: string,
) {
  const folder = f.path.join(f.worktreesRoot, "repo", name);
  yield* createWorktreeSet({
    folder,
    members: yield* resolveWorktreeSetRepositories(f.repo, [], ["."]),
    branch: `feature/${name}`,
    projectRoot: f.repo,
    baseRef: "main",
    startFromOrigin: false,
    submodules: null,
  });
  const manifestFile = worktreeSetManifestPath(folder, f.path);
  const manifest = JSON.parse(yield* f.fs.readFileString(manifestFile)) as {
    members: Array<{ repository: string; relativePath: string }>;
  };
  manifest.members.push({ repository: f.repo, relativePath });
  yield* f.fs.writeFileString(manifestFile, JSON.stringify(manifest));
  return folder;
});

/** Runs `step` on the given settings read only (1 is the first look under the lease). */
const onRead = <E>(f: Fixture, nth: number, step: Effect.Effect<void, E>) => {
  let reads = 0;
  f.hooks.onSettingsRead = () => {
    reads += 1;
    return reads === nth ? step.pipe(Effect.orDie) : Effect.void;
  };
};

describe("the worktree sweep keeps what it cannot prove safe", () => {
  sweepTest("removes members without force and keeps what Git leaves behind", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const { folder, nested } = yield* makeSet(f, "set-plain");
      yield* f.addChat({ id: "set", folder, branch: "feature/set-plain", state: "settled" });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["remove:resolved"]);
      expect(f.removed).toEqual([nested, folder]);
      expect(f.removeCalls).toHaveLength(2);
      for (const input of f.removeCalls) {
        expect(input.force === undefined || input.force === false).toBe(true);
        expect(input.keepLeftBehind).toBe(true);
      }
    }),
  );

  sweepTest("keeps a set whose member is a symbolic link to another chat's worktree", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const victim = yield* f.addWorktree("victim-linked");
      yield* f.addChat({
        id: "victim",
        folder: victim,
        branch: "victim-linked",
        state: "open",
        shell: { latestRunCompletedAt: at(-HOUR_MS) },
      });
      const folder = yield* setWithExtraMember(f, "set-linked", "linked");
      yield* f.fs.symlink(victim, f.path.join(folder, "linked"));
      yield* f.addChat({ id: "set", folder, branch: "feature/set-linked", state: "settled" });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:broken-registration"]);
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.exists(f.path.join(victim, "file.txt"))).toBe(true);
    }),
  );

  sweepTest("keeps a set whose manifest names a member outside its folder", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const victim = yield* f.addWorktree("victim-outside");
      yield* f.addChat({
        id: "victim",
        folder: victim,
        branch: "victim-outside",
        state: "open",
        shell: { latestRunCompletedAt: at(-HOUR_MS) },
      });
      const folder = yield* setWithExtraMember(f, "set-climbs", "../victim-outside");
      yield* f.addChat({ id: "set", folder, branch: "feature/set-climbs", state: "settled" });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:broken-registration"]);
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.exists(f.path.join(victim, "file.txt"))).toBe(true);
    }),
  );

  sweepTest("keeps a folder when a repository appears in node_modules before removal", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      yield* f.fs.writeFileString(
        f.path.join(f.repo, ".git", "info", "exclude"),
        "node_modules/\n",
      );
      const folder = yield* f.addWorktree("late-clone");
      yield* f.fs.makeDirectory(f.path.join(folder, "node_modules", "dep"), { recursive: true });
      yield* f.fs.writeFileString(f.path.join(folder, "node_modules", "dep", "index.js"), "1\n");
      yield* f.addChat({ id: "late", folder, branch: "late-clone", state: "settled" });
      const clone = f.path.join(folder, "node_modules", "cloned");
      onRead(
        f,
        1,
        Effect.gen(function* () {
          yield* f.fs.makeDirectory(clone);
          yield* f.run(clone, ["init", "-b", "main"]);
          yield* f.fs.writeFileString(f.path.join(clone, "only-here.txt"), "work\n");
          yield* f.run(clone, ["add", "."]);
          yield* f.run(clone, [
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.invalid",
            "commit",
            "-m",
            "only here",
          ]);
        }),
      );
      const result = yield* f.sweep("apply");
      expect(f.itemOf(result.items, folder)?.action).toBe("keep");
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.exists(f.path.join(clone, "only-here.txt"))).toBe(true);
    }),
  );

  sweepTest("keeps a folder that changed while its media was copied, and no evidence", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      yield* f.fs.writeFileString(f.path.join(f.repo, ".git", "info", "exclude"), "*.png\n.env\n");
      const folder = yield* f.addWorktree("copy-race");
      yield* f.fs.writeFileString(f.path.join(folder, "shot.png"), "png bytes");
      yield* f.addChat({ id: "race", folder, branch: "copy-race", state: "settled" });
      // The second look is the one right after the copy.
      onRead(f, 2, f.fs.writeFileString(f.path.join(folder, ".env"), "TOKEN=x\n"));
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:unknown"]);
      expect(f.itemOf(result.items, folder)?.detail).toContain("media was copied");
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.readFileString(f.path.join(folder, ".env"))).toBe("TOKEN=x\n");
      const evidence = f.path.join(f.config.baseDir, "evidence", "removed-worktrees");
      const left = (yield* f.fs.exists(evidence)) ? yield* f.fs.readDirectory(evidence) : [];
      expect(left).toEqual([]);
    }),
  );

  sweepTest("keeps a resolved chat's folder while a fork of it is open there", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      f.hooks.pullRequest = () => "open";
      const folder = yield* f.addWorktree("forked");
      yield* f.addChat({ id: "parent", folder, branch: "forked", state: "settled" });
      yield* f.addChat({
        id: "fork",
        folder,
        branch: "forked",
        state: "open",
        parent: "parent",
        fork: true,
      });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:open"]);
      expect(f.removed).toEqual([]);
    }),
  );

  sweepTest("removes an archived chat's finished folder", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const folder = yield* f.addWorktree("archived-done");
      yield* f.addChat({ id: "archived", folder, branch: "archived-done", state: "archived" });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["remove:resolved"]);
      expect(yield* f.fs.exists(folder)).toBe(false);
    }),
  );

  sweepTest("keeps a folder with more media files than are copied automatically", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      yield* f.fs.writeFileString(f.path.join(f.repo, ".git", "info", "exclude"), "shots/\n");
      const folder = yield* f.addWorktree("many-shots");
      yield* f.fs.makeDirectory(f.path.join(folder, "shots"));
      for (let index = 0; index < 2_001; index += 1)
        yield* f.fs.writeFileString(f.path.join(folder, "shots", `shot-${index}.png`), "png");
      yield* f.addChat({ id: "many", folder, branch: "many-shots", state: "settled" });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:media"]);
      expect(f.removed).toEqual([]);
    }),
  );

  sweepTest("keeps a folder with a checked-out submodule", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const sub = yield* f.makeRepo("sub");
      const folder = yield* f.addWorktree("with-submodule");
      yield* f.run(folder, ["-c", "protocol.file.allow=always", "submodule", "add", sub, "sub"]);
      yield* f.run(folder, ["commit", "-m", "submodule"]);
      yield* f.run(folder, ["push", "origin", "with-submodule"]);
      yield* f.addChat({ id: "sub", folder, branch: "with-submodule", state: "settled" });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:nested-work"]);
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.exists(f.path.join(folder, "sub", "file.txt"))).toBe(true);
    }),
  );

  sweepTest("stops between members when the folder's use changes, and says so", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const { folder, nested } = yield* makeSet(f, "set-reused");
      yield* f.addChat({ id: "set", folder, branch: "feature/set-reused", state: "settled" });
      // Reads: 1 the look under the lease, 2 and 3 around the nested member's
      // recheck, 4 and 5 around the folder's.
      onRead(
        f,
        4,
        Effect.sync(() => {
          f.hooks.terminals = [
            {
              threadId: "someone",
              terminalId: "term-1",
              cwd: folder,
              worktreePath: null,
              status: "running",
            } as unknown as TerminalSummary,
          ];
        }),
      );
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:unknown"]);
      expect(f.itemOf(result.items, folder)?.detail).toContain(
        "It changed, or its use did, right before removal after 1 of its worktrees",
      );
      expect(f.removed).toEqual([nested]);
      expect(result.removed).toEqual([]);
      expect(yield* f.fs.exists(f.path.join(folder, "file.txt"))).toBe(true);
    }),
  );

  sweepTest("stops when a file appears in a member while an earlier one is removed", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const { folder, nested } = yield* makeSet(f, "set-late-file");
      yield* f.fs.writeFileString(
        f.path.join(f.repo, ".git", "info", "exclude"),
        "repositories/\n.env\n",
      );
      yield* f.addChat({ id: "set", folder, branch: "feature/set-late-file", state: "settled" });
      // Reads: 1 the look under the lease, 2 and 3 around the nested member's
      // recheck, 4 and 5 around the folder's. Git would delete the ignored file.
      onRead(f, 4, f.fs.writeFileString(f.path.join(folder, ".env"), "TOKEN=only-here\n"));
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:unknown"]);
      expect(f.itemOf(result.items, folder)?.detail).toContain("after 1 of its worktrees");
      expect(f.removed).toEqual([nested]);
      expect(yield* f.fs.readFileString(f.path.join(folder, ".env"))).toBe("TOKEN=only-here\n");
    }),
  );

  sweepTest("stops when a commit is left only in a member's reflog mid-removal", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const { folder, nested } = yield* makeSet(f, "set-reflog");
      // A commit on a side branch, made from the folder member and left there.
      yield* f.run(folder, ["checkout", "-b", "side"]);
      yield* f.commit(folder, "side.txt");
      yield* f.run(folder, ["checkout", "feature/set-reflog"]);
      yield* f.addChat({ id: "set", folder, branch: "feature/set-reflog", state: "settled" });
      // Deleting the side branch leaves the commit in the member's reflog only,
      // and removing the member would delete that reflog.
      onRead(f, 4, f.run(folder, ["branch", "-D", "side"]));
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["keep:unknown"]);
      expect(f.removed).toEqual([nested]);
      expect(yield* f.fs.exists(folder)).toBe(true);
    }),
  );

  sweepTest("keeps an open chat's folder when its closed pull request is open again", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      yield* TestClock.setTime(NOW_MS);
      const folder = yield* f.addWorktree("reopened");
      yield* f.commit(folder, "work.txt");
      yield* f.run(folder, ["push", "origin", "reopened"]);
      yield* f.addChat({
        id: "reopened",
        folder,
        branch: "reopened",
        state: "open",
        shell: { latestRunCompletedAt: at(-49 * HOUR_MS) },
      });
      const answers: Array<"closed" | "open"> = ["closed", "open"];
      let asked = 0;
      f.hooks.pullRequest = () => answers[Math.min(asked++, answers.length - 1)]!;
      const result = yield* f.sweep("apply");
      expect(asked).toBe(2);
      expect(f.itemOf(result.items, folder)?.action).toBe("keep");
      expect(f.removed).toEqual([]);
      expect(yield* f.fs.exists(folder)).toBe(true);
    }),
  );

  sweepTest("plans without fetching, and fetches the default branch before removing", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      yield* TestClock.setTime(NOW_MS);
      const folder = yield* f.addWorktree("merged-open");
      yield* f.commit(folder, "merged.txt");
      yield* f.run(folder, ["push", "origin", "merged-open"]);
      yield* f.addChat({
        id: "merged",
        folder,
        branch: "merged-open",
        state: "open",
        shell: {
          latestRunCompletedAt: at(-49 * HOUR_MS),
          pullRequests: [
            { snapshot: { state: "merged" } },
          ] as unknown as OrchestrationV2ThreadShell["pullRequests"],
        },
      });
      yield* f.sweep("plan");
      expect(f.gitCalls).toContain("resolveDefaultBranchName");
      expect(f.gitCalls).not.toContain("fetchRemoteTrackingBranch");
      yield* f.sweep("apply");
      expect(f.gitCalls).toContain("fetchRemoteTrackingBranch");
    }),
  );

  sweepTest("leaves the registration of a worktree whose folder is missing", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      // A worktree on a drive that is not mounted looks the same to Git.
      const unmounted = yield* f.addWorktree("unmounted");
      yield* f.fs.remove(unmounted, { recursive: true });
      const folder = yield* f.addWorktree("finished-beside");
      yield* f.addChat({ id: "beside", folder, branch: "finished-beside", state: "settled" });
      const result = yield* f.sweep("apply");
      expect(f.reasons(result.items, [folder])).toEqual(["remove:resolved"]);
      expect(yield* f.fs.exists(f.path.join(f.repo, ".git", "worktrees", "unmounted"))).toBe(true);
    }),
  );

  sweepTest("does not count media copied to evidence as space freed", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      yield* f.fs.writeFileString(f.path.join(f.repo, ".git", "info", "exclude"), "*.png\n");
      const folder = yield* f.addWorktree("big-shot");
      yield* f.fs.writeFileString(f.path.join(folder, "shot.png"), "x".repeat(256 * 1024));
      yield* f.addChat({ id: "big", folder, branch: "big-shot", state: "settled" });
      const plan = yield* f.sweep("plan");
      expect(f.reasons(plan.items, [folder])).toEqual(["remove:resolved"]);
      const bytes = f.itemOf(plan.items, folder)?.bytes;
      expect(bytes).not.toBeNull();
      expect(bytes!).toBeLessThan(64 * 1024);
    }),
  );

  sweepTest("counts a detached HEAD's own commits when its reflog is empty", () =>
    Effect.gen(function* () {
      const f = yield* sweepFixture;
      const git = yield* GitVcsDriver.GitVcsDriver;
      const clean = yield* f.addWorktree("reflog-clean");
      expect(yield* reflogOnlyCommits(git, clean)).toBe(0);
      const detached = yield* f.addWorktree("reflog-detached");
      yield* f.run(detached, ["checkout", "--detach"]);
      yield* f.commit(detached, "detached.txt");
      const log = (yield* f.run(detached, ["rev-parse", "--git-path", "logs/HEAD"])).stdout.trim();
      yield* f.fs.writeFileString(f.path.resolve(detached, log), "");
      expect(yield* reflogOnlyCommits(git, detached)).toBe(1);
    }),
  );

  sweepTest(
    "never prunes symlinked node_modules, nested git repositories, locked or in-use worktrees",
    () =>
      Effect.gen(function* () {
        const f = yield* sweepFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\n",
        );

        // Symlinked node_modules pointing outside the worktree must never be followed or removed.
        const externalTarget = f.path.join(f.config.baseDir, "shared-node-modules");
        yield* f.fs.makeDirectory(f.path.join(externalTarget, "dep"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(externalTarget, "dep", "keep.txt"), "keep");
        const linked = yield* f.addWorktree("dep-symlink");
        yield* f.commit(linked, "local.txt");
        yield* f.fs.symlink(externalTarget, f.path.join(linked, "node_modules"));
        yield* f.addChat({
          id: "dep-symlink",
          folder: linked,
          branch: "dep-symlink",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });

        // Nested git repository inside node_modules must keep that node_modules directory.
        const nestedGit = yield* f.addWorktree("dep-nested-git");
        yield* f.commit(nestedGit, "local.txt");
        yield* f.fs.makeDirectory(f.path.join(nestedGit, "node_modules", "fork", ".git"), {
          recursive: true,
        });
        yield* f.addChat({
          id: "dep-nested-git",
          folder: nestedGit,
          branch: "dep-nested-git",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });

        // Locked worktree must never prune dependencies.
        const locked = yield* f.addWorktree("dep-locked");
        yield* f.commit(locked, "local.txt");
        yield* f.fs.makeDirectory(f.path.join(locked, "node_modules", "dep"), { recursive: true });
        yield* f.run(f.repo, ["worktree", "lock", locked]);
        yield* f.addChat({
          id: "dep-locked",
          folder: locked,
          branch: "dep-locked",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });

        // Worktree with a live process cwd must never prune dependencies.
        const busy = yield* f.addWorktree("dep-in-use");
        yield* f.commit(busy, "local.txt");
        yield* f.fs.makeDirectory(f.path.join(busy, "node_modules", "dep"), { recursive: true });
        f.hooks.processCwds = [busy];
        yield* f.addChat({
          id: "dep-in-use",
          folder: busy,
          branch: "dep-in-use",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });

        yield* f.sweep("apply");
        expect(yield* f.fs.exists(f.path.join(externalTarget, "dep", "keep.txt"))).toBe(true);
        expect(yield* f.fs.exists(f.path.join(linked, "node_modules"))).toBe(true);
        expect(yield* f.fs.exists(f.path.join(nestedGit, "node_modules", "fork", ".git"))).toBe(
          true,
        );
        expect(yield* f.fs.exists(f.path.join(locked, "node_modules", "dep"))).toBe(true);
        expect(yield* f.fs.exists(f.path.join(busy, "node_modules", "dep"))).toBe(true);
      }),
  );

  sweepTest("keeps node_modules when a process holds an open file inside it", () =>
    Effect.gen(function* () {
      if (HostProcessPlatform.defaultValue() === "win32") return;
      const f = yield* sweepFixture;
      yield* f.fs.writeFileString(
        f.path.join(f.repo, ".git", "info", "exclude"),
        "node_modules/\n",
      );
      const folder = yield* f.addWorktree("dep-open-file");
      yield* f.commit(folder, "local.txt");
      const openTarget = f.path.join(folder, "node_modules", "dep", "index.js");
      yield* f.fs.makeDirectory(f.path.dirname(openTarget), { recursive: true });
      yield* f.fs.writeFileString(openTarget, "module.exports = 1;\n");
      yield* f.addChat({
        id: "dep-open-file",
        folder,
        branch: "dep-open-file",
        state: "settled",
        shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
      });

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* f.fs.open(openTarget, { flag: "r" });
          yield* f.sweep("apply");
          expect(yield* f.fs.exists(openTarget)).toBe(true);
        }),
      );

      // Once the file handle is released, the next sweep prunes node_modules cleanly.
      yield* f.sweep("apply");
      expect(yield* f.fs.exists(f.path.join(folder, "node_modules"))).toBe(false);
      expect(yield* f.fs.exists(folder)).toBe(true);
    }),
  );

  sweepTest(
    "keeps every node_modules in a member when any install holds a secret, an open sub-chat exists, or the platform cannot verify open files",
    () =>
      Effect.gen(function* () {
        const f = yield* sweepFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\n",
        );

        // Secret inside one workspace package's node_modules must abort pruning for the whole member.
        const withSecret = yield* f.addWorktree("dep-nested-secret");
        yield* f.commit(withSecret, "local.txt");
        yield* f.fs.makeDirectory(f.path.join(withSecret, "node_modules", "dep"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(withSecret, "node_modules", "dep", "index.js"),
          "1",
        );
        yield* f.fs.makeDirectory(f.path.join(withSecret, "apps", "web", "node_modules", "pkg"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(withSecret, "apps", "web", "node_modules", "pkg", ".env"),
          "TOKEN=secret\n",
        );
        yield* f.addChat({
          id: "dep-nested-secret",
          folder: withSecret,
          branch: "dep-nested-secret",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });

        // A settled parent with an open sub-chat whose run is still in progress
        // (its stored run, not its shell, says so) vetoes dependency pruning.
        // An open sub-chat that is idle no longer does.
        const withOpenSub = yield* f.addWorktree("dep-open-subchat");
        yield* f.commit(withOpenSub, "local.txt");
        yield* f.fs.makeDirectory(f.path.join(withOpenSub, "node_modules", "dep"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(withOpenSub, "node_modules", "dep", "index.js"),
          "1",
        );
        yield* f.addChat({
          id: "dep-parent",
          folder: withOpenSub,
          branch: "dep-open-subchat",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });
        yield* f.addChat({
          id: "dep-sub",
          folder: withOpenSub,
          branch: "dep-open-subchat",
          state: "open",
          run: "running",
          shell: {
            latestRunCompletedAt: at(-72 * HOUR_MS),
            lineage: {
              rootThreadId: ThreadId.make("dep-parent"),
              parentThreadId: ThreadId.make("dep-parent"),
              relationshipToParent: "subagent",
            },
          },
        });

        yield* f.sweep("apply");
        expect(yield* f.fs.exists(f.path.join(withSecret, "node_modules", "dep", "index.js"))).toBe(
          true,
        );
        expect(
          yield* f.fs.exists(f.path.join(withSecret, "apps", "web", "node_modules", "pkg", ".env")),
        ).toBe(true);
        // Atomic staging rollback must leave no `.specwithcode-prune-*` sibling directories behind.
        expect(
          (yield* f.fs.readDirectory(withSecret)).filter((name) =>
            name.startsWith(".specwithcode-prune-"),
          ),
        ).toEqual([]);
        expect(
          (yield* f.fs.readDirectory(f.path.join(withSecret, "apps", "web"))).filter((name) =>
            name.startsWith(".specwithcode-prune-"),
          ),
        ).toEqual([]);
        expect(
          yield* f.fs.exists(f.path.join(withOpenSub, "node_modules", "dep", "index.js")),
        ).toBe(true);

        // Whole-worktree removal also keeps a finished chat worktree when node_modules holds a secret or nested repo.
        const removeBlocked = yield* f.addWorktree("remove-nm-secret");
        yield* f.fs.makeDirectory(f.path.join(removeBlocked, "node_modules", "pkg"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(removeBlocked, "node_modules", "pkg", "credentials.json"),
          "{}\n",
        );
        yield* f.addChat({
          id: "remove-nm-secret",
          folder: removeBlocked,
          branch: "remove-nm-secret",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });
        const blockedResult = yield* f.sweep("apply");
        expect(f.reasons(blockedResult.items, [removeBlocked])).toEqual(["keep:ignored-files"]);
        expect(
          yield* f.fs.exists(f.path.join(removeBlocked, "node_modules", "pkg", "credentials.json")),
        ).toBe(true);

        // On Windows (where verified open-file probing is unavailable), dependency pruning fails closed.
        const winFolder = yield* f.addWorktree("dep-win-fail-closed");
        yield* f.commit(winFolder, "local.txt");
        yield* f.fs.makeDirectory(f.path.join(winFolder, "node_modules", "dep"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(f.path.join(winFolder, "node_modules", "dep", "index.js"), "1");
        yield* f.addChat({
          id: "dep-win-fail-closed",
          folder: winFolder,
          branch: "dep-win-fail-closed",
          state: "settled",
          shell: { latestRunCompletedAt: at(-72 * HOUR_MS) },
        });
        yield* f.sweep("apply").pipe(Effect.provideService(HostProcessPlatform, "win32"));
        expect(yield* f.fs.exists(f.path.join(winFolder, "node_modules", "dep", "index.js"))).toBe(
          true,
        );
      }),
  );

  sweepTest(
    "restores staged node_modules on late holder, late .env mutation, or fiber interruption",
    () =>
      Effect.gen(function* () {
        const f = yield* sweepFixture;
        const platform = yield* HostProcessPlatform;
        const inside = (root: string, target: string) => {
          const rel = f.path.relative(root, target);
          return rel !== "" && !rel.startsWith("..") && !f.path.isAbsolute(rel);
        };

        // 1) Late holder discovered on the post-walk final probe restores node_modules cleanly.
        const holderFolder = yield* f.addWorktree("staged-late-holder");
        const holderNm = f.path.join(holderFolder, "node_modules", "dep", "index.js");
        yield* f.fs.makeDirectory(f.path.dirname(holderNm), { recursive: true });
        yield* f.fs.writeFileString(holderNm, "module.exports = 1;");
        let probeCount = 0;
        const holderPruned = yield* pruneStagedDependencyInstalls({
          realMember: yield* f.fs.realPath(holderFolder),
          installs: ["node_modules"],
          fs: f.fs,
          path: f.path,
          platform,
          inside,
          stillSafe: Effect.succeed(true),
          probeOpenFiles: async () => {
            probeCount += 1;
            return probeCount < 3 ? [] : ["node"];
          },
        });
        expect(probeCount).toBe(3);
        expect(holderPruned).toBe(0);
        expect(yield* f.fs.exists(holderNm)).toBe(true);
        const holderEntries = yield* f.fs.readDirectory(holderFolder);
        expect(holderEntries.some((name) => name.startsWith(".specwithcode-prune-"))).toBe(false);

        // 2) Late .env written inside staged node_modules during the post-walk probe invalidates the snapshot and rolls back.
        const raceFolder = yield* f.addWorktree("staged-late-env");
        const raceReal = yield* f.fs.realPath(raceFolder);
        const raceNm = f.path.join(raceFolder, "node_modules", "dep", "index.js");
        yield* f.fs.makeDirectory(f.path.dirname(raceNm), { recursive: true });
        yield* f.fs.writeFileString(raceNm, "module.exports = 1;");
        let raceProbeCount = 0;
        const racePruned = yield* pruneStagedDependencyInstalls({
          realMember: raceReal,
          installs: ["node_modules"],
          fs: f.fs,
          path: f.path,
          platform,
          inside,
          stillSafe: Effect.succeed(true),
          probeOpenFiles: async () => {
            raceProbeCount += 1;
            if (raceProbeCount === 3) {
              const entries = await NodeFSP.readdir(raceReal);
              const stagedName = entries.find((name) => name.startsWith(".specwithcode-prune-"));
              if (stagedName !== undefined) {
                await NodeFSP.writeFile(
                  f.path.join(raceReal, stagedName, "dep", ".env"),
                  "TOKEN=preserve-me",
                );
              }
            }
            return [];
          },
        });
        expect(raceProbeCount).toBe(3);
        expect(racePruned).toBe(0);
        expect(yield* f.fs.exists(f.path.join(raceFolder, "node_modules", "dep", ".env"))).toBe(
          true,
        );

        // 3) Interrupting the fiber while staged restores node_modules via Effect.ensuring.
        const interruptFolder = yield* f.addWorktree("staged-interrupt");
        const interruptReal = yield* f.fs.realPath(interruptFolder);
        const interruptNm = f.path.join(interruptFolder, "node_modules", "dep", "index.js");
        yield* f.fs.makeDirectory(f.path.dirname(interruptNm), { recursive: true });
        yield* f.fs.writeFileString(interruptNm, "module.exports = 1;");
        let interruptProbeCount = 0;
        let wasStagedBeforeInterrupt = false;
        let releaseEntered!: () => void;
        const enteredProbe = new Promise<void>((resolve) => {
          releaseEntered = resolve;
        });
        const fiber = yield* Effect.forkChild(
          pruneStagedDependencyInstalls({
            realMember: interruptReal,
            installs: ["node_modules"],
            fs: f.fs,
            path: f.path,
            platform,
            inside,
            stillSafe: Effect.succeed(true),
            probeOpenFiles: async () => {
              interruptProbeCount += 1;
              if (interruptProbeCount === 1) return [];
              const entries = await NodeFSP.readdir(interruptReal);
              wasStagedBeforeInterrupt = entries.some((name) =>
                name.startsWith(".specwithcode-prune-"),
              );
              releaseEntered();
              return await new Promise<ReadonlyArray<string>>(() => undefined);
            },
          }),
        );
        yield* Effect.promise(() => enteredProbe);
        expect(wasStagedBeforeInterrupt).toBe(true);
        yield* Fiber.interrupt(fiber);
        expect(yield* f.fs.exists(interruptNm)).toBe(true);
        const afterInterrupt = yield* f.fs.readDirectory(interruptFolder);
        expect(afterInterrupt.some((name) => name.startsWith(".specwithcode-prune-"))).toBe(false);

        // 4) Writing `.env` into a second staged install while the first is being recursively
        // removed must be caught at the second install's own removal boundary and restored.
        const multiFolder = yield* f.addWorktree("staged-multi-race");
        const multiReal = yield* f.fs.realPath(multiFolder);
        const pkgANm = f.path.join(multiFolder, "packages", "a", "node_modules", "dep", "index.js");
        const pkgBNm = f.path.join(multiFolder, "packages", "b", "node_modules", "dep", "index.js");
        yield* f.fs.makeDirectory(f.path.dirname(pkgANm), { recursive: true });
        yield* f.fs.makeDirectory(f.path.dirname(pkgBNm), { recursive: true });
        yield* f.fs.writeFileString(pkgANm, "module.exports = 'a';");
        yield* f.fs.writeFileString(pkgBNm, "module.exports = 'b';");
        let removeCalls = 0;
        const racingFs: FileSystem.FileSystem = {
          ...f.fs,
          remove: (targetPath, options) =>
            Effect.gen(function* () {
              removeCalls += 1;
              if (removeCalls === 1) {
                const pkgBParent = f.path.join(multiReal, "packages", "b");
                const entries = yield* Effect.promise(() => NodeFSP.readdir(pkgBParent));
                const stagedB = entries.find((name) => name.startsWith(".specwithcode-prune-"));
                if (stagedB !== undefined) {
                  yield* Effect.promise(() =>
                    NodeFSP.writeFile(
                      f.path.join(pkgBParent, stagedB, "dep", ".env"),
                      "LATE_SECRET=keep-me",
                    ),
                  );
                }
              }
              return yield* f.fs.remove(targetPath, options);
            }),
        };
        const multiPruned = yield* pruneStagedDependencyInstalls({
          realMember: multiReal,
          installs: ["packages/a/node_modules", "packages/b/node_modules"],
          fs: racingFs,
          path: f.path,
          platform,
          inside,
          stillSafe: Effect.succeed(true),
          probeOpenFiles: async () => [],
        });
        expect(removeCalls).toBe(1);
        expect(multiPruned).toBe(1);
        expect(yield* f.fs.exists(f.path.join(multiFolder, "packages", "a", "node_modules"))).toBe(
          false,
        );
        expect(
          yield* f.fs.exists(
            f.path.join(multiFolder, "packages", "b", "node_modules", "dep", ".env"),
          ),
        ).toBe(true);
        const pkgBEntries = yield* f.fs.readDirectory(f.path.join(multiFolder, "packages", "b"));
        expect(pkgBEntries.some((name) => name.startsWith(".specwithcode-prune-"))).toBe(false);
      }),
  );
});

describe("finished chats left alone for a week", () => {
  /** A chat whose last run ended `quietMs` ago: finished when it completed. */
  const lastRun = (status: "completed" | "failed", quietMs: number) => ({
    status,
    latestRunId: RunId.make("run-1"),
    latestRunCompletedAt: at(-quietMs),
    createdAt: at(-quietMs),
  });

  sweepTest(
    "removes a finished chat's pushed folder after 7 quiet days, and nothing open, recent or unsaved",
    () =>
      Effect.gen(function* () {
        const f = yield* sweepFixture;
        // Its pull request is open, so the merged rule never applies.
        f.hooks.pullRequest = () => "open";
        const week = 7 * DAY_MS + HOUR_MS;
        const add = Effect.fn("test.addFinished")(function* (
          name: string,
          status: "completed" | "failed",
          quietMs: number,
        ) {
          const folder = yield* f.addWorktree(name);
          yield* f.commit(folder, `${name}.txt`);
          yield* f.run(folder, ["push", "origin", name]);
          yield* f.addChat({
            id: name,
            folder,
            branch: name,
            state: "open",
            shell: lastRun(status, quietMs),
          });
          return folder;
        });
        const pushed = yield* add("week-pushed", "completed", week);
        const sixDays = yield* add("six-days", "completed", 6 * DAY_MS);
        const failed = yield* add("week-failed", "failed", week);
        const unpushed = yield* add("week-unpushed", "completed", week);
        yield* f.commit(unpushed, "local.txt");
        const edited = yield* add("week-edited", "completed", week);
        yield* f.fs.writeFileString(f.path.join(edited, "week-edited.txt"), "edit\n");
        const untracked = yield* add("week-untracked", "completed", week);
        yield* f.fs.writeFileString(f.path.join(untracked, "notes.md"), "draft\n");
        const stashed = yield* add("week-stashed", "completed", week);
        yield* f.fs.writeFileString(f.path.join(stashed, "week-stashed.txt"), "stash me\n");
        yield* f.run(stashed, ["stash", "push", "-m", "keep this"]);
        // An idle open sub-chat (its last run failed) keeps its parent's folder too.
        const withSub = yield* add("week-sub", "completed", week);
        yield* f.addChat({
          id: "week-sub-review",
          folder: withSub,
          branch: "week-sub",
          state: "open",
          parent: "week-sub",
          shell: lastRun("failed", week),
        });

        const result = yield* f.sweep("apply");
        expect(
          f.reasons(result.items, [
            pushed,
            sixDays,
            failed,
            unpushed,
            edited,
            untracked,
            stashed,
            withSub,
          ]),
        ).toEqual([
          "remove:inactive",
          "keep:open",
          "keep:open",
          "keep:unpushed",
          "keep:changes",
          // Git status counts a new file as a change.
          "keep:changes",
          "keep:stash",
          "keep:open",
        ]);
        expect(f.itemOf(result.items, pushed)?.detail).toContain("its work is pushed");
        expect(f.removed).toEqual([pushed]);
        // The branch stays, so the chat gets its folder back when it resumes.
        expect((yield* f.run(f.repo, ["rev-parse", "--verify", "week-pushed"])).exitCode).toBe(0);
      }),
  );
});

describe("a sweep limited to removals or to dependencies", () => {
  sweepTest(
    "removes no folder when asked for dependencies, and prunes none when asked for removals",
    () =>
      Effect.gen(function* () {
        const f = yield* sweepFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "node_modules/\n",
        );
        // Resolved and pushed: the sweep would remove it.
        const done = yield* f.addWorktree("only-done");
        yield* f.addChat({ id: "only-done", folder: done, branch: "only-done", state: "settled" });
        // Kept for its unpushed commit, idle for days: the sweep would prune its installs.
        const kept = yield* f.addWorktree("only-kept");
        yield* f.commit(kept, "local.txt");
        yield* f.fs.makeDirectory(f.path.join(kept, "node_modules", "dep"), { recursive: true });
        yield* f.fs.writeFileString(f.path.join(kept, "node_modules", "dep", "index.js"), "1");
        yield* f.addChat({ id: "only-kept", folder: kept, branch: "only-kept", state: "settled" });

        // Every keep of an apply sweep is logged at info with its reason (AC-07).
        const keptLogs: Array<Record<string, unknown>> = [];
        const captureKeeps = Logger.layer(
          [
            Logger.make(({ logLevel, message }) => {
              const [text, fields] = Array.isArray(message) ? message : [message];
              if (logLevel === "Info" && text === "storage cleanup kept worktree")
                keptLogs.push(fields as Record<string, unknown>);
            }),
          ],
          { mergeWithExisting: false },
        );
        const removals = yield* f
          .sweep("apply", { only: "removals" })
          .pipe(Effect.provide(captureKeeps));
        expect(keptLogs.find((log) => log.folder === kept)).toMatchObject({
          reason: "unpushed",
          dependencies: "Dependency pruning was not requested.",
        });
        expect(f.reasons(removals.items, [done, kept])).toEqual([
          "remove:resolved",
          "keep:unpushed",
        ]);
        expect(removals.removed.map((entry) => entry.path)).toEqual([done]);
        expect(yield* f.fs.exists(f.path.join(kept, "node_modules", "dep", "index.js"))).toBe(true);

        const again = yield* f.addWorktree("only-again");
        yield* f.addChat({
          id: "only-again",
          folder: again,
          branch: "only-again",
          state: "settled",
        });
        const dependencies = yield* f
          .sweep("apply", { only: "dependencies" })
          .pipe(Effect.provide(captureKeeps));
        expect(keptLogs.find((log) => log.folder === again)).toMatchObject({
          reason: "no-rule",
          detail: "Removals were not requested.",
        });
        expect(dependencies.removed).toEqual([]);
        // Its item says keep, so no caller counts the folder as freed.
        expect(f.reasons(dependencies.items, [again])).toEqual(["keep:no-rule"]);
        expect(yield* f.fs.exists(again)).toBe(true);
        expect(yield* f.fs.exists(f.path.join(kept, "node_modules"))).toBe(
          HostProcessPlatform.defaultValue() === "win32",
        );
      }),
  );
});

describe("generated build output", () => {
  sweepTest(
    "removes an iOS worktree whose only ignored files are generated, and keeps one with evidence in build/",
    () =>
      Effect.gen(function* () {
        const f = yield* sweepFixture;
        yield* f.fs.writeFileString(
          f.path.join(f.repo, ".git", "info", "exclude"),
          "DerivedData/\n.build/\n.gradle/\nGenerated/\n*.xcodeproj/\nbuild/\n/Info.plist\n",
        );
        const seed = (folder: string) =>
          Effect.gen(function* () {
            for (const [file, text] of [
              ["DerivedData/App/Build/Products/App.app/App", "bin"],
              ["DerivedData/App/Build/Intermediates/Assets.car/icon.png", "png"],
              [".build/debug/App", "bin"],
              [".gradle/8.10/checksums/checksums.lock", "lock"],
              ["Generated/Strings.swift", "enum L {}"],
              ["App.xcodeproj/project.pbxproj", "{}"],
              // XcodeGen writes it beside the project.
              ["Info.plist", "<plist/>"],
              ["build/Release/App.o", "obj"],
              // xcodebuild -derivedDataPath build, and Gradle's resource intermediates.
              ["build/Build/Products/Debug-iphonesimulator/App.app/AppIcon60x60@2x.png", "png"],
              ["build/intermediates/merged_res/debug/drawable/logo.png", "png"],
            ] as const) {
              yield* f.fs.makeDirectory(f.path.dirname(f.path.join(folder, file)), {
                recursive: true,
              });
              yield* f.fs.writeFileString(f.path.join(folder, file), text);
            }
          });
        const clean = yield* f.addWorktree("ios-clean");
        yield* seed(clean);
        const shot = yield* f.addWorktree("ios-shot");
        yield* seed(shot);
        yield* f.fs.writeFileString(f.path.join(shot, "build", "evidence.png"), "png");
        const results = yield* f.addWorktree("ios-results");
        yield* seed(results);
        yield* f.fs.makeDirectory(f.path.join(results, "build", "Run.xcresult", "Data"), {
          recursive: true,
        });
        yield* f.fs.writeFileString(
          f.path.join(results, "build", "Run.xcresult", "Data", "data.0"),
          "x",
        );
        const secret = yield* f.addWorktree("ios-secret");
        yield* seed(secret);
        yield* f.fs.writeFileString(f.path.join(secret, "Generated", "api-token.json"), "{}");
        for (const [id, folder] of [
          ["ios-clean", clean],
          ["ios-shot", shot],
          ["ios-results", results],
          ["ios-secret", secret],
        ] as const)
          yield* f.addChat({ id, folder, branch: id, state: "settled" });

        const result = yield* f.sweep("apply");
        expect(f.reasons(result.items, [clean, shot, results, secret])).toEqual([
          "remove:resolved",
          "keep:media",
          "keep:media",
          "keep:ignored-files",
        ]);
        expect(f.removed).toEqual([clean]);
        expect(yield* f.fs.readFileString(f.path.join(shot, "build", "evidence.png"))).toBe("png");
      }),
  );
});
