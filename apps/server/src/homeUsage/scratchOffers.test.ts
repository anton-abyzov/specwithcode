// @effect-diagnostics nodeBuiltinImport:off - builds real scratch folders and repositories in a temp dir.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ServerSettings } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as EffectVitest from "@effect/vitest";
import { afterEach, describe, expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { makeHomeUsageGuard } from "./guard.ts";
import {
  inspectScratchFolder,
  removeOfferedScratch,
  SCRATCH_OFFERS_FILE,
  writeScratchOffers,
} from "./scratchOffers.ts";

const temps: Array<string> = [];
afterEach(() => {
  for (const dir of temps.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const DAY = 86_400_000;

const testLayer = GitVcsDriver.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-scratch-offers-" })),
  Layer.provideMerge(NodeServices.layer),
);

const settings = { storageCleanup: { homeSizeWarningGb: null, scratchAfterDays: 14 } };

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
    ].concat(args),
    { cwd, stdio: "pipe", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } },
  );

/**
 * `<tmp>/.specwithcode/m4/scratch` holding one old folder per case, and a
 * seed repository outside it that the clones treat as their remote.
 */
function scratchFolder() {
  const user = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "offers-")));
  temps.push(user);
  const baseDir = NodePath.join(user, ".specwithcode", "m4");
  const stateDir = NodePath.join(baseDir, "userdata");
  const scratch = NodePath.join(baseDir, "scratch");
  NodeFS.mkdirSync(stateDir, { recursive: true });
  NodeFS.mkdirSync(scratch);
  const dir = (name: string) => {
    const target = NodePath.join(scratch, name);
    NodeFS.mkdirSync(target);
    return target;
  };
  const seed = NodePath.join(user, "seed");
  NodeFS.mkdirSync(seed);
  git(seed, "init", "-q");
  NodeFS.writeFileSync(NodePath.join(seed, "README.md"), "seed\n");
  NodeFS.writeFileSync(NodePath.join(seed, ".gitignore"), "node_modules/\n.env.local\n");
  git(seed, "add", "README.md", ".gitignore");
  git(seed, "commit", "-q", "-m", "seed");
  const clone = (name: string) => {
    git(scratch, "clone", "-q", seed, name);
    return NodePath.join(scratch, name);
  };

  NodeFS.writeFileSync(NodePath.join(dir("plain"), "run.log"), "x");
  // Rebuildable folders hide what they hold: media in node_modules is no reason.
  const pushed = clone("pushed");
  NodeFS.mkdirSync(NodePath.join(pushed, "node_modules", "pkg"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(pushed, "node_modules", "pkg", "logo.png"), "x");
  NodeFS.writeFileSync(NodePath.join(dir("shots"), "Screen.PNG"), "x");
  const big = NodePath.join(dir("big"), "dump.dat");
  NodeFS.closeSync(NodeFS.openSync(big, "w"));
  NodeFS.truncateSync(big, 600e6);
  const dirty = dir("dirty");
  git(dirty, "init", "-q");
  NodeFS.writeFileSync(NodePath.join(dirty, "notes.md"), "draft");
  const unpushed = clone("unpushed");
  NodeFS.writeFileSync(NodePath.join(unpushed, "README.md"), "local\n");
  git(unpushed, "commit", "-q", "-am", "local only");
  const stashed = clone("stashed");
  NodeFS.writeFileSync(NodePath.join(stashed, "README.md"), "stashed\n");
  git(stashed, "stash", "-q");
  NodeFS.writeFileSync(NodePath.join(dir("broken"), ".git"), "gitdir: /nonexistent/repo\n");
  dir("empty");
  // A `.git` file that is not a linked worktree owns its stash.
  git(
    scratch,
    "clone",
    "-q",
    "--separate-git-dir",
    NodePath.join(user, "apart.git"),
    seed,
    "apart",
  );
  NodeFS.writeFileSync(NodePath.join(scratch, "apart", "README.md"), "stashed\n");
  git(NodePath.join(scratch, "apart"), "stash", "-q");
  NodeFS.writeFileSync(NodePath.join(dir("report"), "review.PDF"), "x");
  NodeFS.writeFileSync(NodePath.join(dir("snapshot"), "statev2.sqlite"), "x");
  // A clean clone whose only remote is a bare repository beside it: both go together.
  const paired = dir("paired");
  git(paired, "clone", "-q", "--bare", seed, "remote.git");
  git(paired, "clone", "-q", "remote.git", "main");
  // A partial clone's `git remote -v` lines end in its filter, `(fetch) [blob:none]`.
  git(paired, "clone", "-q", "--filter=blob:none", `file://${paired}/remote.git`, "partial");
  // A clean, pushed clone whose linked worktree elsewhere holds a detached commit.
  const shared = clone("shared");
  git(shared, "worktree", "add", "-q", "--detach", NodePath.join(user, "elsewhere"));
  git(NodePath.join(user, "elsewhere"), "commit", "-q", "--allow-empty", "-m", "detached");
  // Clean and pushed, but holding an ignored secret or a change Git is told to skip.
  NodeFS.writeFileSync(NodePath.join(clone("secret"), ".env.local"), "KEY=1\n");
  const hidden = clone("hidden");
  git(hidden, "update-index", "--assume-unchanged", "README.md");
  NodeFS.writeFileSync(NodePath.join(hidden, "README.md"), "edited\n");
  // The walk reads ages from ctime too, which tests cannot set back: judge from
  // three weeks after the fixture was built instead.
  const later = NodeFS.statSync(scratch).ctimeMs + 21 * DAY;
  return { user, baseDir, stateDir, scratch, later };
}

