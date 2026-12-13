import { assert, describe, it } from "@effect/vitest";

import { exportWorkspace } from "./exportManifest.ts";
import { parseManifest, printManifest } from "./manifest.ts";
import { type LiveWorkspaceSnapshot } from "./model.ts";
import { type Plan, buildPlan, formatPlan, planBlocked, planJson, targetRefusal } from "./plan.ts";
import {
  ROOT,
  checksOf,
  desiredOf,
  liveConnection,
  liveOf,
  liveProject,
  liveRoutine,
  location,
} from "./plan.testkit.ts";
import {
  type WorkspaceState,
  emptyState,
  printState,
  projectKey,
  readState,
  routineKey,
  withEntries,
  withoutKeys,
} from "./state.ts";

const HEAD = "version: 1\ntarget:\n  environmentId: env-1\n";

const plan = (
  text: string,
  live: LiveWorkspaceSnapshot,
  state: WorkspaceState = emptyState("env-1"),
  checks = checksOf(),
) => buildPlan({ desired: desiredOf(text), live, state, checks });

/** The state `apply` would leave after running every change of a plan. */
const stateAfter = (state: WorkspaceState, result: Plan): WorkspaceState => {
  let next = withoutKeys(withEntries(state, result.adopt), result.forget);
  for (const change of result.changes) {
    if (change.record !== undefined) {
      next = withEntries(next, { [change.record.key]: change.record.entry });
    }
    if (change.forget !== undefined) next = withoutKeys(next, change.forget);
  }
  return next;
};

const labels = (result: Plan) => result.changes.map((change) => `${change.action} ${change.label}`);

const SHOP = `${HEAD}projects:
  - name: Shop
    folder: .
`;

describe("plan", () => {
  it("creates what the app lacks, in an order that works", () => {
    const result = plan(
      `${HEAD}tracks:
  daily: [codex/gpt-6.2]
projects:
  - name: Shop
    folder: .
    worktrees: true
    connections:
      - id: github
        command: npx
        env:
          GITHUB_TOKEN: env:GH
    routines:
      - name: Disk watch
        prompt: Check the disk
        every: 30m
`,
      liveOf(),
    );
    assert.deepStrictEqual(labels(result), [
      "update this machine's model tracks",
      'create project "Shop"',
      'create connection "github" in Shop',
      'create routine "Disk watch" in Shop',
    ]);
    assert.isFalse(planBlocked(result));
  });

  it("reports no changes when the app already matches, and adopts what it found", () => {
    const live = liveOf({
      projects: [liveProject({ routines: [liveRoutine()] })],
    });
    const result = plan(
      `${SHOP}    worktrees: true
    routines:
      - name: Disk watch
        prompt: Check the disk
        every: 30m
`,
      live,
    );
    assert.deepStrictEqual(result.changes, []);
    assert.deepStrictEqual(result.adopt[routineKey(ROOT, "Disk watch")], {
      deletionProtection: true,
      id: "routine-1",
    });
    assert.include(formatPlan(result, { file: "workspace.yaml" }), "No changes.");
  });

  it("shows each field that differs", () => {
    const live = liveOf({
      projects: [liveProject({ name: "Old shop", worktrees: false, routines: [liveRoutine()] })],
    });
    const result = plan(
      `${SHOP}    worktrees: true
    routines:
      - name: Disk watch
        prompt: Check the disk and the logs
        every: 1h
        enabled: false
        model: codex/gpt-6.2
`,
      live,
    );
    const text = formatPlan(result, { file: "workspace.yaml" });
    assert.include(text, '~ project "Old shop"');
    assert.include(text, "name: Old shop -> Shop");
    assert.include(text, "worktrees on");
    assert.include(text, "prompt: changed");
    assert.include(text, "trigger: every 30m -> every 1h");
    assert.include(text, "turned off");
    assert.include(text, "model: the thread's model -> codex/gpt-6.2");
    assert.include(text, "Plan: 0 to create, 2 to change, 0 to delete.");
  });

  it("treats equal triggers written differently as equal", () => {
    const live = liveOf({
      projects: [
        liveProject({
          routines: [
            liveRoutine({ trigger: { type: "once", at: "2027-01-15T14:00:00.000Z" } }),
            liveRoutine({
              id: "routine-2",
              name: "Daily",
              trigger: { type: "fixed_time", timeOfDay: "09:30", weekdays: [0, 1, 2, 3, 4, 5, 6] },
            }),
          ],
        }),
      ],
    });
    const result = plan(
      `${SHOP}    routines:
      - name: Disk watch
        prompt: Check the disk
        once: 2027-01-15T09:00:00-05:00
      - name: Daily
        prompt: Check the disk
        at: "09:30"
`,
      live,
    );
    assert.deepStrictEqual(result.changes, []);
  });
});

