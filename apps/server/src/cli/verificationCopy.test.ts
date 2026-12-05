// @effect-diagnostics nodeBuiltinImport:off globalDate:off - a real git repository, a real clone of it and a recorded install command.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";

import {
  ensureVerificationCopy,
  ensureVerificationCopyDependencies,
  findManagedVerificationCopyForCwd,
  installPlan,
  preserveLegacyCustomInstallConfig,
  recordVerificationCopyUseForCwd,
  repositoryName,
  VERIFICATION_INSTALL_COMMAND_ENV,
  VerificationCopyError,
  VERIFY_LAST_USED_FILE,
} from "./verificationCopy.ts";

let root: string;
let source: string;
let home: string;
let installLog: string;
let env: NodeJS.ProcessEnv;

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

const write = (file: string, content: string) => {
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(source, file)), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(source, file), content);
};

const commit = (message: string) => {
  git(source, "add", "-A");
  git(source, "commit", "--quiet", "-m", message);
  return git(source, "rev-parse", "HEAD");
};

const installs = () =>
  NodeFS.existsSync(installLog)
    ? NodeFS.readFileSync(installLog, "utf8").split("\n").filter(Boolean).length
    : 0;

const copyOf = (ref?: string, exclusive?: <A>(work: () => A) => A) =>
  ensureVerificationCopy({ source, ref, home, env, ...(exclusive ? { exclusive } : {}) });

beforeEach(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "verify-copy-")));
  source = NodePath.join(root, "checkout");
  home = NodePath.join(root, "home");
  installLog = NodePath.join(root, "installs.log");
  NodeFS.mkdirSync(source);
  git(source, "init", "--quiet", "--initial-branch=main");
  git(source, "remote", "add", "origin", "https://example.com/acme/widgets.git");
  write("package.json", JSON.stringify({ name: "widgets", packageManager: "pnpm@11.10.0" }));
  write("pnpm-lock.yaml", "lockfileVersion: 1\n");
  write(".gitignore", "node_modules\n");
  write("src/index.ts", "export const one = 1;\n");
  write(".repos/reference/readme.md", "vendored\n");
  commit("first");
  // Stands in for `pnpm install`: records each run and leaves an ignored folder.
  const install = NodePath.join(root, "install.cjs");
  NodeFS.writeFileSync(
    install,
    `const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(installLog)}, process.cwd() + "\\n");
fs.mkdirSync("node_modules", { recursive: true });
`,
  );
  env = {
    ...process.env,
    [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${install}"`,
  };
});

