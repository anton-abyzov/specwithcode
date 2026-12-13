// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { git } from "./incrementCopies.testkit.ts";
import {
  ensureWorktreeProjectSkills,
  linkProjectSkillsBeforeSession,
  linkProjectSkillsOnce,
  resetWorktreeProjectSkillsMemo,
  SKILL_LINK_IGNORE_TAG,
  type WorktreeProjectSkillsInput,
} from "./worktreeProjectSkills.ts";

const roots: string[] = [];

afterEach(async () => {
  resetWorktreeProjectSkillsMemo();
  await Promise.all(
    roots.splice(0).map((root) => NodeFSP.rm(root, { recursive: true, force: true })),
  );
});

async function scratch(): Promise<string> {
  const made = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "worktree-skills-"));
  roots.push(made);
  return NodeFSP.realpath(made);
}

/** Git with no user or system configuration, as the testkit's `git` runs it. */
const environmentOf = (home: string): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH ?? "",
  HOME: home,
  GIT_CONFIG_GLOBAL: NodePath.join(home, ".no-global-gitconfig"),
  GIT_CONFIG_NOSYSTEM: "1",
});

const run = (input: WorktreeProjectSkillsInput, home: string) =>
  ensureWorktreeProjectSkills({ environment: environmentOf(home), ...input });

async function writeSkill(folder: string, name: string, body = name): Promise<void> {
  await NodeFSP.mkdir(NodePath.join(folder, name), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(folder, name, "SKILL.md"), `---\nname: ${body}\n---\n`);
}

