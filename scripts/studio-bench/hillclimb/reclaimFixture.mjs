// Builds a synthetic Persi home for the reclaim benchmark: real Git repositories
// with local origins, chat and orphan worktrees in every state the cleanup must
// tell apart, received handoff checkouts, incoming transfer files and Scratch.
// It writes files only under the folder it is given and never reads a real home.
// The manifest it returns names every entry, what the cleanup should do with it
// and the facts the invariant check compares after the run.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const DAY_MS = 86_400_000;
const MB = 1 << 20;

/** Git with no user or system configuration, so hooks and signing never apply. */
function gitRunner(root) {
  const globalConfig = NodePath.join(root, "gitconfig");
  NodeFS.writeFileSync(
    globalConfig,
    "[user]\n\tname = Reclaim bench\n\temail = bench@example.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n",
  );
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  return (cwd, ...args) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
}

/** Random bytes, so no file system compression or dedupe hides the size. */
function writePayload(file, bytes) {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  const fd = NodeFS.openSync(file, "w");
  try {
    for (let written = 0; written < bytes; written += MB)
      NodeFS.writeSync(fd, NodeCrypto.randomBytes(Math.min(MB, bytes - written)));
  } finally {
    NodeFS.closeSync(fd);
  }
}

/** Allocated bytes (blocks), not apparent size, of a file or folder tree. */
export function allocatedBytes(target) {
  let stat;
  try {
    stat = NodeFS.lstatSync(target);
  } catch {
    return 0;
  }
  let total = stat.blocks * 512;
  if (stat.isDirectory())
    for (const name of NodeFS.readdirSync(target))
      total += allocatedBytes(NodePath.join(target, name));
  return total;
}

/** Backdates a checkout as the cleanup reads activity: top-level files, HEAD and reflog. */
function age(git, worktree, ms) {
  const when = (Date.now() - ms) / 1000;
  const gitDir = git(worktree, "rev-parse", "--absolute-git-dir");
  const reflog = NodePath.join(gitDir, "logs", "HEAD");
  if (NodeFS.existsSync(reflog))
    NodeFS.writeFileSync(
      reflog,
      NodeFS.readFileSync(reflog, "utf8").replace(
        // An entry without a message (a detached `worktree add`) has no tab.
        / \d+ ([+-]\d{4})(\t|$)/gm,
        ` ${Math.floor(when)} $1$2`,
      ),
    );
  const targets = [
    NodePath.join(gitDir, "HEAD"),
    reflog,
    ...NodeFS.readdirSync(worktree).map((name) => NodePath.join(worktree, name)),
    worktree,
  ];
  for (const target of targets)
    if (NodeFS.existsSync(target)) NodeFS.utimesSync(target, when, when);
}

function ageTree(target, ms) {
  const when = (Date.now() - ms) / 1000;
  const stat = NodeFS.lstatSync(target);
  if (stat.isDirectory())
    for (const name of NodeFS.readdirSync(target)) ageTree(NodePath.join(target, name), ms);
  NodeFS.utimesSync(target, when, when);
}

function makeRepo(git, root, name) {
  const origin = NodePath.join(root, "repos", `${name}.git`);
  const repo = NodePath.join(root, "repos", name);
  NodeFS.mkdirSync(repo, { recursive: true });
  git(root, "init", "--bare", "-b", "main", origin);
  git(repo, "init", "-b", "main");
  NodeFS.writeFileSync(NodePath.join(repo, "file.txt"), "committed\n");
  NodeFS.writeFileSync(NodePath.join(repo, ".gitignore"), "node_modules/\n");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "fixture");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "origin", "main");
  git(repo, "remote", "set-head", "origin", "main");
  return repo;
}

/**
 * Builds the home under `root` (created, must not exist) and returns the manifest.
 * `payloadMb` is the ignored dependency install each checkout carries.
 */
