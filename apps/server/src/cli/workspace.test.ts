// @effect-diagnostics nodeBuiltinImport:off - a private temporary home and repository on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  type CommandEnv,
  EXIT_CHANGES,
  EXIT_OK,
  EXIT_REFUSED,
  runApply,
  runExport,
  runPlan,
} from "../configAsCode/commands.ts";
import { LiveWorkspaceError, makeLiveWorkspace } from "../configAsCode/live.ts";
import { type FakeApp, makeFakeApp } from "../configAsCode/live.testkit.ts";
import { runCliAgainst } from "./studioMcp.testkit.ts";
import { locateManifest, rootOfManifest } from "./workspace.ts";

const ROOT = "/work/shop";
const FILE = `${ROOT}/.specwithcode/workspace.yaml`;
const STATE = "/home/state.json";

interface Harness {
  readonly app: FakeApp;
  readonly files: Map<string, string>;
  readonly env: CommandEnv;
  /** How many times the app was asked for anything. */
  readonly reads: { count: number };
}

const harness = (
  options: {
    readonly environmentId?: string;
    readonly variables?: Record<string, string>;
    readonly app?: FakeApp;
  } = {},
): Harness => {
  const app = options.app ?? makeFakeApp();
  const files = new Map<string, string>();
  const reads = { count: 0 };
  const live = makeLiveWorkspace(app.transports);
  const env: CommandEnv = {
    environmentId: options.environmentId ?? "env-1",
    live: {
      snapshot: (input) => {
        reads.count += 1;
        return live.snapshot(input);
      },
      run: live.run,
    },
    readFile: (path) => Effect.sync(() => files.get(path)),
    writeFile: (path, text) =>
      path.startsWith("/readonly/")
        ? Effect.fail(new LiveWorkspaceError({ reason: `Could not write ${path}.` }))
        : Effect.sync(() => void files.set(path, text)),
    folderExists: (path) => Effect.succeed(path === ROOT || path.startsWith(`${ROOT}/`)),
    variables: options.variables ?? {},
    resolve: (root, folder) =>
      folder.startsWith("/") ? folder : folder === "." ? root : `${root}/${folder}`,
    relative: (root, folder) =>
      folder === root
        ? "."
        : folder.startsWith(`${root}/`)
          ? folder.slice(root.length + 1)
          : folder,
    isInside: (root, folder) => folder === root || folder.startsWith(`${root}/`),
    statePath: STATE,
    rules: () =>
      Effect.succeed({ issues: [], modelRefusal: () => null, connectionRefusal: () => null }),
    now: Date.parse("2026-12-04T12:00:00Z"),
  };
  return { app, files, env, reads };
};

const input = { file: FILE, root: ROOT, json: false };

const MANIFEST = `version: 1
target:
  environmentId: env-1
tracks:
  daily: [codex/gpt-6.2]
projects:
  - name: Shop
    folder: .
    worktrees: true
    routines:
      - name: Disk watch
        prompt: Check the disk
        every: 30m
      - name: Hook
        prompt: Review it
        webhook:
          signature:
            header: x-signature
            secretRef: env:HOOK_SECRET
`;

const SECRET = "signing-value-never-printed";