async function repository(root: string): Promise<void> {
  await NodeFSP.mkdir(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
}

function commitAll(root: string): void {
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", "commit");
}

/** A worktree set's folder outside git: the app writes its manifest beside it. */
async function setFolder(base: string, name = "thread"): Promise<string> {
  const folder = NodePath.join(base, name);
  await NodeFSP.mkdir(folder, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(base, `.${name}.worktree-set.json`),
    JSON.stringify({ version: 1, members: [] }),
  );
  return folder;
}

const status = (root: string) => git(root, "status", "--porcelain", "--untracked-files=all");

const linkTarget = (path: string) => NodeFSP.readlink(path);

const none = { linked: [], excluded: [], skipped: [] };

describe("ensureWorktreeProjectSkills", () => {
  it("links an ignored project skill into a worktree of the same repository", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await repository(project);
    await NodeFSP.writeFile(
      NodePath.join(project, ".gitignore"),
      ".claude/skills/*\n!.claude/skills/sw-a/\n",
    );
    await writeSkill(NodePath.join(project, ".claude", "skills"), "sw-a");
    await writeSkill(NodePath.join(project, ".gemini", "skills", "_archive"), "old");
    commitAll(project);
    await writeSkill(NodePath.join(project, ".claude", "skills"), "private-tool");
    const worktree = NodePath.join(base, "thread");
    git(project, "worktree", "add", "-q", "-b", "thread", worktree);

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked).toEqual([".claude/skills/private-tool"]);
    expect(result.excluded).toEqual([]);
    expect(await linkTarget(NodePath.join(worktree, ".claude", "skills", "private-tool"))).toBe(
      NodePath.join(project, ".claude", "skills", "private-tool"),
    );
    // The tracked skill stays the worktree's own folder.
    expect(
      (await NodeFSP.lstat(NodePath.join(worktree, ".claude", "skills", "sw-a"))).isDirectory(),
    ).toBe(true);
    expect(await NodeFSP.readdir(NodePath.join(worktree, ".gemini", "skills"))).toEqual([
      "_archive",
    ]);
    expect(status(worktree)).toBe("");
    expect(status(project)).toBe("");
  });

  it("links into the real root behind an alias and keeps the links out of git status", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await NodeFSP.mkdir(project);
    await writeSkill(NodePath.join(project, ".claude", "skills"), "sw-a");
    await writeSkill(NodePath.join(project, ".claude", "skills"), "tool");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "sw-a");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "tool");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "own");

    const app = NodePath.join(base, "app");
    await repository(app);
    await writeSkill(NodePath.join(app, ".agents", "skills"), "own", "app-own");
    await NodeFSP.mkdir(NodePath.join(app, ".claude"));
    await NodeFSP.symlink("../.agents/skills", NodePath.join(app, ".claude", "skills"));
    commitAll(app);
    const worktree = NodePath.join(base, "app-thread");
    git(app, "worktree", "add", "-q", "-b", "thread", worktree);
    const exclude = NodePath.join(app, ".git", "info", "exclude");
    const before = await NodeFSP.readFile(exclude, "utf8");

    const first = await run({ projectRoot: project, worktree }, base);

    expect(first.linked.toSorted()).toEqual([".agents/skills/sw-a", ".agents/skills/tool"]);
    expect(first.excluded.toSorted()).toEqual([".agents/skills/sw-a", ".agents/skills/tool"]);
    expect(first.skipped).toEqual([]);
    // The rules live in the thread folder's own root, never in the shared exclude file.
    expect(await NodeFSP.readFile(exclude, "utf8")).toBe(before);
    const ignoreFile = NodePath.join(worktree, ".agents", "skills", ".gitignore");
    const written = await NodeFSP.readFile(ignoreFile, "utf8");
    expect(written).toBe(`${SKILL_LINK_IGNORE_TAG}\n/.gitignore\n/sw-a\n/tool\n`);
    // The worktree's own skill is never replaced.
    expect(
      await NodeFSP.readFile(
        NodePath.join(worktree, ".agents", "skills", "own", "SKILL.md"),
        "utf8",
      ),
    ).toContain("app-own");
    expect(status(worktree)).toBe("");
    expect(status(app)).toBe("");

    const second = await run({ projectRoot: project, worktree }, base);
    expect(second).toEqual(none);
    expect(await NodeFSP.readFile(ignoreFile, "utf8")).toBe(written);
  });

  it("leaves tracked links alone and links the shared root first", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await repository(project);
    await NodeFSP.writeFile(NodePath.join(project, ".gitignore"), ".agents/skills/\n");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "foo");
    const claudeSkills = NodePath.join(project, ".claude", "skills");
    await NodeFSP.mkdir(claudeSkills, { recursive: true });
    await NodeFSP.symlink("../../.agents/skills/foo", NodePath.join(claudeSkills, "foo"));
    await NodeFSP.symlink("../../nowhere/bar", NodePath.join(claudeSkills, "bar"));
    const gone = NodePath.join(base, "gone", "baz");
    await NodeFSP.symlink(gone, NodePath.join(claudeSkills, "baz"));
    commitAll(project);
    // The project's own checkout has real folders now; the commit still has the links.
    for (const name of ["bar", "baz"]) {
      await NodeFSP.unlink(NodePath.join(claudeSkills, name));
      await writeSkill(claudeSkills, name);
    }
    const worktree = NodePath.join(base, "thread");
    git(project, "worktree", "add", "-q", "-b", "thread", worktree);

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked).toEqual([".agents/skills/foo"]);
    expect(result.skipped).toEqual([
      { path: ".claude/skills/bar", reason: "a relative link is there" },
      { path: ".claude/skills/baz", reason: "tracked in git" },
    ]);
    const threadSkills = NodePath.join(worktree, ".claude", "skills");
    expect(await linkTarget(NodePath.join(threadSkills, "foo"))).toBe("../../.agents/skills/foo");
    expect(await linkTarget(NodePath.join(threadSkills, "bar"))).toBe("../../nowhere/bar");
    expect(await linkTarget(NodePath.join(threadSkills, "baz"))).toBe(gone);
    expect(
      await NodeFSP.readFile(NodePath.join(threadSkills, "foo", "SKILL.md"), "utf8"),
    ).toContain("foo");
    expect(status(worktree)).toBe("");
  });

  it("never names a link in the shared exclude, so the main checkout still sees new skills", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "one");
    const main = NodePath.join(base, "main");
    await repository(main);
    await NodeFSP.writeFile(NodePath.join(main, "README.md"), "x\n");
    commitAll(main);
    const worktree = NodePath.join(base, "main-thread");
    git(main, "worktree", "add", "-q", "-b", "thread", worktree);
    const exclude = NodePath.join(main, ".git", "info", "exclude");
    const before = await NodeFSP.readFile(exclude, "utf8");

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked).toEqual([".agents/skills/one"]);
    expect(await NodeFSP.readFile(exclude, "utf8")).toBe(before);
    expect(status(worktree)).toBe("");
    await writeSkill(NodePath.join(main, ".agents", "skills"), "new");
    expect(status(main)).toBe("?? .agents/skills/new/SKILL.md");
  });

  it("never overwrites and replaces only an absolute dangling link", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    const skills = NodePath.join(project, ".agents", "skills");
    for (const name of ["folder", "file", "gone", "relative", "fresh"])
      await writeSkill(skills, name);
    const worktree = await setFolder(base);
    const own = NodePath.join(worktree, ".agents", "skills");
    await writeSkill(own, "folder", "kept");
    await NodeFSP.writeFile(NodePath.join(own, "file"), "kept");
    await NodeFSP.symlink(NodePath.join(base, "missing"), NodePath.join(own, "gone"));
    await NodeFSP.symlink("../missing", NodePath.join(own, "relative"));

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked.toSorted()).toEqual([".agents/skills/fresh", ".agents/skills/gone"]);
    expect(result.excluded).toEqual([]); // Not in git.
    expect(result.skipped).toEqual([
      { path: ".agents/skills/relative", reason: "a relative link is there" },
    ]);
    expect(await NodeFSP.readFile(NodePath.join(own, "folder", "SKILL.md"), "utf8")).toContain(
      "kept",
    );
    expect(await NodeFSP.readFile(NodePath.join(own, "file"), "utf8")).toBe("kept");
    expect(await linkTarget(NodePath.join(own, "gone"))).toBe(NodePath.join(skills, "gone"));
    expect(await linkTarget(NodePath.join(own, "relative"))).toBe("../missing");
  });

  it("skips dot entries, _archive, unsafe names, folders without SKILL.md and opted-out names", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    const skills = NodePath.join(project, ".agents", "skills");
    for (const name of ["kept", "private", "_archive", ".hidden", "a*b", "x\n*", "-dash"])
      await writeSkill(skills, name);
    await NodeFSP.mkdir(NodePath.join(skills, "no-skill-file"));
    await NodeFSP.writeFile(NodePath.join(skills, ".no-worktree-links"), "# private\nprivate\n");
    const worktree = await setFolder(base);

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked).toEqual([".agents/skills/kept"]);
    expect(await NodeFSP.readdir(NodePath.join(worktree, ".agents", "skills"))).toEqual(["kept"]);
  });

  it("links each skill under its own root, making a missing root", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    const skills = NodePath.join(project, ".claude", "skills");
    await writeSkill(skills, "one");
    const other = NodePath.join(base, "other");
    await repository(other);
    await NodeFSP.writeFile(NodePath.join(other, "README.md"), "x\n");
    commitAll(other);
    const worktree = NodePath.join(base, "other-thread");
    git(other, "worktree", "add", "-q", "-b", "thread", worktree);
    const exclude = NodePath.join(other, ".git", "info", "exclude");
    const before = await NodeFSP.readFile(exclude, "utf8");

    const first = await run({ projectRoot: project, worktree }, base);
    expect(first.linked).toEqual([".claude/skills/one"]);
    expect(first.excluded).toEqual([".claude/skills/one"]);
    await expect(NodeFSP.lstat(NodePath.join(worktree, ".agents"))).rejects.toThrow();

    await writeSkill(skills, "two");
    const second = await run({ projectRoot: project, worktree }, base);
    expect(second.linked).toEqual([".claude/skills/two"]);
    expect(second.excluded).toEqual([".claude/skills/two"]);
    expect(
      await NodeFSP.readFile(NodePath.join(worktree, ".claude", "skills", ".gitignore"), "utf8"),
    ).toBe(`${SKILL_LINK_IGNORE_TAG}\n/.gitignore\n/one\n/two\n`);
    expect(await NodeFSP.readFile(exclude, "utf8")).toBe(before);
    expect(status(worktree)).toBe("");
    expect(status(other)).toBe("");
  });

  it("writes only into a linked worktree or a worktree set's folder", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "one");
    const inside = NodePath.join(project, "nested");
    await NodeFSP.mkdir(inside);
    const main = NodePath.join(base, "public-clone");
    await repository(main);
    await NodeFSP.writeFile(NodePath.join(main, "README.md"), "x\n");
    commitAll(main);
    const plain = NodePath.join(base, "plain");
    await NodeFSP.mkdir(plain);
    const worktree = NodePath.join(base, "main-thread");
    git(main, "worktree", "add", "-q", "-b", "thread", worktree);

    expect(await run({ projectRoot: project, worktree: project }, base)).toEqual(none);
    expect(await run({ projectRoot: project, worktree: inside }, base)).toEqual(none);
    expect(
      await run({ projectRoot: project, worktree: NodePath.join(base, "missing") }, base),
    ).toEqual(none);
    expect(await run({ projectRoot: "relative", worktree: base }, base)).toEqual(none);
    // A repository's main checkout, or a folder the app did not make for a thread.
    expect(await run({ projectRoot: project, worktree: main }, base)).toEqual(none);
    expect(await run({ projectRoot: project, worktree: plain }, base)).toEqual(none);
    // No git to confirm the folder or keep the links out of its status.
    expect(
      await ensureWorktreeProjectSkills({
        projectRoot: project,
        worktree,
        environment: { ...environmentOf(base), PATH: NodePath.join(base, "no-bin") },
      }),
    ).toEqual(none);
    expect(await NodeFSP.readdir(inside)).toEqual([]);
    expect(await NodeFSP.readdir(plain)).toEqual([]);
    await expect(NodeFSP.lstat(NodePath.join(main, ".agents"))).rejects.toThrow();
    await expect(NodeFSP.lstat(NodePath.join(worktree, ".agents"))).rejects.toThrow();
  });

  it("asks for a junction on Windows and reports a failed link as skipped", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "one");
    const worktree = await setFolder(base);
    await NodeFSP.mkdir(NodePath.join(worktree, ".agents", "skills"), { recursive: true });
    const types: string[] = [];

    const result = await run(
      {
        projectRoot: project,
        worktree,
        platform: "win32",
        link: async (_target, _at, type) => {
          types.push(type);
          throw new Error("links are not supported here");
        },
      },
      base,
    );

    expect(types).toEqual(["junction"]);
    expect(result.linked).toEqual([]);
    expect(result.skipped).toEqual([
      { path: ".agents/skills/one", reason: "links are not supported here" },
    ]);
  });

  it("never writes through a skill root that leads outside the thread folder", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await writeSkill(NodePath.join(project, ".agents", "skills"), "one");
    const elsewhere = NodePath.join(base, "elsewhere");
    await NodeFSP.mkdir(elsewhere);
    const worktree = await setFolder(base);
    await NodeFSP.mkdir(NodePath.join(worktree, ".agents"), { recursive: true });
    await NodeFSP.symlink(elsewhere, NodePath.join(worktree, ".agents", "skills"));

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked).toEqual([]);
    expect(await NodeFSP.readdir(elsewhere)).toEqual([]);
  });

  it("never follows a project skill, skill root or opt-out file out of the project", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    const shared = NodePath.join(project, ".agents", "skills");
    await writeSkill(shared, "inside");
    await writeSkill(NodePath.join(base, "outside"), "secret");
    await NodeFSP.symlink(
      NodePath.join(base, "outside", "secret"),
      NodePath.join(shared, "escape"),
    );
    // Links that stay inside the project keep working.
    await NodeFSP.mkdir(NodePath.join(project, ".claude", "skills"), { recursive: true });
    await NodeFSP.symlink(
      "../../.agents/skills/inside",
      NodePath.join(project, ".claude", "skills", "alias"),
    );
    await NodeFSP.mkdir(NodePath.join(project, ".cursor"));
    await NodeFSP.symlink("../.agents/skills", NodePath.join(project, ".cursor", "skills"));
    // A whole skill root that leads out of the project.
    await writeSkill(NodePath.join(base, "outside-skills"), "far");
    await NodeFSP.mkdir(NodePath.join(project, ".gemini"));
    await NodeFSP.symlink(
      NodePath.join(base, "outside-skills"),
      NodePath.join(project, ".gemini", "skills"),
    );
    // An opt-out file outside the project is never read.
    await NodeFSP.writeFile(NodePath.join(base, "outside-opt-out"), "inside\n");
    await NodeFSP.symlink(
      NodePath.join(base, "outside-opt-out"),
      NodePath.join(shared, ".no-worktree-links"),
    );
    const worktree = await setFolder(base);

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked.toSorted()).toEqual([
      ".agents/skills/inside",
      ".claude/skills/alias",
      ".cursor/skills/inside",
    ]);
    expect(result.skipped).toEqual([
      { path: ".agents/skills/escape", reason: "skill leads outside the project" },
      { path: ".gemini/skills", reason: "skill root leads outside the project" },
      // The same link seen through the in-project alias root.
      { path: ".cursor/skills/escape", reason: "skill leads outside the project" },
    ]);
    await expect(NodeFSP.lstat(NodePath.join(worktree, ".gemini"))).rejects.toThrow();
  });

  it("never links over a tracked skill folder that is missing on disk", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await writeSkill(NodePath.join(project, ".claude", "skills"), "sw-a");
    const app = NodePath.join(base, "app");
    await repository(app);
    await writeSkill(NodePath.join(app, ".claude", "skills"), "sw-a", "app-own");
    commitAll(app);
    const worktree = NodePath.join(base, "app-thread");
    git(app, "worktree", "add", "-q", "-b", "thread", worktree);
    await NodeFSP.rm(NodePath.join(worktree, ".claude", "skills", "sw-a"), { recursive: true });

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked).toEqual([]);
    expect(result.skipped).toEqual([{ path: ".claude/skills/sw-a", reason: "tracked in git" }]);
    await expect(
      NodeFSP.lstat(NodePath.join(worktree, ".claude", "skills", "sw-a")),
    ).rejects.toThrow();
  });

  it("skips a thread skill root that resolves to the thread folder itself", async () => {
    const base = await scratch();
    const project = NodePath.join(base, "project");
    await writeSkill(NodePath.join(project, ".claude", "skills"), "one");
    const app = NodePath.join(base, "app");
    await repository(app);
    await NodeFSP.mkdir(NodePath.join(app, ".claude"));
    await NodeFSP.symlink("..", NodePath.join(app, ".claude", "skills"));
    commitAll(app);
    const worktree = NodePath.join(base, "app-thread");
    git(app, "worktree", "add", "-q", "-b", "thread", worktree);

    const result = await run({ projectRoot: project, worktree }, base);

    expect(result.linked).toEqual([]);
    expect(result.skipped).toEqual([
      { path: ".claude/skills", reason: "skill root leads outside the thread folder" },
    ]);
    await expect(NodeFSP.lstat(NodePath.join(worktree, "one"))).rejects.toThrow();
    await expect(NodeFSP.lstat(NodePath.join(worktree, ".gitignore"))).rejects.toThrow();
  });
});

