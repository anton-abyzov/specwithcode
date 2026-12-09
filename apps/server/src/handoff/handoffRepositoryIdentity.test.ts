// @effect-diagnostics nodeBuiltinImport:off - disposable real Git fixtures only.
/**
 * Two machines that linked different folders of one umbrella as the same
 * project (1731). The source's project folder is repository A with a second
 * repository B added to the thread; the destination's project folder is an
 * umbrella that holds its own checkouts of A and B at nested paths. A member
 * is matched by its canonical origin, lands in the destination's checkout of
 * that origin, and only what that checkout lacks travels. The umbrella
 * repository itself never receives another repository's history.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { worktreeSetManifestPath } from "../worktreeSet.ts";
import {
  adoptNegotiation,
  BundleError,
  fetchOrigin,
  knownCommits,
  locateRepository,
  negotiationCandidates,
  originOf,
} from "./bundleGit.ts";
import { makeBundleReceiver } from "./handoffBundleReceiver.ts";
import { makeRig, type Rig, type RigMachine } from "./handoffTransfer.test.fixture.ts";
import type { ReplicateMeta } from "./handoffWire.ts";

const temporary: Array<string> = [];
afterEach(() => {
  for (const path of temporary.splice(0))
    NodeFS.rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd: string, ...args: Array<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=Identity Test", "-c", "user.email=id@example.invalid", "-C", cwd, ...args],
    { encoding: "utf8", env: gitEnv, stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
const holds = (root: string, commit: string) => {
  try {
    git(root, "cat-file", "-e", `${commit}^{commit}`);
    return true;
  } catch {
    return false;
  }
};
const write = (root: string, path: string, content: string) => {
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, path), content);
};
const read = (root: string, path: string) => NodeFS.readFileSync(NodePath.join(root, path), "utf8");

const t1 = ThreadId.make("thread:set");
const t2 = ThreadId.make("thread:plain");
const LIB = "packages/lib";
const APP_THERE = "repositories/app";
const LIB_THERE = "repositories/lib";

const replicated = (rig: Rig, to: RigMachine) =>
  rig.callsOf("replicate", to).map((call) => call.request as ReplicateMeta);

/**
 * The source's project folder is repository A (`origin` = app.git) with B
 * (`origin` = lib.git) nested in it. The destination's project folder is an
 * umbrella repository of its own, with clones of A and B under
 * `repositories/`.
 */
const umbrella = (rig: Rig, appThere: string = APP_THERE) => {
  const [a, b] = rig.machines as [RigMachine, RigMachine];
  const base = NodePath.dirname(a.root);
  const appOrigin = NodePath.join(base, "origin-app.git");
  const libOrigin = NodePath.join(base, "origin-lib.git");
  git(base, "init", "-q", "--bare", "-b", "main", appOrigin);
  git(base, "init", "-q", "--bare", "-b", "main", libOrigin);
  git(a.root, "remote", "add", "origin", appOrigin);
  git(a.root, "push", "-q", "origin", "main");
  git(a.root, "fetch", "-q", "origin");
  const lib = NodePath.join(a.root, LIB);
  NodeFS.mkdirSync(lib, { recursive: true });
  git(lib, "init", "-q", "-b", "main");
  write(lib, "lib.ts", "export const lib = 1;\n");
  git(lib, "add", "-A");
  git(lib, "commit", "-q", "-m", "lib base");
  git(lib, "remote", "add", "origin", libOrigin);
  git(lib, "push", "-q", "origin", "main");
  NodeFS.appendFileSync(NodePath.join(a.root, ".git", "info", "exclude"), "packages/\n");

  const root = NodePath.join(base, "b-umbrella");
  NodeFS.mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  write(root, "README.md", "the umbrella\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "umbrella base");
  git(root, "remote", "add", "origin", NodePath.join(base, "origin-umbrella.git"));
  NodeFS.appendFileSync(NodePath.join(root, ".git", "info", "exclude"), "repositories/\n");
  NodeFS.appendFileSync(NodePath.join(root, ".git", "info", "exclude"), "packages/\n");
  NodeFS.mkdirSync(NodePath.join(root, "repositories"));
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, appThere)), { recursive: true });
  git(root, "clone", "-q", appOrigin, NodePath.join(root, appThere));
  git(root, "clone", "-q", libOrigin, NodePath.join(root, LIB_THERE));
  b.projectRoot = root;
  return { a, b, root, lib, appOrigin, libOrigin };
};

