import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { ServerProvider } from "@specweave-studio/contracts";
import type * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { symlinksSupported } from "@specweave-studio/shared/testing/symlinks";
import { discoverGeminiCliSkills, geminiCliSkillsForCwd } from "./GeminiCliSkills.ts";

const writeSkill = Effect.fn("writeSkill")(function* (directory: string, contents: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(directory, { recursive: true });
  const skillPath = path.join(directory, "SKILL.md");
  yield* fileSystem.writeFileString(skillPath, contents);
  return skillPath;
});

/** A repository with a nested thread folder and a private home, all under a temp dir. */
const makeLayout = Effect.fn("makeLayout")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-gemini-skills-" });
  const repository = path.join(base, "outer", "repository");
  const cwd = path.join(repository, "packages", "app");
  const home = path.join(base, "home");
  yield* fileSystem.makeDirectory(cwd, { recursive: true });
  yield* fileSystem.makeDirectory(home, { recursive: true });
  // A worktree's `.git` is a file.
  yield* fileSystem.writeFileString(path.join(repository, ".git"), "gitdir: elsewhere\n");
  return { base, repository, cwd, home, environment: { HOME: home } as NodeJS.ProcessEnv };
});

const machineSnapshot = (skills: ServerProvider["skills"]) =>
  ({ enabled: true, skills, skillsIncomplete: true }) as unknown as ServerProvider;

it.layer(NodeServices.layer)("discoverGeminiCliSkills", (it) => {
  it.effect(
    "lists project skills up to the repository root, then user skills, first root wins",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const layout = yield* makeLayout();
        const near = yield* writeSkill(
          path.join(layout.cwd, ".agents", "skills", "sw-review"),
          "---\nname: sw-review\ndescription: Review an increment.\n---\nbody\n",
        );
        const root = yield* writeSkill(
          path.join(layout.repository, ".gemini", "skills", "notes-helper"),
          "---\nname: notes-helper\ndescription: Keep notes.\n---\n",
        );
        const shadowed = yield* writeSkill(
          path.join(layout.repository, ".agents", "skills", "sw-review"),
          "---\nname: sw-review\n---\n",
        );
        // Above the repository root: not read.
        yield* writeSkill(
          path.join(layout.base, "outer", ".agents", "skills", "outside"),
          "---\nname: outside\n---\n",
        );
        const user = yield* writeSkill(
          path.join(layout.home, ".gemini", "skills", "user-tool"),
          "---\nname: user-tool\n---\n",
        );
        const userAgents = yield* writeSkill(
          path.join(layout.home, ".agents", "skills", "no-frontmatter"),
          "plain text\n",
        );
        yield* writeSkill(
          path.join(layout.home, ".agents", "skills", "_archive"),
          "---\nname: archived\n---\n",
        );
        yield* writeSkill(
          path.join(layout.home, ".agents", "skills", ".hidden"),
          "---\nname: hidden\n---\n",
        );

        const scan = yield* discoverGeminiCliSkills({
          cwd: layout.cwd,
          environment: layout.environment,
        });
        assert.isFalse(scan.incomplete);
        assert.deepEqual(scan.skills, [
          {
            name: "no-frontmatter",
            path: userAgents,
            scope: "user",
            enabled: true,
            discovery: "folder-scan",
          },
          {
            name: "notes-helper",
            path: root,
            scope: "project",
            enabled: true,
            discovery: "folder-scan",
            description: "Keep notes.",
          },
          {
            name: "sw-review",
            path: near,
            scope: "project",
            enabled: true,
            discovery: "folder-scan",
            description: "Review an increment.",
            otherCopies: [{ path: shadowed, scope: "project" }],
          },
          {
            name: "user-tool",
            path: user,
            scope: "user",
            enabled: true,
            discovery: "folder-scan",
          },
        ]);
      }),
  );

  it.effect("skips a plain file beside the skill folders and stays complete", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const layout = yield* makeLayout();
      const skill = yield* writeSkill(
        path.join(layout.cwd, ".agents", "skills", "sw-review"),
        "---\nname: sw-review\n---\n",
      );
      yield* fileSystem.writeFileString(
        path.join(layout.cwd, ".agents", "skills", "README.md"),
        "notes\n",
      );
      const scan = yield* discoverGeminiCliSkills({
        cwd: layout.cwd,
        environment: layout.environment,
      });
      assert.isFalse(scan.incomplete);
      assert.deepEqual(
        scan.skills.map((entry) => entry.path),
        [skill],
      );
    }),
  );

  it.effect("reads the folder alone outside a repository and honours GEMINI_CLI_HOME", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const layout = yield* makeLayout();
      const loose = path.join(layout.base, "loose", "child");
      yield* fileSystem.makeDirectory(loose, { recursive: true });
      yield* writeSkill(
        path.join(layout.base, "loose", ".agents", "skills", "parent-only"),
        "---\nname: parent-only\n---\n",
      );
      const cliHome = path.join(layout.base, "gemini-home");
      const homeSkill = yield* writeSkill(
        path.join(cliHome, ".gemini", "skills", "from-cli-home"),
        "---\nname: from-cli-home\n---\n",
      );
      // Gemini CLI resolves `~/.agents/skills` under GEMINI_CLI_HOME too.
      const agentsSkill = yield* writeSkill(
        path.join(cliHome, ".agents", "skills", "from-cli-agents"),
        "---\nname: from-cli-agents\n---\n",
      );
      yield* writeSkill(
        path.join(layout.home, ".agents", "skills", "from-plain-agents"),
        "---\nname: from-plain-agents\n---\n",
      );
      yield* writeSkill(
        path.join(layout.home, ".gemini", "skills", "from-plain-home"),
        "---\nname: from-plain-home\n---\n",
      );

      const scan = yield* discoverGeminiCliSkills({
        cwd: loose,
        environment: { HOME: layout.home, GEMINI_CLI_HOME: cliHome },
      });
      assert.deepEqual(
        scan.skills.map((skill) => [skill.name, skill.path, skill.scope]),
        [
          ["from-cli-agents", agentsSkill, "user"],
          ["from-cli-home", homeSkill, "user"],
        ],
      );
    }),
  );

  it.effect.skipIf(!symlinksSupported)("follows linked skill folders", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const layout = yield* makeLayout();
      yield* writeSkill(
        path.join(layout.base, "store", "linked"),
        "---\nname: linked\ndescription: From a link.\n---\n",
      );
      const skills = path.join(layout.home, ".agents", "skills");
      yield* fileSystem.makeDirectory(skills, { recursive: true });
      yield* fileSystem.symlink(
        path.join(layout.base, "store", "linked"),
        path.join(skills, "linked"),
      );

      const scan = yield* discoverGeminiCliSkills({
        cwd: layout.cwd,
        environment: layout.environment,
      });
      assert.deepEqual(
        scan.skills.map((skill) => [skill.name, skill.path, skill.description]),
        [["linked", path.join(skills, "linked", "SKILL.md"), "From a link."]],
      );
    }),
  );
});