describe("linkProjectSkillsOnce", () => {
  it.effect("never runs for the project folder or a missing path, and never fails", () =>
    Effect.gen(function* () {
      const project = yield* Effect.promise(scratch);
      const thread = yield* Effect.promise(scratch);
      yield* Effect.promise(() => writeSkill(NodePath.join(project, ".claude", "skills"), "one"));
      const calls: string[] = [];
      const fake = (input: WorktreeProjectSkillsInput) => {
        calls.push(input.worktree);
        return Promise.reject(new Error("broken"));
      };
      yield* linkProjectSkillsOnce(project, thread, fake);
      yield* linkProjectSkillsOnce(project, project, fake);
      yield* linkProjectSkillsOnce(null, "/other", fake);
      yield* linkProjectSkillsOnce(project, undefined, fake);
      expect(calls).toEqual([thread]);
    }),
  );

  it.effect("starts nothing for a project with no skill folder entries", () =>
    Effect.gen(function* () {
      const bare = yield* Effect.promise(scratch);
      const empty = yield* Effect.promise(scratch);
      yield* Effect.promise(() =>
        NodeFSP.mkdir(NodePath.join(empty, ".claude", "skills"), { recursive: true }),
      );
      const calls: string[] = [];
      const fake = (input: WorktreeProjectSkillsInput) => {
        calls.push(input.worktree);
        return Promise.resolve();
      };
      yield* linkProjectSkillsOnce(bare, "/thread-bare", fake);
      yield* linkProjectSkillsOnce(empty, "/thread-empty", fake);
      yield* linkProjectSkillsOnce("/no/such/project", "/thread-missing", fake);
      expect(calls).toEqual([]);
    }),
  );

  it.effect("tries a failed pass again and runs again once the project's skills change", () =>
    Effect.gen(function* () {
      const project = yield* Effect.promise(scratch);
      const thread = yield* Effect.promise(scratch);
      yield* Effect.promise(() => writeSkill(NodePath.join(project, ".claude", "skills"), "one"));
      const calls: string[] = [];
      let fail = true;
      const fake = (input: WorktreeProjectSkillsInput) => {
        calls.push(input.worktree);
        return fail ? Promise.reject(new Error("broken")) : Promise.resolve();
      };
      yield* linkProjectSkillsOnce(project, thread, fake);
      fail = false;
      yield* linkProjectSkillsOnce(project, thread, fake);
      // Finished, and nothing changed since.
      yield* linkProjectSkillsOnce(project, thread, fake);
      expect(calls).toEqual([thread, thread]);
      yield* Effect.promise(() => writeSkill(NodePath.join(project, ".claude", "skills"), "two"));
      yield* linkProjectSkillsOnce(project, thread, fake);
      expect(calls).toHaveLength(3);
    }),
  );

  it.effect("tries again after a pass that failed inside, such as a git failure", () =>
    Effect.gen(function* () {
      const base = yield* Effect.promise(scratch);
      const project = NodePath.join(base, "project");
      yield* Effect.promise(() => writeSkill(NodePath.join(project, ".agents", "skills"), "one"));
      const worktree = yield* Effect.promise(() => setFolder(base));
      let gitMissing = true;
      const linked: string[][] = [];
      const pass = async (input: WorktreeProjectSkillsInput) => {
        const environment = environmentOf(base);
        if (gitMissing) environment.PATH = NodePath.join(base, "no-bin");
        const result = await ensureWorktreeProjectSkills({ ...input, environment });
        linked.push([...result.linked]);
        return result;
      };
      yield* linkProjectSkillsOnce(project, worktree, pass);
      gitMissing = false;
      yield* linkProjectSkillsOnce(project, worktree, pass);
      expect(linked).toEqual([[], [".agents/skills/one"]]);
      // A finished pass is remembered.
      yield* linkProjectSkillsOnce(project, worktree, pass);
      expect(linked).toHaveLength(2);
    }),
  );
  it.effect(
    "does not count a missing thread folder as handled, and runs again for a remade one",
    () =>
      Effect.gen(function* () {
        const project = yield* Effect.promise(scratch);
        yield* Effect.promise(() => writeSkill(NodePath.join(project, ".claude", "skills"), "one"));
        const parent = yield* Effect.promise(scratch);
        const thread = NodePath.join(parent, "thread");
        const calls: string[] = [];
        const fake = (input: WorktreeProjectSkillsInput) => {
          calls.push(input.worktree);
          return Promise.resolve();
        };
        // Not there yet: nothing runs and nothing is remembered.
        yield* linkProjectSkillsOnce(project, thread, fake);
        expect(calls).toEqual([]);
        yield* Effect.promise(() => NodeFSP.mkdir(thread));
        yield* linkProjectSkillsOnce(project, thread, fake);
        yield* linkProjectSkillsOnce(project, thread, fake);
        expect(calls).toEqual([thread]);
        // Removed and made again at the same path: a new folder, so it runs again.
        yield* Effect.promise(() => NodeFSP.rm(thread, { recursive: true }));
        yield* Effect.promise(() => NodeFSP.mkdir(NodePath.join(parent, "spacer")));
        yield* Effect.promise(() => NodeFSP.mkdir(thread));
        yield* linkProjectSkillsOnce(project, thread, fake);
        expect(calls).toEqual([thread, thread]);
      }),
  );
});

describe("linkProjectSkillsBeforeSession", () => {
  it.effect("reads the project only for a turn with a folder, and never fails", () =>
    Effect.gen(function* () {
      const read: string[] = [];
      const none = (id: string) => {
        read.push(id);
        return Effect.succeed(Option.none<{ readonly workspaceRoot: string | null }>());
      };
      const broken = (id: string) => {
        read.push(id);
        return Effect.fail({ _tag: "StoreDown" } as const);
      };
      const folderless = (id: string) => {
        read.push(id);
        return Effect.succeed(Option.some({ workspaceRoot: null }));
      };
      yield* linkProjectSkillsBeforeSession(none, "a", undefined);
      yield* linkProjectSkillsBeforeSession(none, "b", "");
      expect(read).toEqual([]);
      yield* linkProjectSkillsBeforeSession(none, "c", "/thread");
      yield* linkProjectSkillsBeforeSession(broken, "d", "/thread");
      yield* linkProjectSkillsBeforeSession(folderless, "e", "/thread");
      expect(read).toEqual(["c", "d", "e"]);
    }),
  );
});