describe("target guard", () => {
  it("refuses a file for another machine and plans nothing", () => {
    const result = plan(SHOP, liveOf({ environmentId: "env-2" }));
    assert.deepStrictEqual(result.changes, []);
    assert.isTrue(planBlocked(result));
    assert.strictEqual(result.errors[0]?.path, "target");
    assert.include(result.errors[0]?.message ?? "", "env-1");
    assert.include(result.errors[0]?.message ?? "", "env-2");
  });

  it("lets the literal unchecked through and says so every time", () => {
    assert.strictEqual(targetRefusal("unchecked", "env-2"), null);
    const result = plan(
      "version: 1\ntarget: unchecked\nprojects:\n  - name: Shop\n    folder: .\n",
      liveOf({ environmentId: "env-2", projects: [liveProject()] }),
    );
    assert.isFalse(planBlocked(result));
    assert.isTrue(
      result.notes.some((note) => note.includes("unchecked") && note.includes("env-2")),
    );
  });
});

describe("two-step deletion", () => {
  const withRoutine = `${SHOP}    routines:
      - name: Disk watch
        prompt: Check the disk
        every: 30m
`;
  const unprotected = `${withRoutine}        deletionProtection: false
`;
  const live = liveOf({ projects: [liveProject({ routines: [liveRoutine()] })] });

  it("never deletes what no apply managed", () => {
    const result = plan(SHOP, live);
    assert.deepStrictEqual(result.changes, []);
    assert.deepStrictEqual(result.refusals, []);
    assert.isTrue(result.notes.some((note) => note.includes("not in the file and left alone")));
  });

  it("refuses to delete a protected routine and stops the whole run", () => {
    const managed = stateAfter(emptyState("env-1"), plan(withRoutine, live));
    const result = plan(
      `${HEAD}tracks:\n  daily: [codex/gpt-6.2]\nprojects:\n  - name: Shop\n    folder: .\n`,
      live,
      managed,
    );
    assert.strictEqual(result.refusals.length, 1);
    assert.include(result.refusals[0]?.message ?? "", "deletionProtection: false");
    assert.isTrue(planBlocked(result));
    assert.isFalse(result.changes.some((change) => change.action === "delete"));
  });

  it("deletes only after an apply recorded the entry as unprotected", () => {
    const managed = stateAfter(emptyState("env-1"), plan(withRoutine, live));
    const stepOne = plan(unprotected, live, managed);
    assert.deepStrictEqual(stepOne.changes, [], "lifting protection changes nothing in the app");
    const lifted = stateAfter(managed, stepOne);
    assert.strictEqual(lifted.resources[routineKey(ROOT, "Disk watch")]?.deletionProtection, false);
    const stepTwo = plan(SHOP, live, lifted);
    assert.deepStrictEqual(labels(stepTwo), ['delete routine "Disk watch" in Shop']);
    assert.isFalse(planBlocked(stepTwo));
    const after = stateAfter(lifted, stepTwo);
    assert.isUndefined(after.resources[routineKey(ROOT, "Disk watch")]);
  });

  it("protects projects the same way, and deletes a project after what it holds", () => {
    const managed = stateAfter(emptyState("env-1"), plan(withRoutine, live));
    const refused = plan(HEAD, live, managed);
    assert.strictEqual(refused.refusals.length, 1);
    assert.include(refused.refusals[0]?.message ?? "", 'project "Shop"');

    const open = withEntries(managed, {
      [projectKey(ROOT)]: { id: "project-1", deletionProtection: false },
    });
    const allowed = plan(HEAD, live, open);
    assert.deepStrictEqual(labels(allowed), ['delete project "Shop"']);
    const after = stateAfter(open, allowed);
    assert.deepStrictEqual(after.resources, {});
  });

  it("forgets a managed resource someone already removed by hand", () => {
    const managed = stateAfter(emptyState("env-1"), plan(withRoutine, live));
    const result = plan(SHOP, liveOf({ projects: [liveProject()] }), managed);
    assert.deepStrictEqual(result.changes, []);
    assert.deepStrictEqual(result.refusals, []);
    assert.deepStrictEqual(result.forget, [routineKey(ROOT, "Disk watch")]);
  });

  it("reads damaged or foreign state as empty, which deletes nothing", () => {
    assert.deepStrictEqual(readState("{not json", "env-1"), emptyState("env-1"));
    const other = printState(
      withEntries(emptyState("env-2"), { [projectKey(ROOT)]: { deletionProtection: false } }),
    );
    assert.deepStrictEqual(readState(other, "env-1"), emptyState("env-1"));
    const own = withEntries(emptyState("env-1"), {
      [projectKey(ROOT)]: {
        id: "project-1",
        deletionProtection: false,
        secrets: { signature: { secretRef: "env:S", secretVersion: 2 } },
      },
    });
    assert.deepStrictEqual(readState(printState(own), "env-1"), own);
  });
});