afterEach(() => {
  NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("verification copy", () => {
  it("creates one copy per repository at the requested commit, without .repos, and installs once", () => {
    const head = git(source, "rev-parse", "HEAD");
    const first = copyOf();
    assert.strictEqual(first.path, NodePath.join(home, "verify", "widgets"));
    assert.deepStrictEqual(
      { created: first.created, moved: first.moved, installed: first.installed },
      { created: true, moved: true, installed: true },
    );
    assert.strictEqual(first.commit, head);
    assert.strictEqual(git(first.path, "rev-parse", "HEAD"), head);
    // Detached: the copy has no branch of its own to drift.
    assert.strictEqual(git(first.path, "rev-parse", "--abbrev-ref", "HEAD"), "HEAD");
    assert.isTrue(NodeFS.existsSync(NodePath.join(first.path, "src", "index.ts")));
    assert.isFalse(NodeFS.existsSync(NodePath.join(first.path, ".repos")));
    assert.strictEqual(
      git(first.path, "remote", "get-url", "origin"),
      "https://example.com/acme/widgets.git",
    );
    assert.strictEqual(installs(), 1);

    const again = copyOf();
    assert.strictEqual(again.path, first.path);
    assert.deepStrictEqual(
      { created: again.created, moved: again.moved, installed: again.installed },
      { created: false, moved: false, installed: false },
    );
    assert.strictEqual(installs(), 1);
  });

  it("gives a second repository with the same name its own copy and leaves the first alone", () => {
    const first = copyOf();
    const firstHead = git(first.path, "rev-parse", "HEAD");
    // org-b/widgets: same folder name, another origin.
    const other = NodePath.join(root, "other", "widgets");
    NodeFS.mkdirSync(other, { recursive: true });
    git(other, "init", "--quiet", "--initial-branch=main");
    git(other, "remote", "add", "origin", "git@example.com:org-b/widgets.git");
    NodeFS.writeFileSync(NodePath.join(other, "readme.md"), "org-b\n");
    git(other, "add", "-A");
    git(other, "commit", "--quiet", "-m", "org-b");
    const second = ensureVerificationCopy({ source: other, home, env });
    assert.notStrictEqual(second.path, first.path);
    assert.match(NodePath.basename(second.path), /^widgets-[0-9a-f]{8}$/);
    assert.strictEqual(
      git(second.path, "remote", "get-url", "origin"),
      "git@example.com:org-b/widgets.git",
    );
    // The first copy keeps its remote and commit.
    assert.strictEqual(
      git(first.path, "remote", "get-url", "origin"),
      "https://example.com/acme/widgets.git",
    );
    assert.strictEqual(git(first.path, "rev-parse", "HEAD"), firstHead);
    // Each repository comes back to its own copy.
    assert.strictEqual(copyOf().path, first.path);
    assert.strictEqual(ensureVerificationCopy({ source: other, home, env }).path, second.path);
  });

  it("tells origins apart by port and never reuses a hashed folder of another origin", () => {
    const first = copyOf();
    const make = (folder: string, origin: string) => {
      const path = NodePath.join(root, folder, "widgets");
      NodeFS.mkdirSync(path, { recursive: true });
      git(path, "init", "--quiet", "--initial-branch=main");
      git(path, "remote", "add", "origin", origin);
      NodeFS.writeFileSync(NodePath.join(path, "readme.md"), `${folder}\n`);
      git(path, "add", "-A");
      git(path, "commit", "--quiet", "-m", folder);
      return path;
    };
    const port2222 = make("p2222", "ssh://git@example.com:2222/acme/widgets.git");
    const port2223 = make("p2223", "ssh://git@example.com:2223/acme/widgets.git");
    const ipv6a = make("v6a", "ssh://git@[::1]:2222/acme/widgets.git");
    const ipv6b = make("v6b", "ssh://git@[::1]:2223/acme/widgets.git");
    assert.notStrictEqual(
      ensureVerificationCopy({ source: ipv6a, home, env }).path,
      ensureVerificationCopy({ source: ipv6b, home, env }).path,
    );
    const a = ensureVerificationCopy({ source: port2222, home, env });
    const b = ensureVerificationCopy({ source: port2223, home, env });
    assert.notStrictEqual(a.path, first.path);
    assert.notStrictEqual(b.path, a.path);
    assert.notStrictEqual(b.path, first.path);
    assert.strictEqual(
      git(a.path, "remote", "get-url", "origin"),
      "ssh://git@example.com:2222/acme/widgets.git",
    );
    // A stranger squatting the hashed folder pushes the next call to a longer hash.
    const squatted = ensureVerificationCopy({ source: port2223, home, env }).path;
    assert.strictEqual(squatted, b.path);
    git(b.path, "remote", "set-url", "origin", "https://example.com/other/widgets.git");
    const moved = ensureVerificationCopy({ source: port2223, home, env });
    assert.notStrictEqual(moved.path, b.path);
    assert.strictEqual(
      git(b.path, "remote", "get-url", "origin"),
      "https://example.com/other/widgets.git",
    );
  });

  it("keeps using the plain copy when the same origin is spelled another way", () => {
    const first = copyOf();
    git(source, "remote", "set-url", "origin", "git@example.com:acme/widgets");
    assert.strictEqual(copyOf().path, first.path);
    // HTTPS always means 443, written or not.
    git(source, "remote", "set-url", "origin", "https://example.com:443/acme/widgets.git");
    assert.strictEqual(copyOf().path, first.path);
  });

  it("gives local repositories without an origin a copy each, .git or not", () => {
    git(source, "remote", "remove", "origin");
    const plain = copyOf();
    const bare = NodePath.join(root, "checkout.git");
    git(root, "clone", "--quiet", "--bare", source, bare);
    git(bare, "remote", "remove", "origin");
    const other = ensureVerificationCopy({ source: bare, home, env });
    assert.notStrictEqual(other.path, plain.path);
    assert.strictEqual(git(plain.path, "remote", "get-url", "source"), source);
    assert.strictEqual(git(other.path, "remote", "get-url", "source"), bare);
    // `file:/x` is SSH to a host named `file`; `file://file:/x` is a local path.
    git(source, "remote", "add", "origin", "file://file:/work/widgets");
    const local = copyOf();
    git(source, "remote", "set-url", "origin", "file:/work/widgets");
    assert.notStrictEqual(copyOf().path, local.path);
    assert.strictEqual(git(local.path, "remote", "get-url", "origin"), "file://file:/work/widgets");
  });

  it("gives a written SSH port its own copy, since ssh_config may set another", () => {
    const first = copyOf();
    git(source, "remote", "set-url", "origin", "ssh://git@example.com:22/acme/widgets.git");
    const explicit = copyOf();
    assert.notStrictEqual(explicit.path, first.path);
    assert.strictEqual(
      git(first.path, "remote", "get-url", "origin"),
      "https://example.com/acme/widgets.git",
    );
    // The same written port under HTTPS is another server again.
    git(source, "remote", "set-url", "origin", "https://example.com:22/acme/widgets.git");
    const https22 = copyOf();
    assert.notStrictEqual(https22.path, explicit.path);
    assert.notStrictEqual(https22.path, first.path);
    assert.strictEqual(
      git(explicit.path, "remote", "get-url", "origin"),
      "ssh://git@example.com:22/acme/widgets.git",
    );
    // git+ssh with the same port is the same SSH server.
    git(source, "remote", "set-url", "origin", "git+ssh://git@example.com:22/acme/widgets.git");
    assert.strictEqual(copyOf().path, explicit.path);
  });

  it("never lets a path that spells a port match a real port", () => {
    git(source, "remote", "set-url", "origin", "ssh://git@example.com:22/repos/22.git");
    const real = copyOf();
    git(source, "remote", "set-url", "origin", "git@example.com:repos/22#ssh:22.git");
    const spelled = copyOf();
    assert.notStrictEqual(spelled.path, real.path);
    assert.strictEqual(
      git(real.path, "remote", "get-url", "origin"),
      "ssh://git@example.com:22/repos/22.git",
    );
  });

  it("moves to a new commit without reinstalling while the lockfile is unchanged", () => {
    copyOf();
    write("src/index.ts", "export const one = 2;\n");
    const next = commit("second");
    const moved = copyOf();
    assert.deepStrictEqual(
      { commit: moved.commit, moved: moved.moved, installed: moved.installed },
      { commit: next, moved: true, installed: false },
    );
    assert.strictEqual(
      NodeFS.readFileSync(NodePath.join(moved.path, "src", "index.ts"), "utf8"),
      "export const one = 2;\n",
    );
    assert.strictEqual(installs(), 1);
  });

  it("reinstalls when the lockfile changed", () => {
    copyOf();
    write("pnpm-lock.yaml", "lockfileVersion: 2\n");
    commit("bump");
    const moved = copyOf();
    assert.isTrue(moved.installed);
    assert.strictEqual(installs(), 2);
    // Back on the first commit the lockfile differs again.
    const back = copyOf("HEAD~1");
    assert.isTrue(back.installed);
    assert.strictEqual(installs(), 3);
  });

  it("checks out a branch by name and a commit that was never pushed", () => {
    copyOf();
    git(source, "checkout", "--quiet", "-b", "feature");
    write("src/feature.ts", "export const feature = true;\n");
    const feature = commit("feature");
    git(source, "checkout", "--quiet", "main");
    assert.strictEqual(copyOf("feature").commit, feature);
    // A commit no branch points at any more.
    git(source, "checkout", "--quiet", "--detach");
    write("src/loose.ts", "export const loose = true;\n");
    const loose = commit("loose");
    git(source, "checkout", "--quiet", "main");
    const result = copyOf(loose);
    assert.strictEqual(git(result.path, "rev-parse", "HEAD"), loose);
    assert.isTrue(NodeFS.existsSync(NodePath.join(result.path, "src", "loose.ts")));
  });

  it("refuses to move a copy with uncommitted or untracked files and leaves them alone", () => {
    const { path } = copyOf();
    NodeFS.writeFileSync(NodePath.join(path, "notes.txt"), "mine");
    NodeFS.writeFileSync(NodePath.join(path, "src", "index.ts"), "edited\n");
    write("src/index.ts", "export const one = 3;\n");
    commit("third");
    let error: unknown;
    try {
      copyOf();
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, VerificationCopyError);
    assert.strictEqual((error as VerificationCopyError).kind, "dirty");
    assert.include((error as Error).message, "?? notes.txt");
    assert.include((error as Error).message, "M src/index.ts");
    assert.strictEqual(NodeFS.readFileSync(NodePath.join(path, "notes.txt"), "utf8"), "mine");
    assert.strictEqual(
      NodeFS.readFileSync(NodePath.join(path, "src", "index.ts"), "utf8"),
      "edited\n",
    );
  });

  it("asks for the gate only when the copy has to change", () => {
    let asked = 0;
    const counting = <A>(work: () => A): A => {
      asked += 1;
      return work();
    };
    copyOf(undefined, counting);
    assert.isAbove(asked, 0);
    asked = 0;
    copyOf(undefined, counting);
    assert.strictEqual(asked, 0);

    write("src/index.ts", "export const one = 4;\n");
    commit("fourth");
    const before = git(NodePath.join(home, "verify", "widgets"), "rev-parse", "HEAD");
    const refusing = (): never => {
      throw new VerificationCopyError("busy", "the gate is held");
    };
    assert.throws(() => copyOf(undefined, refusing), "the gate is held");
    assert.strictEqual(git(NodePath.join(home, "verify", "widgets"), "rev-parse", "HEAD"), before);
  });

  it("fetches without starting git's housekeeping", () => {
    const trace = NodePath.join(root, "git-trace.log");
    const traced = { ...env, GIT_TRACE: trace };
    ensureVerificationCopy({ source, home, env: traced });
    write("src/index.ts", "export const one = 5;\n");
    commit("fifth");
    ensureVerificationCopy({ source, home, env: traced });
    const lines = NodeFS.readFileSync(trace, "utf8").split("\n");
    const fetches = lines.filter((line) => /built-in: git fetch /.test(line));
    assert.strictEqual(fetches.length, 2);
    for (const line of fetches) assert.include(line, "--no-auto-gc");
    assert.isFalse(lines.some((line) => /maintenance run --auto|gc --auto/.test(line)));
  });

  it("removes leftover download files older than an hour before fetching and keeps a fresh one", () => {
    const { path } = copyOf();
    // A local clone starts with hard-linked loose objects; a real pack must survive too.
    git(path, "repack", "--quiet", "-a", "-d");
    const packDir = NodePath.join(path, ".git", "objects", "pack");
    const later = Date.now() + 2 * 3_600_000;
    const plant = (file: string, bytes: number) => {
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      NodeFS.writeFileSync(file, Buffer.alloc(bytes));
      return file;
    };
    const oldPack = plant(NodePath.join(packDir, "tmp_pack_old"), 3 * 1024 * 1024);
    const oldObject = plant(NodePath.join(path, ".git", "objects", "ab", "tmp_obj_old"), 1024);
    const fresh = plant(NodePath.join(packDir, "tmp_pack_fresh"), 1024);
    // Written ten minutes before `later`: a fetch could still be writing it.
    NodeFS.utimesSync(fresh, (later - 600_000) / 1000, (later - 600_000) / 1000);
    const realPacks = NodeFS.readdirSync(packDir).filter((name) => name.startsWith("pack-"));
    assert.isAbove(realPacks.length, 0);

    write("src/index.ts", "export const one = 6;\n");
    const next = commit("sixth");
    const lines: Array<string> = [];
    const result = ensureVerificationCopy({
      source,
      home,
      env,
      now: () => later,
      log: (line) => lines.push(line),
    });

    assert.strictEqual(result.commit, next);
    assert.isFalse(NodeFS.existsSync(oldPack));
    assert.isFalse(NodeFS.existsSync(oldObject));
    assert.isTrue(NodeFS.existsSync(fresh));
    for (const name of realPacks) assert.isTrue(NodeFS.existsSync(NodePath.join(packDir, name)));
    assert.include(lines, `checks: removed 2 leftover download files (3 MB) from ${path}`);
    git(path, "fsck", "--no-progress");
  });

  it("reinstalls when node_modules is pruned with or without the verify state file", () => {
    const installScript = NodePath.join(root, "install-with-modules.cjs");
    NodeFS.writeFileSync(
      installScript,
      `const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(${JSON.stringify(installLog)}, process.cwd() + "\\n");
fs.mkdirSync(path.join(process.cwd(), "node_modules", "pkg"), { recursive: true });
`,
    );
    const withModulesEnv = {
      ...process.env,
      [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${installScript}"`,
    };
    const first = ensureVerificationCopy({ source, home, env: withModulesEnv });
    assert.isTrue(first.installed);
    const modules = NodePath.join(first.path, "node_modules");
    const stateFile = NodePath.join(first.path, ".git", "specwithcode-verify.json");
    assert.isTrue(NodeFS.existsSync(modules));
    assert.isTrue(NodeFS.existsSync(stateFile));

    // Steady state does not reinstall.
    const steady = ensureVerificationCopy({ source, home, env: withModulesEnv });
    assert.isFalse(steady.installed);
    assert.strictEqual(installs(), 1);

    // Self-healing: removing node_modules while state file remains still triggers reinstall.
    NodeFS.rmSync(modules, { recursive: true, force: true });
    const healed = ensureVerificationCopy({ source, home, env: withModulesEnv });
    assert.isTrue(healed.installed);
    assert.isTrue(NodeFS.existsSync(modules));
    assert.strictEqual(installs(), 2);

    // Removing both state file and node_modules (the normal prune path) also reinstalls cleanly.
    NodeFS.rmSync(stateFile, { force: true });
    NodeFS.rmSync(modules, { recursive: true, force: true });
    const pruned = ensureVerificationCopy({ source, home, env: withModulesEnv });
    assert.isTrue(pruned.installed);
    assert.isTrue(NodeFS.existsSync(modules));
    assert.strictEqual(installs(), 3);
  });

  it("reinstalls when install command changes after a no-node_modules custom override, and records last-used on warm hits", () => {
    const noopScript = NodePath.join(root, "install-noop.cjs");
    NodeFS.writeFileSync(
      noopScript,
      `const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(installLog)}, "noop\\n");
`,
    );
    const realScript = NodePath.join(root, "install-real.cjs");
    NodeFS.writeFileSync(
      realScript,
      `const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(${JSON.stringify(installLog)}, "real\\n");
fs.mkdirSync(path.join(process.cwd(), "node_modules", "pkg"), { recursive: true });
`,
    );
    const noopEnv = {
      ...process.env,
      [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${noopScript}"`,
    };
    const realEnv = {
      ...process.env,
      [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${realScript}"`,
    };

    const t1 = 1_700_000_000_000;
    const first = ensureVerificationCopy({ source, home, env: noopEnv, now: () => t1 });
    assert.isTrue(first.installed);
    assert.isFalse(NodeFS.existsSync(NodePath.join(first.path, "node_modules")));
    const usedFile = NodePath.join(first.path, ".git", "specwithcode-verify-used.json");
    assert.strictEqual(
      (JSON.parse(NodeFS.readFileSync(usedFile, "utf8")) as { usedAtMs: number }).usedAtMs,
      t1,
    );

    // Same noop command stays warm without reinstalling, while refreshing last-used timestamp.
    const t2 = t1 + 60_000;
    const warm = ensureVerificationCopy({ source, home, env: noopEnv, now: () => t2 });
    assert.isFalse(warm.installed);
    assert.strictEqual(
      (JSON.parse(NodeFS.readFileSync(usedFile, "utf8")) as { usedAtMs: number }).usedAtMs,
      t2,
    );

    // Switching to a different install command on the SAME lockfile must reinstall and create node_modules.
    const t3 = t2 + 60_000;
    const switched = ensureVerificationCopy({ source, home, env: realEnv, now: () => t3 });
    assert.isTrue(switched.installed);
    assert.isTrue(NodeFS.existsSync(NodePath.join(switched.path, "node_modules", "pkg")));
    assert.deepStrictEqual(NodeFS.readFileSync(installLog, "utf8").split("\n").filter(Boolean), [
      "noop",
      "real",
    ]);
  });

  it("names the copy after the repository and picks the install command from packageManager", () => {
    assert.strictEqual(repositoryName("https://github.com/acme/widgets.git"), "widgets");
    assert.strictEqual(repositoryName("git@github.com:acme/widgets.git"), "widgets");
    assert.strictEqual(repositoryName("/work/checkouts/widgets/"), "widgets");
    const plan = installPlan(source, {});
    assert.strictEqual(plan.command, "pnpm install --frozen-lockfile");
    assert.match(plan.lockfileHash ?? "", /^[0-9a-f]{64}$/);
    assert.deepStrictEqual(installPlan(root, {}), { lockfileHash: null, command: null });
  });

  it("resolves managed verification copies at arbitrary nesting depth and ignores unrelated verify/ clones", () => {
    const { path: copy } = copyOf();
    const deep = NodePath.join(copy, ...Array.from({ length: 20 }, (_, i) => `d${i}`));
    NodeFS.mkdirSync(deep, { recursive: true });
    assert.strictEqual(findManagedVerificationCopyForCwd(deep, home), copy);
    const stamp = 1_750_000_000_000;
    assert.isTrue(recordVerificationCopyUseForCwd(deep, { home, nowMs: stamp }));
    const used = JSON.parse(
      NodeFS.readFileSync(NodePath.join(copy, ".git", VERIFY_LAST_USED_FILE), "utf8"),
    ) as { usedAtMs: number };
    assert.strictEqual(used.usedAtMs, stamp);

    // An ordinary clone outside <home>/verify whose parent happens to be named `verify` is ignored.
    const ordinary = NodePath.join(root, "ordinary", "verify", "other");
    NodeFS.mkdirSync(ordinary, { recursive: true });
    git(root, "clone", "--quiet", source, ordinary);
    assert.isNull(findManagedVerificationCopyForCwd(ordinary, home));
    assert.isFalse(recordVerificationCopyUseForCwd(ordinary, { home, nowMs: stamp }));
    assert.isFalse(NodeFS.existsSync(NodePath.join(ordinary, ".git", VERIFY_LAST_USED_FILE)));
  });

  it("refuses silent default-installer fallback when restoring a pruned custom-installed copy without override", () => {
    const customScript = NodePath.join(root, "custom-artifact-install.mjs");
    NodeFS.writeFileSync(
      customScript,
      [
        'import fs from "node:fs";',
        'fs.mkdirSync("node_modules/pkg", { recursive: true });',
        'fs.writeFileSync("node_modules/.modules.yaml", "layoutVersion: 5\\n");',
        'fs.writeFileSync("custom-artifact.txt", "built-by-custom-installer\\n");',
      ].join("\n"),
    );
    const customEnv = {
      ...process.env,
      [VERIFICATION_INSTALL_COMMAND_ENV]: `"${process.execPath}" "${customScript}"`,
    };
    const unsetEnv: NodeJS.ProcessEnv = { ...process.env };
    delete unsetEnv[VERIFICATION_INSTALL_COMMAND_ENV];

    const first = ensureVerificationCopy({ source, home, env: customEnv });
    assert.isTrue(first.installed);
    assert.isTrue(NodeFS.existsSync(NodePath.join(first.path, "custom-artifact.txt")));

    // Warm direct `checks run` without override stays warm without reinstalling.
    assert.isFalse(
      ensureVerificationCopyDependencies({
        copy: first.path,
        env: unsetEnv,
        ignoreUnsetCommandMismatch: true,
      }),
    );

    // Simulate idle dependency pruning: remove node_modules and specwithcode-verify.json.
    NodeFS.rmSync(NodePath.join(first.path, "node_modules"), { recursive: true, force: true });
    NodeFS.rmSync(NodePath.join(first.path, ".git", "specwithcode-verify.json"), { force: true });
    NodeFS.rmSync(NodePath.join(first.path, "custom-artifact.txt"), { force: true });

    // Direct `checks run` without override must fail with an actionable error instead of running default installer.
    let caught: unknown = null;
    try {
      ensureVerificationCopyDependencies({
        copy: first.path,
        env: unsetEnv,
        ignoreUnsetCommandMismatch: true,
      });
    } catch (cause) {
      caught = cause;
    }
    assert.instanceOf(caught, VerificationCopyError);
    assert.strictEqual((caught as VerificationCopyError).kind, "failed");
    assert.include((caught as VerificationCopyError).message, VERIFICATION_INSTALL_COMMAND_ENV);
    assert.isFalse(NodeFS.existsSync(NodePath.join(first.path, "node_modules")));

    // Supplying the custom override restores both node_modules and the custom artifact.
    assert.isTrue(
      ensureVerificationCopyDependencies({
        copy: first.path,
        env: customEnv,
        ignoreUnsetCommandMismatch: true,
      }),
    );
    assert.isTrue(NodeFS.existsSync(NodePath.join(first.path, "node_modules", "pkg")));
    assert.isTrue(NodeFS.existsSync(NodePath.join(first.path, "custom-artifact.txt")));
  });

  it("backfills custom install config during warm reuse of a legacy custom-installed copy", () => {
    const customScript = NodePath.join(root, "legacy-warm-install.mjs");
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
    const unsetEnv: NodeJS.ProcessEnv = { ...process.env };
    delete unsetEnv[VERIFICATION_INSTALL_COMMAND_ENV];

    const first = ensureVerificationCopy({ source, home, env: customEnv });
    const configPath = NodePath.join(first.path, ".git", "specwithcode-verify-config.json");
    assert.isTrue(NodeFS.existsSync(configPath));
    // Simulate a legacy copy created before specwithcode-verify-config.json existed.
    NodeFS.unlinkSync(configPath);
    assert.isFalse(NodeFS.existsSync(configPath));

    assert.isFalse(
      ensureVerificationCopyDependencies({
        copy: first.path,
        env: unsetEnv,
        ignoreUnsetCommandMismatch: true,
      }),
    );
    assert.isTrue(NodeFS.existsSync(configPath));
    const saved = JSON.parse(NodeFS.readFileSync(configPath, "utf8")) as {
      customInstallCommand: boolean;
      command: string;
    };
    assert.strictEqual(saved.customInstallCommand, true);
    assert.strictEqual(saved.command, customEnv[VERIFICATION_INSTALL_COMMAND_ENV]);
  });

  it.skipIf(HostProcessPlatform.defaultValue() === "win32")(
    "preserveLegacyCustomInstallConfig rejects symlinked lockfiles and FIFOs without blocking",
    () => {
      const customScript = NodePath.join(root, "legacy-symlink-lock-install.mjs");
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
      const first = ensureVerificationCopy({ source, home, env: customEnv });
      const configPath = NodePath.join(first.path, ".git", "specwithcode-verify-config.json");
      NodeFS.unlinkSync(configPath);

      const fifoPath = NodePath.join(root, "copy-lock.fifo");
      NodeChildProcess.execFileSync("mkfifo", [fifoPath]);
      const lockPath = NodePath.join(first.path, "pnpm-lock.yaml");
      NodeFS.unlinkSync(lockPath);
      NodeFS.symlinkSync(fifoPath, lockPath);

      const res = preserveLegacyCustomInstallConfig(first.path);
      assert.isFalse(res.ok);
      if (!res.ok) assert.include(res.reason, "pnpm-lock.yaml");
      assert.isFalse(NodeFS.existsSync(configPath));
    },
  );

  it("refuses to run the install command when a nested git checkout exists in the copy", () => {
    const foreign = NodePath.join(root, "foreign-nested");
    NodeFS.mkdirSync(foreign, { recursive: true });
    NodeChildProcess.execFileSync("git", ["init", "--initial-branch=main", "-q"], { cwd: foreign });
    NodeFS.writeFileSync(NodePath.join(foreign, "keep.txt"), "base\n");
    NodeChildProcess.execFileSync("git", ["add", "-A"], { cwd: foreign });
    NodeChildProcess.execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "init"],
      { cwd: foreign },
    );

    const first = ensureVerificationCopy({ source, home, env });
    const nested = NodePath.join(first.path, "node_modules", "foreign-wt");
    NodeChildProcess.execFileSync("git", ["worktree", "add", "--detach", "-q", nested], {
      cwd: foreign,
    });
    NodeFS.writeFileSync(NodePath.join(nested, "keep.txt"), "unsaved\n");
    NodeFS.unlinkSync(NodePath.join(first.path, ".git", "specwithcode-verify.json"));

    let caught: unknown;
    try {
      ensureVerificationCopyDependencies({ copy: first.path, env });
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, VerificationCopyError);
    assert.include((caught as Error).message, "nested git checkout");
    assert.strictEqual(NodeFS.readFileSync(NodePath.join(nested, "keep.txt"), "utf8"), "unsaved\n");
  });
});
