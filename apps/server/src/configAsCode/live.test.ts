import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { applyPlan } from "./apply.ts";
import { exportWorkspace } from "./exportManifest.ts";
import {
  LiveWorkspaceError,
  makeLiveWorkspace,
  rowOfSelection,
  selectionOfRow,
  tracksPatch,
} from "./live.ts";
import { type FakeApp, makeFakeApp } from "./live.testkit.ts";
import { parseManifest, printManifest } from "./manifest.ts";
import { trackRow } from "./model.ts";
import { buildPlan, formatPlan } from "./plan.ts";
import { ROOT, checksOf, desiredOf, location } from "./plan.testkit.ts";
import { type WorkspaceState, emptyState, printState } from "./state.ts";

const SECRETS: Readonly<Record<string, string>> = {
  "env:GH": "ghp-value-one",
  "env:HOOK": "signing-value-one",
  "env:HOOK_2": "signing-value-two",
};

const context = {
  secret: (secretRef: string) =>
    SECRETS[secretRef] === undefined
      ? Effect.fail(new LiveWorkspaceError({ reason: `${secretRef} cannot be read.` }))
      : Effect.succeed(SECRETS[secretRef]),
};

/** One `apply`: read the app, plan against it, run the plan. */
const apply = (app: FakeApp, text: string, state: WorkspaceState = emptyState("env-1")) =>
  Effect.gen(function* () {
    const live = makeLiveWorkspace(app.transports);
    const plan = buildPlan({
      desired: desiredOf(text),
      live: yield* live.snapshot({ environmentId: "env-1" }),
      state,
      checks: checksOf({ secretAvailable: (secretRef) => SECRETS[secretRef] !== undefined }),
    });
    const result = yield* applyPlan({ plan, state, live, context });
    return { plan, ...result };
  });

const HEAD = "version: 1\ntarget:\n  environmentId: env-1\n";

const FULL = `${HEAD}tracks:
  daily:
    - model: codex/gpt-6.2
      ultracode: true
  complex: [claudeAgent/claude-opus-5-5]
  review: [gemini/gemini-4-neon]
skills:
  installScope: user
projects:
  - name: Shop
    folder: .
    worktrees: true
    tracks:
      daily: [gemini/gemini-4-neon]
    connections:
      - id: github
        command: npx
        args: [-y, server-github]
        env:
          GITHUB_TOKEN: env:GH
        allowedTools: [search_issues]
    skills:
      - name: copywriting
        repo: acme/skills
    routines:
      - name: Disk watch
        prompt: Check the disk
        every: 30m
        check: df -h
      - name: PR review
        prompt: Review it
        model: codex/gpt-6.2
        webhook:
          signature:
            header: x-hub-signature-256
            prefix: sha256=
            secretRef: env:HOOK
`;