describe("secrets by reference", () => {
  const hook = (reference: string) => `${SHOP}    routines:
      - name: Hook
        prompt: Go
        webhook:
          signature:
            header: x-signature
            ${reference}
`;
  const signed = liveRoutine({
    name: "Hook",
    prompt: "Go",
    trigger: {
      type: "webhook",
      signature: { header: "x-signature", encoding: "hex", prefix: "" },
      maxDeliveryAgeMinutes: null,
      github: null,
    },
    signatureSecretSet: true,
  });
  const live = liveOf({ projects: [liveProject({ routines: [signed] })] });

  it("adopts a secret the app already holds without reading it", () => {
    const result = plan(
      hook("secretRef: env:HOOK"),
      live,
      emptyState("env-1"),
      checksOf({
        secretAvailable: () => false,
      }),
    );
    assert.deepStrictEqual(result.changes, []);
    assert.deepStrictEqual(result.errors, []);
  });

  it("writes it again when the reference or its version changes", () => {
    const first = plan(hook("secretRef: env:HOOK"), live);
    const state = stateAfter(emptyState("env-1"), first);
    for (const changed of [
      "secretRef: env:HOOK_2",
      "secretRef: env:HOOK\n            secretVersion: 2",
    ]) {
      const result = plan(hook(changed), live, state);
      assert.strictEqual(result.changes.length, 1);
      const [change] = result.changes;
      assert.isTrue(change?.operation.type === "routine.update" && change.operation.writeSecret);
      assert.isTrue(change?.details.some((line) => line.includes("the value is never shown")));
    }
  });

  it("fails the plan when a secret a write needs cannot be read", () => {
    const result = plan(
      hook("secretRef: env:MISSING"),
      liveOf({ projects: [liveProject()] }),
      emptyState("env-1"),
      checksOf({ secretAvailable: () => false }),
    );
    assert.isTrue(planBlocked(result));
    assert.strictEqual(
      result.errors[0]?.path,
      "projects[0].routines[0].webhook.signature.secretRef",
    );
    assert.include(result.errors[0]?.message ?? "", "env:MISSING");
  });

  it("writes a connection's variables on create and never puts a value in the plan", () => {
    const result = plan(
      `${SHOP}    connections:
      - id: github
        command: npx
        env:
          GITHUB_TOKEN: env:GH
`,
      liveOf({ projects: [liveProject()] }),
    );
    const [change] = result.changes;
    assert.isTrue(
      change?.operation.type === "connection.save" &&
        change.operation.writeEnv.join() === "GITHUB_TOKEN",
    );
    const everything = JSON.stringify([planJson(result), formatPlan(result, { file: "f" })]);
    assert.include(everything, "env:GH");
  });
});