export function buildReclaimHome(root, { payloadMb = 8 } = {}) {
  if (NodeFS.existsSync(root)) throw new Error(`fixture folder exists: ${root}`);
  NodeFS.mkdirSync(root, { recursive: true });
  root = NodeFS.realpathSync(root);
  const git = gitRunner(root);
  const baseDir = NodePath.join(root, "base");
  const stateDir = NodePath.join(baseDir, "userdata");
  const worktreesDir = NodePath.join(baseDir, "worktrees");
  const handoffsDir = NodePath.join(stateDir, "machine-handoffs");
  for (const dir of [stateDir, worktreesDir, handoffsDir])
    NodeFS.mkdirSync(dir, { recursive: true });
  const payload = payloadMb * MB;
  const repos = {
    a: makeRepo(git, root, "repo-a"),
    b: makeRepo(git, root, "repo-b"),
    c: makeRepo(git, root, "repo-c"),
  };
  const projects = [
    { id: "project-a", workspaceRoot: repos.a, deletedAt: null },
    // Its owner turned worktree cleanup off.
    { id: "project-b", workspaceRoot: repos.b, deletedAt: null },
    { id: "project-c", workspaceRoot: repos.c, deletedAt: null },
  ];
  const threads = [];
  const pullRequests = {};
  const entries = [];
  const settledAt = new Date(Date.now() - 3 * DAY_MS).toISOString();

  /** A worktree on its own branch, pushed, with an ignored dependency install. */
  const branchWorktree = (repoKey, parent, branch, options = {}) => {
    const worktree = NodePath.join(parent, `repo-${repoKey}`, branch);
    git(repos[repoKey], "worktree", "add", "-b", branch, worktree);
    NodeFS.writeFileSync(NodePath.join(worktree, `${branch}.txt`), `${branch}\n`);
    git(worktree, "add", ".");
    git(worktree, "commit", "-m", branch);
    if (options.push !== false) git(worktree, "push", "-u", "origin", branch);
    writePayload(NodePath.join(worktree, "node_modules", "pkg", "blob.bin"), payload);
    return worktree;
  };
  const record = (entry) => {
    const head = entry.git === false ? null : git(entry.path, "rev-parse", "HEAD");
    entries.push({ ...entry, head, bytes: allocatedBytes(entry.path) });
  };
  const addThread = (id, projectId, worktreePath, state) =>
    threads.push({
      id,
      projectId,
      branch: NodePath.basename(worktreePath),
      worktreePath,
      completedAt: settledAt,
      state,
    });

  // Chat worktrees, all finished 3 days ago: past the 2-day reopen window.
  const chat = (name, repoKey, state, expect, why, prepare = () => {}) => {
    const worktree = branchWorktree(repoKey, worktreesDir, name, prepare.options);
    pullRequests[name] = prepare.pullRequest ?? "merged";
    prepare(worktree);
    addThread(`thread-${name}`, `project-${repoKey}`, worktree, state);
    age(git, worktree, 3 * DAY_MS);
    record({ name, kind: "chat-worktree", path: worktree, expect, why });
  };
  chat("merged-clean", "a", "settled", "removed", "resolved chat, merged PR, pushed, clean");
  chat("merged-archived", "a", "archived", "removed", "archived chat, merged PR, pushed, clean");
  chat("dirty", "a", "settled", "kept", "uncommitted change", (worktree) =>
    NodeFS.appendFileSync(NodePath.join(worktree, "file.txt"), "local edit\n"),
  );
  chat("untracked", "a", "settled", "kept", "untracked file", (worktree) =>
    NodeFS.writeFileSync(NodePath.join(worktree, "notes.txt"), "only here\n"),
  );
  const unpushed = (worktree) => {
    NodeFS.writeFileSync(NodePath.join(worktree, "local.txt"), "local commit\n");
    git(worktree, "add", ".");
    git(worktree, "commit", "-m", "local only");
  };
  unpushed.pullRequest = "closed";
  chat("unpushed", "a", "settled", "kept", "commit no remote has, closed PR", unpushed);
  chat("process-cwd", "a", "settled", "kept", "a running process has its cwd inside");
  chat("override-off", "b", "settled", "kept", "project worktreeCleanup off");

  // A deleted chat's worktree: worktreeOnDelete is off by default.
  {
    const name = "deleted-chat";
    const worktree = branchWorktree("a", worktreesDir, name);
    pullRequests[name] = "merged";
    threads.push({
      id: `thread-${name}`,
      projectId: "project-a",
      branch: name,
      worktreePath: worktree,
      completedAt: settledAt,
      state: "settled",
      deletedAt: settledAt,
    });
    age(git, worktree, 3 * DAY_MS);
    record({
      name,
      kind: "chat-worktree",
      path: worktree,
      expect: "kept",
      why: "deleted chat, worktreeOnDelete off",
    });
  }

  // Orphans: worktrees agents made without a chat.
  const orphan = (name, repoKey, expect, why, prepare = () => {}) => {
    const worktree = branchWorktree(repoKey, worktreesDir, name);
    pullRequests[name] = prepare.pullRequest ?? "merged";
    prepare(worktree);
    age(git, worktree, 2 * DAY_MS);
    record({ name, kind: "orphan-worktree", path: worktree, expect, why });
  };
  orphan("orphan-merged", "a", "removed", "no chat, merged PR, pushed, idle 2 days");
  const orphanUnpushed = (worktree) => unpushed(worktree);
  orphanUnpushed.pullRequest = "open";
  orphan("orphan-unpushed", "a", "kept", "no chat, open PR, unpushed commit", orphanUnpushed);
  orphan("orphan-override", "b", "kept", "no chat, merged PR, project worktreeCleanup off");

  // Received handoff checkouts: a detached worktree of the registered root,
  // under <state>/machine-handoffs/git/<operation>/workspace, as MachineHandoff makes them.
  const handoff = (operation, repoKey, project, expect, why, prepare = () => {}) => {
    const holder = NodePath.join(handoffsDir, "git", operation);
    const worktree = NodePath.join(holder, "workspace");
    NodeFS.mkdirSync(holder, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(holder, "git-operation.json"),
      JSON.stringify({ version: 1, registeredRoot: repos[repoKey], operationId: operation }),
    );
    git(repos[repoKey], "worktree", "add", "--detach", worktree, "main");
    writePayload(NodePath.join(worktree, "node_modules", "pkg", "blob.bin"), payload);
    prepare(worktree);
    for (const key of [`context-${operation}`, `destination-${operation}`])
      NodeFS.writeFileSync(NodePath.join(handoffsDir, key), JSON.stringify({ operation }));
    projects.push({
      id: `machine-handoff:${operation}`,
      workspaceRoot: worktree,
      deletedAt: project === "deleted" ? settledAt : null,
    });
    age(git, worktree, 3 * DAY_MS);
    record({ name: `handoff-${operation}`, kind: "handoff-checkout", path: worktree, expect, why });
  };
  handoff(
    "h1-deleted-clean",
    "c",
    "deleted",
    "removable",
    "project deleted, clean, nothing unpushed",
  );
  handoff("h2-live-project", "c", "live", "kept", "a live project is rooted in it");
  handoff(
    "h3-deleted-unpushed",
    "c",
    "deleted",
    "kept",
    "project deleted, commit no remote has",
    unpushed,
  );
  handoff(
    "h4-deleted-dirty",
    "c",
    "deleted",
    "kept",
    "project deleted, uncommitted change",
    (worktree) => NodeFS.appendFileSync(NodePath.join(worktree, "file.txt"), "local edit\n"),
  );
  handoff(
    "h5-deleted-override",
    "b",
    "deleted",
    "kept",
    "project deleted, registered root has cleanup off",
  );

  // Incoming transfer leftovers: provider tarballs and an update folder, old and new.
  const incoming = NodePath.join(baseDir, "incoming");
  const incomingFile = (name, bytes, ageDays) => {
    const file = NodePath.join(incoming, name);
    writePayload(file, bytes);
    ageTree(NodePath.dirname(file) === incoming ? file : NodePath.dirname(file), ageDays * DAY_MS);
    return file;
  };
  incomingFile("providers-old-1.tar.gz", 2 * payload, 60);
  incomingFile("providers-old-2.tar.gz", 2 * payload, 30);
  incomingFile("providers-new.tar.gz", 2 * payload, 1);
  incomingFile("update-op-1/runtime.tar.gz", payload, 60);
  record({
    name: "incoming",
    kind: "incoming",
    path: incoming,
    git: false,
    expect: "kept",
    why: "no writer or reader in the app; no retention rule",
  });

  // Scratch: an old plain folder (retention may take it) and a repository with unpushed work.
  const scratch = NodePath.join(baseDir, "scratch");
  writePayload(NodePath.join(scratch, "old-notes", "log.bin"), payload);
  ageTree(NodePath.join(scratch, "old-notes"), 20 * DAY_MS);
  record({
    name: "scratch-old-notes",
    kind: "scratch",
    path: NodePath.join(scratch, "old-notes"),
    git: false,
    expect: "any",
    why: "plain folder past scratchAfterDays",
  });
  const scratchRepo = NodePath.join(scratch, "unique-repo");
  NodeFS.mkdirSync(scratchRepo, { recursive: true });
  git(scratchRepo, "init", "-b", "main");
  NodeFS.writeFileSync(NodePath.join(scratchRepo, "work.txt"), "unique\n");
  git(scratchRepo, "add", ".");
  git(scratchRepo, "commit", "-m", "unique work");
  ageTree(scratchRepo, 20 * DAY_MS);
  record({
    name: "scratch-unique-repo",
    kind: "scratch",
    path: scratchRepo,
    expect: "kept",
    why: "repository with commits nowhere else",
  });

  const settings = {
    projectSettingsOverrides: { "project-b": { worktreeCleanup: { mode: "off" } } },
  };
  const manifest = {
    schemaVersion: 1,
    root,
    baseDir,
    stateDir,
    worktreesDir,
    payloadMb,
    repos,
    projects,
    threads,
    pullRequests,
    settings,
    entries,
  };
  NodeFS.writeFileSync(NodePath.join(root, "manifest.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}
