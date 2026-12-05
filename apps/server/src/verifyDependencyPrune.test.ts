// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- real git verification copies, lock files and filesystem timestamps.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NetService from "@specweave-studio/shared/Net";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";

import { cli } from "./binCli.ts";

import {
  heavyCheckPaths,
  readHolder,
  releaseHeavyCheckLock,
  tryAcquireHeavyCheckLock,
  type HeavyCheckPaths,
} from "./cli/heavyCheckLock.ts";
import {
  ensureVerificationCopy,
  ensureVerificationCopyDependencies,
  VERIFICATION_INSTALL_COMMAND_ENV,
  VerificationCopyError,
} from "./cli/verificationCopy.ts";
import {
  decideVerificationCopyDependencyPrune,
  heavyCheckBusyReason,
  planVerificationCopyDependencyPrunes,
  pruneVerificationCopyDependencies,
  VERIFY_STATE_FILE,
  type VerifyDependencyPruneContext,
} from "./verifyDependencyPrune.ts";

let root: string;
let source: string;
let home: string;
let lockPaths: HeavyCheckPaths;
let installLog: string;
let env: NodeJS.ProcessEnv;

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

const ageTree = (target: string, msAgo: number, includeUsedMarker = true) => {
  const targetMs = Date.now() - msAgo;
  const seconds = targetMs / 1000;
  const usedFile = NodePath.join(target, ".git", "specwithcode-verify-used.json");
  if (includeUsedMarker && NodeFS.existsSync(usedFile)) {
    NodeFS.writeFileSync(usedFile, JSON.stringify({ usedAtMs: targetMs }));
  }
  const walk = (entry: string) => {
    const stat = NodeFS.lstatSync(entry);
    if (stat.isDirectory()) {
      for (const name of NodeFS.readdirSync(entry)) walk(NodePath.join(entry, name));
    }
    NodeFS.lutimesSync(entry, seconds, seconds);
  };
  walk(target);
};

const baseContext = (
  overrides: Partial<VerifyDependencyPruneContext> = {},
): VerifyDependencyPruneContext => ({
  livePaths: [],
  processCwds: [],
  now: Date.now(),
  foldCase: false,
  heavyCheckPaths: lockPaths,
  changedAt: (stat) => stat.mtimeMs,
  openFilesIn: async () => false,
  ...overrides,
});

beforeEach(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "verify-prune-")));
  source = NodePath.join(root, "source");
  home = NodePath.join(root, "home");
  lockPaths = heavyCheckPaths(NodePath.join(root, "locks"));
  installLog = NodePath.join(root, "installs.log");
  NodeFS.mkdirSync(source, { recursive: true });
  git(source, "init", "--quiet", "--initial-branch=main");
  git(source, "remote", "add", "origin", "https://example.com/acme/widgets.git");
  NodeFS.writeFileSync(
    NodePath.join(source, "package.json"),
    JSON.stringify({ name: "widgets", packageManager: "pnpm@11.10.0" }),
  );
  NodeFS.writeFileSync(NodePath.join(source, "pnpm-lock.yaml"), "lockfileVersion: 1\n");
  NodeFS.writeFileSync(NodePath.join(source, ".gitignore"), "node_modules\n");
  NodeFS.writeFileSync(NodePath.join(source, "index.ts"), "export const v = 1;\n");
  git(source, "add", "-A");
  git(source, "commit", "--quiet", "-m", "initial");

  const installScript = NodePath.join(root, "install.cjs");
  NodeFS.writeFileSync(
    installScript,
    `const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(${JSON.stringify(installLog)}, process.cwd() + "\\n");
fs.mkdirSync(path.join(process.cwd(), "node_modules", "left-pad"), { recursive: true });
fs.writeFileSync(path.join(process.cwd(), "node_modules", ".modules.yaml"), "layoutVersion: 5\\n");
`,
  );
  env = {
    ...process.env,
    [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${installScript}"`,
  };
});