describe("plan, apply and export", () => {
  it.effect("plan prints the changes, changes nothing and exits 2", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness({ variables: { HOOK_SECRET: SECRET } });
      files.set(FILE, MANIFEST);
      const result = yield* runPlan(env, input);
      assert.strictEqual(result.exitCode, EXIT_CHANGES);
      assert.include(result.out, '+ project "Shop"');
      assert.include(result.out, '+ routine "Disk watch" in Shop');
      assert.include(result.out, "~ this machine's model tracks");
      assert.include(result.out, "Plan: 3 to create, 1 to change, 0 to delete.");
      assert.include(result.out, "written from env:HOOK_SECRET");
      assert.notInclude(result.out, SECRET);
      assert.deepStrictEqual(app.writes, []);
      assert.isFalse(files.has(STATE), "plan keeps no state");

      const json = yield* runPlan(env, { ...input, json: true });
      const data = JSON.parse(json.out) as { counts: unknown; blocked: boolean };
      assert.deepStrictEqual(data.counts, { create: 3, update: 1, delete: 0 });
      assert.isFalse(data.blocked);
      assert.notInclude(json.out, SECRET);
    }),
  );

  it.effect("apply makes the changes; then plan exits 0 and a second apply writes nothing", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness({ variables: { HOOK_SECRET: SECRET } });
      files.set(FILE, MANIFEST);
      const applied = yield* runApply(env, input);
      assert.strictEqual(applied.exitCode, EXIT_OK, applied.err);
      assert.include(applied.out, "Applied: 3 created, 1 changed, 0 deleted.");
      assert.strictEqual(app.projects[0]?.title, "Shop");
      assert.strictEqual(app.tasks.length, 2);
      assert.strictEqual(app.tasks[1]?.secret, SECRET);
      assert.notInclude(files.get(STATE) ?? "", SECRET);
      assert.notInclude(applied.out + applied.err, SECRET);

      const planned = yield* runPlan(env, input);
      assert.strictEqual(planned.exitCode, EXIT_OK);
      assert.include(planned.out, "No changes.");

      const writes = app.writes.length;
      const again = yield* runApply(env, input);
      assert.strictEqual(again.exitCode, EXIT_OK);
      assert.include(again.out, "No changes.");
      assert.strictEqual(app.writes.length, writes);
    }),
  );

  it.effect("export round-trips: applying the unedited file changes and writes nothing", () =>
    Effect.gen(function* () {
      const first = harness({ variables: { HOOK_SECRET: SECRET } });
      first.files.set(FILE, MANIFEST);
      yield* runApply(first.env, input);

      // The same app, seen from a checkout that never applied anything and holds no secret.
      const { app, files, env } = harness({ app: first.app });
      const exported = yield* runExport(env, {
        out: FILE,
        root: ROOT,
        all: false,
        force: false,
        unchecked: false,
      });
      assert.strictEqual(exported.exitCode, EXIT_OK, exported.err);
      assert.include(exported.out, "1 project, 2 routines, 0 connections");
      const text = files.get(FILE) ?? "";
      assert.include(text, "environmentId: env-1");
      assert.include(text, "folder: .");
      assert.notInclude(text, SECRET);

      const writes = app.writes.length;
      const planned = yield* runPlan(env, input);
      assert.strictEqual(planned.exitCode, EXIT_OK, planned.out + planned.err);
      const applied = yield* runApply(env, input);
      assert.strictEqual(applied.exitCode, EXIT_OK, applied.err);
      assert.include(applied.out, "No changes.");
      assert.strictEqual(app.writes.length, writes);
    }),
  );

  it.effect("export refuses to replace a manifest unless told to, and can print instead", () =>
    Effect.gen(function* () {
      const { files, env } = harness();
      files.set(FILE, "version: 1\n");
      const options = { out: FILE, root: ROOT, all: false, force: false, unchecked: false };
      const refused = yield* runExport(env, options);
      assert.strictEqual(refused.exitCode, EXIT_REFUSED);
      assert.include(refused.err, "--force");
      assert.strictEqual(files.get(FILE), "version: 1\n");
      const forced = yield* runExport(env, { ...options, force: true });
      assert.strictEqual(forced.exitCode, EXIT_OK);
      const printed = yield* runExport(env, { ...options, out: "-", unchecked: true });
      assert.include(printed.out, "target: unchecked");
    }),
  );
});