describe("wiring checks", () => {
  it("names the entry for each broken reference", () => {
    const result = plan(
      `${HEAD}tracks:
  daily: [grok/grok-5, codex/gpt-6.2, codex/gpt-6.2]
projects:
  - name: Shop
    folder: .
    skills: [missing-skill]
    connections:
      - id: github
        command: npx
        allowedTools: [delete_everything]
      - id: github
        command: npx
    routines:
      - name: Same
        prompt: Go
        manual: true
        model: forbidden/model-x
      - name: Same
        prompt: Go
        manual: true
      - name: Guarded
        prompt: Go
        webhook:
          github:
            repositories: [acme/shop]
            authors: [octocat]
      - name: Past
        prompt: Go
        once: 2020-01-01T00:00:00Z
  - name: New
    folder: /work/new
`,
      liveOf({
        webhooksReachable: false,
        projects: [liveProject({ connections: [liveConnection({ envKeys: [] })] })],
      }),
      emptyState("env-1"),
      checksOf({
        folderExists: (folder) => folder !== "/work/new",
        rules: {
          issues: [],
          modelRefusal: (model) =>
            model.startsWith("forbidden/") ? "not on the allowed list" : null,
          connectionRefusal: () => null,
        },
      }),
    );
    const errors = result.errors.map((issue) => `${issue.path}: ${issue.message}`);
    const warnings = result.warnings.map((issue) => `${issue.path}: ${issue.message}`);
    const has = (list: ReadonlyArray<string>, prefix: string) =>
      list.some((entry) => entry.startsWith(prefix));
    assert.isTrue(has(errors, 'tracks.daily[0]: names provider "grok"'), errors.join("\n"));
    assert.isTrue(has(errors, "tracks.daily[2]: repeats"), errors.join("\n"));
    assert.isTrue(has(errors, "projects[0].skills[0]:"), errors.join("\n"));
    assert.isTrue(has(errors, "projects[0].connections[1].id: repeats"), errors.join("\n"));
    assert.isTrue(has(errors, "projects[0].routines: has two routines named"), errors.join("\n"));
    assert.isTrue(has(errors, "projects[0].routines[0].model: names provider"), errors.join("\n"));
    assert.isTrue(
      has(errors, "projects[0].routines[0].model: is forbidden by the team rules"),
      errors.join("\n"),
    );
    assert.isTrue(has(errors, "projects[0].routines[2].webhook.github:"), errors.join("\n"));
    assert.isTrue(has(errors, "projects[1].folder:"), errors.join("\n"));
    assert.isTrue(has(warnings, "projects[0].routines[2].webhook:"), warnings.join("\n"));
    assert.isTrue(has(warnings, "projects[0].routines[3].once:"), warnings.join("\n"));
    assert.isTrue(
      has(warnings, "projects[0].connections[0].allowedTools[0]:"),
      warnings.join("\n"),
    );
    assert.isTrue(planBlocked(result));
  });

  it("lets warnings through", () => {
    const result = plan(
      `${SHOP}    routines:
      - name: Hook
        prompt: Go
        webhook: true
`,
      liveOf({ webhooksReachable: false, projects: [liveProject()] }),
    );
    assert.strictEqual(result.warnings.length, 1);
    assert.isFalse(planBlocked(result));
  });
});