describe("apply against an app", () => {
  it.effect("makes the planned changes, and a second apply finds nothing to do", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      app.offeredTools.set("github", ["search_issues", "create_issue"]);
      const first = yield* apply(app, FULL);
      assert.strictEqual(first.failed, null, first.failed?.reason);
      assert.strictEqual(first.applied.length, first.plan.changes.length);

      const [project] = app.projects;
      assert.strictEqual(project?.title, "Shop");
      assert.strictEqual(project?.workspaceRoot, ROOT);
      assert.strictEqual(project?.defaultThreadEnvMode, "worktree");
      const projectId = String(project?.id);
      assert.deepStrictEqual(app.settings.modelLanes, {
        routine: [
          { instanceId: "codex", model: "gpt-6.2", options: [{ id: "ultracode", value: true }] },
        ],
        complex: [{ instanceId: "claudeAgent", model: "claude-opus-5-5" }],
      });
      assert.deepStrictEqual((app.settings.adversarialReview as { reviewers: unknown }).reviewers, [
        { instanceId: "gemini", model: "gemini-4-neon" },
      ]);
      assert.strictEqual(app.settings.skillInstallScope, "user");
      assert.deepStrictEqual(app.settings.projectSettingsOverrides, {
        [projectId]: {
          modelLanes: { routine: [{ instanceId: "gemini", model: "gemini-4-neon" }] },
        },
      });
      const [connection] = app.connections.get(projectId) ?? [];
      assert.strictEqual(connection?.status, "ready");
      assert.deepStrictEqual(connection?.allowedTools, ["search_issues"]);
      assert.deepStrictEqual(connection?.credentials, { GITHUB_TOKEN: "ghp-value-one" });
      assert.deepStrictEqual(app.skills.get(projectId), ["copywriting"]);
      assert.deepStrictEqual(
        app.tasks.map((task) => [task.title, task.projectId, task.ownThread]),
        [
          ["Disk watch", projectId, true],
          ["PR review", projectId, true],
        ],
      );
      assert.strictEqual(app.tasks[1]?.secret, "signing-value-one");
      assert.deepStrictEqual(app.tasks[0]?.check, { command: "df -h" });

      const writes = app.writes.length;
      const second = yield* apply(app, FULL, first.state);
      assert.deepStrictEqual(second.plan.changes, [], formatPlan(second.plan, { file: "f" }));
      assert.strictEqual(app.writes.length, writes, "a second apply writes nothing");
    }),
  );

  it.effect("keeps every secret value out of the state and the plan", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      app.offeredTools.set("github", ["search_issues"]);
      const result = yield* apply(app, FULL);
      const shown = [
        printState(result.state),
        formatPlan(result.plan, { file: "f" }),
        JSON.stringify(result.plan),
      ].join("\n");
      for (const value of Object.values(SECRETS)) assert.notInclude(shown, value);
      assert.include(printState(result.state), "env:HOOK");
    }),
  );

  it.effect("round-trips: an export applied to the same app changes and writes nothing", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      app.offeredTools.set("github", ["search_issues"]);
      yield* apply(app, FULL);
      const live = makeLiveWorkspace(app.transports);
      const exported = exportWorkspace(yield* live.snapshot({ environmentId: "env-1" }), {
        root: ROOT,
        all: false,
        folderText: (root, folder) => (folder === root ? "." : folder),
        isInside: (root, folder) => folder === root || folder.startsWith(`${root}/`),
      });
      const text = printManifest(exported.workspace);
      assert.isTrue(parseManifest(text, location).ok, text);
      const writes = app.writes.length;
      // A machine that never applied anything: no state, and no secret can be read.
      const plan = buildPlan({
        desired: desiredOf(text),
        live: yield* live.snapshot({ environmentId: "env-1" }),
        state: emptyState("env-1"),
        checks: checksOf({ secretAvailable: () => false }),
      });
      assert.deepStrictEqual(plan.changes, [], formatPlan(plan, { file: "f" }));
      assert.deepStrictEqual(plan.errors, []);
      const result = yield* applyPlan({ plan, state: emptyState("env-1"), live, context });
      assert.strictEqual(result.failed, null);
      assert.strictEqual(app.writes.length, writes);
    }),
  );

  it.effect("changes only what differs and rotates a secret when its reference changes", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      app.offeredTools.set("github", ["search_issues"]);
      const first = yield* apply(app, FULL);
      const before = app.writes.length;
      const edited = FULL.replace("every: 30m", "every: 1h").replace("env:HOOK", "env:HOOK_2");
      const second = yield* apply(app, edited, first.state);
      assert.strictEqual(second.failed, null, second.failed?.reason);
      assert.deepStrictEqual(
        app.writes.slice(before).map((write) => write.call),
        ["update_scheduled_task", "update_scheduled_task"],
      );
      assert.deepStrictEqual(app.tasks[0]?.schedule, { type: "interval", everyMs: 3_600_000 });
      assert.strictEqual(app.tasks[1]?.secret, "signing-value-two");
      const third = yield* apply(app, edited, second.state);
      assert.deepStrictEqual(third.plan.changes, []);
    }),
  );

  it.effect("deletes in two applies and never before", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      const withRoutine = `${HEAD}projects:
  - name: Shop
    folder: .
    routines:
      - name: Disk watch
        prompt: Check the disk
        every: 30m
`;
      const without = `${HEAD}projects:\n  - name: Shop\n    folder: .\n`;
      const created = yield* apply(app, withRoutine);
      const refused = yield* apply(app, `${without}    worktrees: true\n`, created.state);
      assert.strictEqual(refused.plan.refusals.length, 1);
      assert.deepStrictEqual(refused.applied, [], "a refusal stops every other change too");
      assert.strictEqual(app.tasks.length, 1);
      assert.isUndefined(app.projects[0]?.defaultThreadEnvMode);

      const lifted = yield* apply(
        app,
        `${withRoutine}        deletionProtection: false\n`,
        created.state,
      );
      assert.deepStrictEqual(lifted.plan.changes, []);
      const deleted = yield* apply(app, without, lifted.state);
      assert.strictEqual(deleted.failed, null);
      assert.strictEqual(app.tasks.length, 0);

      const open = yield* apply(
        app,
        `${HEAD}projects:\n  - name: Shop\n    folder: .\n    deletionProtection: false\n`,
        deleted.state,
      );
      const gone = yield* apply(app, HEAD, open.state);
      assert.strictEqual(gone.failed, null);
      assert.isNotNull(app.projects[0]?.deletedAt);
      assert.deepStrictEqual(gone.state.resources, {});
    }),
  );

  it.effect("stops at the first failure, records what ran, and converges on a re-run", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      app.offeredTools.set("github", ["search_issues"]);
      app.failNext.set("schedule_task", "The app refused the routine.");
      const first = yield* apply(app, FULL);
      assert.strictEqual(first.failed?.reason, "The app refused the routine.");
      assert.include(first.failed?.change.label ?? "", "Disk watch");
      assert.strictEqual(first.remaining.length, 1);
      assert.strictEqual(app.tasks.length, 0);
      assert.isDefined(first.state.resources[`project:${ROOT}`]?.id);

      const second = yield* apply(app, FULL, first.state);
      assert.strictEqual(second.failed, null);
      assert.deepStrictEqual(
        second.plan.changes.map((change) => change.label),
        ['routine "Disk watch" in Shop', 'routine "PR review" in Shop'],
      );
      assert.strictEqual(app.tasks.length, 2);
    }),
  );

  it.effect("says which tools a connection does not offer instead of half-allowing", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      app.offeredTools.set("github", ["create_issue"]);
      const result = yield* apply(app, FULL);
      assert.include(result.failed?.reason ?? "", "does not offer search_issues");
    }),
  );

  it.effect("turns a removed connection off and a project's own track back to the machine's", () =>
    Effect.gen(function* () {
      const app = makeFakeApp();
      app.offeredTools.set("github", ["search_issues"]);
      const first = yield* apply(app, FULL);
      const trimmed = FULL.replace(
        /    tracks:\n      daily: \[gemini\/gemini-4-neon\]\n/u,
        "",
      ).replace(/    connections:\n(?: {6,}.*\n)+/u, "");
      const second = yield* apply(app, trimmed, first.state);
      assert.strictEqual(second.failed, null, second.failed?.reason);
      const projectId = String(app.projects[0]?.id);
      assert.strictEqual(app.connections.get(projectId)?.[0]?.status, "revoked");
      assert.deepStrictEqual(app.settings.projectSettingsOverrides, {});
      const third = yield* apply(app, trimmed, second.state);
      assert.deepStrictEqual(third.plan.changes, []);
    }),
  );
});

