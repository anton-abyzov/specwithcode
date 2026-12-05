// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - real clones of a local bare origin, real child processes and real file times.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, afterEach, assert, beforeAll, describe, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";

import { listProcessCwds } from "./homeUsage/processCwds.ts";
import {
  type CloneDecision,
  type CloneSweepContext,
  cloneSweepLivePaths,
  cloneSweepRoots,
  decideClone,
  decideDependencyPrune,
  excludedCloneSweepRoots,
  findClones,
  hasSocketFileIn,
  isSafeManagedWorktreeRoot,
  lsofListsFileInside,
  MERGED_CLONE_GRACE_MS,
  normalizeRemoteUrl,
  planCloneSweep,
  pruneDependencies,
  registeredRepositories,
  removeClone,
} from "./mergedCloneSweep.ts";

let root: string;
let origin: string;
let scratch: string;
let counter = 0;
const children: Array<NodeChildProcess.ChildProcess> = [];

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

/** Makes a clone look untouched for three hours: git's own files carry the age. */
function age(clone: string, ms = 3 * 60 * 60_000) {
  const at = (Date.now() - ms) / 1000;
  for (const name of ["HEAD", "index", "FETCH_HEAD", "ORIG_HEAD", NodePath.join("logs", "HEAD")]) {
    const file = NodePath.join(clone, ".git", name);
    if (NodeFS.existsSync(file)) NodeFS.utimesSync(file, at, at);
  }
}

/** A clone of the origin in its own dated scratch folder, as a review leaves it. */
function clone(prepare: (path: string) => void = () => {}, aged = true): string {
  counter += 1;
  const path = NodePath.join(scratch, `2026-11-0${(counter % 9) + 1}-review-${counter}`, "repo");
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  git(NodePath.dirname(path), "clone", "--quiet", origin, path);
  prepare(path);
  if (aged) age(path);
  return path;
}

const context = (overrides: Partial<CloneSweepContext> = {}): CloneSweepContext => ({
  registeredRemotes: new Set([normalizeRemoteUrl(origin)]),
  livePaths: [],
  processCwds: [],
  now: Date.now(),
  foldCase: false,
  openFilesIn: () => Promise.resolve(false),
  ...overrides,
});

const decide = (path: string, overrides: Partial<CloneSweepContext> = {}) =>
  decideClone({ path, root: scratch, kind: "clone" }, context(overrides));

beforeAll(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "clone-sweep-")));
  origin = NodePath.join(root, "origin.git");
  scratch = NodePath.join(root, "scratch");
  NodeFS.mkdirSync(scratch);
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  const seed = NodePath.join(root, "seed");
  git(root, "clone", "--quiet", origin, seed);
  NodeFS.writeFileSync(NodePath.join(seed, "package.json"), JSON.stringify({ name: "widgets" }));
  NodeFS.writeFileSync(NodePath.join(seed, ".gitignore"), "*.log\noutside-link\n");
  NodeFS.writeFileSync(NodePath.join(seed, "readme.md"), "one\n");
  git(seed, "add", "-A");
  git(seed, "commit", "--quiet", "-m", "first");
  git(seed, "push", "--quiet", "origin", "HEAD:main");
  // A pushed branch whose pull request is still open: not in main.
  git(seed, "checkout", "--quiet", "-b", "feature");
  NodeFS.writeFileSync(NodePath.join(seed, "feature.md"), "wip\n");
  git(seed, "add", "-A");
  git(seed, "commit", "--quiet", "-m", "feature");
  git(seed, "push", "--quiet", "origin", "feature");
});

afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

