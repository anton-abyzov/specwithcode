import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { REVIEW_SKILL_LOAD_LINE, reviewSkillHint, reviewSkillHintWith } from "./reviewSkillHint.ts";

class ExistsTestError extends Schema.TaggedError<ExistsTestError>()("ExistsTestError", {
  message: Schema.String,
}) {}

const HOME = "/home/u";
const PROJECT = "/home/u/work/umbrella";
const WORKER = "/home/u/.app/worktrees/app/fix-thing";

/** A fake file system holding `present`, which records every path it was asked about. */
const fakeExists = (present: ReadonlyArray<string>) => {
  const asked: Array<string> = [];
  const exists = (path: string) =>
    Effect.sync(() => {
      asked.push(path);
      return present.includes(path);
    });
  return { asked, exists };
};

describe("reviewSkillHint", () => {
  it.effect("keeps the usual line when the worker's folder has the skill", () =>
    Effect.gen(function* () {
      const fs = fakeExists([`${WORKER}/.agents/skills/sw-review/SKILL.md`]);
      const line = yield* reviewSkillHint({
        workerCwd: WORKER,
        projectRoot: PROJECT,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, REVIEW_SKILL_LOAD_LINE);
    }),
  );

  it.effect("keeps the usual line when the worker's folder has a Gemini skill", () =>
    Effect.gen(function* () {
      const fs = fakeExists([`${WORKER}/.gemini/skills/sw-review/SKILL.md`]);
      const line = yield* reviewSkillHint({
        workerCwd: WORKER,
        projectRoot: PROJECT,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, REVIEW_SKILL_LOAD_LINE);
    }),
  );

  it.effect("keeps the usual line when a parent up to the repository root has the skill", () =>
    Effect.gen(function* () {
      const nested = `${PROJECT}-worktree/repositories/app`;
      const fs = fakeExists([
        `${PROJECT}-worktree/.git`,
        `${PROJECT}-worktree/.claude/skills/sw-review/SKILL.md`,
      ]);
      const line = yield* reviewSkillHint({
        workerCwd: nested,
        projectRoot: PROJECT,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, REVIEW_SKILL_LOAD_LINE);
    }),
  );

  it.effect("names the SKILL.md above a nested repository's root", () =>
    Effect.gen(function* () {
      // The app's checkout is its own repository inside the umbrella: the
      // worker's skill discovery stops at its `.git`.
      const nested = `${PROJECT}/repositories/owner/app`;
      const skill = `${PROJECT}/.agents/skills/sw-review/SKILL.md`;
      const fs = fakeExists([`${nested}/.git`, `${PROJECT}/.git`, skill]);
      const line = yield* reviewSkillHint({
        workerCwd: nested,
        projectRoot: nested,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, `Read the sw-review skill at ${skill} first and follow it.`);
    }),
  );

  it.effect("outside a repository, names a parent's SKILL.md instead of loading it", () =>
    Effect.gen(function* () {
      const skill = `${HOME}/.app/.claude/skills/sw-review/SKILL.md`;
      const fs = fakeExists([skill]);
      const line = yield* reviewSkillHint({
        workerCwd: WORKER,
        projectRoot: null,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, `Read the sw-review skill at ${skill} first and follow it.`);
    }),
  );

  it.effect("names the project's SKILL.md when only the project folder has it", () =>
    Effect.gen(function* () {
      const skill = `${PROJECT}/.agents/skills/sw-review/SKILL.md`;
      const fs = fakeExists([skill]);
      const line = yield* reviewSkillHint({
        workerCwd: WORKER,
        projectRoot: PROJECT,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, `Read the sw-review skill at ${skill} first and follow it.`);
    }),
  );

  it.effect("omits the line when neither folder has the skill", () =>
    Effect.gen(function* () {
      const fs = fakeExists([]);
      const line = yield* reviewSkillHint({
        workerCwd: WORKER,
        projectRoot: PROJECT,
        home: HOME,
        exists: fs.exists,
      });
      assert.isNull(line);
    }),
  );

  it.effect("keeps the usual line when no worker folder is known", () =>
    Effect.gen(function* () {
      const fs = fakeExists([]);
      const line = yield* reviewSkillHint({
        workerCwd: null,
        projectRoot: PROJECT,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, REVIEW_SKILL_LOAD_LINE);
      assert.deepEqual(fs.asked, []);
    }),
  );

  it.effect("keeps the usual line when a check fails", () =>
    Effect.gen(function* () {
      const line = yield* reviewSkillHint({
        workerCwd: WORKER,
        projectRoot: PROJECT,
        home: HOME,
        exists: () => Effect.fail(new ExistsTestError({ message: "permission denied" })),
      });
      assert.equal(line, REVIEW_SKILL_LOAD_LINE);
    }),
  );

  it.effect("reads the home folder last and never above it", () =>
    Effect.gen(function* () {
      const fs = fakeExists([`${HOME}/.claude/skills/sw-review/SKILL.md`]);
      const line = yield* reviewSkillHint({
        workerCwd: WORKER,
        projectRoot: PROJECT,
        home: HOME,
        exists: fs.exists,
      });
      assert.equal(line, REVIEW_SKILL_LOAD_LINE);
      assert.equal(fs.asked.at(-1), `${HOME}/.claude/skills/sw-review/SKILL.md`);
      assert.isFalse(fs.asked.some((path) => path.startsWith("/home/.") || path.startsWith("/.")));
    }),
  );

  it.effect("reads a real folder through the server's file system", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "review-skill-hint-" });
      const home = path.join(root, "home");
      const project = path.join(home, "project");
      const worker = path.join(home, "worktrees", "fix");
      const skill = path.join(project, ".claude", "skills", "sw-review", "SKILL.md");
      yield* fileSystem.makeDirectory(worker, { recursive: true });
      yield* fileSystem.makeDirectory(path.dirname(skill), { recursive: true });
      yield* fileSystem.writeFileString(skill, "# sw-review\n");
      const line = yield* reviewSkillHintWith(Option.some(fileSystem), {
        workerCwd: worker,
        projectRoot: project,
        home,
      });
      assert.equal(line, `Read the sw-review skill at ${skill} first and follow it.`);
      assert.equal(
        yield* reviewSkillHintWith(Option.none(), {
          workerCwd: worker,
          projectRoot: project,
          home,
        }),
        REVIEW_SKILL_LOAD_LINE,
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