const build = (
  folder: ReturnType<typeof scratchFolder>,
  owned: ReadonlySet<string>,
  /** Runs as the lease on a path is taken: a turn that started there first. */
  onLease: (path: string) => void = () => undefined,
) =>
  makeHomeUsageGuard({
    baseDir: folder.baseDir,
    stateDir: folder.stateDir,
    worktreesDir: NodePath.join(folder.baseDir, "worktrees"),
    logsDir: NodePath.join(folder.stateDir, "logs"),
    foldCase: false,
    userHome: folder.user,
    publish: () => Effect.void,
    processCwds: Effect.succeed([]),
    isOwned: (path) => Effect.sync(() => owned.has(NodePath.basename(path))),
    anotherInstance: Effect.succeed(null),
    guardRemoval: (path, effect) => Effect.sync(() => onLease(path)).pipe(Effect.andThen(effect)),
  });

const reasonsByName = (stateDir: string) => {
  const state = JSON.parse(
    NodeFS.readFileSync(NodePath.join(stateDir, SCRATCH_OFFERS_FILE), "utf8"),
  ) as { offers: Array<{ path: string; reasons: Array<string> }> };
  return Object.fromEntries(
    state.offers.map((offer) => [NodePath.basename(offer.path), offer.reasons]),
  );
};