describe("target guard", () => {
  it.effect("refuses another machine's file before the app is asked for anything", () =>
    Effect.gen(function* () {
      for (const run of [runPlan, runApply]) {
        const { app, files, env, reads } = harness({ environmentId: "env-2" });
        files.set(FILE, MANIFEST);
        const result = yield* run(env, input);
        assert.strictEqual(result.exitCode, EXIT_REFUSED);
        assert.include(result.err, "env-1");
        assert.include(result.err, "env-2");
        assert.strictEqual(reads.count, 0);
        assert.deepStrictEqual(app.writes, []);
      }
    }),
  );

  it.effect("refuses a file with no target, and says so on every unchecked run", () =>
    Effect.gen(function* () {
      const { files, env } = harness({ environmentId: "env-2" });
      files.set(FILE, "version: 1\nprojects: []\n");
      const missing = yield* runPlan(env, input);
      assert.strictEqual(missing.exitCode, EXIT_REFUSED);
      assert.include(missing.err, "target");
      files.set(FILE, "version: 1\ntarget: unchecked\nprojects: []\n");
      for (const run of [runPlan, runApply]) {
        const result = yield* run(env, input);
        assert.strictEqual(result.exitCode, EXIT_OK);
        assert.include(result.out, "The target is unchecked");
        assert.include(result.out, "env-2");
      }
    }),
  );
});

describe("refusals", () => {
  it.effect("refuses a secret value in the file without echoing it or touching the app", () =>
    Effect.gen(function* () {
      const { app, files, env, reads } = harness();
      files.set(FILE, MANIFEST.replace("secretRef: env:HOOK_SECRET", `secret: ${SECRET}`));
      for (const run of [runPlan, runApply]) {
        const result = yield* run(env, input);
        assert.strictEqual(result.exitCode, EXIT_REFUSED);
        assert.include(result.err, "projects[0].routines[1].webhook.signature.secret");
        assert.notInclude(result.err + result.out, SECRET);
      }
      assert.strictEqual(reads.count, 0);
      assert.deepStrictEqual(app.writes, []);
    }),
  );

  it.effect("fails the plan when a secret a change needs cannot be read", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness();
      files.set(FILE, MANIFEST);
      const planned = yield* runPlan(env, input);
      assert.strictEqual(planned.exitCode, EXIT_REFUSED);
      assert.include(planned.out, "env:HOOK_SECRET cannot be read on this machine");
      const applied = yield* runApply(env, input);
      assert.strictEqual(applied.exitCode, EXIT_REFUSED);
      assert.include(applied.err, "Nothing was changed.");
      assert.deepStrictEqual(app.writes, []);
    }),
  );

  it.effect("reads a secret from a file reference, relative to the repository", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness();
      files.set(FILE, MANIFEST.replace("env:HOOK_SECRET", "file:.secrets/hook"));
      files.set(`${ROOT}/.secrets/hook`, `${SECRET}\n`);
      const applied = yield* runApply(env, input);
      assert.strictEqual(applied.exitCode, EXIT_OK, applied.err);
      assert.strictEqual(app.tasks[1]?.secret, SECRET);
    }),
  );

  it.effect("refuses to delete a protected routine, and deletes it after two applies", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness({ variables: { HOOK_SECRET: SECRET } });
      files.set(FILE, MANIFEST);
      yield* runApply(env, input);
      const without = MANIFEST.replace(
        /      - name: Disk watch\n        prompt: Check the disk\n        every: 30m\n/u,
        "",
      );
      files.set(FILE, without.replace("worktrees: true", "worktrees: false"));
      const refused = yield* runApply(env, input);
      assert.strictEqual(refused.exitCode, EXIT_REFUSED);
      assert.include(
        refused.out,
        'Refused: projects[0].routines: routine "Disk watch" is protected',
      );
      assert.strictEqual(app.tasks.length, 2);
      assert.strictEqual(app.projects[0]?.defaultThreadEnvMode, "worktree", "nothing else ran");

      files.set(
        FILE,
        MANIFEST.replace("every: 30m\n", "every: 30m\n        deletionProtection: false\n"),
      );
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      files.set(FILE, without);
      const deleted = yield* runApply(env, input);
      assert.strictEqual(deleted.exitCode, EXIT_OK, deleted.err);
      assert.include(deleted.out, '- routine "Disk watch" in Shop');
      assert.deepStrictEqual(
        app.tasks.map((task) => task.title),
        ["Hook"],
      );
    }),
  );

  it.effect(
    "refuses to delete a protected project dropped from the file, then deletes it in two applies",
    () =>
      Effect.gen(function* () {
        const { app, files, env } = harness({ variables: { HOOK_SECRET: SECRET } });
        files.set(FILE, MANIFEST);
        yield* runApply(env, input);
        const empty = `${MANIFEST.split("projects:")[0]}projects: []\n`;
        files.set(FILE, empty);
        const planned = yield* runPlan(env, input);
        assert.strictEqual(planned.exitCode, EXIT_REFUSED, planned.out);
        assert.include(planned.out, 'project "Shop" (/work/shop) is protected');
        const refused = yield* runApply(env, input);
        assert.strictEqual(refused.exitCode, EXIT_REFUSED);
        assert.isNull(app.projects[0]?.deletedAt);
        assert.include(files.get(STATE) ?? "", "project:/work/shop", "the project stays managed");

        files.set(
          FILE,
          MANIFEST.replace("worktrees: true", "worktrees: true\n    deletionProtection: false"),
        );
        assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
        files.set(FILE, empty);
        const deleted = yield* runApply(env, input);
        assert.strictEqual(deleted.exitCode, EXIT_OK, deleted.err);
        assert.include(deleted.out, '- project "Shop"');
        assert.isNotNull(app.projects[0]?.deletedAt);
        assert.notInclude(files.get(STATE) ?? "", "/work/shop");
      }),
  );

  it.effect(
    "reports where it stopped when the app refuses a change, and continues on a re-run",
    () =>
      Effect.gen(function* () {
        const { app, files, env } = harness({ variables: { HOOK_SECRET: SECRET } });
        files.set(FILE, MANIFEST);
        app.failNext.set("schedule_task", "The app refused the routine.");
        const stopped = yield* runApply(env, input);
        assert.strictEqual(stopped.exitCode, EXIT_REFUSED);
        assert.include(
          stopped.err,
          'Stopped at routine "Disk watch" in Shop: The app refused the routine.',
        );
        assert.include(stopped.err, "2 changes were made before it and 1 after it did not run");
        const resumed = yield* runApply(env, input);
        assert.strictEqual(resumed.exitCode, EXIT_OK, resumed.err);
        assert.strictEqual(app.tasks.length, 2);
      }),
  );

  it.effect("says where the manifest should be when there is none", () =>
    Effect.gen(function* () {
      const { env } = harness();
      const result = yield* runPlan(env, input);
      assert.strictEqual(result.exitCode, EXIT_REFUSED);
      assert.include(result.err, FILE);
      assert.include(result.err, "export");
    }),
  );
});