/** A thread on the source whose folder holds a worktree of A and, inside it, one of B. */
const withSet = (rig: Rig, a: RigMachine, lib: string) => {
  const folder = NodePath.join(NodePath.dirname(a.root), "source-sets", "feature-set");
  NodeFS.mkdirSync(NodePath.dirname(folder), { recursive: true });
  git(a.root, "worktree", "add", "-q", "-b", "feature/set", folder);
  git(lib, "worktree", "add", "-q", "-b", "feature/set", NodePath.join(folder, LIB));
  NodeFS.writeFileSync(
    worktreeSetManifestPath(folder, NodePath),
    JSON.stringify({
      version: 1,
      members: [
        { repository: a.root, relativePath: "" },
        { repository: lib, relativePath: LIB },
      ],
    }),
  );
  write(folder, "app.ts", "export const a = 2;\n");
  const member = NodePath.join(folder, LIB);
  write(member, "lib.ts", "export const lib = 2;\n");
  git(member, "commit", "-q", "-am", "lib work that was never pushed");
  write(member, "draft.ts", "export const draft = true;\n");
  rig.addThread(a, t1, { running: true });
  a.threads.get(t1)!.worktreePath = folder;
  return { folder, member };
};

describe("a handoff between machines whose project folders differ", () => {
  it.effect("lands each repository of a set in the destination's checkout of its origin", () =>
    Effect.gen(function* () {
      const rig = yield* makeRig(temporary);
      const { a, b, root, lib } = umbrella(rig);
      const set = withSet(rig, a, lib);
      const unpushed = git(set.member, "rev-parse", "HEAD");
      const appBase = git(a.root, "rev-parse", "main");

      const result = yield* a.moves.handOff({
        threadId: t1,
        destinationEnvironmentId: b.environmentId,
      });

      expect(b.launches).toHaveLength(1);
      expect(b.launches[0]!.threadId).toBe(result.threadId);
      const arrived = (b.launches[0]!.workspaceStrategy as { readonly worktreePath: string })
        .worktreePath;
      const app = NodePath.join(arrived, APP_THERE);
      const libThere = NodePath.join(arrived, LIB_THERE);
      expect(git(app, "rev-parse", "--abbrev-ref", "HEAD")).toBe("feature/set");
      expect(read(app, "app.ts")).toBe("export const a = 2;\n");
      expect(git(libThere, "rev-parse", "HEAD")).toBe(unpushed);
      expect(read(libThere, "draft.ts")).toBe("export const draft = true;\n");
      // Each is a worktree of the destination's own checkout of that origin.
      expect(git(app, "rev-parse", "--path-format=absolute", "--git-common-dir")).toBe(
        NodePath.join(root, APP_THERE, ".git"),
      );
      expect(git(libThere, "rev-parse", "--path-format=absolute", "--git-common-dir")).toBe(
        NodePath.join(root, LIB_THERE, ".git"),
      );
      // Every frame names the member by where the destination holds it.
      const frames = replicated(rig, b);
      expect(frames.at(-1)?.set?.members.map((member) => member.repositoryPath)).toEqual([
        APP_THERE,
        LIB_THERE,
      ]);
      expect(frames.find((frame) => frame.setPart !== undefined)?.setPart?.repositoryPath).toBe(
        LIB_THERE,
      );
      // The umbrella repository received nothing: no ref, no commit of A or B.
      expect(git(root, "for-each-ref", "refs/specwithcode")).toBe("");
      expect(holds(root, appBase)).toBe(false);
      expect(holds(root, unpushed)).toBe(false);
      expect(git(root, "worktree", "list").split("\n")).toHaveLength(1);
    }),
  );

  it.effect("lands a one-repository thread in the nested checkout of its origin", () =>
    Effect.gen(function* () {
      const rig = yield* makeRig(temporary);
      const { a, b, root } = umbrella(rig);
      rig.addThread(a, t2, { running: true });
      write(a.root, "app.ts", "export const a = 3;\n");

      yield* a.moves.handOff({ threadId: t2, destinationEnvironmentId: b.environmentId });

      expect(replicated(rig, b).at(-1)?.repositoryPath).toBe(APP_THERE);
      const strategy = b.launches[0]!.workspaceStrategy as { readonly worktreePath: string };
      expect(read(strategy.worktreePath, "app.ts")).toBe("export const a = 3;\n");
      expect(
        git(strategy.worktreePath, "rev-parse", "--path-format=absolute", "--git-common-dir"),
      ).toBe(NodePath.join(root, APP_THERE, ".git"));
      expect(git(root, "for-each-ref", "refs/specwithcode")).toBe("");
    }),
  );

  it.effect("sends nothing when the destination has no checkout of the origin", () =>
    Effect.gen(function* () {
      const rig = yield* makeRig(temporary);
      const { a, b, root } = umbrella(rig);
      NodeFS.rmSync(NodePath.join(root, APP_THERE), { recursive: true, force: true });
      rig.addThread(a, t2, { running: true });
      write(a.root, "app.ts", "export const a = 3;\n");
      const head = git(a.root, "rev-parse", "HEAD");

      const error = yield* a.moves
        .handOff({ threadId: t2, destinationEnvironmentId: b.environmentId })
        .pipe(Effect.flip);

      expect(error.message).toContain("has no checkout of");
      expect(error.message).toContain("origin-app");
      expect(replicated(rig, b)).toHaveLength(0);
      expect(b.launches).toHaveLength(0);
      expect(holds(root, head)).toBe(false);
      expect(git(root, "for-each-ref", "refs/specwithcode")).toBe("");
    }),
  );

  it.effect("says so in the handoff check when the destination has no checkout of the origin", () =>
    Effect.gen(function* () {
      const rig = yield* makeRig(temporary);
      const { a, b, root } = umbrella(rig);
      NodeFS.rmSync(NodePath.join(root, APP_THERE), { recursive: true, force: true });
      rig.addThread(a, t2, { running: true });
      write(a.root, "app.ts", "export const a = 3;\n");

      const plan = yield* a.moves.readPlan({
        destinationEnvironmentId: b.environmentId,
        projectId: null,
        measure: true,
      });

      const row = plan.items.find((item) => item.id === t2);
      expect(row).toMatchObject({ canTick: false, ticked: false });
      expect(row?.reason).toContain("has no checkout of");
    }),
  );

  it.effect("lands a set whose first repository sits there where the second sits here", () =>
    Effect.gen(function* () {
      const rig = yield* makeRig(temporary);
      // The destination keeps the app at the path the library has on the source.
      const { a, b, root, lib } = umbrella(rig, LIB);
      withSet(rig, a, lib);

      yield* a.moves.handOff({ threadId: t1, destinationEnvironmentId: b.environmentId });

      const strategy = b.launches[0]!.workspaceStrategy as { readonly worktreePath: string };
      expect(
        git(
          NodePath.join(strategy.worktreePath, LIB),
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ),
      ).toBe(NodePath.join(root, LIB, ".git"));
      expect(read(NodePath.join(strategy.worktreePath, LIB), "app.ts")).toBe(
        "export const a = 2;\n",
      );
      expect(read(NodePath.join(strategy.worktreePath, LIB_THERE), "lib.ts")).toBe(
        "export const lib = 2;\n",
      );
    }),
  );

  it.effect("fetches from origin first, so pushed commits do not travel", () =>
    Effect.gen(function* () {
      const rig = yield* makeRig(temporary);
      const { a, b, root } = umbrella(rig);
      // Pushed after the destination cloned: its checkout is behind its origin.
      write(a.root, "later.ts", "export const later = true;\n");
      git(a.root, "add", "-A");
      git(a.root, "commit", "-q", "-m", "pushed after the other machine cloned");
      git(a.root, "push", "-q", "origin", "main");
      const pushed = git(a.root, "rev-parse", "HEAD");
      const there = NodePath.join(root, APP_THERE);
      expect(holds(there, pushed)).toBe(false);
      rig.addThread(a, t2, { running: true });
      write(a.root, "app.ts", "export const a = 3;\n");

      yield* a.moves.handOff({ threadId: t2, destinationEnvironmentId: b.environmentId });

      expect(git(there, "rev-parse", "refs/remotes/origin/main")).toBe(pushed);
      const strategy = b.launches[0]!.workspaceStrategy as { readonly worktreePath: string };
      expect(git(strategy.worktreePath, "rev-parse", "HEAD")).toBe(pushed);
      expect(read(strategy.worktreePath, "app.ts")).toBe("export const a = 3;\n");
    }),
  );
});