afterEach(() => {
  NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("verifyDependencyPrune", () => {
  it("prunes idle verify/ node_modules, clears verify state first, keeps checkout, and reinstalls cleanly", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const modules = NodePath.join(copy, "node_modules");
    const stateFile = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isTrue(NodeFS.existsSync(stateFile));

    // Recent copy stays untouched.
    const freshPlan = await planVerificationCopyDependencyPrunes(home, baseContext());
    assert.strictEqual(freshPlan.length, 1);
    assert.strictEqual(freshPlan[0]!.action, "keep");
    assert.include(freshPlan[0]!.reason, "idle period");

    // After 25 hours idle, plan marks it prunable and prune removes state + node_modules while keeping checkout.
    ageTree(copy, 25 * 3_600_000);
    const idlePlan = await planVerificationCopyDependencyPrunes(home, baseContext());
    assert.strictEqual(idlePlan.length, 1);
    assert.strictEqual(idlePlan[0]!.action, "prune");
    assert.deepStrictEqual(idlePlan[0]!.installs, [modules]);

    const result = await pruneVerificationCopyDependencies(copy, baseContext());
    assert.strictEqual(result.result, "pruned");
    assert.deepStrictEqual(result.removed, [modules]);
    assert.isFalse(NodeFS.existsSync(modules));
    assert.isFalse(NodeFS.existsSync(stateFile));
    // Checkout itself and heavy-check lock state remain intact and free.
    assert.isTrue(NodeFS.existsSync(NodePath.join(copy, ".git")));
    assert.isTrue(NodeFS.existsSync(NodePath.join(copy, "index.ts")));
    assert.isNull(readHolder(lockPaths));

    // Next ensureVerificationCopy cleanly reinstalls node_modules.
    const second = ensureVerificationCopy({ source, home, env });
    assert.isTrue(second.installed);
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isTrue(NodeFS.existsSync(stateFile));
    assert.strictEqual(
      NodeFS.readFileSync(installLog, "utf8").split("\n").filter(Boolean).length,
      2,
    );
  });

  it("refuses to prune while heavy-check lock is held or a live/unreadable ticket is queued", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const modules = NodePath.join(copy, "node_modules");
    const stateFile = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    ageTree(copy, 25 * 3_600_000);

    // 1. Live holder holds heavy-checks.lock.
    const held = tryAcquireHeavyCheckLock({ paths: lockPaths, command: ["checks", "run"] });
    assert.isNotNull(held);
    try {
      assert.isNotNull(heavyCheckBusyReason(lockPaths));
      const planned = await decideVerificationCopyDependencyPrune(copy, baseContext());
      assert.strictEqual(planned?.action, "keep");
      assert.include(planned?.reason ?? "", "heavy-check");

      // Apply fails fast without waiting and leaves both state file and node_modules untouched.
      const pruned = await pruneVerificationCopyDependencies(copy, baseContext());
      assert.strictEqual(pruned.result, "skipped");
      assert.include(pruned.detail ?? "", "heavy-check gate is held");
      assert.isTrue(NodeFS.existsSync(modules));
      assert.isTrue(NodeFS.existsSync(stateFile));
    } finally {
      releaseHeavyCheckLock(lockPaths, held!.id);
    }

    // 2. A live queued waiter blocks both planning and pruning.
    NodeFS.mkdirSync(lockPaths.queueDir, { recursive: true });
    const liveTicket = NodePath.join(lockPaths.queueDir, "000000000000001-live.json");
    NodeFS.writeFileSync(
      liveTicket,
      JSON.stringify({
        pid: process.pid,
        startedAt: null,
        host: NodeOS.hostname(),
        label: "checks",
        cwd: copy,
        threadId: null,
        enqueuedAt: new Date().toISOString(),
      }),
    );
    try {
      const planned = await decideVerificationCopyDependencyPrune(copy, baseContext());
      assert.strictEqual(planned?.action, "keep");
      assert.include(planned?.reason ?? "", "waiting on the heavy-check gate");
      const pruned = await pruneVerificationCopyDependencies(copy, baseContext());
      assert.strictEqual(pruned.result, "skipped");
      assert.isTrue(NodeFS.existsSync(modules));
    } finally {
      NodeFS.rmSync(liveTicket, { force: true });
    }

    // 3. An unreadable/malformed or invalid-identity ticket fails closed in BOTH plan and apply.
    for (const [label, body] of [
      ["malformed", "{not json"],
      ["invalid-pid", JSON.stringify({ pid: "bad", host: NodeOS.hostname() })],
      ["invalid-host", JSON.stringify({ pid: process.pid, host: "" })],
    ] as const) {
      const badTicket = NodePath.join(lockPaths.queueDir, `000000000000002-${label}.json`);
      NodeFS.writeFileSync(badTicket, body);
      try {
        assert.include(heavyCheckBusyReason(lockPaths) ?? "", "unreadable ticket");
        const planned = await decideVerificationCopyDependencyPrune(copy, baseContext());
        assert.strictEqual(planned?.action, "keep");
        const pruned = await pruneVerificationCopyDependencies(copy, baseContext());
        assert.strictEqual(pruned.result, "skipped");
        assert.include(pruned.detail ?? "", "unreadable ticket");
        assert.isTrue(NodeFS.existsSync(modules));
        assert.isTrue(NodeFS.existsSync(stateFile));
      } finally {
        NodeFS.rmSync(badTicket, { force: true });
      }
    }

    // 4. A lock file with malformed/non-positive pid fails closed instead of crashing.
    NodeFS.mkdirSync(lockPaths.dir, { recursive: true });
    NodeFS.writeFileSync(lockPaths.lockFile, JSON.stringify({ pid: 0, host: NodeOS.hostname() }));
    try {
      assert.isNotNull(heavyCheckBusyReason(lockPaths));
      const pruned = await pruneVerificationCopyDependencies(copy, baseContext());
      assert.strictEqual(pruned.result, "skipped");
      assert.isTrue(NodeFS.existsSync(modules));
    } finally {
      NodeFS.rmSync(lockPaths.lockFile, { force: true });
    }
  });

  it("keeps node_modules when live owner, process cwd, open files, or unknown processes guard it", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    ageTree(copy, 25 * 3_600_000);

    const byOwner = await decideVerificationCopyDependencyPrune(
      copy,
      baseContext({ livePaths: [{ paths: [copy], owner: "thread t-1" }] }),
    );
    assert.strictEqual(byOwner?.action, "keep");
    assert.include(byOwner?.reason ?? "", "thread t-1");

    const byCwd = await decideVerificationCopyDependencyPrune(
      copy,
      baseContext({ processCwds: [NodePath.join(copy, "packages")] }),
    );
    assert.strictEqual(byCwd?.action, "keep");
    assert.include(byCwd?.reason ?? "", "process is working");

    const byUnknownProcs = await decideVerificationCopyDependencyPrune(
      copy,
      baseContext({ processCwds: null }),
    );
    assert.strictEqual(byUnknownProcs?.action, "keep");
    assert.include(byUnknownProcs?.reason ?? "", "cannot list running processes");

    const byOpenFile = await decideVerificationCopyDependencyPrune(
      copy,
      baseContext({ openFilesIn: async () => true }),
    );
    assert.strictEqual(byOpenFile?.action, "keep");
    assert.include(byOpenFile?.reason ?? "", "file open");

    const byUnknownOpen = await decideVerificationCopyDependencyPrune(
      copy,
      baseContext({ openFilesIn: async () => null }),
    );
    assert.strictEqual(byUnknownOpen?.action, "keep");
    assert.include(byUnknownOpen?.reason ?? "", "cannot check for open files");
  });

  it("keeps node_modules when state file is non-regular, symlinked, or cannot be cleared", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const modules = NodePath.join(copy, "node_modules");
    const stateFile = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    // 1. Replace state file with a symlink to an outside file: refuses without unlinking target.
    const outside = NodePath.join(root, "outside-secret.txt");
    NodeFS.writeFileSync(outside, "keep");
    NodeFS.rmSync(stateFile);
    NodeFS.symlinkSync(outside, stateFile);
    ageTree(copy, 25 * 3_600_000);

    const symlinkResult = await pruneVerificationCopyDependencies(copy, baseContext());
    assert.strictEqual(symlinkResult.result, "failed");
    assert.include(symlinkResult.detail ?? "", "changed or became a symlink");
    assert.isTrue(NodeFS.existsSync(outside));
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isNull(readHolder(lockPaths));

    // 2. Replace state file with a non-empty directory: also refused safely.
    NodeFS.rmSync(stateFile);
    NodeFS.mkdirSync(stateFile);
    NodeFS.writeFileSync(NodePath.join(stateFile, "blocker"), "x");
    ageTree(copy, 25 * 3_600_000);

    const dirResult = await pruneVerificationCopyDependencies(copy, baseContext());
    assert.strictEqual(dirResult.result, "failed");
    assert.include(dirResult.detail ?? "", "changed or became a symlink");
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isNull(readHolder(lockPaths));

    // 3. Regular state file inside a read-only .git fails unlink and preserves node_modules.
    if (HostProcessPlatform.defaultValue() !== "win32" && process.getuid?.() !== 0) {
      NodeFS.rmSync(stateFile, { recursive: true, force: true });
      NodeFS.writeFileSync(stateFile, JSON.stringify({ lockfileHash: "h" }));
      ageTree(copy, 25 * 3_600_000);
      const gitDir = NodePath.join(copy, ".git");
      NodeFS.chmodSync(gitDir, 0o555);
      try {
        const roResult = await pruneVerificationCopyDependencies(copy, baseContext());
        assert.strictEqual(roResult.result, "failed");
        assert.include(roResult.detail ?? "", VERIFY_STATE_FILE);
        assert.isTrue(NodeFS.existsSync(modules));
        assert.isNull(readHolder(lockPaths));
      } finally {
        NodeFS.chmodSync(gitDir, 0o755);
      }
    }
  });

  it("defends against mid-loop symlink swaps, in-lock fresh owners, and fresh/corrupt verify-used markers", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const modules = NodePath.join(copy, "node_modules");
    const pkgDir = NodePath.join(copy, "packages", "a");
    const pkgModules = NodePath.join(pkgDir, "node_modules");
    NodeFS.mkdirSync(NodePath.join(pkgModules, "dep"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(pkgDir, "package.json"), JSON.stringify({ name: "a" }));
    NodeFS.writeFileSync(NodePath.join(pkgModules, ".modules.yaml"), "layoutVersion: 5\n");

    // 1. Fresh specwithcode-verify-used.json keeps copy even when all file mtimes are aged >24h.
    ageTree(copy, 25 * 3_600_000, false);
    const freshUsedPlan = await decideVerificationCopyDependencyPrune(copy, baseContext());
    assert.strictEqual(freshUsedPlan?.action, "keep");
    assert.include(freshUsedPlan?.reason ?? "", "idle period");

    // 2. Malformed specwithcode-verify-used.json fails closed.
    const usedFile = NodePath.join(copy, ".git", "specwithcode-verify-used.json");
    NodeFS.writeFileSync(usedFile, "{corrupt");
    const corruptUsedPlan = await decideVerificationCopyDependencyPrune(copy, baseContext());
    assert.strictEqual(corruptUsedPlan?.action, "keep");
    assert.include(corruptUsedPlan?.reason ?? "", "specwithcode-verify-used.json");

    // 3. In-lock refreshContext returning a newly arrived live owner or abortReason cancels prune.
    ageTree(copy, 25 * 3_600_000, true);
    const abortedByOwner = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        refreshContext: async () => ({
          livePaths: [{ paths: [copy], owner: "thread newly-opened" }],
          processCwds: [],
          now: Date.now(),
        }),
      }),
    );
    assert.strictEqual(abortedByOwner.result, "skipped");
    assert.include(abortedByOwner.detail ?? "", "thread newly-opened");
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isNull(readHolder(lockPaths));

    const abortedByGuard = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        refreshContext: async () => ({ abortReason: "another instance appeared" }),
      }),
    );
    assert.strictEqual(abortedByGuard.result, "skipped");
    assert.include(abortedByGuard.detail ?? "", "another instance appeared");
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isNull(readHolder(lockPaths));

    // 4a. Pre-quarantine symlink swap fails closed, preserves victim, and rolls back verify state + sibling installs.
    const victim = NodePath.join(root, "outside-victim");
    NodeFS.mkdirSync(victim, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(victim, "precious.txt"), "safe");
    const statePath = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    let swapRefreshes = 0;
    const preSwapped = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        refreshContext: async () => {
          swapRefreshes += 1;
          if (swapRefreshes === 2) {
            NodeFS.rmSync(pkgModules, { recursive: true, force: true });
            NodeFS.symlinkSync(victim, pkgModules);
          }
          return { livePaths: [], processCwds: [], now: Date.now() };
        },
      }),
    );
    assert.strictEqual(swapRefreshes, 2);
    assert.strictEqual(preSwapped.result, "failed");
    assert.include(preSwapped.detail ?? "", "changed or became a symlink");
    assert.isTrue(NodeFS.existsSync(NodePath.join(victim, "precious.txt")));
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isTrue(NodeFS.existsSync(statePath));
    assert.isNull(readHolder(lockPaths));

    // 4b. Restore pkgModules; a symlink placed at the original path during removeDir cannot affect victim because all installs are pre-quarantined.
    NodeFS.unlinkSync(pkgModules);
    NodeFS.mkdirSync(NodePath.join(pkgModules, "dep"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(pkgModules, ".modules.yaml"), "layoutVersion: 5\n");
    ageTree(copy, 25 * 3_600_000);
    let calls = 0;
    const swappedMidDelete = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        removeDir: async (target) => {
          calls += 1;
          NodeFS.rmSync(target, { recursive: true, force: true });
          if (calls === 1 && !NodeFS.existsSync(pkgModules)) {
            NodeFS.symlinkSync(victim, pkgModules);
          }
        },
      }),
    );
    assert.strictEqual(swappedMidDelete.result, "pruned");
    assert.isTrue(NodeFS.existsSync(NodePath.join(victim, "precious.txt")));
    assert.isTrue(NodeFS.lstatSync(pkgModules).isSymbolicLink());
    assert.isNull(readHolder(lockPaths));
  });

  it("blocks late queue tickets, malformed startedAt tickets (non-mutating), late live bindings, and replaced node_modules directories", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const modules = NodePath.join(copy, "node_modules");
    const stateFile = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    ageTree(copy, 25 * 3_600_000);

    // 1. Malformed ticket with numeric startedAt fails closed and is NEVER unlinked.
    NodeFS.mkdirSync(lockPaths.queueDir, { recursive: true });
    const malformedTicket = NodePath.join(lockPaths.queueDir, "0000000000001-malformed.json");
    NodeFS.writeFileSync(
      malformedTicket,
      JSON.stringify({ pid: process.pid, host: NodeOS.hostname(), startedAt: 123 }),
    );
    const malformedRes = await pruneVerificationCopyDependencies(copy, baseContext());
    assert.strictEqual(malformedRes.result, "skipped");
    assert.include(malformedRes.detail ?? "", "unreadable");
    assert.isTrue(NodeFS.existsSync(malformedTicket));
    assert.isTrue(NodeFS.existsSync(modules));
    NodeFS.rmSync(malformedTicket);

    // 2. Live queue ticket arriving during openFilesIn aborts before any disk mutation.
    const lateTicket = NodePath.join(lockPaths.queueDir, "0000000000002-late.json");
    const lateQueueRes = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        probe: { isRunning: () => true, startTimeOf: () => "started" },
        openFilesIn: async () => {
          NodeFS.writeFileSync(
            lateTicket,
            JSON.stringify({
              id: "late",
              pid: process.pid,
              host: NodeOS.hostname(),
              startedAt: "started",
              enqueuedAt: new Date().toISOString(),
            }),
          );
          return false;
        },
      }),
    );
    assert.strictEqual(lateQueueRes.result, "skipped");
    assert.include(lateQueueRes.detail ?? "", "waiting on the heavy-check gate");
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isTrue(NodeFS.existsSync(stateFile));
    NodeFS.rmSync(lateTicket);

    // 3. Thread bound during openFilesIn is caught by the final mutation-boundary refreshContext.
    let bound = false;
    let refreshes = 0;
    const lateBindRes = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        refreshContext: async () => {
          refreshes += 1;
          return {
            livePaths: bound ? [{ owner: "late thread", paths: [copy] }] : [],
            processCwds: [],
            now: Date.now(),
          };
        },
        openFilesIn: async () => {
          bound = true;
          return false;
        },
      }),
    );
    assert.strictEqual(lateBindRes.result, "skipped");
    assert.include(lateBindRes.detail ?? "", "late thread");
    assert.isAtLeast(refreshes, 2);
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isTrue(NodeFS.existsSync(stateFile));

    // 4. Replacing node_modules with a fresh real directory (even with backdated mtimes) during openFilesIn fails closed on (dev, ino).
    const movedAside = NodePath.join(root, "old-modules-aside");
    const swappedDirRes = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        openFilesIn: async () => {
          NodeFS.renameSync(modules, movedAside);
          NodeFS.mkdirSync(modules, { recursive: true });
          NodeFS.writeFileSync(NodePath.join(modules, "unique.txt"), "keep-me");
          ageTree(copy, 25 * 3_600_000);
          return false;
        },
      }),
    );
    assert.strictEqual(swappedDirRes.result, "failed");
    assert.include(swappedDirRes.detail ?? "", "changed or became a symlink");
    assert.isTrue(NodeFS.existsSync(NodePath.join(modules, "unique.txt")));
    assert.isTrue(NodeFS.existsSync(stateFile));
    assert.isNull(readHolder(lockPaths));
  });

  it("keeps state file intact when a waiter arrives during final refreshContext, and refuses node_modules swapped during git ls-files", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const modules = NodePath.join(copy, "node_modules");
    const stateFile = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    ageTree(copy, 25 * 3_600_000);
    NodeFS.mkdirSync(lockPaths.queueDir, { recursive: true });

    // 1. Waiter arriving during the final refreshContext() aborts BEFORE unlinking specwithcode-verify.json.
    let refreshCount = 0;
    const lateTicket = NodePath.join(lockPaths.queueDir, "000002-during-refresh.json");
    const refreshWaiterRes = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        probe: { isRunning: () => true, startTimeOf: () => "started" },
        refreshContext: async () => {
          refreshCount += 1;
          if (refreshCount === 2) {
            NodeFS.writeFileSync(
              lateTicket,
              JSON.stringify({
                id: "during-refresh",
                pid: process.pid,
                host: NodeOS.hostname(),
                startedAt: "started",
                enqueuedAt: new Date().toISOString(),
              }),
            );
          }
          return { livePaths: [], processCwds: [], now: Date.now() };
        },
      }),
    );
    assert.strictEqual(refreshWaiterRes.result, "skipped");
    assert.include(refreshWaiterRes.detail ?? "", "waiting on the heavy-check gate");
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isTrue(NodeFS.existsSync(stateFile));
    NodeFS.rmSync(lateTicket);

    // 2. Replacing node_modules with a fresh directory while `git ls-files` is running fails closed.
    if (HostProcessPlatform.defaultValue() !== "win32") {
      const realGit = NodeChildProcess.execFileSync("which", ["git"], { encoding: "utf8" }).trim();
      const fakeBin = NodePath.join(root, "fake-git-bin");
      const movedAside = NodePath.join(root, "ls-files-old-modules");
      const markerFile = NodePath.join(root, "ls-files-swapped");
      NodeFS.mkdirSync(fakeBin, { recursive: true });
      const wrapper = NodePath.join(fakeBin, "git");
      NodeFS.writeFileSync(
        wrapper,
        [
          "#!/bin/sh",
          `if [ "$1" = "ls-files" ] && [ ! -f "${markerFile}" ]; then`,
          `  touch "${markerFile}"`,
          `  mv "${modules}" "${movedAside}"`,
          `  mkdir -p "${modules}"`,
          `  printf 'keep-me' > "${NodePath.join(modules, "unique.txt")}"`,
          "fi",
          `exec "${realGit}" "$@"`,
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      const prevPath = process.env.PATH;
      process.env.PATH = `${fakeBin}${NodePath.delimiter}${prevPath ?? ""}`;
      try {
        const swapDuringLsFiles = await pruneVerificationCopyDependencies(copy, baseContext());
        assert.isTrue(NodeFS.existsSync(markerFile));
        assert.strictEqual(swapDuringLsFiles.result, "skipped");
        assert.include(swapDuringLsFiles.detail ?? "", "changed or became a symlink");
        assert.isTrue(NodeFS.existsSync(NodePath.join(modules, "unique.txt")));
        assert.isTrue(NodeFS.existsSync(stateFile));
      } finally {
        if (prevPath === undefined) delete process.env.PATH;
        else process.env.PATH = prevPath;
      }
    }
  });

  it.effect.skipIf(HostProcessPlatform.defaultValue() === "win32")(
    "clones sweep without --root removes stray clones in default and custom worktrees/, protects linked worktrees, and prunes idle verify/ node_modules",
    () =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const prevExit = process.exitCode;
          const prevLocks = process.env.STUDIO_HEAVY_CHECKS_DIR;
          const prevTmp = process.env.TMPDIR;
          process.exitCode = undefined;
          process.env.STUDIO_HEAVY_CHECKS_DIR = lockPaths.dir;
          const isolatedTmp = NodePath.join(root, "isolated-tmp");
          NodeFS.mkdirSync(isolatedTmp, { recursive: true });
          process.env.TMPDIR = isolatedTmp;
          return { prevExit, prevLocks, prevTmp };
        }),
        () =>
          Effect.gen(function* () {
            const bareOrigin = NodePath.join(root, "bare-origin.git");
            git(root, "init", "--quiet", "--bare", "--initial-branch=main", bareOrigin);
            git(source, "remote", "set-url", "origin", bareOrigin);
            git(source, "push", "--quiet", "origin", "HEAD:main");

            // 1. Default <home>/worktrees/ has a stray full clone AND a linked worktree.
            const projectBucket = NodePath.join(home, "worktrees", "widgets");
            const strayDefault = NodePath.join(projectBucket, "stray-clone");
            const linkedWorktree = NodePath.join(projectBucket, "linked-wt");
            NodeFS.mkdirSync(projectBucket, { recursive: true });
            git(root, "clone", "--quiet", bareOrigin, strayDefault);
            git(source, "worktree", "add", "--quiet", "-b", "linked-wt", linkedWorktree);
            ageTree(strayDefault, 3 * 3_600_000);
            ageTree(linkedWorktree, 3 * 3_600_000);

            // 2. Custom worktreesDirectory configured in settings.json also has a stray full clone.
            const customWorktrees = NodePath.join(root, "custom-worktrees");
            const strayCustom = NodePath.join(customWorktrees, "widgets", "stray-custom");
            NodeFS.mkdirSync(NodePath.dirname(strayCustom), { recursive: true });
            git(root, "clone", "--quiet", bareOrigin, strayCustom);
            ageTree(strayCustom, 3 * 3_600_000);

            // 3. Idle <home>/verify/widgets copy has node_modules older than 24h.
            const { path: verifyCopy } = ensureVerificationCopy({ source, home, env });
            const verifyModules = NodePath.join(verifyCopy, "node_modules");
            const verifyState = NodePath.join(verifyCopy, ".git", VERIFY_STATE_FILE);
            assert.isTrue(NodeFS.existsSync(verifyModules));
            assert.isTrue(NodeFS.existsSync(verifyState));
            ageTree(verifyCopy, 25 * 3_600_000);

            // 4. Write userdata/statev2.sqlite and userdata/settings.json.
            const userdata = NodePath.join(home, "userdata");
            NodeFS.mkdirSync(userdata, { recursive: true });
            NodeFS.writeFileSync(
              NodePath.join(userdata, "settings.json"),
              JSON.stringify({ worktreesDirectory: customWorktrees }),
            );
            const db = new NodeSqlite.DatabaseSync(NodePath.join(userdata, "statev2.sqlite"));
            try {
              db.exec(`
                PRAGMA journal_mode=WAL;
                CREATE TABLE projection_projects (workspace_root TEXT, deleted_at TEXT, workspace_settings_json TEXT);
                CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT, deleted_at TEXT, archived_at TEXT);
                CREATE TABLE orchestration_v2_effect_outbox (thread_id TEXT, status TEXT);
                CREATE TABLE orchestration_v2_projection_provider_sessions (payload_json TEXT, status TEXT, thread_id TEXT);
              `);
              db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?)").run(
                source,
                null,
                JSON.stringify({ environment: { repositories: [] } }),
              );
            } finally {
              db.close();
            }

            // Advance TestClock past the 24 h idle threshold so real filesystem ctimes
            // (which POSIX resets to wall-clock now on utimes/writes) look >24 h old.
            // @effect-diagnostics-next-line globalDateInEffect:off -- setting TestClock relative to real wall clock after creating files.
            yield* TestClock.setTime(Date.now() + 25 * 3_600_000);
            yield* Command.runWith(cli, { version: "0.0.0" })([
              "clones",
              "sweep",
              "--base-dir",
              home,
              "--no-pull-requests",
              "--apply",
              "--json",
            ]).pipe(
              Effect.provide(
                Layer.mergeAll(NodeServices.layer, NetService.layer, TestConsole.layer),
              ),
            );
            const logs = (yield* TestConsole.logLines).map(String);
            const errs = (yield* TestConsole.errorLines).map(String);
            assert.strictEqual(
              process.exitCode ?? 0,
              0,
              JSON.stringify({ exitCode: process.exitCode, logs, errs }),
            );
            const rows = logs.map((line) => JSON.parse(line) as Record<string, unknown>);
            const summary = rows.at(-1);
            assert.strictEqual(summary?.kind, "summary");
            assert.strictEqual(summary?.removed, 2);
            assert.strictEqual(summary?.dependenciesPruned, 1);

            // Stray clones removed; project bucket and linked worktree stay; verify checkout stays without node_modules/state.
            assert.isFalse(NodeFS.existsSync(strayDefault));
            assert.isFalse(NodeFS.existsSync(strayCustom));
            assert.isTrue(NodeFS.existsSync(projectBucket));
            assert.isTrue(NodeFS.existsSync(linkedWorktree));
            assert.isTrue(NodeFS.existsSync(NodePath.join(verifyCopy, ".git")));
            assert.isFalse(NodeFS.existsSync(verifyModules));
            assert.isFalse(NodeFS.existsSync(verifyState));
          }),
        ({ prevExit, prevLocks, prevTmp }) =>
          Effect.sync(() => {
            process.exitCode = prevExit;
            if (prevLocks === undefined) delete process.env.STUDIO_HEAVY_CHECKS_DIR;
            else process.env.STUDIO_HEAVY_CHECKS_DIR = prevLocks;
            if (prevTmp === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = prevTmp;
          }),
      ),
  );

  it.effect.skipIf(HostProcessPlatform.defaultValue() === "win32")(
    "clones sweep --apply refuses when removeMergedClones is off or another instance shares baseDir",
    () =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const prevExit = process.exitCode;
          const prevLocks = process.env.STUDIO_HEAVY_CHECKS_DIR;
          const prevTmp = process.env.TMPDIR;
          process.exitCode = undefined;
          process.env.STUDIO_HEAVY_CHECKS_DIR = lockPaths.dir;
          const isolatedTmp = NodePath.join(root, "isolated-tmp-guard");
          NodeFS.mkdirSync(isolatedTmp, { recursive: true });
          process.env.TMPDIR = isolatedTmp;
          return { prevExit, prevLocks, prevTmp };
        }),
        () =>
          Effect.gen(function* () {
            const bareOrigin = NodePath.join(root, "bare-origin-guard.git");
            git(root, "init", "--quiet", "--bare", "--initial-branch=main", bareOrigin);
            git(source, "remote", "set-url", "origin", bareOrigin);
            git(source, "push", "--quiet", "origin", "HEAD:main");

            const stray = NodePath.join(home, "worktrees", "widgets", "stray-guard");
            NodeFS.mkdirSync(NodePath.dirname(stray), { recursive: true });
            git(root, "clone", "--quiet", bareOrigin, stray);
            ageTree(stray, 3 * 3_600_000);

            const { path: verifyCopy } = ensureVerificationCopy({ source, home, env });
            const verifyModules = NodePath.join(verifyCopy, "node_modules");
            ageTree(verifyCopy, 25 * 3_600_000);

            const userdata = NodePath.join(home, "userdata");
            NodeFS.mkdirSync(userdata, { recursive: true });
            const db = new NodeSqlite.DatabaseSync(NodePath.join(userdata, "statev2.sqlite"));
            try {
              db.exec(`
                PRAGMA journal_mode=WAL;
                CREATE TABLE projection_projects (workspace_root TEXT, deleted_at TEXT, workspace_settings_json TEXT);
                CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT, deleted_at TEXT, archived_at TEXT);
                CREATE TABLE orchestration_v2_effect_outbox (thread_id TEXT, status TEXT);
                CREATE TABLE orchestration_v2_projection_provider_sessions (payload_json TEXT, status TEXT, thread_id TEXT);
              `);
              db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?)").run(
                source,
                null,
                JSON.stringify({ environment: { repositories: [] } }),
              );
            } finally {
              db.close();
            }

            // @effect-diagnostics-next-line globalDateInEffect:off -- setting TestClock relative to real wall clock after creating files.
            yield* TestClock.setTime(Date.now() + 25 * 3_600_000);

            // Case 1: storageCleanup.removeMergedClones === false refuses --apply.
            NodeFS.writeFileSync(
              NodePath.join(userdata, "settings.json"),
              JSON.stringify({ storageCleanup: { removeMergedClones: false } }),
            );
            yield* Command.runWith(cli, { version: "0.0.0" })([
              "clones",
              "sweep",
              "--base-dir",
              home,
              "--no-pull-requests",
              "--apply",
              "--json",
            ]).pipe(
              Effect.provide(
                Layer.mergeAll(NodeServices.layer, NetService.layer, TestConsole.layer),
              ),
            );
            assert.strictEqual(process.exitCode, 2);
            assert.isTrue(NodeFS.existsSync(stray));
            assert.isTrue(NodeFS.existsSync(verifyModules));

            // Case 2: removeMergedClones enabled, but a sibling instance DB exists under home.
            process.exitCode = undefined;
            NodeFS.writeFileSync(
              NodePath.join(userdata, "settings.json"),
              JSON.stringify({ storageCleanup: { removeMergedClones: true } }),
            );
            const otherInstance = NodePath.join(home, "dev");
            NodeFS.mkdirSync(otherInstance, { recursive: true });
            NodeFS.writeFileSync(NodePath.join(otherInstance, "statev2.sqlite"), "");
            yield* Command.runWith(cli, { version: "0.0.0" })([
              "clones",
              "sweep",
              "--base-dir",
              home,
              "--no-pull-requests",
              "--apply",
              "--json",
            ]).pipe(
              Effect.provide(
                Layer.mergeAll(NodeServices.layer, NetService.layer, TestConsole.layer),
              ),
            );
            assert.strictEqual(process.exitCode, 2);
            assert.isTrue(NodeFS.existsSync(stray));
            assert.isTrue(NodeFS.existsSync(verifyModules));
          }),
        ({ prevExit, prevLocks, prevTmp }) =>
          Effect.sync(() => {
            process.exitCode = prevExit;
            if (prevLocks === undefined) delete process.env.STUDIO_HEAVY_CHECKS_DIR;
            else process.env.STUDIO_HEAVY_CHECKS_DIR = prevLocks;
            if (prevTmp === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = prevTmp;
          }),
      ),
  );

  it("preserves legacy custom-installer provenance before unlinking verify state and fails closed on symlinked config", async () => {
    const customScript = NodePath.join(root, "legacy-custom-prune-install.mjs");
    NodeFS.writeFileSync(
      customScript,
      [
        'import fs from "node:fs";',
        'fs.mkdirSync("node_modules/pkg", { recursive: true });',
        'fs.writeFileSync("node_modules/.modules.yaml", "layoutVersion: 5\\n");',
      ].join("\n"),
    );
    const customEnv = {
      ...env,
      [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${customScript}"`,
    };
    const unsetEnv: NodeJS.ProcessEnv = { ...env };
    delete unsetEnv[VERIFICATION_INSTALL_COMMAND_ENV];

    const { path: copy } = ensureVerificationCopy({ source, home, env: customEnv });
    const configPath = NodePath.join(copy, ".git", "specwithcode-verify-config.json");
    const statePath = NodePath.join(copy, ".git", "specwithcode-verify.json");
    const modulesPath = NodePath.join(copy, "node_modules");

    // Simulate a legacy copy created before specwithcode-verify-config.json existed.
    NodeFS.unlinkSync(configPath);

    // Case 1: Symlinked config path fails closed without unlinking state or node_modules.
    const outsideTarget = NodePath.join(root, "outside-config.json");
    NodeFS.writeFileSync(outsideTarget, "{}");
    NodeFS.symlinkSync(outsideTarget, configPath);
    ageTree(copy, 25 * 3_600_000);
    const failed = await pruneVerificationCopyDependencies(copy, baseContext());
    assert.strictEqual(failed.result, "failed");
    assert.include(failed.detail ?? "", "specwithcode-verify-config.json");
    assert.isTrue(NodeFS.existsSync(statePath));
    assert.isTrue(NodeFS.existsSync(modulesPath));
    NodeFS.unlinkSync(configPath);
    ageTree(copy, 25 * 3_600_000);

    // Case 2: Pruning a legacy custom copy without prior warm reuse preserves config before unlinking state.
    const pruned = await pruneVerificationCopyDependencies(copy, baseContext());
    assert.strictEqual(pruned.result, "pruned");
    assert.isFalse(NodeFS.existsSync(statePath));
    assert.isFalse(NodeFS.existsSync(modulesPath));
    assert.isTrue(NodeFS.existsSync(configPath));
    const saved = JSON.parse(NodeFS.readFileSync(configPath, "utf8")) as {
      customInstallCommand: boolean;
      command: string;
    };
    assert.strictEqual(saved.customInstallCommand, true);
    assert.strictEqual(saved.command, customEnv[VERIFICATION_INSTALL_COMMAND_ENV]);

    // Subsequent direct checks run without override refuses silent default-installer fallback.
    let caught: unknown = null;
    try {
      ensureVerificationCopyDependencies({
        copy,
        env: unsetEnv,
        ignoreUnsetCommandMismatch: true,
      });
    } catch (cause) {
      caught = cause;
    }
    assert.instanceOf(caught, VerificationCopyError);
    assert.include((caught as VerificationCopyError).message, VERIFICATION_INSTALL_COMMAND_ENV);
  });

  it("refuses to prune verification copy node_modules containing a nested git checkout", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const otherRepo = NodePath.join(root, "other-repo-verify-nm");
    NodeFS.mkdirSync(otherRepo, { recursive: true });
    git(otherRepo, "init", "--quiet", "--initial-branch=main");
    NodeFS.writeFileSync(NodePath.join(otherRepo, "keep.txt"), "v1\n");
    git(otherRepo, "add", "keep.txt");
    git(otherRepo, "commit", "--quiet", "-m", "init other");

    const foreignWt = NodePath.join(copy, "node_modules", "foreign");
    git(otherRepo, "worktree", "add", "--quiet", "-b", "verify-nm-branch", foreignWt, "main");
    const foreignFile = NodePath.join(foreignWt, "keep.txt");
    NodeFS.writeFileSync(foreignFile, "unsaved edit inside verify node_modules\n");
    ageTree(copy, 25 * 3_600_000);

    const decision = await decideVerificationCopyDependencyPrune(copy, baseContext());
    assert.isNull(decision);

    const result = await pruneVerificationCopyDependencies(copy, baseContext());
    assert.strictEqual(result.result, "skipped");
    assert.strictEqual(
      NodeFS.readFileSync(foreignFile, "utf8"),
      "unsaved edit inside verify node_modules\n",
    );
  });

  it.skipIf(HostProcessPlatform.defaultValue() === "win32")(
    "fails closed without moving specwithcode-verify.json when a lockfile is a symlinked FIFO",
    async () => {
      const customScript = NodePath.join(root, "legacy-fifo-install.mjs");
      NodeFS.writeFileSync(
        customScript,
        [
          'import fs from "node:fs";',
          'fs.mkdirSync("node_modules/pkg", { recursive: true });',
          'fs.writeFileSync("node_modules/.modules.yaml", "layoutVersion: 5\\n");',
        ].join("\n"),
      );
      const customEnv = {
        ...process.env,
        [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${customScript}"`,
      };
      const { path: copy } = ensureVerificationCopy({ source, home, env: customEnv });
      const statePath = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
      const configPath = NodePath.join(copy, ".git", "specwithcode-verify-config.json");
      NodeFS.unlinkSync(configPath);

      const fifoPath = NodePath.join(root, "lockfile.fifo");
      NodeChildProcess.execFileSync("mkfifo", [fifoPath]);
      const lockPath = NodePath.join(copy, "pnpm-lock.yaml");
      NodeFS.unlinkSync(lockPath);
      NodeFS.symlinkSync(fifoPath, lockPath);
      ageTree(copy, 25 * 3_600_000);

      // Must fail closed immediately (never block on the FIFO) and leave canonical state intact.
      const result = await pruneVerificationCopyDependencies(copy, baseContext());
      assert.strictEqual(result.result, "failed");
      assert.include(result.detail ?? "", "pnpm-lock.yaml");
      assert.isTrue(NodeFS.existsSync(statePath));
      assert.isTrue(NodeFS.existsSync(NodePath.join(copy, "node_modules")));
      assert.isFalse(
        NodeFS.readdirSync(NodePath.join(copy, ".git")).some((name) =>
          name.startsWith(".specwithcode-verify-unlink"),
        ),
      );
    },
  );

  it("rolls back verify state when a nested git worktree appears before quarantine so reinstall cannot wipe it", async () => {
    const foreign = NodePath.join(root, "foreign-repo");
    NodeFS.mkdirSync(foreign, { recursive: true });
    NodeChildProcess.execFileSync("git", ["init", "--initial-branch=main", "-q"], { cwd: foreign });
    NodeFS.writeFileSync(NodePath.join(foreign, "source.txt"), "original\n");
    NodeChildProcess.execFileSync("git", ["add", "-A"], { cwd: foreign });
    NodeChildProcess.execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "init"],
      { cwd: foreign },
    );

    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const statePath = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    const linked = NodePath.join(copy, "node_modules", "foreign-wt");
    const unique = NodePath.join(linked, "source.txt");
    ageTree(copy, 25 * 3_600_000);

    let nestedRefreshes = 0;
    const result = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        refreshContext: async () => {
          nestedRefreshes += 1;
          if (nestedRefreshes === 2) {
            NodeChildProcess.execFileSync("git", ["worktree", "add", "--detach", "-q", linked], {
              cwd: foreign,
            });
            NodeFS.writeFileSync(unique, "unique uncommitted edit\n");
          }
          return { livePaths: [], processCwds: [], now: Date.now() };
        },
      }),
    );

    assert.strictEqual(nestedRefreshes, 2);
    assert.strictEqual(result.result, "failed");
    assert.match(result.detail ?? "", /nested git/);
    assert.isTrue(NodeFS.existsSync(statePath));
    assert.strictEqual(NodeFS.readFileSync(unique, "utf8"), "unique uncommitted edit\n");
    assert.strictEqual(
      ensureVerificationCopyDependencies({ copy, env, ignoreUnsetCommandMismatch: true }),
      false,
    );
    assert.strictEqual(NodeFS.readFileSync(unique, "utf8"), "unique uncommitted edit\n");
  });

  it.skipIf(HostProcessPlatform.defaultValue() === "win32")(
    "fails closed and rolls back when a quarantined install is swapped with a linked worktree while another is scanned",
    async () => {
      const foreign = NodePath.join(root, "foreign-swap-repo");
      NodeFS.mkdirSync(foreign, { recursive: true });
      NodeChildProcess.execFileSync("git", ["init", "--initial-branch=main", "-q"], {
        cwd: foreign,
      });
      NodeFS.writeFileSync(NodePath.join(foreign, "source.txt"), "original\n");
      NodeChildProcess.execFileSync("git", ["add", "-A"], { cwd: foreign });
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "init"],
        { cwd: foreign },
      );

      // Commit workspace subpackage in source so the verification copy remains git-clean.
      NodeFS.mkdirSync(NodePath.join(source, "packages", "sub"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(source, "packages", "sub", "package.json"),
        JSON.stringify({ name: "sub" }),
      );
      git(source, "add", "packages/sub/package.json");
      git(source, "commit", "-qm", "add subpackage");

      const { path: copy } = ensureVerificationCopy({ source, home, env });
      const statePath = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
      const subInstall = NodePath.join(copy, "packages", "sub", "node_modules");
      NodeFS.mkdirSync(subInstall, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(subInstall, ".modules.yaml"), "storeDir: /tmp\n");
      ageTree(copy, 25 * 3_600_000);

      const origReaddir = NodeFS.promises.readdir.bind(NodeFS.promises);
      let firstStaged: string | null = null;
      let swapped = false;
      const movedAway = NodePath.join(root, "moved-first-staged");
      let uniqueFile = "";
      (NodeFS.promises as { readdir: typeof NodeFS.promises.readdir }).readdir = ((
        dir: NodeFS.PathLike,
        opts?: unknown,
      ) => {
        const text = String(dir);
        if (text.includes(".specwithcode-prune")) {
          if (firstStaged === null) firstStaged = text;
          else if (text !== firstStaged && !swapped) {
            swapped = true;
            NodeFS.renameSync(firstStaged, movedAway);
            NodeChildProcess.execFileSync(
              "git",
              ["worktree", "add", "--detach", "-q", firstStaged],
              { cwd: foreign },
            );
            uniqueFile = NodePath.join(firstStaged, "source.txt");
            NodeFS.writeFileSync(uniqueFile, "unique worktree edit\n");
          }
        }
        return origReaddir(dir, opts as never);
      }) as typeof NodeFS.promises.readdir;

      try {
        const result = await pruneVerificationCopyDependencies(copy, baseContext());
        assert.isTrue(swapped);
        assert.strictEqual(result.result, "failed");
        assert.strictEqual(NodeFS.readFileSync(uniqueFile, "utf8"), "unique worktree edit\n");
        assert.isTrue(NodeFS.existsSync(movedAway));
        assert.isTrue(NodeFS.existsSync(subInstall));
        assert.isTrue(NodeFS.existsSync(statePath));
      } finally {
        (NodeFS.promises as { readdir: typeof NodeFS.promises.readdir }).readdir = origReaddir;
      }
    },
  );

  it("skips and rolls back when a file becomes open after the initial open-file check", async () => {
    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const statePath = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    ageTree(copy, 25 * 3_600_000);

    let openChecks = 0;
    let sawQuarantinedOnSecondCheck = false;
    const result = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        openFilesIn: async () => {
          openChecks += 1;
          if (openChecks === 2) {
            sawQuarantinedOnSecondCheck = NodeFS.readdirSync(copy).some((name) =>
              name.startsWith(".specwithcode-prune"),
            );
            return true;
          }
          return false;
        },
      }),
    );

    assert.strictEqual(openChecks, 2);
    assert.isTrue(sawQuarantinedOnSecondCheck);
    assert.strictEqual(result.result, "skipped");
    assert.match(result.detail ?? "", /open/);
    assert.isTrue(NodeFS.existsSync(NodePath.join(copy, "node_modules")));
    assert.isTrue(NodeFS.existsSync(statePath));
  });

  it("rechecks open files before each install removal and restores remaining installs on partial prune", async () => {
    NodeFS.mkdirSync(NodePath.join(source, "packages", "sub"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(source, "packages", "sub", "package.json"),
      JSON.stringify({ name: "sub" }),
    );
    git(source, "add", "packages/sub/package.json");
    git(source, "commit", "-qm", "add subpackage for per-install open check");

    const { path: copy } = ensureVerificationCopy({ source, home, env });
    const rootInstall = NodePath.join(copy, "node_modules");
    const subInstall = NodePath.join(copy, "packages", "sub", "node_modules");
    const statePath = NodePath.join(copy, ".git", VERIFY_STATE_FILE);
    NodeFS.mkdirSync(subInstall, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(subInstall, ".modules.yaml"), "storeDir: /tmp\n");
    ageTree(copy, 25 * 3_600_000);

    let firstRemoved = false;
    const result = await pruneVerificationCopyDependencies(
      copy,
      baseContext({
        openFilesIn: async () => firstRemoved,
        removeDir: async (target) => {
          await NodeFS.promises.rm(target, { recursive: true });
          firstRemoved = true;
        },
      }),
    );

    assert.isTrue(firstRemoved);
    assert.strictEqual(result.result, "failed");
    assert.match(result.detail ?? "", /open/);
    assert.deepStrictEqual(result.removed, [rootInstall]);
    assert.isFalse(NodeFS.existsSync(rootInstall));
    assert.isTrue(NodeFS.existsSync(subInstall));
    assert.isFalse(NodeFS.existsSync(statePath));
  });
});