describe("the commands in the CLI", () => {
  it("finds the manifest from inside the repository and its root from the file", () => {
    const repository = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workspace-cli-")),
    );
    try {
      NodeFS.mkdirSync(NodePath.join(repository, ".specwithcode"));
      NodeFS.mkdirSync(NodePath.join(repository, "apps", "web"), { recursive: true });
      const file = NodePath.join(repository, ".specwithcode", "workspace.yaml");
      NodeFS.writeFileSync(file, "version: 1\n");
      assert.deepStrictEqual(locateManifest(NodePath.join(repository, "apps", "web"), undefined), {
        file,
        root: repository,
      });
      assert.deepStrictEqual(locateManifest(repository, "other/team.yaml"), {
        file: NodePath.join(repository, "other", "team.yaml"),
        root: NodePath.join(repository, "other"),
      });
      assert.strictEqual(rootOfManifest(file), repository);
    } finally {
      NodeFS.rmSync(repository, { recursive: true, force: true });
    }
  });

  it.effect("are registered, and say what to do when no app is running", () =>
    Effect.gen(function* () {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workspace-home-"));
      try {
        for (const verb of ["plan", "apply", "export"]) {
          const run = yield* runCliAgainst(null, [verb, "--base-dir", home]);
          assert.strictEqual(run.exitCode, 1, `${verb}: ${run.out}${run.err}${run.failure}`);
          assert.include(run.err, "SpecWithCode is not running on this machine");
        }
      } finally {
        NodeFS.rmSync(home, { recursive: true, force: true });
      }
    }),
  );
});