it.layer(NodeServices.layer)("geminiCliSkillsForCwd", (it) => {
  const provide = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Crypto.Crypto>,
  ) => effect.pipe(Effect.provide(NodeServices.layer));

  it.effect("adds no per-folder snapshot for other registry agents", () =>
    Effect.sync(() => {
      const result = geminiCliSkillsForCwd(
        { settings: { agentId: "github-copilot" }, environment: {} },
        { getSnapshot: Effect.succeed(machineSnapshot([])) },
        provide,
      );
      assert.deepEqual(result, {});
    }),
  );

  it.effect("scans the folder when Gemini advertised no skills, and keeps advertised ones", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const layout = yield* makeLayout();
      const skillPath = yield* writeSkill(
        path.join(layout.cwd, ".gemini", "skills", "sw-review"),
        "---\nname: sw-review\n---\n",
      );
      const services = <A, E>(
        effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Crypto.Crypto>,
      ) =>
        effect.pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.provide(NodeServices.layer),
        );

      const scanned = geminiCliSkillsForCwd(
        { settings: { agentId: "gemini" }, environment: layout.environment },
        { getSnapshot: Effect.succeed(machineSnapshot([])) },
        services,
      );
      const snapshot = yield* scanned.snapshotForCwd!(layout.cwd);
      assert.deepEqual(
        snapshot.skills.map((skill) => [skill.name, skill.path, skill.discovery]),
        [["sw-review", skillPath, "folder-scan"]],
      );
      // The machine snapshot's own incomplete mark is not carried to the folder.
      assert.isUndefined(snapshot.skillsIncomplete);

      const advertised = [{ name: "from-acp", path: "acp://command/from-acp", enabled: true }];
      const kept = geminiCliSkillsForCwd(
        { settings: { agentId: "gemini" }, environment: layout.environment },
        { getSnapshot: Effect.succeed(machineSnapshot(advertised)) },
        services,
      );
      assert.deepEqual((yield* kept.snapshotForCwd!(layout.cwd)).skills, advertised);
    }),
  );
});
