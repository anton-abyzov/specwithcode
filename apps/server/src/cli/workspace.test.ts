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
  checkManifest,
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

describe("what a review found", () => {
  const BASE = `version: 1
target:
  environmentId: env-1
`;
  const project = (app: FakeApp) => String(app.projects[0]?.id);

  it.effect("leaves the machine's other track alone when the file sets one", () =>
    Effect.gen(function* () {
      const complex = [{ instanceId: "claudeAgent", model: "claude-opus-5-5" }];
      const { app, files, env } = harness({
        app: makeFakeApp({ settings: { modelLanes: { routine: [], complex } } }),
      });
      files.set(FILE, `${BASE}tracks:\n  daily: [codex/gpt-6.2]\n`);
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      assert.deepStrictEqual(app.settings.modelLanes, {
        routine: [{ instanceId: "codex", model: "gpt-6.2" }],
        complex,
      });
    }),
  );

  it.effect("deletes a project that has threads only with --delete-threads", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness();
      const open = `${BASE}projects:\n  - name: Shop\n    folder: .\n    deletionProtection: false\n`;
      files.set(FILE, open);
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      app.projectsWithThreads.add(project(app));
      files.set(FILE, BASE);
      const stopped = yield* runApply(env, input);
      assert.strictEqual(stopped.exitCode, EXIT_REFUSED);
      assert.include(stopped.err, "still has threads");
      assert.include(stopped.err, "--delete-threads");
      assert.strictEqual(app.projects[0]?.deletedAt, null);
      const deleted = yield* runApply(env, { ...input, deleteThreads: true });
      assert.strictEqual(deleted.exitCode, EXIT_OK, deleted.err);
      assert.notStrictEqual(app.projects[0]?.deletedAt, null);
    }),
  );

  it.effect("records nothing a failed apply did not do, so it arms no deletion", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness();
      const routine = (extra: string) =>
        `${BASE}projects:\n  - name: Shop\n    folder: .\n    routines:\n      - name: Disk watch\n        prompt: Check the disk\n        every: 30m\n${extra}`;
      files.set(FILE, routine(""));
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      const before = files.get(STATE);
      // The flag is lowered in the same run as a change the app refuses.
      app.failNext.set("schedule_task", "the app is busy");
      files.set(
        FILE,
        routine(
          "        deletionProtection: false\n      - name: Second\n        prompt: Go\n        manual: true\n",
        ),
      );
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_REFUSED);
      assert.strictEqual(files.get(STATE), before, "the failed run recorded nothing");
      // So dropping the routine now is still refused.
      files.set(FILE, `${BASE}projects:\n  - name: Shop\n    folder: .\n`);
      const refused = yield* runApply(env, input);
      assert.strictEqual(refused.exitCode, EXIT_REFUSED);
      assert.include(refused.out, 'routine "Disk watch" is protected');
      assert.strictEqual(app.tasks.length, 1);
    }),
  );

  it.effect("keeps two routines of one name apart by id, and protects each", () =>
    Effect.gen(function* () {
      const task = (id: string, prompt: string) => ({
        scheduledTaskId: id,
        projectId: "project-1",
        boundThreadId: null,
        title: "Watch",
        prompt,
        enabled: true,
        ownThread: true,
        schedule: { type: "manual" },
      });
      const { app, files, env } = harness({
        app: makeFakeApp({
          projects: [{ id: "project-1", title: "Shop", workspaceRoot: ROOT, deletedAt: null }],
          tasks: [task("r-1", "One"), task("r-2", "Two")],
        }),
      });
      const entry = (id: string, prompt: string) =>
        `      - name: Watch\n        id: ${id}\n        prompt: ${prompt}\n        manual: true\n`;
      const head = `${BASE}projects:\n  - name: Shop\n    folder: .\n    routines:\n`;
      files.set(FILE, head + entry("r-1", "One") + entry("r-2", "Two"));
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      const state = JSON.parse(files.get(STATE) ?? "{}") as {
        resources: Record<string, { id?: string }>;
      };
      assert.deepStrictEqual(
        Object.values(state.resources)
          .flatMap((recorded) => (recorded.id?.startsWith("r-") === true ? [recorded.id] : []))
          .toSorted(),
        ["r-1", "r-2"],
      );
      // Dropping one of the pair is seen, and refused while it is protected.
      files.set(FILE, head + entry("r-1", "One"));
      const refused = yield* runApply(env, input);
      assert.strictEqual(refused.exitCode, EXIT_REFUSED);
      assert.include(refused.out, 'routine "Watch" is protected');
      assert.strictEqual(app.tasks.length, 2);
      // One id on two entries is one routine named twice.
      files.set(FILE, head + entry("r-1", "One") + entry("r-1", "Two"));
      const twice = yield* runPlan(env, input);
      assert.strictEqual(twice.exitCode, EXIT_REFUSED);
      assert.include(twice.out, "two routines with id r-1");
    }),
  );

  const watch = (id: string, prompt: string) => ({
    scheduledTaskId: id,
    projectId: "project-1",
    boundThreadId: null,
    title: "Watch",
    prompt,
    enabled: true,
    ownThread: true,
    schedule: { type: "manual" },
  });
  const shop = { id: "project-1", title: "Shop", workspaceRoot: ROOT, deletedAt: null };
  const routinesHead = `${BASE}projects:\n  - name: Shop\n    folder: .\n    routines:\n`;
  const recordsOf = (files: Map<string, string>) =>
    (JSON.parse(files.get(STATE) ?? "{}") as { resources: Record<string, { id?: string }> })
      .resources;

  it.effect("keeps the record of a routine created under a key another one moved from", () =>
    Effect.gen(function* () {
      for (const order of [0, 1]) {
        const { app, files, env } = harness({
          app: makeFakeApp({ projects: [shop], tasks: [watch("r-1", "One")] }),
        });
        const plain = "      - name: Watch\n        prompt: One\n        manual: true\n";
        files.set(FILE, routinesHead + plain);
        assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
        // The first is pinned by id; a second of the same name is new, in either list order.
        const pinnedEntry =
          "      - name: Watch\n        id: r-1\n        prompt: One\n        manual: true\n";
        const added = "      - name: Watch\n        prompt: Two\n        manual: true\n";
        files.set(FILE, routinesHead + (order === 0 ? pinnedEntry + added : added + pinnedEntry));
        const applied = yield* runApply(env, input);
        assert.strictEqual(applied.exitCode, EXIT_OK, applied.err + applied.out);
        assert.strictEqual(app.tasks.length, 2, "one created, once");
        const created = String(app.tasks[1]?.scheduledTaskId);
        const records = recordsOf(files);
        assert.strictEqual(records[`routine-id:${ROOT}::r-1`]?.id, "r-1");
        assert.strictEqual(records[`routine:${ROOT}::Watch`]?.id, created);
        assert.strictEqual(app.tasks[0]?.prompt, "One", "the pinned routine was not taken by name");
        assert.strictEqual((yield* runPlan(env, input)).exitCode, EXIT_OK);
      }
    }),
  );

  it.effect("reads no other routine's record when the file moves an id between entries", () =>
    Effect.gen(function* () {
      const hook = (id: string) => ({
        ...watch(id, id),
        schedule: { type: "webhook", signature: { header: "x-sig", encoding: "hex", prefix: "" } },
        secret: `stored-${id}`,
      });
      const { app, files, env } = harness({
        app: makeFakeApp({ projects: [shop], tasks: [hook("r-1"), hook("r-2")] }),
        variables: { SIG_1: "value-one", SIG_2: "value-two" },
      });
      const entry = (id: string | null, prompt: string, ref: string) =>
        `      - name: Watch\n${id === null ? "" : `        id: ${id}\n`}        prompt: ${prompt}\n        webhook:\n          signature:\n            header: x-sig\n            secretRef: env:${ref}\n`;
      files.set(FILE, routinesHead + entry("r-1", "r-1", "SIG_1") + entry("r-2", "r-2", "SIG_2"));
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      files.set(FILE, routinesHead + entry(null, "r-1", "SIG_1") + entry("r-2", "r-2", "SIG_2"));
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      // The id moves to the other entry, and the one that lost it takes the first one's reference.
      files.set(FILE, routinesHead + entry("r-1", "r-1", "SIG_1") + entry(null, "r-2", "SIG_1"));
      const swapped = yield* runApply(env, input);
      assert.strictEqual(swapped.exitCode, EXIT_OK, swapped.err + swapped.out);
      assert.strictEqual(app.tasks[1]?.secret, "value-one", "its secret was written again");
      assert.strictEqual(app.tasks[0]?.secret, "stored-r-1", "the other was left as it was");
      const records = recordsOf(files);
      assert.strictEqual(records[`routine:${ROOT}::Watch`]?.id, "r-2");
      assert.strictEqual(records[`routine-id:${ROOT}::r-1`]?.id, "r-1");
      assert.strictEqual(records[`routine-id:${ROOT}::r-2`], undefined);
      assert.strictEqual((yield* runPlan(env, input)).exitCode, EXIT_OK);
    }),
  );

  it.effect("drops a moved record with the change that moved it, so no stale flag survives", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness({
        app: makeFakeApp({ projects: [shop], tasks: [watch("r-1", "One")] }),
      });
      files.set(
        FILE,
        `${routinesHead}      - name: Watch\n        id: r-1\n        prompt: One\n        manual: true\n        deletionProtection: false\n`,
      );
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      // The id goes, protection comes back, and a later change in the same run fails.
      app.failNext.set("schedule_task", "the app is busy");
      files.set(
        FILE,
        `${routinesHead}      - name: Watch\n        prompt: Changed\n        manual: true\n      - name: Other\n        prompt: Go\n        manual: true\n`,
      );
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_REFUSED);
      assert.deepStrictEqual(
        Object.keys(recordsOf(files)).filter((key) => key.startsWith("routine")),
        [`routine:${ROOT}::Watch`],
      );
      files.set(FILE, `${BASE}projects:\n  - name: Shop\n    folder: .\n`);
      const refused = yield* runApply(env, input);
      assert.strictEqual(refused.exitCode, EXIT_REFUSED);
      assert.include(refused.out, 'routine "Watch" is protected');
      assert.strictEqual(app.tasks.length, 1);
    }),
  );

  it.effect("keeps a routine's record through a rename by id, so its secret still rotates", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness({
        variables: { HOOK_SECRET: SECRET, HOOK_NEXT: "second-signing-value" },
      });
      files.set(FILE, MANIFEST);
      assert.strictEqual((yield* runApply(env, input)).exitCode, EXIT_OK);
      const hook = app.tasks.find((task) => task.title === "Hook");
      const id = String(hook?.scheduledTaskId);
      files.set(
        FILE,
        MANIFEST.replace("      - name: Hook\n", `      - name: Gate\n        id: ${id}\n`).replace(
          "env:HOOK_SECRET",
          "env:HOOK_NEXT",
        ),
      );
      const renamed = yield* runApply(env, input);
      assert.strictEqual(renamed.exitCode, EXIT_OK, renamed.err + renamed.out);
      assert.strictEqual(hook?.title, "Gate");
      assert.strictEqual(hook?.secret, "second-signing-value");
      assert.strictEqual(app.tasks.length, 2);
      assert.strictEqual((yield* runPlan(env, input)).exitCode, EXIT_OK);
    }),
  );

  it.effect("reads no secret for a file that changes none, and only on a write otherwise", () =>
    Effect.gen(function* () {
      const { app, files, env } = harness();
      const read: Array<string> = [];
      const watched: CommandEnv = {
        ...env,
        readFile: (path) => {
          read.push(path);
          return env.readFile(path);
        },
      };
      const manifest = MANIFEST.replace("env:HOOK_SECRET", "file:secrets/hook");
      files.set(FILE, manifest);
      files.set(`${ROOT}/secrets/hook`, SECRET);
      assert.strictEqual((yield* runApply(watched, input)).exitCode, EXIT_OK);
      assert.include(read, `${ROOT}/secrets/hook`);
      read.length = 0;
      // The app holds the secret now: neither plan nor apply opens the file again.
      assert.strictEqual((yield* runPlan(watched, input)).exitCode, EXIT_OK);
      assert.strictEqual((yield* runApply(watched, input)).exitCode, EXIT_OK);
      assert.notInclude(read, `${ROOT}/secrets/hook`);
      assert.strictEqual(app.tasks.length, 2);
    }),
  );

  it.effect("says a first webhook routine's URL depends on a public address", () =>
    Effect.gen(function* () {
      const { files, env } = harness({ variables: { HOOK_SECRET: SECRET } });
      files.set(FILE, MANIFEST);
      const first = yield* runPlan(env, input);
      assert.include(first.out, "Nothing here shows yet whether it has one");
      yield* runApply(env, input);
      // The fake gives no URL, as a machine with no public address does.
      const second = yield* runPlan(env, input);
      assert.include(second.out, "this machine has no public address");
    }),
  );

  it.effect("keeps a connection's stored values when only its allowed tools change", () =>
    Effect.gen(function* () {
      const app = makeFakeApp({
        projects: [{ id: "project-1", title: "Shop", workspaceRoot: ROOT, deletedAt: null }],
      });
      app.connections.set("project-1", [
        {
          id: "github",
          name: "github",
          command: "npx",
          args: ["server"],
          // Stored in an order the manifest does not write them in.
          envKeys: ["TOKEN", "ORG"],
          revision: 4,
          status: "ready",
          tools: [{ name: "search" }],
          allowedTools: [],
          credentials: { TOKEN: "kept", ORG: "kept" },
        },
      ]);
      const { files, env } = harness({ app });
      files.set(
        FILE,
        `${BASE}projects:\n  - name: Shop\n    folder: .\n    connections:\n      - id: github\n        command: npx\n        args: [server]\n        env:\n          ORG: env:ORG\n          TOKEN: env:TOKEN\n        allowedTools: [search]\n`,
      );
      const applied = yield* runApply(env, input);
      assert.strictEqual(applied.exitCode, EXIT_OK, applied.err + applied.out);
      const row = app.connections.get("project-1")?.[0];
      assert.deepStrictEqual(row?.allowedTools, ["search"]);
      assert.deepStrictEqual(row?.credentials, { TOKEN: "kept", ORG: "kept" });
    }),
  );

  it.effect("reads an option written as false as the option left out", () =>
    Effect.gen(function* () {
      const { files, env } = harness({
        app: makeFakeApp({
          settings: {
            modelLanes: { routine: [{ instanceId: "codex", model: "gpt-6.2" }], complex: [] },
          },
        }),
      });
      files.set(
        FILE,
        `${BASE}tracks:\n  daily:\n    - model: codex/gpt-6.2\n      options:\n        fast: false\n`,
      );
      assert.strictEqual((yield* runPlan(env, input)).exitCode, EXIT_OK);
    }),
  );

  it.effect("says so when the record of an apply cannot be saved", () =>
    Effect.gen(function* () {
      const { files, env } = harness();
      files.set(FILE, `${BASE}projects:\n  - name: Shop\n    folder: .\n`);
      const result = yield* runApply({ ...env, statePath: "/readonly/state.json" }, input);
      assert.strictEqual(result.exitCode, EXIT_OK);
      assert.include(result.err, "The record of this apply was not saved");
    }),
  );

  it.effect("refuses another machine's file with nothing but the file and this machine's id", () =>
    Effect.gen(function* () {
      const files = new Map([[FILE, MANIFEST.replace("env-1", "env-other")]]);
      const checked = yield* checkManifest(
        {
          environmentId: "env-1",
          readFile: (path) => Effect.sync(() => files.get(path)),
          resolve: (root, folder) => (folder === "." ? root : `${root}/${folder}`),
        },
        input,
      );
      assert.include("err" in checked ? checked.err : "", "This file is for the machine env-other");
    }),
  );

  it.effect("refuses before it looks for a running app", () =>
    Effect.gen(function* () {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workspace-guard-"));
      try {
        NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(home, "userdata", "environment-id"), "env-here\n");
        const file = NodePath.join(home, "workspace.yaml");
        NodeFS.writeFileSync(file, "version: 1\ntarget:\n  environmentId: env-elsewhere\n");
        for (const verb of ["plan", "apply"]) {
          const run = yield* runCliAgainst(null, [verb, "--base-dir", home, "--file", file]);
          assert.strictEqual(run.exitCode, 1, `${verb}: ${run.out}${run.err}${run.failure}`);
          assert.include(run.err, "This file is for the machine env-elsewhere");
          assert.notInclude(run.err, "not running");
        }
      } finally {
        NodeFS.rmSync(home, { recursive: true, force: true });
      }
    }),
  );
});