afterAll(() => {
  NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("merged clone sweep", () => {
  it("removes a merged, clean, unused clone and its emptied dated folder, nothing else", async () => {
    const path = clone();
    const sibling = clone();
    const decision = await decide(path);
    assert.strictEqual(decision.action, "remove");
    assert.include(decision.reason, "merged: HEAD is in origin/main");
    assert.strictEqual(decision.branch, "main");
    // Deciding touched nothing: the clone is as old as before.
    assert.strictEqual((await decide(path)).action, "remove");

    const removal = await removeClone(decision, context());
    assert.deepStrictEqual(removal, { result: "removed", removedParent: NodePath.dirname(path) });
    assert.isFalse(NodeFS.existsSync(NodePath.dirname(path)));
    assert.isTrue(NodeFS.existsSync(sibling));
    assert.isTrue(NodeFS.existsSync(scratch));
    assert.isTrue(NodeFS.existsSync(origin));
  });

  it("keeps the dated folder when something else is in it", async () => {
    const path = clone();
    NodeFS.writeFileSync(NodePath.join(NodePath.dirname(path), "notes.md"), "review notes");
    const removal = await removeClone(await decide(path), context());
    assert.deepStrictEqual(removal, { result: "removed" });
    assert.isTrue(NodeFS.existsSync(NodePath.join(NodePath.dirname(path), "notes.md")));
  });

  it("keeps a clone with a commit that is on no remote", async () => {
    const path = clone((repo) => {
      NodeFS.writeFileSync(NodePath.join(repo, "readme.md"), "two\n");
      git(repo, "commit", "--quiet", "-am", "local only");
    });
    const decision = await decide(path);
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "has commits that are on no remote");
    // The same on a branch that is not checked out.
    const other = clone((repo) => {
      git(repo, "checkout", "--quiet", "-b", "side");
      NodeFS.writeFileSync(NodePath.join(repo, "readme.md"), "side\n");
      git(repo, "commit", "--quiet", "-am", "side work");
      git(repo, "checkout", "--quiet", "main");
    });
    assert.strictEqual((await decide(other)).reason, "has commits that are on no remote");
  });

  it("keeps a clone with a modified file", async () => {
    const path = clone((repo) =>
      NodeFS.writeFileSync(NodePath.join(repo, "readme.md"), "edited\n"),
    );
    const decision = await decide(path);
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "uncommitted or untracked files (1)");
  });

  it("keeps a clone with an untracked file", async () => {
    const path = clone((repo) =>
      NodeFS.writeFileSync(NodePath.join(repo, "findings.md"), "notes\n"),
    );
    const decision = await decide(path);
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "uncommitted or untracked files (1)");
  });

  it("keeps ignored files outside dependency and build folders", async () => {
    const ignored = clone((repo) =>
      NodeFS.writeFileSync(NodePath.join(repo, "run.log"), "output\n"),
    );
    assert.strictEqual(
      (await decide(ignored)).reason,
      "has ignored files outside dependency and build folders",
    );

    const generated = clone((repo) => {
      for (const folder of ["node_modules", "nested/dist"]) {
        const dir = NodePath.join(repo, folder);
        NodeFS.mkdirSync(dir, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(dir, "generated.log"), "output\n");
      }
    });
    assert.strictEqual((await decide(generated)).action, "remove");
  });

  it("keeps a clone whose Git config hides untracked files", async () => {
    const path = clone((repo) => {
      git(repo, "config", "status.showUntrackedFiles", "no");
      NodeFS.mkdirSync(NodePath.join(repo, "notes"));
      NodeFS.writeFileSync(NodePath.join(repo, "notes", "findings.md"), "notes\n");
    });
    const decision = await decide(path);
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "uncommitted or untracked files (1)");
  });

  it("keeps a clone with a stash", async () => {
    const path = clone((repo) => {
      NodeFS.writeFileSync(NodePath.join(repo, "readme.md"), "stashed\n");
      git(repo, "stash", "--quiet");
    });
    const decision = await decide(path);
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "has a stash");
  });

  it("keeps a clone whose linked worktree holds a commit that is on no remote", async () => {
    const path = clone((repo) => {
      const linked = `${repo}-linked`;
      git(repo, "worktree", "add", "--quiet", "--detach", linked, "HEAD");
      NodeFS.writeFileSync(NodePath.join(linked, "readme.md"), "only here\n");
      git(linked, "commit", "--quiet", "-am", "work in a linked worktree");
    });
    const decision = await decide(path);
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "has linked worktrees");
  });

  it("keeps a clone a thread, project or agent session is bound to, or to a folder inside it", async () => {
    const path = clone();
    const livePaths = cloneSweepLivePaths(
      {
        projects: [],
        threads: [
          {
            kind: "thread",
            threadId: "thread-1",
            projectId: null,
            title: null,
            worktreePath: NodePath.join(path, "packages", "app"),
            path: NodePath.join(path, "packages", "app"),
            paths: [NodePath.join(path, "packages", "app")],
            archived: false,
            settled: false,
            deleted: false,
            cleanupPending: false,
            cleanupFailed: false,
          },
        ],
        sessions: [],
      },
      [],
    );
    const decision = await decide(path, { livePaths });
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "in use by thread thread-1 (open)");
    // An archived thread no longer keeps it; a project's own checkout always does.
    const archived = cloneSweepLivePaths(
      { projects: [], threads: [{ ...bindingOf(path), archived: true }], sessions: [] },
      [],
    );
    assert.strictEqual((await decide(path, { livePaths: archived })).action, "remove");
    const checkout = cloneSweepLivePaths({ projects: [], threads: [], sessions: [] }, [path]);
    assert.include(
      (await decide(path, { livePaths: checkout })).reason,
      "in use by project checkout",
    );
    // A folder around the clone (the scratch folder as a project root) binds nothing in it.
    const around = [{ paths: [scratch], owner: `project ${scratch}` }];
    assert.strictEqual((await decide(path, { livePaths: around })).action, "remove");
  });

  it.effect("keeps a clone a running process works in", () =>
    Effect.gen(function* () {
      const path = clone();
      const child = NodeChildProcess.spawn(
        process.execPath,
        ["-e", "setTimeout(() => {}, 60000)"],
        {
          cwd: path,
          stdio: "ignore",
        },
      );
      children.push(child);
      yield* Effect.promise(() => new Promise((resolve) => child.once("spawn", resolve)));
      // oxlint-disable-next-line studio/no-global-process-runtime -- the real host's process list.
      const processCwds = yield* listProcessCwds(process.platform);
      const decision = yield* Effect.promise(() => decide(path, { processCwds }));
      assert.strictEqual(decision.action, "keep");
      // Where processes cannot be listed (Windows), every clone is kept.
      assert.strictEqual(
        decision.reason,
        processCwds === null ? "cannot list running processes" : `a process is working in ${path}`,
      );
    }),
  );

  it("keeps a clone when open files cannot be ruled out", async () => {
    const path = clone();
    const open = await decide(path, { openFilesIn: () => Promise.resolve(true) });
    assert.strictEqual(open.reason, "a process has a file open in it");
    const unknown = await decide(path, { openFilesIn: () => Promise.resolve(null) });
    assert.strictEqual(unknown.reason, "cannot check for open files");
    assert.strictEqual(
      (await decide(path, { processCwds: null })).reason,
      "cannot list running processes",
    );
  });

  it("keeps a clone inside the grace period", async () => {
    const path = clone(() => {}, false);
    const decision = await decide(path);
    assert.strictEqual(decision.action, "keep");
    assert.match(decision.reason, /^changed \d+ min ago, inside the 120 min grace period$/);
    age(path, MERGED_CLONE_GRACE_MS - 60_000);
    assert.strictEqual((await decide(path)).action, "keep");
    age(path, MERGED_CLONE_GRACE_MS + 60_000);
    assert.strictEqual((await decide(path)).action, "remove");
  });

  it("keeps a clone whose pull request is open, and removes it once that pull request merged", async () => {
    const path = clone((repo) => git(repo, "checkout", "--quiet", "feature"));
    const head = git(path, "rev-parse", "HEAD");
    const asked: Array<unknown> = [];
    const open = await decide(path, {
      mergedPullRequest: (input) => {
        asked.push(input);
        return Promise.resolve(null);
      },
    });
    assert.strictEqual(open.action, "keep");
    assert.strictEqual(
      open.reason,
      "not merged: HEAD is not in origin/main and no merged pull request has this head",
    );
    assert.deepStrictEqual(asked, [{ clone: path, branch: "feature", head }]);
    // Without gh only ancestry counts.
    assert.include((await decide(path)).reason, "pull requests were not checked");

    const merged = await decide(path, { mergedPullRequest: () => Promise.resolve(12) });
    assert.strictEqual(merged.action, "remove");
    assert.include(merged.reason, "merged: pull request #12");
  });

  it("keeps clones of repositories that are not a registered project's", async () => {
    const path = clone();
    const decision = await decide(path, {
      registeredRemotes: new Set(["github.com/acme/other"]),
    });
    assert.strictEqual(decision.action, "keep");
    assert.strictEqual(decision.reason, "origin is not a registered project's repository");
  });

  it("removes nothing in a dry run and lists every clone with its reason", async () => {
    const merged = clone();
    const dirty = clone((repo) => NodeFS.writeFileSync(NodePath.join(repo, "notes.md"), "x"));
    const decisions = await planCloneSweep([scratch], context());
    const byPath = new Map(decisions.map((decision) => [decision.path, decision]));
    assert.strictEqual(byPath.get(merged)?.action, "remove");
    assert.strictEqual(byPath.get(dirty)?.action, "keep");
    assert.isTrue(decisions.every((decision) => decision.reason.length > 0));
    assert.isTrue(NodeFS.existsSync(NodePath.join(merged, ".git")));
    assert.isTrue(NodeFS.existsSync(NodePath.join(dirty, "notes.md")));
  });

  it("decides again right before removing and leaves a clone that changed", async () => {
    const path = clone();
    const decision = await decide(path);
    assert.strictEqual(decision.action, "remove");
    NodeFS.writeFileSync(NodePath.join(path, "late.md"), "written after the plan");
    const removal = await removeClone(decision, context());
    assert.strictEqual(removal.result, "skipped");
    assert.include(removal.detail ?? "", "uncommitted or untracked files");
    assert.isTrue(NodeFS.existsSync(NodePath.join(path, "late.md")));
  });

  it("never follows a symlink out of the clone, and never enters a clone through one", async () => {
    const outside = NodePath.join(root, "outside");
    NodeFS.mkdirSync(outside, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(outside, "keep.txt"), "not the clone's");
    const path = clone((repo) => {
      const dist = NodePath.join(repo, "dist");
      NodeFS.mkdirSync(dist);
      NodeFS.symlinkSync(outside, NodePath.join(dist, "outside-link.log"), "dir");
    });
    const removal = await removeClone(await decide(path), context());
    assert.strictEqual(removal.result, "removed");
    assert.isFalse(NodeFS.existsSync(path));
    assert.strictEqual(
      NodeFS.readFileSync(NodePath.join(outside, "keep.txt"), "utf8"),
      "not the clone's",
    );

    // A link in the scratch folder to a clone elsewhere is not a candidate.
    const elsewhere = NodePath.join(root, "elsewhere");
    git(root, "clone", "--quiet", origin, elsewhere);
    age(elsewhere);
    NodeFS.symlinkSync(elsewhere, NodePath.join(scratch, "linked-clone"), "dir");
    const found = await findClones([scratch]);
    assert.isFalse(found.some((candidate) => candidate.path.includes("linked-clone")));
    assert.isFalse(found.some((candidate) => candidate.path === elsewhere));
    // Asked directly, the link is refused too.
    const forced: CloneDecision = {
      path: NodePath.join(scratch, "linked-clone"),
      root: scratch,
      kind: "clone",
      action: "remove",
      reason: "",
      origin: null,
      head: null,
      branch: null,
    };
    assert.strictEqual((await removeClone(forced, context())).result, "skipped");
    assert.isTrue(NodeFS.existsSync(NodePath.join(elsewhere, ".git")));
  });

  it("only reports a source tree without .git, and keeps linked worktrees", async () => {
    const exported = NodePath.join(scratch, "2026-11-01-export", "widgets-src");
    NodeFS.mkdirSync(exported, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(exported, "package.json"),
      JSON.stringify({ name: "widgets" }),
    );
    const linked = NodePath.join(scratch, "2026-11-01-export", "linked");
    NodeFS.mkdirSync(linked);
    NodeFS.writeFileSync(
      NodePath.join(linked, ".git"),
      "gitdir: /somewhere/.git/worktrees/linked\n",
    );

    const decisions = await planCloneSweep([scratch], context(), { sourceTreeNames: ["widgets"] });
    const tree = decisions.find((decision) => decision.path === exported)!;
    assert.deepStrictEqual(
      { kind: tree.kind, action: tree.action },
      { kind: "source-tree", action: "report" },
    );
    assert.strictEqual((await removeClone(tree, context())).result, "skipped");
    assert.isTrue(NodeFS.existsSync(exported));
    const worktree = decisions.find((decision) => decision.path === linked)!;
    assert.strictEqual(worktree.action, "keep");
    assert.include(worktree.reason, "linked worktree");
  });

  it("finds clones only to a bounded depth and never inside node_modules or another clone", async () => {
    const deep = NodePath.join(scratch, "a", "b", "c", "too-deep");
    NodeFS.mkdirSync(NodePath.join(deep, ".git"), { recursive: true });
    const vendored = NodePath.join(scratch, "pkg", "node_modules", "dep");
    NodeFS.mkdirSync(NodePath.join(vendored, ".git"), { recursive: true });
    const outer = clone();
    NodeFS.mkdirSync(NodePath.join(outer, "nested", ".git"), { recursive: true });
    const found = (await findClones([scratch])).map((candidate) => candidate.path);
    assert.include(found, outer);
    assert.notInclude(found, deep);
    assert.notInclude(found, vendored);
    assert.notInclude(found, NodePath.join(outer, "nested"));
  });

  it("registers the clones inside a project folder that has no saved repository entry", async () => {
    const umbrella = NodePath.join(root, "umbrella");
    const inner = NodePath.join(umbrella, "repositories", "acme", "widgets");
    NodeFS.mkdirSync(NodePath.dirname(inner), { recursive: true });
    NodeChildProcess.execFileSync("git", ["clone", "--quiet", origin, inner]);
    const registered = await registeredRepositories([
      { workspace_root: umbrella, workspace_settings_json: null },
    ]);
    assert.isTrue(registered.remotes.has(normalizeRemoteUrl(origin)));
    assert.include(registered.checkouts, inner);
  });

  it("does not register clones under other names inside a project folder", async () => {
    // A project at a scratch root must not make its clones registered checkouts.
    const scratchProject = NodePath.join(root, "scratch-project");
    const clone = NodePath.join(scratchProject, "2026-11-01-task", "repo");
    NodeFS.mkdirSync(NodePath.dirname(clone), { recursive: true });
    NodeChildProcess.execFileSync("git", ["clone", "--quiet", origin, clone]);
    const registered = await registeredRepositories([
      { workspace_root: scratchProject, workspace_settings_json: null },
    ]);
    assert.isFalse(registered.remotes.has(normalizeRemoteUrl(origin)));
    assert.deepStrictEqual(registered.checkouts, []);
  });

  it("reads registered repositories from projects and compares remotes by one spelling", async () => {
    const checkout = NodePath.join(root, "seed");
    const registered = await registeredRepositories([
      {
        workspace_root: checkout,
        workspace_settings_json: JSON.stringify({
          environment: {
            additionalFolders: [],
            repositories: [{ url: "https://github.com/Acme/App.git", localPath: null }],
          },
        }),
      },
      { workspace_root: NodePath.join(root, "not-a-repository"), workspace_settings_json: null },
    ]);
    assert.isTrue(registered.remotes.has(normalizeRemoteUrl(origin)));
    assert.isTrue(registered.remotes.has("github.com/acme/app"));
    assert.deepStrictEqual(registered.checkouts, [checkout]);
    assert.deepStrictEqual(registered.sourceTreeNames, ["widgets"]);
    for (const spelling of [
      "https://github.com/acme/app",
      "git@github.com:Acme/App.git",
      "ssh://git@github.com/acme/app.git/",
      "https://token@github.com/acme/app.git",
    ])
      assert.strictEqual(normalizeRemoteUrl(spelling), "github.com/acme/app");
    assert.strictEqual(normalizeRemoteUrl("/srv/git/app.git/"), "/srv/git/app");
    const roots = cloneSweepRoots("/home/app", ["/work/project"]);
    assert.include(roots, NodePath.join("/home/app", "scratch"));
    assert.include(roots, NodePath.join("/home/app", "worktrees"));
    assert.include(roots, NodePath.join("/work/project", "scratch"));
    assert.include(roots, NodePath.join("/work/project", ".artifacts"));
    assert.lengthOf(roots, 4);
    const customRoots = cloneSweepRoots("/home/app", [], ["/srv/worktrees", "/srv/worktrees"]);
    assert.strictEqual(customRoots.filter((entry) => entry === "/srv/worktrees").length, 1);
    assert.notInclude(customRoots, NodePath.join("/home/app", "worktrees"));
  });

  it("sweeps stray full clones under worktrees/ while leaving linked worktrees and project buckets untouched", async () => {
    const worktrees = NodePath.join(root, "managed-worktrees");
    const bucket = NodePath.join(worktrees, "widgets");
    const stray = NodePath.join(bucket, "stray-clone");
    const linked = NodePath.join(bucket, "linked-wt");
    NodeFS.mkdirSync(bucket, { recursive: true });
    git(bucket, "clone", "--quiet", origin, stray);
    age(stray);
    const backing = clone();
    git(backing, "worktree", "add", "--quiet", "--detach", linked, "HEAD");
    NodeFS.writeFileSync(NodePath.join(linked, "yarn.lock"), "");
    const linkedModules = NodePath.join(linked, "node_modules");
    NodeFS.mkdirSync(NodePath.join(linkedModules, "left-pad"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(linkedModules, ".modules.yaml"), "layoutVersion: 5\n");
    const oldAt = (Date.now() - 2 * 24 * 60 * 60_000) / 1000;
    const ageAll = (target: string) => {
      const stat = NodeFS.lstatSync(target);
      if (stat.isDirectory())
        for (const name of NodeFS.readdirSync(target)) ageAll(NodePath.join(target, name));
      NodeFS.lutimesSync(target, oldAt, oldAt);
    };
    ageAll(linked);

    const ctx = context({ changedAt: (stat) => stat.mtimeMs });
    const plan = await planCloneSweep([worktrees], ctx);
    const strayDecision = plan.find((entry) => entry.path === stray)!;
    const linkedDecision = plan.find((entry) => entry.path === linked)!;
    assert.strictEqual(strayDecision.action, "remove");
    assert.strictEqual(linkedDecision.action, "keep");
    assert.include(linkedDecision.reason, "linked worktree");
    // Even if a linked worktree has a matching registered origin, decideDependencyPrune leaves it to worktreeCleanupSweep.
    assert.isNull(await decideDependencyPrune({ ...linkedDecision, origin }, ctx));
    assert.isNull(await decideDependencyPrune(linkedDecision, ctx));

    const removed = await removeClone(strayDecision, ctx);
    assert.strictEqual(removed.result, "removed");
    assert.isUndefined(removed.removedParent);
    assert.isFalse(NodeFS.existsSync(stray));
    assert.isTrue(NodeFS.existsSync(bucket));
    assert.isTrue(NodeFS.existsSync(NodePath.join(linkedModules, ".modules.yaml")));
  });

  it("protects unlisted direct worktree buckets, ancestor-bound nested clones, and candidates containing excluded roots", async () => {
    const worktrees = NodePath.join(root, "managed-worktrees");
    const unlistedBucket = NodePath.join(worktrees, "former-project");
    NodeFS.mkdirSync(worktrees, { recursive: true });
    git(worktrees, "clone", "--quiet", origin, unlistedBucket);
    age(unlistedBucket);
    const activeSet = NodePath.join(worktrees, "widgets", "active-set");
    const nestedClone = NodePath.join(activeSet, "full-clone");
    NodeFS.mkdirSync(activeSet, { recursive: true });
    git(activeSet, "clone", "--quiet", origin, nestedClone);
    age(nestedClone);
    const containingRoot = NodePath.join(root, "contains-excluded");
    const containingClone = NodePath.join(containingRoot, "home");
    const excludedVerify = NodePath.join(containingClone, "verify");
    NodeFS.mkdirSync(containingRoot, { recursive: true });
    git(containingRoot, "clone", "--quiet", origin, containingClone);
    NodeFS.mkdirSync(excludedVerify, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(excludedVerify, "keep.txt"), "safe");
    NodeFS.writeFileSync(NodePath.join(containingClone, "yarn.lock"), "");
    NodeFS.mkdirSync(NodePath.join(containingClone, "node_modules", "pkg"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(containingClone, "node_modules", ".modules.yaml"),
      "layoutVersion: 5\n",
    );
    age(containingClone);
    const ctx = context({
      worktreeRoots: [worktrees],
      excludeRoots: [excludedVerify],
      livePaths: [{ owner: "thread active (open)", paths: [activeSet] }],
      changedAt: (stat) => stat.mtimeMs,
    });
    const plan = await planCloneSweep([worktrees, containingRoot], ctx);
    assert.isUndefined(plan.find((d) => d.path === unlistedBucket));
    assert.isUndefined(plan.find((d) => d.path === containingClone));
    const nestedDecision = plan.find((d) => d.path === nestedClone)!;
    assert.strictEqual(nestedDecision.action, "keep");
    assert.include(nestedDecision.reason, "in use by thread active (open)");
    const directBucket = await decideClone(
      { path: unlistedBucket, root: worktrees, kind: "clone" },
      ctx,
    );
    assert.strictEqual(directBucket.action, "keep");
    assert.include(directBucket.reason, "managed worktree project bucket");
    const directContaining = await decideClone(
      { path: containingClone, root: containingRoot, kind: "clone" },
      ctx,
    );
    assert.strictEqual(directContaining.action, "keep");
    assert.include(directContaining.reason, "overlaps an excluded app directory");
    assert.isNull(await decideDependencyPrune(directContaining, ctx));
    const refusedRemove = await removeClone(
      { ...directContaining, action: "remove", reason: "forced" },
      ctx,
    );
    assert.strictEqual(refusedRemove.result, "skipped");
    assert.isTrue(NodeFS.existsSync(NodePath.join(excludedVerify, "keep.txt")));
    assert.isTrue(NodeFS.existsSync(unlistedBucket));
  });
  describe("dependency installs of copies that stay", () => {
    const DAY = 24 * 60 * 60_000;
    /** Tests can set mtimes but not ctimes. */
    const byMtime = { changedAt: (stat: NodeFS.Stats) => stat.mtimeMs };

    /** Dates every entry under `path`, the folder itself too. */
    function ageTree(path: string, ms = 2 * DAY) {
      const at = (Date.now() - ms) / 1000;
      const stat = NodeFS.lstatSync(path);
      if (stat.isDirectory())
        for (const name of NodeFS.readdirSync(path)) ageTree(NodePath.join(path, name), ms);
      NodeFS.lutimesSync(path, at, at);
    }

    /** An install as pnpm leaves it: packages, a state file and a link out of the copy. */
    function install(folder: string) {
      const modules = NodePath.join(folder, "node_modules");
      NodeFS.mkdirSync(NodePath.join(modules, "left-pad"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(modules, "left-pad", "index.js"), "module.exports = 1\n");
      NodeFS.writeFileSync(NodePath.join(modules, ".modules.yaml"), "layoutVersion: 5\n");
      return modules;
    }

    /** A source tree without `.git`, as a build outside the checkout leaves it. */
    function sourceTree(prepare: (path: string) => void = () => {}): CloneDecision {
      counter += 1;
      const path = NodePath.join(scratch, `2026-11-1${counter % 10}-build-${counter}`, "app");
      NodeFS.mkdirSync(NodePath.join(path, "apps", "web", "src"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(path, "package.json"),
        JSON.stringify({ name: "widgets" }),
      );
      NodeFS.writeFileSync(NodePath.join(path, "apps", "web", "package.json"), "{}");
      NodeFS.writeFileSync(NodePath.join(path, "apps", "web", "src", "main.ts"), "export {}\n");
      NodeFS.writeFileSync(NodePath.join(path, "notes.md"), "what the build found\n");
      NodeFS.writeFileSync(NodePath.join(path, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
      install(path);
      // A workspace package's install: only links into the root one.
      const workspace = NodePath.join(path, "apps", "web", "node_modules");
      NodeFS.mkdirSync(NodePath.join(workspace, "@scope"), { recursive: true });
      NodeFS.mkdirSync(NodePath.join(workspace, ".bin"));
      NodeFS.writeFileSync(NodePath.join(workspace, ".bin", "vite"), "#!/bin/sh\n");
      const target = NodePath.join(path, "node_modules", "left-pad");
      NodeFS.symlinkSync(target, NodePath.join(workspace, "left-pad"));
      NodeFS.symlinkSync(target, NodePath.join(workspace, "@scope", "pad"));
      prepare(path);
      ageTree(NodePath.dirname(path));
      return {
        path,
        root: scratch,
        kind: "source-tree",
        action: "report",
        reason: "source tree without .git: reported only, never removed",
        origin: null,
        head: null,
        branch: null,
      };
    }

    it("removes only the installs of an idle source tree and leaves every other file", async () => {
      const outside = NodePath.join(root, "outside-store");
      NodeFS.mkdirSync(outside, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(outside, "kept.txt"), "not in the copy\n");
      const tree = sourceTree((path) =>
        NodeFS.symlinkSync(outside, NodePath.join(path, "node_modules", "linked-store")),
      );
      const prune = (await decideDependencyPrune(tree, context(byMtime)))!;
      assert.strictEqual(prune.action, "prune");
      assert.deepStrictEqual(
        [...prune.installs].toSorted(),
        [
          NodePath.join(tree.path, "apps", "web", "node_modules"),
          NodePath.join(tree.path, "node_modules"),
        ].toSorted(),
      );
      // Deciding changes nothing.
      assert.isTrue(NodeFS.existsSync(NodePath.join(tree.path, "node_modules", "left-pad")));

      const result = await pruneDependencies(tree, context(byMtime));
      assert.strictEqual(result.result, "pruned");
      assert.strictEqual(result.removed.length, 2);
      assert.isFalse(NodeFS.existsSync(NodePath.join(tree.path, "node_modules")));
      assert.isFalse(NodeFS.existsSync(NodePath.join(tree.path, "apps", "web", "node_modules")));
      for (const kept of [
        "package.json",
        "notes.md",
        "apps/web/package.json",
        "apps/web/src/main.ts",
      ])
        assert.isTrue(NodeFS.existsSync(NodePath.join(tree.path, kept)), kept);
      // The link inside the install was unlinked, not followed.
      assert.isTrue(NodeFS.existsSync(NodePath.join(outside, "kept.txt")));
      // Nothing is left to prune, so the next sweep says nothing about it.
      assert.isNull(await decideDependencyPrune(tree, context(byMtime)));
    });

    it("keeps the installs of a copy that changed within a day", async () => {
      const edited = sourceTree();
      NodeFS.writeFileSync(NodePath.join(edited.path, "apps", "web", "src", "main.ts"), "// wip\n");
      const prune = (await decideDependencyPrune(edited, context(byMtime)))!;
      assert.strictEqual(prune.action, "keep");
      assert.include(prune.reason, "inside the 24 h idle period");
      assert.strictEqual((await pruneDependencies(edited, context(byMtime))).result, "skipped");
      assert.isTrue(NodeFS.existsSync(NodePath.join(edited.path, "node_modules", "left-pad")));

      // An install that only rewrote its state file counts as a change too.
      const reinstalled = sourceTree();
      const state = NodePath.join(reinstalled.path, "node_modules", ".modules.yaml");
      NodeFS.utimesSync(state, new Date(), new Date());
      assert.strictEqual(
        (await decideDependencyPrune(reinstalled, context(byMtime)))!.action,
        "keep",
      );
      // Idle for less than the period given.
      const recent = sourceTree();
      assert.strictEqual(
        (await decideDependencyPrune(recent, context({ ...byMtime, dependencyIdleMs: 3 * DAY })))!
          .action,
        "keep",
      );
    });

    it("keeps the installs of a copy that a thread, a process or an open file uses", async () => {
      const tree = sourceTree();
      const bound = (path: string) =>
        cloneSweepLivePaths({ projects: [], threads: [bindingOf(path)], sessions: [] }, []);
      const inside = await decideDependencyPrune(
        tree,
        context({ ...byMtime, livePaths: bound(NodePath.join(tree.path, "apps", "web")) }),
      );
      assert.strictEqual(inside!.reason, "in use by thread thread-2 (open)");
      // A thread working in the dated folder around the copy uses it too.
      const around = await decideDependencyPrune(
        tree,
        context({ ...byMtime, livePaths: bound(NodePath.dirname(tree.path)) }),
      );
      assert.strictEqual(around!.reason, "in use by thread thread-2 (open)");
      // The scan root itself, or a folder around it, binds nothing in it.
      for (const path of [scratch, root])
        assert.strictEqual(
          (await decideDependencyPrune(tree, context({ ...byMtime, livePaths: bound(path) })))!
            .action,
          "prune",
        );
      // An archived thread no longer keeps them.
      const archived = cloneSweepLivePaths(
        { projects: [], threads: [{ ...bindingOf(tree.path), archived: true }], sessions: [] },
        [],
      );
      assert.strictEqual(
        (await decideDependencyPrune(tree, context({ ...byMtime, livePaths: archived })))!.action,
        "prune",
      );

      const working = await decideDependencyPrune(
        tree,
        context({ ...byMtime, processCwds: [NodePath.join(tree.path, "apps", "web")] }),
      );
      assert.include(working!.reason, "a process is working in");
      const unlisted = await decideDependencyPrune(
        tree,
        context({ ...byMtime, processCwds: null }),
      );
      assert.strictEqual(unlisted!.reason, "cannot list running processes");
      for (const [open, reason] of [
        [true, "a process has a file open in it"],
        [null, "cannot check for open files"],
      ] as const)
        assert.strictEqual(
          (await decideDependencyPrune(
            tree,
            context({ ...byMtime, openFilesIn: () => Promise.resolve(open) }),
          ))!.reason,
          reason,
        );
      assert.isTrue(NodeFS.existsSync(NodePath.join(tree.path, "node_modules", "left-pad")));
    });

    it("decides again right before pruning and leaves a copy that came into use", async () => {
      const tree = sourceTree();
      assert.strictEqual((await decideDependencyPrune(tree, context(byMtime)))!.action, "prune");
      const result = await pruneDependencies(
        tree,
        context({ ...byMtime, processCwds: [tree.path] }),
      );
      assert.strictEqual(result.result, "skipped");
      assert.include(result.detail ?? "", "a process is working in");
      assert.isTrue(NodeFS.existsSync(NodePath.join(tree.path, "node_modules", "left-pad")));
    });

    it("prunes a kept clone of a registered repository, never tracked files or other repositories", async () => {
      // Untracked notes keep the clone itself; its install can still go.
      const lock = (repo: string) => NodeFS.writeFileSync(NodePath.join(repo, "yarn.lock"), "");
      const path = clone((repo) => {
        NodeFS.writeFileSync(NodePath.join(repo, "findings.md"), "notes\n");
        lock(repo);
        install(repo);
      });
      ageTree(NodePath.dirname(path));
      const kept = await decide(path, byMtime);
      assert.strictEqual(kept.action, "keep");
      const result = await pruneDependencies(kept, context(byMtime));
      assert.strictEqual(result.result, "pruned");
      assert.isFalse(NodeFS.existsSync(NodePath.join(path, "node_modules")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(path, "findings.md")));
      assert.strictEqual(git(path, "status", "--porcelain"), "?? findings.md\n?? yarn.lock");

      // A node_modules folder with a tracked file in it is source, not an install.
      const vendored = clone((repo) => {
        lock(repo);
        install(repo);
        git(repo, "add", "-f", "node_modules/left-pad/index.js");
        git(repo, "commit", "--quiet", "-m", "vendored");
      });
      ageTree(NodePath.dirname(vendored));
      assert.isNull(await decideDependencyPrune(await decide(vendored, byMtime), context(byMtime)));

      // A clone of a repository no project registered is not looked at.
      const foreign = clone((repo) => {
        lock(repo);
        install(repo);
      });
      ageTree(NodePath.dirname(foreign));
      const unregistered = { ...byMtime, registeredRemotes: new Set<string>() };
      assert.isNull(
        await decideDependencyPrune(await decide(foreign, unregistered), context(unregistered)),
      );
      // Unless its package.json carries a registered repository's name: a fork, or no origin at all.
      const named = { ...unregistered, sourceTreeNames: ["widgets"] };
      assert.strictEqual(
        (await decideDependencyPrune(await decide(foreign, named), context(named)))!.action,
        "prune",
      );
      // A clone about to be removed whole is left to that.
      const merged = clone();
      assert.isNull(await decideDependencyPrune(await decide(merged), context(byMtime)));
      assert.isTrue(NodeFS.existsSync(NodePath.join(foreign, "node_modules", "left-pad")));
    });

    it("leaves a linked worktree, and anything a package manager could not write again", async () => {
      // A linked worktree with a registered name and no readable origin.
      const main = clone();
      const linked = NodePath.join(NodePath.dirname(main), "linked");
      git(main, "worktree", "add", "--quiet", "--detach", linked, "HEAD");
      NodeFS.writeFileSync(NodePath.join(linked, "yarn.lock"), "");
      install(linked);
      ageTree(NodePath.dirname(main));
      const named = { ...byMtime, sourceTreeNames: ["widgets"] };
      const worktree = await decideClone(
        { path: linked, root: scratch, kind: "clone" },
        context(named),
      );
      assert.include(worktree.reason, "linked worktree");
      assert.isNull(await decideDependencyPrune(worktree, context(named)));

      // No lockfile: the same install could not be made again.
      const unlocked = sourceTree((path) => NodeFS.rmSync(NodePath.join(path, "pnpm-lock.yaml")));
      assert.isNull(await decideDependencyPrune(unlocked, context(byMtime)));
      // A node_modules folder made by hand: no state file, real files in it.
      const handmade = sourceTree((path) => {
        NodeFS.rmSync(NodePath.join(path, "node_modules", ".modules.yaml"));
        const local = NodePath.join(path, "apps", "web", "node_modules", "local-lib");
        NodeFS.mkdirSync(local);
        NodeFS.writeFileSync(NodePath.join(local, "index.js"), "module.exports = 2\n");
      });
      assert.isNull(await decideDependencyPrune(handmade, context(byMtime)));
      // With a root install, a workspace folder holding a real package still stays.
      const mixed = sourceTree((path) => {
        const local = NodePath.join(path, "apps", "web", "node_modules", "local-lib");
        NodeFS.mkdirSync(local);
        NodeFS.writeFileSync(NodePath.join(local, "index.js"), "module.exports = 2\n");
      });
      assert.deepStrictEqual((await decideDependencyPrune(mixed, context(byMtime)))!.installs, [
        NodePath.join(mixed.path, "node_modules"),
      ]);
    });

    it("leaves a symlinked node_modules and one without a package.json beside it", async () => {
      const elsewhere = NodePath.join(root, "shared-install");
      NodeFS.mkdirSync(NodePath.join(elsewhere, "left-pad"), { recursive: true });
      const tree = sourceTree((path) => {
        NodeFS.rmSync(NodePath.join(path, "node_modules"), { recursive: true });
        NodeFS.symlinkSync(elsewhere, NodePath.join(path, "node_modules"));
        NodeFS.rmSync(NodePath.join(path, "apps", "web", "package.json"));
      });
      assert.isNull(await decideDependencyPrune(tree, context(byMtime)));
      assert.isTrue(NodeFS.existsSync(NodePath.join(elsewhere, "left-pad")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(tree.path, "apps", "web", "node_modules")));
    });

    it.skipIf(HostProcessPlatform.defaultValue() === "win32")(
      "refuses to prune dependencies when an ancestor is swapped to a symlink during nested-git walk",
      async () => {
        const tree = sourceTree((path) => {
          NodeFS.rmSync(NodePath.join(path, "node_modules"), { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(path, "apps", "web", "node_modules", ".modules.yaml"),
            "storeDir: /tmp\n",
          );
        });
        const sub = NodePath.join(tree.path, "apps", "web");
        const install = NodePath.join(sub, "node_modules");
        const outside = NodePath.join(root, `outside-swap-${++counter}`);
        const victim = NodePath.join(outside, "node_modules", "unique.txt");
        NodeFS.mkdirSync(NodePath.dirname(victim), { recursive: true });
        NodeFS.writeFileSync(victim, "keep-me\n");
        const origReaddir = NodeFS.promises.readdir.bind(NodeFS.promises);
        let hits = 0;
        let swapped = false;
        (NodeFS.promises as { readdir: typeof NodeFS.promises.readdir }).readdir = ((
          dir: NodeFS.PathLike,
          opts?: unknown,
        ) => {
          if (String(dir) === install && ++hits === 3 && !swapped) {
            swapped = true;
            NodeFS.renameSync(sub, `${sub}.orig`);
            NodeFS.symlinkSync(outside, sub);
          }
          return origReaddir(dir, opts as never);
        }) as typeof NodeFS.promises.readdir;
        try {
          const result = await pruneDependencies(tree, context(byMtime));
          assert.isTrue(swapped);
          assert.strictEqual(result.result, "failed");
          assert.strictEqual(NodeFS.readFileSync(victim, "utf8"), "keep-me\n");
          assert.isTrue(
            NodeFS.existsSync(NodePath.join(`${sub}.orig`, "node_modules", ".modules.yaml")),
          );
        } finally {
          (NodeFS.promises as { readdir: typeof NodeFS.promises.readdir }).readdir = origReaddir;
        }
      },
    );
  });

  describe("managed worktree root guards and excluded home subtrees", () => {
    it("rejects unsafe custom worktree roots and keeps dated project buckets intact", async () => {
      const home = NodePath.join(root, "guard-home");
      const safeWorktrees = NodePath.join(home, "worktrees");
      const customSafe = NodePath.join(root, "custom-wt-root");
      const verifyDir = NodePath.join(home, "verify");
      NodeFS.mkdirSync(safeWorktrees, { recursive: true });
      NodeFS.mkdirSync(customSafe, { recursive: true });
      NodeFS.mkdirSync(verifyDir, { recursive: true });

      assert.isFalse(isSafeManagedWorktreeRoot("/", home, false));
      assert.isFalse(isSafeManagedWorktreeRoot(NodeOS.homedir(), home, false));
      assert.isFalse(isSafeManagedWorktreeRoot(home, home, false));
      assert.isFalse(isSafeManagedWorktreeRoot(NodePath.dirname(home), home, false));
      assert.isFalse(isSafeManagedWorktreeRoot(verifyDir, home, false));
      assert.isTrue(isSafeManagedWorktreeRoot(safeWorktrees, home, false));
      assert.isTrue(isSafeManagedWorktreeRoot(customSafe, home, false));

      const roots = cloneSweepRoots(
        home,
        [],
        ["/", NodeOS.homedir(), home, verifyDir, safeWorktrees, customSafe],
      );
      assert.isFalse(roots.includes(NodeOS.homedir()));
      assert.isFalse(roots.includes(home));
      assert.isFalse(roots.includes(verifyDir));
      assert.isTrue(roots.includes(safeWorktrees));
      assert.isTrue(roots.includes(customSafe));

      // A registered project whose bucket starts with YYYY-MM-DD stays intact after removing
      // a stray clone inside it, and a stray .git directly on the bucket never removes the bucket.
      const datedBucket = NodePath.join(safeWorktrees, "2000-01-01-widgets");
      const stray = NodePath.join(datedBucket, "stray-copy");
      NodeFS.mkdirSync(datedBucket, { recursive: true });
      git(root, "clone", "--quiet", origin, stray);
      age(stray);

      const decisions = await planCloneSweep([safeWorktrees], context(), {
        worktreeRoots: [safeWorktrees],
        protectedBucketNames: ["2000-01-01-widgets"],
      });
      assert.strictEqual(decisions.length, 1);
      assert.strictEqual(decisions[0]!.path, stray);
      assert.strictEqual(decisions[0]!.rootKind, "worktrees");
      assert.strictEqual(decisions[0]!.action, "remove");

      const removed = await removeClone(decisions[0]!, context());
      assert.strictEqual(removed.result, "removed");
      assert.isUndefined(removed.removedParent);
      assert.isFalse(NodeFS.existsSync(stray));
      assert.isTrue(NodeFS.existsSync(datedBucket));
    });

    it("excludes <home>/verify even when --root targets <home> or <home>/verify directly", async () => {
      const home = NodePath.join(root, "verify-exclude-home");
      const verifyRepo = NodePath.join(home, "verify", "widgets");
      NodeFS.mkdirSync(NodePath.dirname(verifyRepo), { recursive: true });
      git(root, "clone", "--quiet", origin, verifyRepo);
      NodeFS.writeFileSync(NodePath.join(verifyRepo, "yarn.lock"), "");
      NodeFS.mkdirSync(NodePath.join(verifyRepo, "node_modules", "left-pad"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(verifyRepo, "node_modules", ".modules.yaml"),
        "layoutVersion: 5\n",
      );
      age(verifyRepo);

      const excludeRoots = excludedCloneSweepRoots(home);
      const ctx = context({ excludeRoots });

      // Sweeping <home> or <home>/verify directly yields no candidates at all.
      assert.deepStrictEqual(await planCloneSweep([home], ctx), []);
      assert.deepStrictEqual(await planCloneSweep([NodePath.join(home, "verify")], ctx), []);

      // Direct decideClone and decideDependencyPrune also refuse to touch verify/.
      const direct = await decideClone({ path: verifyRepo, root: home, kind: "clone" }, ctx);
      assert.strictEqual(direct.action, "keep");
      assert.include(direct.reason, "excluded app directory");
      assert.isNull(await decideDependencyPrune(direct, ctx));
    });

    it("protects a live managed worktree set even when --root targets that set directly", async () => {
      const worktrees = NodePath.join(root, "direct-set-worktrees");
      const activeSet = NodePath.join(worktrees, "widgets", "set-live");
      const nestedClone = NodePath.join(activeSet, "merged-clone");
      NodeFS.mkdirSync(activeSet, { recursive: true });
      git(root, "clone", "--quiet", origin, nestedClone);
      NodeFS.writeFileSync(NodePath.join(nestedClone, "yarn.lock"), "");
      NodeFS.mkdirSync(NodePath.join(nestedClone, "node_modules", "left-pad"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(nestedClone, "node_modules", ".modules.yaml"),
        "layoutVersion: 5\n",
      );
      age(nestedClone);

      const livePaths = cloneSweepLivePaths(
        {
          projects: [],
          threads: [
            {
              kind: "thread",
              threadId: "thread-live-set",
              projectId: "proj-1",
              title: "Live set",
              worktreePath: activeSet,
              path: activeSet,
              paths: [activeSet],
              archived: false,
              settled: false,
              deleted: false,
              cleanupPending: false,
              cleanupFailed: false,
            },
          ],
          sessions: [],
        },
        [],
      );
      const ctx = context({
        livePaths,
        worktreeRoots: [worktrees],
        changedAt: (stat) => stat.mtimeMs,
      });

      const directPlan = await planCloneSweep([activeSet], ctx, { worktreeRoots: [worktrees] });
      assert.strictEqual(directPlan.length, 1);
      assert.strictEqual(directPlan[0]!.path, nestedClone);
      assert.strictEqual(directPlan[0]!.action, "keep");
      assert.include(directPlan[0]!.reason, "in use by thread thread-live-set (open)");

      // Dependency pruning on that kept clone also respects the managed worktree-set owner.
      const depDecision = await decideDependencyPrune(directPlan[0]!, ctx);
      assert.isNotNull(depDecision);
      assert.strictEqual(depDecision!.action, "keep");
      assert.include(depDecision!.reason, "in use by thread thread-live-set (open)");

      // Scanning a subfolder inside the live worktree set also stays protected.
      const subDir = NodePath.join(activeSet, "nested-sub");
      const deepClone = NodePath.join(subDir, "merged-clone-2");
      NodeFS.mkdirSync(subDir, { recursive: true });
      git(root, "clone", "--quiet", origin, deepClone);
      age(deepClone);
      const subPlan = await planCloneSweep([subDir], ctx, { worktreeRoots: [worktrees] });
      assert.strictEqual(subPlan.length, 1);
      assert.strictEqual(subPlan[0]!.action, "keep");
      assert.include(subPlan[0]!.reason, "in use by thread thread-live-set (open)");
    });

    it("keeps a clean clone that contains an ignored linked worktree from another repository", async () => {
      const otherRepo = NodePath.join(root, "other-repo");
      NodeFS.mkdirSync(otherRepo, { recursive: true });
      git(otherRepo, "init", "--quiet", "--initial-branch=main");
      git(otherRepo, "config", "user.name", "Test");
      git(otherRepo, "config", "user.email", "test@example.com");
      NodeFS.writeFileSync(NodePath.join(otherRepo, "other.txt"), "hello\n");
      git(otherRepo, "add", "other.txt");
      git(otherRepo, "commit", "--quiet", "-m", "init other");

      const clone = NodePath.join(scratch, "2026-10-01-ignored-nested-wt", "widgets");
      NodeFS.mkdirSync(NodePath.dirname(clone), { recursive: true });
      git(root, "clone", "--quiet", origin, clone);
      // Gitignore `ignored/` locally via .git/info/exclude so `git status --porcelain` stays clean.
      NodeFS.appendFileSync(NodePath.join(clone, ".git", "info", "exclude"), "\nignored/\n");
      const nestedWt = NodePath.join(clone, "ignored", "foreign-wt");
      NodeFS.mkdirSync(NodePath.dirname(nestedWt), { recursive: true });
      git(otherRepo, "worktree", "add", "--quiet", "-b", "foreign-branch", nestedWt, "main");
      NodeFS.writeFileSync(NodePath.join(nestedWt, "unsaved.txt"), "do not lose\n");
      age(clone);

      const decision = await decideClone({ path: clone, root: scratch, kind: "clone" }, context());
      assert.strictEqual(decision.action, "keep");
      assert.include(decision.reason, "nested git checkout or linked worktree");
      const removed = await removeClone(decision, context());
      assert.strictEqual(removed.result, "skipped");
      assert.isTrue(NodeFS.existsSync(NodePath.join(nestedWt, "unsaved.txt")));
    });

    it("never discovers or prunes node_modules inside an ignored foreign linked worktree", async () => {
      const otherRepo = NodePath.join(root, "other-repo-dep-boundary");
      NodeFS.mkdirSync(otherRepo, { recursive: true });
      git(otherRepo, "init", "--quiet", "--initial-branch=main");
      git(otherRepo, "config", "user.name", "Test");
      git(otherRepo, "config", "user.email", "test@example.com");
      NodeFS.writeFileSync(NodePath.join(otherRepo, "package.json"), '{"name":"foreign"}\n');
      NodeFS.mkdirSync(NodePath.join(otherRepo, "node_modules", "vendored"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(otherRepo, "node_modules", ".modules.yaml"),
        "layoutVersion: 5\n",
      );
      NodeFS.writeFileSync(
        NodePath.join(otherRepo, "node_modules", "vendored", "index.js"),
        "export const v = 1;\n",
      );
      git(otherRepo, "add", "-f", "package.json", "node_modules");
      git(otherRepo, "commit", "--quiet", "-m", "init foreign with tracked node_modules");

      const clone = NodePath.join(scratch, "2026-10-01-nested-wt-deps", "widgets");
      NodeFS.mkdirSync(NodePath.dirname(clone), { recursive: true });
      git(root, "clone", "--quiet", origin, clone);
      NodeFS.writeFileSync(NodePath.join(clone, "yarn.lock"), "");
      NodeFS.appendFileSync(
        NodePath.join(clone, ".git", "info", "exclude"),
        "\nyarn.lock\nignored/\n",
      );
      const nestedWt = NodePath.join(clone, "ignored", "foreign-wt");
      NodeFS.mkdirSync(NodePath.dirname(nestedWt), { recursive: true });
      git(otherRepo, "worktree", "add", "--quiet", "-b", "foreign-dep-branch", nestedWt, "main");
      // Local uncommitted edit inside the foreign linked worktree's tracked node_modules.
      const foreignFile = NodePath.join(nestedWt, "node_modules", "vendored", "index.js");
      NodeFS.writeFileSync(foreignFile, "export const v = 2; // unsaved edit\n");

      const old = new Date(Date.now() - 10 * 86_400_000);
      const ageRecursive = (dir: string) => {
        for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
          const full = NodePath.join(dir, entry.name);
          if (entry.isDirectory()) ageRecursive(full);
          if (!entry.isSymbolicLink()) NodeFS.utimesSync(full, old, old);
        }
        NodeFS.utimesSync(dir, old, old);
      };
      ageRecursive(clone);

      const depCtx = context({ changedAt: (stat) => stat.mtimeMs });
      const kept = await decideClone({ path: clone, root: scratch, kind: "clone" }, depCtx);
      assert.strictEqual(kept.action, "keep");
      assert.include(kept.reason, "nested git checkout or linked worktree");

      // Without an enclosing node_modules, nothing is prunable because discovery stops at nestedWt/.git.
      assert.isNull(await decideDependencyPrune(kept, depCtx));
      const skipped = await pruneDependencies(kept, depCtx);
      assert.strictEqual(skipped.result, "skipped");
      assert.strictEqual(
        NodeFS.readFileSync(foreignFile, "utf8"),
        "export const v = 2; // unsaved edit\n",
      );

      // Even if the enclosing clone has its own top-level node_modules, only the enclosing one is pruned.
      NodeFS.mkdirSync(NodePath.join(clone, "node_modules", "left-pad"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(clone, "node_modules", ".modules.yaml"),
        "layoutVersion: 5\n",
      );
      ageRecursive(clone);
      const pruneDecision = await decideDependencyPrune(kept, depCtx);
      assert.isNotNull(pruneDecision);
      assert.strictEqual(pruneDecision!.action, "prune");
      assert.deepStrictEqual(pruneDecision!.installs, [NodePath.join(clone, "node_modules")]);
      const pruned = await pruneDependencies(kept, depCtx);
      assert.strictEqual(pruned.result, "pruned");
      assert.deepStrictEqual(pruned.removed, [NodePath.join(clone, "node_modules")]);
      assert.isFalse(NodeFS.existsSync(NodePath.join(clone, "node_modules")));
      assert.strictEqual(
        NodeFS.readFileSync(foreignFile, "utf8"),
        "export const v = 2; // unsaved edit\n",
      );
    });

    it("keeps a clone if a foreign linked worktree appears during removeClone's async checks", async () => {
      const otherRepo = NodePath.join(root, "other-repo-toctou");
      NodeFS.mkdirSync(otherRepo, { recursive: true });
      git(otherRepo, "init", "--quiet", "--initial-branch=main");
      git(otherRepo, "config", "user.name", "Test");
      git(otherRepo, "config", "user.email", "test@example.com");
      NodeFS.writeFileSync(NodePath.join(otherRepo, "other.txt"), "hello\n");
      git(otherRepo, "add", "other.txt");
      git(otherRepo, "commit", "--quiet", "-m", "init other");

      const clone = NodePath.join(scratch, "2026-10-01-toctou-nested-wt", "widgets");
      NodeFS.mkdirSync(NodePath.dirname(clone), { recursive: true });
      git(root, "clone", "--quiet", origin, clone);
      NodeFS.appendFileSync(NodePath.join(clone, ".git", "info", "exclude"), "\nignored/\n");
      age(clone);

      const initial = await decideClone({ path: clone, root: scratch, kind: "clone" }, context());
      assert.strictEqual(initial.action, "remove");

      // Simulate a foreign linked worktree being created while `openFilesIn` awaits inside removeClone.
      const nestedWt = NodePath.join(clone, "ignored", "late-wt");
      let created = false;
      const result = await removeClone(
        initial,
        context({
          openFilesIn: async () => {
            if (!created) {
              created = true;
              NodeFS.mkdirSync(NodePath.dirname(nestedWt), { recursive: true });
              git(otherRepo, "worktree", "add", "--quiet", "-b", "late-branch", nestedWt, "main");
              NodeFS.writeFileSync(NodePath.join(nestedWt, "late.txt"), "must survive\n");
            }
            return false;
          },
        }),
      );
      assert.strictEqual(result.result, "skipped");
      assert.include(result.detail ?? "", "nested git checkout or linked worktree");
      assert.isTrue(NodeFS.existsSync(NodePath.join(nestedWt, "late.txt")));
    });

    it("never prunes a node_modules directory containing a nested git checkout below it", async () => {
      const otherRepo = NodePath.join(root, "other-repo-inside-nm");
      NodeFS.mkdirSync(otherRepo, { recursive: true });
      git(otherRepo, "init", "--quiet", "--initial-branch=main");
      git(otherRepo, "config", "user.name", "Test");
      git(otherRepo, "config", "user.email", "test@example.com");
      NodeFS.writeFileSync(NodePath.join(otherRepo, "index.js"), "export const v = 1;\n");
      git(otherRepo, "add", "index.js");
      git(otherRepo, "commit", "--quiet", "-m", "init other");

      const clone = NodePath.join(scratch, "2026-10-01-nm-nested-git", "widgets");
      NodeFS.mkdirSync(NodePath.dirname(clone), { recursive: true });
      git(root, "clone", "--quiet", origin, clone);
      NodeFS.writeFileSync(NodePath.join(clone, "yarn.lock"), "");
      NodeFS.appendFileSync(NodePath.join(clone, ".git", "info", "exclude"), "\nyarn.lock\n");
      const nmDir = NodePath.join(clone, "node_modules");
      NodeFS.mkdirSync(nmDir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(nmDir, ".modules.yaml"), "layoutVersion: 5\n");
      const foreignWt = NodePath.join(nmDir, "foreign");
      git(otherRepo, "worktree", "add", "--quiet", "-b", "inside-nm-branch", foreignWt, "main");
      const foreignEdit = NodePath.join(foreignWt, "index.js");
      NodeFS.writeFileSync(foreignEdit, "export const v = 2; // unsaved edit\n");

      const old = new Date(Date.now() - 10 * 86_400_000);
      const ageRecursive = (dir: string) => {
        for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
          const full = NodePath.join(dir, entry.name);
          if (entry.isDirectory()) ageRecursive(full);
          if (!entry.isSymbolicLink()) NodeFS.utimesSync(full, old, old);
        }
        NodeFS.utimesSync(dir, old, old);
      };
      ageRecursive(clone);

      const depCtx = context({ changedAt: (stat) => stat.mtimeMs });
      const kept = await decideClone({ path: clone, root: scratch, kind: "clone" }, depCtx);
      assert.strictEqual(kept.action, "keep");
      assert.isNull(await decideDependencyPrune(kept, depCtx));
      const pruned = await pruneDependencies(kept, depCtx);
      assert.strictEqual(pruned.result, "skipped");
      assert.strictEqual(
        NodeFS.readFileSync(foreignEdit, "utf8"),
        "export const v = 2; // unsaved edit\n",
      );
    });

    it("skips removeClone when a tracked edit or external linked worktree appears during openFilesIn", async () => {
      // Case 1: Late tracked file edit during openFilesIn.
      const cloneEdited = NodePath.join(scratch, "2026-10-01-toctou-edit", "widgets");
      NodeFS.mkdirSync(NodePath.dirname(cloneEdited), { recursive: true });
      git(root, "clone", "--quiet", origin, cloneEdited);
      age(cloneEdited);
      const initialEdited = await decideClone(
        { path: cloneEdited, root: scratch, kind: "clone" },
        context(),
      );
      assert.strictEqual(initialEdited.action, "remove");

      let edited = false;
      const editResult = await removeClone(
        initialEdited,
        context({
          openFilesIn: async () => {
            if (!edited) {
              edited = true;
              NodeFS.writeFileSync(
                NodePath.join(cloneEdited, "README.md"),
                "late unsaved tracked edit\n",
              );
            }
            return false;
          },
        }),
      );
      assert.strictEqual(editResult.result, "skipped");
      assert.include(editResult.detail ?? "", "uncommitted or untracked");
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(cloneEdited, "README.md"), "utf8"),
        "late unsaved tracked edit\n",
      );

      // Case 2: Late external linked worktree created from the clone during openFilesIn.
      const cloneWt = NodePath.join(scratch, "2026-10-01-toctou-ext-wt", "widgets");
      NodeFS.mkdirSync(NodePath.dirname(cloneWt), { recursive: true });
      git(root, "clone", "--quiet", origin, cloneWt);
      age(cloneWt);
      const initialWt = await decideClone(
        { path: cloneWt, root: scratch, kind: "clone" },
        context(),
      );
      assert.strictEqual(initialWt.action, "remove");

      const externalWt = NodePath.join(root, "external-linked-wt");
      let linked = false;
      const wtResult = await removeClone(
        initialWt,
        context({
          openFilesIn: async () => {
            if (!linked) {
              linked = true;
              git(cloneWt, "worktree", "add", "--quiet", "-b", "late-ext", externalWt, "HEAD");
              NodeFS.writeFileSync(NodePath.join(externalWt, "notes.txt"), "keep external wt\n");
            }
            return false;
          },
        }),
      );
      assert.strictEqual(wtResult.result, "skipped");
      assert.include(wtResult.detail ?? "", "linked worktrees");
      assert.isTrue(NodeFS.existsSync(cloneWt));
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(externalWt, "notes.txt"), "utf8"),
        "keep external wt\n",
      );
    });

    it("quarantines a clone before its final status check so late writes to the original path fail instead of being lost", async () => {
      const target = clone();
      const decision = await decideClone({ path: target, root: scratch, kind: "clone" }, context());
      assert.strictEqual(decision.action, "remove");
      let sawQuarantined = false;
      let lateWriteError = "";
      const result = await removeClone(
        decision,
        context({
          openFilesIn: async (dir) => {
            if (NodePath.basename(dir).startsWith(".specwithcode-sweep-")) {
              sawQuarantined = true;
              try {
                NodeFS.writeFileSync(NodePath.join(target, "late.txt"), "unsaved\n");
              } catch (error) {
                lateWriteError = (error as NodeJS.ErrnoException).code ?? "err";
              }
            }
            return false;
          },
        }),
      );
      assert.isTrue(sawQuarantined);
      assert.strictEqual(lateWriteError, "ENOENT");
      assert.strictEqual(result.result, "removed");
      assert.isFalse(NodeFS.existsSync(target));
    });

    it.skipIf(HostProcessPlatform.defaultValue() === "win32")(
      "does not block the event loop when git invokes a slow fsmonitor hook during clone planning",
      async () => {
        const target = clone();
        const hook = NodePath.join(root, `slow-fsmonitor-${++counter}.sh`);
        NodeFS.writeFileSync(hook, "#!/bin/sh\nsleep 0.5\nexit 1\n", { mode: 0o700 });
        git(target, "config", "core.fsmonitor", hook);
        age(target);
        let last = performance.now();
        let maxLag = 0;
        const heartbeat = setInterval(() => {
          const now = performance.now();
          maxLag = Math.max(maxLag, now - last);
          last = now;
        }, 20);
        try {
          const decision = await decideClone(
            { path: target, root: scratch, kind: "clone" },
            context(),
          );
          assert.strictEqual(decision.action, "remove");
        } finally {
          clearInterval(heartbeat);
        }
        assert.isBelow(maxLag, 250);
      },
    );
  });
});

function bindingOf(path: string) {
  return {
    kind: "thread" as const,
    threadId: "thread-2",
    projectId: null,
    title: null,
    worktreePath: path,
    path,
    paths: [path],
    archived: false,
    settled: false,
    deleted: false,
    cleanupPending: false,
    cleanupFailed: false,
  };
}

describe("lsofListsFileInside", () => {
  const listing = [
    "p123",
    "fcwd",
    "n/Users/dev/other",
    "p456",
    "f12",
    "n/Users/dev/scratch/repo/apps/web/node_modules/vite/dist/index.js",
  ].join("\n");

  it("matches deep open files, ignores prefix neighbours, and folds case when configured", () => {
    assert.isTrue(lsofListsFileInside(listing, ["/Users/dev/scratch/repo"], false));
    assert.isTrue(lsofListsFileInside(listing, ["/Users/dev/scratch/repo/apps"], false));
    assert.isFalse(lsofListsFileInside(listing, ["/Users/dev/scratch/rep"], false));
    assert.isFalse(lsofListsFileInside(listing, ["/Users/dev/scratch/repo-2"], false));
    assert.isTrue(
      lsofListsFileInside(listing, ["/private/link", "/Users/dev/scratch/repo"], false),
    );
    assert.isFalse(lsofListsFileInside(listing, ["/Users/dev/Scratch/Repo"], false));
    assert.isTrue(lsofListsFileInside(listing, ["/Users/dev/Scratch/Repo"], true));
  });

  it("compares names the way lsof spells them", () => {
    // Seen on macOS: a file held open under "café" in the C locale.
    const escaped = ["p9", "f3", "n/private/tmp/caf\\xc3\\xa9/held.txt"].join("\n");
    assert.isTrue(lsofListsFileInside(escaped, ["/private/tmp/café"], false));
    assert.isFalse(lsofListsFileInside(escaped, ["/private/tmp/cafe"], false));
    // A real "^A" after escaped UTF-8, and control bytes.
    const mixed = ["p9", "f3", "n/tmp/caf\\xc3\\xa9^A/held.txt"].join("\n");
    assert.isTrue(lsofListsFileInside(mixed, ["/tmp/café^A"], false));
    assert.isTrue(lsofListsFileInside(mixed, ["/tmp/café\u0001"], false));
    const control = ["p9", "f3", "n/tmp/a\\nb/held.txt"].join("\n");
    assert.isTrue(lsofListsFileInside(control, ["/tmp/a\nb"], false));
    // macOS writes DEL as \x7f; ^? is accepted too.
    const del = ["p9", "f3", "n/tmp/a\\x7fb/held.txt"].join("\n");
    assert.isTrue(lsofListsFileInside(del, ["/tmp/a\u007fb"], false));
    const caretDel = ["p9", "f3", "n/tmp/a^?b/held.txt"].join("\n");
    assert.isTrue(lsofListsFileInside(caretDel, ["/tmp/a\u007fb"], false));
  });

  it("counts a socket file anywhere in the folder as open", async () => {
    const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "sweep-socket-"));
    try {
      // Short names: macOS caps a socket path at 104 bytes.
      NodeFS.mkdirSync(NodePath.join(folder, "d"), { recursive: true });
      assert.isFalse(await hasSocketFileIn(folder));
      const server = NodeNet.createServer();
      await new Promise<void>((resolve) =>
        server.listen(NodePath.join(folder, "d", "s.sock"), resolve),
      );
      try {
        assert.isTrue(await hasSocketFileIn(folder));
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      assert.isNull(await hasSocketFileIn(NodePath.join(folder, "missing")));
    } finally {
      NodeFS.rmSync(folder, { recursive: true, force: true });
    }
  });
});