describe("export", () => {
  const live = liveOf({
    tracks: {
      daily: [{ model: "codex/gpt-6.2", options: { ultracode: true } }],
      complex: [{ model: "claudeAgent/claude-opus-5-5", options: { reasoningEffort: "high" } }],
      review: [{ model: "gemini/gemini-4-neon", options: {} }],
    },
    skillInstallScope: "user",
    projects: [
      liveProject({
        tracks: { complex: [] },
        skills: ["sw-review"],
        connections: [liveConnection({ allowedTools: ["search_issues"] })],
        routines: [
          liveRoutine({ check: { command: "df -h", timeoutMs: 5_000 } }),
          liveRoutine({ id: "routine-2", name: "Twin", trigger: { type: "manual" } }),
          liveRoutine({
            id: "routine-3",
            name: "Twin",
            enabled: false,
            trigger: { type: "manual" },
          }),
          liveRoutine({
            id: "routine-4",
            name: "PR review",
            trigger: {
              type: "webhook",
              signature: { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" },
              maxDeliveryAgeMinutes: 30,
              github: { repositories: ["acme/shop"], authors: ["octocat"] },
            },
            signatureSecretSet: true,
            brief: { inputs: [{ label: "Repo", location: "." }], output: null, prepareOnly: false },
            model: { model: "codex/gpt-6.2", options: {} },
          }),
          liveRoutine({ id: "routine-5", name: "Bound", ownThread: false }),
        ],
      }),
      liveProject({ id: "project-2", name: "Elsewhere", folder: "/work/other" }),
    ],
  });
  const options = {
    root: ROOT,
    all: false,
    folderText: (root: string, folder: string) =>
      folder === root
        ? "."
        : folder.startsWith(`${root}/`)
          ? folder.slice(root.length + 1)
          : folder,
    isInside: (root: string, folder: string) => folder === root || folder.startsWith(`${root}/`),
  };

  it("round-trips: an export applied to the machine it came from changes nothing", () => {
    const exported = exportWorkspace(live, options);
    const text = printManifest(exported.workspace);
    const parsed = parseManifest(text, location);
    assert.isTrue(parsed.ok, text);
    if (!parsed.ok) return;
    const result = buildPlan({
      desired: parsed.workspace,
      live,
      state: emptyState("env-1"),
      // An export never needs a secret read: nothing is written.
      checks: checksOf({ secretAvailable: () => false }),
    });
    assert.deepStrictEqual(result.changes, [], formatPlan(result, { file: "f" }));
    assert.deepStrictEqual(result.errors, []);
    assert.deepStrictEqual(result.refusals, []);
    // And again from the state that apply leaves.
    const again = buildPlan({
      desired: parsed.workspace,
      live,
      state: stateAfter(emptyState("env-1"), result),
      checks: checksOf({ secretAvailable: () => false }),
    });
    assert.deepStrictEqual(again.changes, []);
  });

  it("writes references, relative folders and ids only where names collide", () => {
    const exported = exportWorkspace(live, options);
    const text = printManifest(exported.workspace);
    assert.include(text, "environmentId: env-1");
    assert.include(text, "folder: .");
    assert.notInclude(text, "/work/other");
    assert.include(text, "secretRef: env:WEBHOOK_SECRET_PR_REVIEW");
    assert.include(text, "GITHUB_TOKEN: env:GITHUB_TOKEN");
    assert.include(text, "id: routine-2");
    assert.include(text, "id: routine-3");
    assert.notInclude(text, "id: routine-1");
    assert.notInclude(text, "Bound");
    assert.isTrue(exported.notes.some((note) => note.includes("tied to one thread")));
    assert.isTrue(exported.notes.some((note) => note.includes("--all")));
  });

  it("includes every project with --all", () => {
    const exported = exportWorkspace(live, { ...options, all: true });
    assert.deepStrictEqual(
      exported.workspace.projects.map((project) => project.folderText),
      ["/work/other", "."],
    );
  });
});