describe("the app's data in the manifest's terms", () => {
  it("reads and writes model selections, with off as an option's absence", () => {
    const row = rowOfSelection({
      instanceId: "codex",
      model: "gpt-6.2",
      options: [
        { id: "ultracode", value: false },
        { id: "reasoningEffort", value: "high" },
      ],
    });
    assert.deepStrictEqual(row, trackRow("codex/gpt-6.2", { reasoningEffort: "high" }));
    assert.deepStrictEqual(
      rowOfSelection({ provider: "codex", model: "gpt-6.2" })?.model,
      "codex/gpt-6.2",
    );
    assert.deepStrictEqual(
      selectionOfRow(trackRow("openrouter/meta/llama-4", { ultracode: true })),
      {
        instanceId: "openrouter",
        model: "meta/llama-4",
        options: [{ id: "ultracode", value: true }],
      },
    );
    assert.strictEqual(rowOfSelection({ model: "gpt-6.2" }), null);
  });

  it("keeps a project's other settings when it changes one track", () => {
    const patch = tracksPatch(
      { type: "tracks", scope: ROOT, set: { complex: [] }, clear: ["daily", "review"] },
      {
        id: "project-1",
        current: {
          modelLanes: { routine: [{ instanceId: "codex", model: "gpt-6.2" }] },
          adversarialReview: { reviewers: [], tier: "frontier" },
        },
      },
    );
    assert.deepStrictEqual(patch, {
      projectSettingsOverrideChanges: {
        "project-1": {
          set: { modelLanes: { complex: [] }, adversarialReview: { tier: "frontier" } },
        },
      },
    });
  });

  it("keeps the Complex flags, and makes a config Complex list never empty by choice", () => {
    const fable = { instanceId: "claudeAgent", model: "claude-fable-5-2" };
    const sol = { instanceId: "codex", model: "gpt-6.1-sol" };
    const machine = {
      modelLanes: { complex: [], routine: [], complexEmpty: true, complexFallsBackToDaily: false },
    };
    // Setting Daily sends the flags back as they are.
    assert.deepStrictEqual(
      tracksPatch(
        {
          type: "tracks",
          scope: ROOT,
          set: { daily: [trackRow("codex/gpt-6.1-sol", {})] },
          clear: [],
        },
        null,
        machine,
      ),
      {
        modelLanes: {
          complex: [],
          routine: [sol],
          complexEmpty: true,
          complexFallsBackToDaily: false,
        },
      },
    );
    // Setting Complex, even to [], is the built-in order or a list; the switch stays.
    assert.deepStrictEqual(
      tracksPatch({ type: "tracks", scope: ROOT, set: { complex: [] }, clear: [] }, null, machine),
      {
        modelLanes: {
          complex: [],
          routine: [],
          complexEmpty: false,
          complexFallsBackToDaily: false,
        },
      },
    );
    // A project's mark goes with the Complex list the operation drops; its switch stays.
    assert.deepStrictEqual(
      tracksPatch(
        { type: "tracks", scope: ROOT, set: {}, clear: ["complex"] },
        {
          id: "project-1",
          current: {
            modelLanes: { complex: [], complexEmpty: true, complexFallsBackToDaily: false },
          },
        },
      ),
      {
        projectSettingsOverrideChanges: {
          "project-1": { set: { modelLanes: { complexFallsBackToDaily: false } } },
        },
      },
    );
    assert.deepStrictEqual(
      tracksPatch(
        {
          type: "tracks",
          scope: ROOT,
          set: { complex: [trackRow("claudeAgent/claude-fable-5-2", {})] },
          clear: [],
        },
        { id: "project-1", current: { modelLanes: { complex: [], complexEmpty: true } } },
      ),
      {
        projectSettingsOverrideChanges: {
          "project-1": { set: { modelLanes: { complex: [fable] } } },
        },
      },
    );
  });
});
