import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import {
  listMuseSkills,
  MUSE_SKILLS_TIMEOUT_MS,
  museMachineSkills,
  type MuseSkillsCommandRunner,
  withMuseWorkspaceSkills,
} from "./MuseSkills.ts";

const HOME = "/tmp/studio-muse-skills-home";
const CWD = "/tmp/studio-muse-skills-workspace";

/** The shape `muse skills list --json` printed in Muse Code 1.4, trimmed. */
const sample = {
  diagnostics: [
    {
      code: "skill-shadowed",
      message: "skill `notes-helper` skipped because a higher-priority source defines the same id",
      path: "$HOME/.claude/skills/notes-helper/SKILL.md",
      scope: "user",
    },
  ],
  skills: [
    {
      activation: "on",
      description: "Keep notes.",
      display_name: "notes-helper",
      id: "notes-helper",
      name: "notes-helper",
      path: "$HOME/.agents/skills/notes-helper/SKILL.md",
      scope: "user",
      short_description: null,
      source: { type: "local" },
    },
    {
      activation: "off",
      description: "Draw in 3D.",
      display_name: "modeler",
      id: "bundled:modeler",
      name: "modeler",
      path: "bundled://skills/modeler/SKILL.md",
      scope: "bundled",
      source: { type: "local" },
    },
    {
      activation: "user-invocable-only",
      display_name: "sw-review",
      id: "sw-review",
      name: "sw-review",
      path: ".agents/skills/sw-review/SKILL.md",
      scope: "project",
      source: { type: "local" },
    },
    // A second entry under a listed name: the first one wins.
    {
      activation: "on",
      id: "plugin:tools:notes-helper",
      name: "notes-helper",
      path: "plugin://tools/skills/notes-helper/SKILL",
      scope: "plugin",
    },
    { activation: "on", id: "no-path", name: "no-path" },
    "not a skill",
  ],
};

const runner =
  (output: { exitCode: number; stdout: string; truncated?: boolean }, calls?: string[][]) =>
  (args: ReadonlyArray<string>) =>
    Effect.sync(() => {
      calls?.push([...args]);
      return output;
    });

it.layer(NodeServices.layer)("listMuseSkills", (it) => {
  it.effect("maps the CLI's catalog and never trusts the folder", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const calls: string[][] = [];
      const listing = yield* listMuseSkills({
        cwd: CWD,
        environment: { HOME },
        run: runner({ exitCode: 0, stdout: JSON.stringify(sample) }, calls),
      });
      assert.deepEqual(calls, [["skills", "list", "--workspace", CWD, "--json"]]);
      // The machine-wide list leaves out the folder's project skills.
      assert.deepEqual(
        museMachineSkills(listing).map((skill) => skill.name),
        ["modeler", "notes-helper"],
      );
      assert.isFalse(listing.projectSkillsUntrusted);
      assert.deepEqual(listing.skills, [
        {
          name: "modeler",
          path: "bundled://skills/modeler/SKILL.md",
          enabled: false,
          scope: "bundled",
          description: "Draw in 3D.",
        },
        {
          name: "notes-helper",
          path: path.join(HOME, ".agents/skills/notes-helper/SKILL.md"),
          enabled: true,
          scope: "user",
          description: "Keep notes.",
        },
        {
          name: "sw-review",
          path: path.resolve(CWD, ".agents/skills/sw-review/SKILL.md"),
          enabled: true,
          userInvocationOnly: true,
          scope: "project",
        },
      ]);
    }),
  );

  it.effect("passes --trust-workspace only for a listed folder", () =>
    Effect.gen(function* () {
      const calls: string[][] = [];
      const run = runner({ exitCode: 0, stdout: JSON.stringify({ skills: [] }) }, calls);
      yield* listMuseSkills({ cwd: CWD, environment: { HOME }, run, trusted: true });
      yield* listMuseSkills({ cwd: CWD, environment: { HOME }, run, trusted: false });
      yield* listMuseSkills({ cwd: CWD, environment: { HOME }, run });
      assert.deepEqual(calls, [
        ["skills", "list", "--workspace", CWD, "--json", "--trust-workspace"],
        ["skills", "list", "--workspace", CWD, "--json"],
        ["skills", "list", "--workspace", CWD, "--json"],
      ]);
    }),
  );

  it.effect("reports an untrusted folder", () =>
    Effect.gen(function* () {
      const listing = yield* listMuseSkills({
        cwd: CWD,
        environment: { HOME },
        run: runner({
          exitCode: 0,
          stdout: JSON.stringify({
            skills: [],
            diagnostics: [
              {
                code: "project-skills-untrusted",
                message: "project skills skipped because workspace is untrusted",
                path: ".agents/skills",
                scope: "project",
              },
            ],
          }),
        }),
      });
      assert.deepEqual(listing, { skills: [], projectSkillsUntrusted: true });
      // The folder's snapshot says its list is incomplete and why.
      assert.deepEqual(withMuseWorkspaceSkills({ enabled: true }, listing), {
        enabled: true,
        skills: [],
        skillsIncomplete: true,
        projectSkillsUntrusted: true,
      });
      assert.deepEqual(
        withMuseWorkspaceSkills({ enabled: true }, { skills: [], projectSkillsUntrusted: false }),
        { enabled: true, skills: [] },
      );
    }),
  );

  it.effect("gives an empty list for every failure", () =>
    Effect.gen(function* () {
      const empty = { skills: [], projectSkillsUntrusted: false };
      const ok = JSON.stringify(sample);
      const failures: ReadonlyArray<MuseSkillsCommandRunner> = [
        () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "ChildProcess",
              method: "spawn",
              cause: new Error("spawn muse ENOENT"),
            }),
          ),
        () => Effect.die(new Error("unexpected")),
        runner({ exitCode: 1, stdout: ok }),
        runner({ exitCode: 0, stdout: ok, truncated: true }),
        runner({ exitCode: 0, stdout: "not json" }),
        runner({ exitCode: 0, stdout: JSON.stringify({ skills: "nope" }) }),
      ];
      for (const run of failures) {
        assert.deepEqual(yield* listMuseSkills({ cwd: CWD, environment: { HOME }, run }), empty);
      }
    }),
  );

  it.effect("gives an empty list when the command does not answer in time", () =>
    Effect.gen(function* () {
      const fiber = yield* listMuseSkills({
        cwd: CWD,
        environment: { HOME },
        run: () => Effect.never,
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust(MUSE_SKILLS_TIMEOUT_MS + 1);
      assert.deepEqual(yield* Fiber.join(fiber), { skills: [], projectSkillsUntrusted: false });
    }),
  );
});