describe("scratch offers", () => {
  EffectVitest.it.effect(
    "removes plain and fully pushed old folders and offers the rest with their reason",
    () =>
      Effect.gen(function* () {
        const folder = scratchFolder();
        const guard = yield* build(folder, new Set());
        yield* guard.run(settings as unknown as ServerSettings, folder.later);
        expect(NodeFS.readdirSync(folder.scratch).toSorted()).toEqual([
          "apart",
          "big",
          "broken",
          "dirty",
          "hidden",
          "paired",
          "report",
          "secret",
          "shared",
          "shots",
          "snapshot",
          "stashed",
          "unpushed",
        ]);
        expect(reasonsByName(folder.stateDir)).toEqual({
          shots: ["media"],
          big: ["large"],
          dirty: ["git-work"],
          unpushed: ["git-work"],
          stashed: ["git-work"],
          broken: ["check-failed"],
          apart: ["git-work"],
          report: ["media"],
          snapshot: ["media"],
          paired: ["git-work"],
          shared: ["git-work"],
          secret: ["git-work"],
          hidden: ["git-work"],
        });
        const { offers } = yield* guard.scratchOffers;
        expect(offers).toHaveLength(13);
        const detail = (name: string) =>
          offers.find((offer) => NodePath.basename(offer.path) === name)?.detail;
        expect(detail("paired")).toContain("remote.git: a bare repository");
        expect(detail("paired")).toContain("main: its remote origin is in the scratch folder");
        expect(detail("paired")).toContain("partial: its remote origin is in the scratch folder");
        expect(detail("shared")).toContain("has worktrees elsewhere");
        expect(detail("secret")).toContain(".env.local");
        expect(detail("hidden")).toContain("README.md");
      }).pipe(Effect.provide(testLayer)),
  );

  EffectVitest.it.effect(
    "removes an offered folder only by its listed path and when nothing owns it",
    () =>
      Effect.gen(function* () {
        const folder = scratchFolder();
        const owned = new Set<string>();
        const guard = yield* build(folder, owned);
        yield* guard.run(settings as unknown as ServerSettings, folder.later);
        yield* TestClock.setTime(folder.later);
        const shots = NodePath.join(folder.scratch, "shots");
        const dirty = NodePath.join(folder.scratch, "dirty");

        const unlisted = yield* guard.removeOffered(NodePath.join(folder.scratch, "plain-x"));
        expect(unlisted).toMatchObject({ removed: false, reason: "it is not offered" });
        // Only direct children of the scratch folder go, even when the file lists more.
        const offersPath = NodePath.join(folder.stateDir, SCRATCH_OFFERS_FILE);
        const state = JSON.parse(NodeFS.readFileSync(offersPath, "utf8"));
        state.offers.push({ ...state.offers[0], path: folder.stateDir });
        NodeFS.writeFileSync(offersPath, JSON.stringify(state));
        const outside = yield* guard.removeOffered(folder.stateDir);
        expect(outside).toMatchObject({
          removed: false,
          reason: "it is not directly in the scratch folder",
        });
        expect(NodeFS.existsSync(folder.stateDir)).toBe(true);

        owned.add("shots");
        const taken = yield* guard.removeOffered(shots);
        expect(taken).toMatchObject({
          removed: false,
          reason: "a thread, session, terminal or project uses it",
        });
        expect(NodeFS.existsSync(shots)).toBe(true);

        const result = yield* guard.removeOffered(dirty);
        expect(result.removed).toBe(true);
        expect(NodeFS.existsSync(dirty)).toBe(false);
        expect(Object.keys(reasonsByName(folder.stateDir))).not.toContain("dirty");
        expect(Object.keys(reasonsByName(folder.stateDir))).toContain("shots");
      }).pipe(Effect.provide(testLayer)),
  );

  EffectVitest.it.effect(
    "keeps an offered folder a turn took while the removal waited for its lease",
    () =>
      Effect.gen(function* () {
        const folder = scratchFolder();
        const owned = new Set<string>();
        const leased: Array<string> = [];
        const guard = yield* build(folder, owned, (path) => {
          leased.push(path);
          // The turn start recorded its thread, then held the lease first.
          if (NodePath.basename(path) === "dirty") owned.add("dirty");
        });
        yield* guard.run(settings as unknown as ServerSettings, folder.later);
        yield* TestClock.setTime(folder.later);
        const dirty = NodePath.join(folder.scratch, "dirty");
        const result = yield* guard.removeOffered(dirty);
        expect(result).toMatchObject({
          removed: false,
          reason: "a thread, session, terminal or project uses it",
        });
        expect(NodeFS.existsSync(dirty)).toBe(true);
        expect(leased).toContain(dirty);
      }).pipe(Effect.provide(testLayer)),
  );

  EffectVitest.it.effect(
    "measures an offered folder before its lease and holds the lease only for the last checks and the removal",
    () =>
      Effect.gen(function* () {
        const user = NodeFS.realpathSync(
          NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "offer-")),
        );
        temps.push(user);
        const scratch = NodePath.join(user, "scratch");
        const stateDir = NodePath.join(user, "state");
        const big = NodePath.join(scratch, "big");
        NodeFS.mkdirSync(big, { recursive: true });
        NodeFS.mkdirSync(stateDir, { recursive: true });
        const now = Date.UTC(2026, 11, 10);
        const newestMs = now - 30 * DAY;
        yield* writeScratchOffers(stateDir, {
          checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
          offers: [{ path: big, bytes: 6e9, newestMs, reasons: ["large"], detail: "" }],
        });
        // Each step with whether the lease was held at that moment.
        const steps: Array<readonly [string, boolean]> = [];
        let leased = false;
        const step = (name: string) => steps.push([name, leased]);
        const result = yield* removeOfferedScratch({
          stateDir,
          requested: big,
          scratchRoots: [scratch],
          foldCase: false,
          now: Effect.succeed(now),
          processCwds: Effect.sync(() => {
            step("processes");
            return [];
          }),
          measureChild: (name) =>
            Effect.sync(() => {
              step("measure");
              return { name, kind: "directory" as const, bytes: 6e9, newestMs };
            }),
          isOwned: () =>
            Effect.sync(() => {
              step("owners");
              return false;
            }),
          remove: (path) =>
            Effect.sync(() => {
              step("remove");
              NodeFS.rmSync(path, { recursive: true });
            }),
          lease: (_path, effect) =>
            Effect.sync(() => {
              leased = true;
            }).pipe(
              Effect.andThen(effect),
              Effect.ensuring(
                Effect.sync(() => {
                  leased = false;
                }),
              ),
            ),
        });
        expect(result).toEqual({ removed: true, bytes: 6e9 });
        expect(steps).toEqual([
          ["measure", false],
          ["processes", true],
          ["owners", true],
          ["remove", true],
        ]);
      }).pipe(Effect.provide(testLayer)),
  );

  EffectVitest.it.effect("offers a repository whose Git check times out", () =>
    Effect.gen(function* () {
      const folder = scratchFolder();
      const started = yield* Deferred.make<void>();
      // A Git that never answers: only the check's own timeout ends the wait.
      const stuck = {
        execute: () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
      } as unknown as GitVcsDriver.GitVcsDriver["Service"];
      const fiber = yield* Effect.forkChild(
        inspectScratchFolder(stuck, NodePath.join(folder.scratch, "pushed")),
      );
      yield* Deferred.await(started);
      yield* TestClock.adjust("1 minute");
      const inspection = yield* Fiber.join(fiber);
      expect(inspection.reasons).toEqual(["check-failed"]);
      expect(inspection.detail).toContain("Git could not read it");
    }).pipe(Effect.provide(testLayer)),
  );
});