describe("locating a member's repository by origin", () => {
  const scratch = () => {
    const base = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-identity-test-")),
    );
    temporary.push(base);
    return base;
  };
  const repository = (path: string, origin: string | null) => {
    NodeFS.mkdirSync(path, { recursive: true });
    git(path, "init", "-q", "-b", "main");
    write(path, "file.txt", `${path}\n`);
    git(path, "add", "-A");
    git(path, "commit", "-q", "-m", "base");
    if (origin !== null) git(path, "remote", "add", "origin", origin);
    return path;
  };

  it("keeps the same path when the origin matches or cannot be compared", async () => {
    const base = scratch();
    const root = repository(NodePath.join(base, "project"), "git@github.com:acme/app.git");
    expect(await originOf(root)).toBe("github.com/acme/app");
    expect(
      await locateRepository({
        projectRoot: root,
        repositoryPath: "",
        origin: "github.com/acme/app",
      }),
    ).toEqual({ root, repositoryPath: "", origin: "github.com/acme/app" });
    // A source from before origins were sent, and a source without an origin.
    for (const origin of [undefined, null]) {
      expect((await locateRepository({ projectRoot: root, repositoryPath: "", origin })).root).toBe(
        root,
      );
    }
  });

  it("takes a repository without an origin only when it holds the member's history", async () => {
    const base = scratch();
    const bare = repository(NodePath.join(base, "local-only"), null);
    const wanted = { projectRoot: bare, repositoryPath: "", origin: "github.com/acme/app" };
    // Nothing to compare by name: it is answered as unnamed, for the caller to decide.
    expect(await locateRepository(wanted)).toEqual({
      root: bare,
      repositoryPath: "",
      origin: null,
    });
    const receiver = makeBundleReceiver({}, (cause) => cause as Error);
    const request = {
      sourceEnvironmentId: EnvironmentId.make("env-a"),
      sourceProjectId: ProjectId.make("project-a"),
      sourceThreadId: t2,
      repositoryPath: "",
      origin: "github.com/acme/app",
    };
    const own = git(bare, "rev-parse", "HEAD");
    // It holds a commit the member has: the same repository, never given an origin here.
    expect(
      await Effect.runPromise(receiver.negotiate(bare, { ...request, candidates: [own] })),
    ).toMatchObject({ known: [own], repositoryPath: "" });
    // It holds none: another repository, and no history is written into it.
    const refusal = await Effect.runPromise(
      receiver.negotiate(bare, { ...request, candidates: ["0".repeat(40)] }).pipe(Effect.flip),
    );
    expect(refusal.message).toMatch(/has no checkout of github.com\/acme\/app/);
    // A checkout of the origin inside it is the member's, before the unnamed folder itself.
    const nested = repository(
      NodePath.join(bare, "repositories", "app"),
      "https://github.com/acme/app.git",
    );
    expect(await locateRepository(wanted)).toEqual({
      root: nested,
      repositoryPath: "repositories/app",
      origin: "github.com/acme/app",
    });
  });

  it("looks at the repository around the project folder only when none inside has the origin", async () => {
    const base = scratch();
    const around = repository(NodePath.join(base, "around"), "https://github.com/acme/app.git");
    const project = NodePath.join(around, "workspace");
    NodeFS.mkdirSync(project, { recursive: true });
    const wanted = { projectRoot: project, repositoryPath: "x", origin: "github.com/acme/app" };
    expect((await locateRepository(wanted)).repositoryPath).toBe("..");
    const inside = repository(NodePath.join(project, "app"), "https://github.com/acme/app.git");
    expect(await locateRepository(wanted)).toMatchObject({ root: inside, repositoryPath: "app" });
  });

  it("names the oldest commit it read among the candidates", async () => {
    const base = scratch();
    const root = repository(NodePath.join(base, "short"), null);
    const first = git(root, "rev-parse", "HEAD");
    for (const name of ["b", "c", "d"]) {
      write(root, `${name}.txt`, `${name}\n`);
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", name);
    }
    expect(await negotiationCandidates(root, git(root, "rev-parse", "HEAD"))).toContain(first);
  });

  it("finds the checkout of the origin elsewhere in the project folder", async () => {
    const base = scratch();
    const root = repository(
      NodePath.join(base, "umbrella"),
      "https://github.com/acme/umbrella.git",
    );
    const nested = repository(
      NodePath.join(root, "repositories", "acme", "app"),
      "https://github.com/acme/app.git",
    );
    // A linked worktree of the same repository is not a second checkout of it.
    git(nested, "worktree", "add", "-q", "-b", "side", NodePath.join(root, "side-worktree"));
    expect(
      await locateRepository({
        projectRoot: root,
        repositoryPath: "",
        origin: "github.com/acme/app",
      }),
    ).toEqual({
      root: nested,
      repositoryPath: "repositories/acme/app",
      origin: "github.com/acme/app",
    });
    // The other direction is refused: nothing above the project folder is looked at.
    await expect(
      locateRepository({
        projectRoot: nested,
        repositoryPath: "",
        origin: "github.com/acme/umbrella",
      }),
    ).rejects.toThrow(/has no checkout of github.com\/acme\/umbrella/);
    // A project folder that is a plain subfolder of the repository still maps upward.
    const inside = NodePath.join(nested, "docs", "guide");
    NodeFS.mkdirSync(inside, { recursive: true });
    expect(
      (
        await locateRepository({
          projectRoot: inside,
          repositoryPath: "packages/missing",
          origin: "github.com/acme/app",
        })
      ).repositoryPath,
    ).toBe("../..");
  });

  it("refuses when no checkout, or more than one, has the origin", async () => {
    const base = scratch();
    const root = repository(
      NodePath.join(base, "umbrella"),
      "https://github.com/acme/umbrella.git",
    );
    const wanted = { projectRoot: root, repositoryPath: "", origin: "github.com/acme/app" };
    await expect(locateRepository(wanted)).rejects.toThrow(
      /has no checkout of github.com\/acme\/app/,
    );
    repository(NodePath.join(root, "one"), "https://github.com/acme/app.git");
    repository(NodePath.join(root, "two"), "git@github.com:acme/app.git");
    await expect(locateRepository(wanted)).rejects.toThrow(/holds 2 checkouts of/);
    await expect(locateRepository(wanted)).rejects.toBeInstanceOf(BundleError);
  });

  it("fetches a commit its origin has, and never fails without an origin", async () => {
    const base = scratch();
    const origin = NodePath.join(base, "origin.git");
    git(base, "init", "-q", "--bare", "-b", "main", origin);
    const source = repository(NodePath.join(base, "source"), origin);
    git(source, "push", "-q", "origin", "main");
    const there = NodePath.join(base, "there");
    git(base, "clone", "-q", origin, there);
    write(source, "next.txt", "next\n");
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "next");
    git(source, "push", "-q", "origin", "main");
    const next = git(source, "rev-parse", "HEAD");
    expect(await knownCommits(there, [next])).toEqual([]);
    expect(await fetchOrigin(there)).toBe(true);
    expect(await knownCommits(there, [next])).toEqual([next]);
    expect(await fetchOrigin(repository(NodePath.join(base, "alone"), null))).toBe(false);
    const gone = repository(NodePath.join(base, "gone"), NodePath.join(base, "missing.git"));
    expect(await fetchOrigin(gone)).toBe(false);
  });
});

describe("the source reading a destination's answer", () => {
  const asked = { destinationLabel: "M5", repositoryPath: "", origin: "github.com/acme/app" };

  it("uses the path the destination holds the repository at", () => {
    expect(
      adoptNegotiation({ ...asked, answer: { known: [], repositoryPath: "repositories/app" } }),
    ).toEqual({ known: [], repositoryPath: "repositories/app" });
  });

  it("refuses an older destination that has no commit in common", () => {
    expect(() => adoptNegotiation({ ...asked, answer: { known: [] } })).toThrow(
      /M5 holds none of this repository's commits.*Update SpecWithCode on M5/,
    );
  });

  it("sends to an older destination that shares history, and from a repository without an origin", () => {
    const sha = "a".repeat(40);
    expect(adoptNegotiation({ ...asked, answer: { known: [sha] } })).toEqual({
      known: [sha],
      repositoryPath: "",
    });
    expect(adoptNegotiation({ ...asked, origin: null, answer: { known: [] } })).toEqual({
      known: [],
      repositoryPath: "",
    });
  });
});
