import { describe, expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import * as routineDraft from "./scheduledTaskDraft";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  type ProjectWorkspaceSettings,
  EnvironmentId,
  type ServerConfig,
  ProviderInstanceId,
  ProjectId,
  ScheduledTaskId,
  type ScheduledTask,
} from "@specweave-studio/contracts";
import {
  scheduledTaskDefaultModel,
  scheduledTaskProjectForScope,
  createDraft,
  editDraft,
  DEFAULT_SCHEDULE,
  hasScheduledTaskDraftChanges,
  scheduleDraftForTask,
  scheduleFromDraft,
} from "./scheduledTaskDraft";

describe("scheduleDraftForTask", () => {
  it("opens legacy sub-minute schedules at the writable minimum", () => {
    const draft = scheduleDraftForTask({ schedule: { type: "interval", everyMs: 30_000 } });
    expect(draft.intervalMinutes).toBe("1");
    expect(scheduleFromDraft(draft)).toEqual({ type: "interval", everyMs: 60_000 });
  });

  it("preserves valid fractional-minute schedules through an edit", () => {
    const schedule = { type: "interval" as const, everyMs: 65_000 };
    expect(scheduleFromDraft(scheduleDraftForTask({ schedule }))).toEqual(schedule);
  });

  it("round-trips a webhook schedule without a signature", () => {
    const draft = scheduleDraftForTask({ schedule: { type: "webhook", signature: null } });
    expect(draft.mode).toBe("webhook");
    expect(scheduleFromDraft(draft)).toEqual({
      type: "webhook",
      signature: null,
      maxDeliveryAgeMinutes: null,
    });
  });

  it("round-trips a webhook max age and treats blank input as no limit", () => {
    const draft = scheduleDraftForTask({
      schedule: { type: "webhook", signature: null, maxDeliveryAgeMinutes: 45 },
    });
    expect(draft.maxDeliveryAgeMinutes).toBe("45");
    expect(scheduleFromDraft(draft)).toMatchObject({ maxDeliveryAgeMinutes: 45 });
    // An invalid limit is an invalid schedule, never a silently removed one.
    expect(scheduleFromDraft({ ...draft, maxDeliveryAgeMinutes: "1.5" })).toBeNull();
    expect(scheduleFromDraft({ ...draft, maxDeliveryAgeMinutes: "0" })).toBeNull();
    expect(scheduleFromDraft({ ...draft, maxDeliveryAgeMinutes: "" })).toMatchObject({
      maxDeliveryAgeMinutes: null,
    });
  });

  it("keeps a GitHub guard configured elsewhere on save", () => {
    const signature = {
      header: "x-hub-signature-256",
      encoding: "hex",
      prefix: "sha256=",
    } as const;
    const github = {
      repositories: ["anton-abyzov/specwithcode"],
      authors: ["anton-abyzov"],
      cooldownMinutes: null,
    };
    const saved = scheduleFromDraft(
      scheduleDraftForTask({ schedule: { type: "webhook", signature, github } }),
    );
    expect(saved).toEqual({ type: "webhook", signature, maxDeliveryAgeMinutes: null, github });
  });

  it("keeps a webhook signature on save without sending a secret", () => {
    const signature = {
      header: "x-hub-signature-256",
      encoding: "hex" as const,
      prefix: "sha256=",
    };
    const saved = scheduleFromDraft(
      scheduleDraftForTask({ schedule: { type: "webhook", signature } }),
    );
    expect(saved).toEqual({ type: "webhook", signature, maxDeliveryAgeMinutes: null });
    expect(saved?.type === "webhook" && saved.signature && "secret" in saved.signature).toBe(false);
  });
});

describe("routine cadences mobile does not edit", () => {
  it("saves a manual, monthly or one-time cadence back unchanged", () => {
    for (const schedule of [
      { type: "manual" },
      { type: "monthly", dayOfMonth: 2, timeOfDay: "09:00" },
      { type: "once", at: "2026-10-22T11:03:00.000Z" },
    ] as const) {
      const draft = scheduleDraftForTask({ schedule } as never);
      expect(draft.mode).toBe("kept");
      expect(scheduleFromDraft(draft)).toEqual(schedule);
      // Picking another mode replaces it.
      expect(scheduleFromDraft({ ...draft, mode: "interval" })).toEqual({
        type: "interval",
        everyMs: 900_000,
      });
    }
  });
});

describe("hasScheduledTaskDraftChanges", () => {
  it("leaves an untouched form clean and clears changes when edits are reverted", () => {
    const initial = createDraft(null, null);
    const edited = { ...initial, prompt: "Review open issues" };
    expect(hasScheduledTaskDraftChanges(initial, createDraft(null, null))).toBe(false);
    expect(hasScheduledTaskDraftChanges(initial, edited)).toBe(true);
    expect(hasScheduledTaskDraftChanges(initial, { ...edited, prompt: initial.prompt })).toBe(
      false,
    );
  });

  it("keeps invalid, unsaved schedule input dirty", () => {
    const initial = createDraft(null, null);
    expect(
      hasScheduledTaskDraftChanges(initial, {
        ...initial,
        schedule: { ...initial.schedule, weekdays: [] },
      }),
    ).toBe(true);
  });

  it("does not warn after deselecting and reselecting the same weekdays", () => {
    const initial = createDraft(null, null);
    expect(
      hasScheduledTaskDraftChanges(initial, {
        ...initial,
        schedule: { ...initial.schedule, weekdays: [2, 3, 4, 5, 1] },
      }),
    ).toBe(false);
  });

  it("detects changes from the branch and model pickers", () => {
    const initial = createDraft(null, {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
      options: [
        { id: "effort", value: "high" },
        { id: "fastMode", value: false },
      ],
    });
    expect(hasScheduledTaskDraftChanges(initial, { ...initial, baseRef: "release" })).toBe(true);
    expect(hasScheduledTaskDraftChanges(initial, { ...initial, startFromOrigin: false })).toBe(
      true,
    );
    expect(
      hasScheduledTaskDraftChanges(initial, {
        ...initial,
        modelSelection: {
          ...initial.modelSelection!,
          options: [
            { id: "fastMode", value: false },
            { id: "effort", value: "high" },
          ],
        },
      }),
    ).toBe(false);
    expect(
      hasScheduledTaskDraftChanges(initial, {
        ...initial,
        modelSelection: {
          ...initial.modelSelection!,
          options: [
            { id: "effort", value: "low" },
            { id: "fastMode", value: false },
          ],
        },
      }),
    ).toBe(true);
  });
});

describe("scheduleFromDraft", () => {
  it("rejects an empty day selection rather than silently scheduling every day", () => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, weekdays: [] })).toBeNull();
  });

  it("accepts a selected local time and sorts weekdays", () => {
    expect(
      scheduleFromDraft({ ...DEFAULT_SCHEDULE, timeOfDay: "18:30", weekdays: [5, 1] }),
    ).toEqual({
      type: "fixed_time",
      timeOfDay: "18:30",
      weekdays: [1, 5],
    });
  });

  it("stores every day without a weekday restriction", () => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, weekdays: [1, 2, 3, 4, 5, 6, 0] })).toEqual({
      type: "fixed_time",
      timeOfDay: "09:00",
    });
  });

  it("does not add a missing run day when an existing schedule contains duplicates", () => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, weekdays: [1, 2, 3, 4, 5, 6, 6] })).toEqual({
      type: "fixed_time",
      timeOfDay: "09:00",
      weekdays: [1, 2, 3, 4, 5, 6],
    });
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, weekdays: [0, 1, 2, 3, 4, 5, 6, 6] })).toEqual({
      type: "fixed_time",
      timeOfDay: "09:00",
    });
  });

  it.each([-1, 7, 1.5, NaN])(
    "rejects invalid weekday %s instead of scheduling every day",
    (day) => {
      expect(
        scheduleFromDraft({ ...DEFAULT_SCHEDULE, weekdays: [0, 1, 2, 3, 4, 5, day] }),
      ).toBeNull();
    },
  );

  it("rejects malformed times and sub-minute intervals", () => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, timeOfDay: "25:00" })).toBeNull();
    expect(
      scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes: "0" }),
    ).toBeNull();
    expect(
      scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes: "15" }),
    ).toEqual({
      type: "interval",
      everyMs: 900_000,
    });
  });

  it.each([
    ["1.5", 90_000],
    ["1000001", 60_000_060_000],
    [String(60_001 / 60_000), 60_001],
    [String(65_000 / 60_000), 65_000],
    [String(123_456 / 60_000), 123_456],
  ])("preserves a valid %s minute interval when saving", (intervalMinutes, everyMs) => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes })).toEqual({
      type: "interval",
      everyMs,
    });
  });

  it.each(["NaN", "Infinity", "9007199254740991", "0.5"])(
    "rejects intervals that cannot be written as safe whole milliseconds: %s",
    (intervalMinutes) => {
      expect(
        scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes }),
      ).toBeNull();
    },
  );
});

const legacyTask: ScheduledTask = {
  id: ScheduledTaskId.make("legacy-task"),
  title: "Review issues",
  prompt: "Review open issues",
  enabled: true,
  schedule: { type: "interval", everyMs: 60_000 },
  projectId: ProjectId.make("project"),
  threadId: null,
  workspaceStrategy: { type: "worktree", baseRef: "release" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

describe("editing scheduled task branch settings", () => {
  it("keeps an omitted origin flag on the local base branch", () => {
    const draft = editDraft(legacyTask);
    expect(draft.baseRef).toBe("release");
    expect(draft.startFromOrigin).toBe(false);
  });

  it.each([true, false])("preserves an explicit origin flag of %s", (startFromOrigin) => {
    const draft = editDraft({
      ...legacyTask,
      workspaceStrategy: { type: "worktree", baseRef: "release", startFromOrigin },
    });
    expect(draft.startFromOrigin).toBe(startFromOrigin);
  });
});

it("continues to default newly created tasks to origin", () => {
  expect(createDraft(null, null).startFromOrigin).toBe(true);
});

it("defaults newly created tasks to the project folder, keeping worktree a choice", () => {
  const draft = createDraft(null, null);
  expect(draft.workspace).toBe("root");
  expect(hasScheduledTaskDraftChanges(draft, { ...draft, workspace: "worktree" })).toBe(true);
});

describe("scheduled task model defaults", () => {
  const instanceId = ProviderInstanceId.make("codex");
  const projectId = ProjectId.make("project");
  const environmentSelection = {
    instanceId,
    model: "environment-model",
    options: [{ id: "reasoning", value: "high" }],
  };
  const projectSelection = { instanceId, model: "project-model" };
  const config = {
    settings: { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: environmentSelection },
    providers: [
      {
        instanceId,
        driver: "codex",
        displayName: "Codex",
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        models: [
          { slug: "first-model", name: "First", isCustom: false, capabilities: null },
          {
            slug: "catalog-default",
            name: "Default",
            isDefault: true,
            isCustom: false,
            capabilities: null,
          },
          { slug: "environment-model", name: "Environment", isCustom: false, capabilities: null },
          { slug: "project-model", name: "Project", isCustom: false, capabilities: null },
        ],
      },
    ],
  } as unknown as ServerConfig;
  const resolve = scheduledTaskDefaultModel;
  it("uses the environment default with its provider options", () => {
    expect(resolve(config, { id: projectId })).toEqual(environmentSelection);
  });
  it("prefers the project's configured model", () => {
    expect(resolve(config, { id: projectId, defaultModelSelection: projectSelection })).toEqual(
      projectSelection,
    );
    expect(
      resolve(
        {
          ...config,
          settings: {
            ...config.settings,
            projectSettingsOverrides: {
              [projectId]: { defaultModelSelection: projectSelection },
            },
          },
        },
        { id: projectId },
      ),
    ).toEqual(projectSelection);
  });
  it("uses the advertised default instead of catalog order when no default is configured", () => {
    expect(
      resolve({ ...config, settings: { ...config.settings, defaultModelSelection: null } }, null),
    ).toEqual({ instanceId, model: "catalog-default" });
  });
  it("falls back to the environment default when the project provider is unavailable", () => {
    expect(
      resolve(config, {
        id: projectId,
        defaultModelSelection: {
          instanceId: ProviderInstanceId.make("unavailable"),
          model: "missing",
        },
      }),
    ).toEqual(environmentSelection);
  });
  it("does not choose an implicit model on a disabled provider", () => {
    expect(
      resolve(
        {
          ...config,
          providers: config.providers.map((provider) => ({ ...provider, enabled: false })),
        },
        null,
      ),
    ).toBeNull();
  });
});

describe("routine project defaults within retained Settings scope", () => {
  const environmentId = EnvironmentId.make("a");
  const makeProject = (id: string, workspaceSettings: Partial<ProjectWorkspaceSettings> = {}) => ({
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot: `/work/${id}`,
    workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, ...workspaceSettings },
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-10-25T00:00:00Z",
    updatedAt: "2026-10-25T00:00:00Z",
  });
  it.each([{ archived: true }, { origin: "automated" }, { temporarySessionId: "check" }])(
    "retains inactive App rather than defaulting its scoped routine to Billing: %o",
    (settings) => {
      const app = makeProject("app", settings);
      const billing = makeProject("billing");
      const scope = { members: [{ project: app }] };
      expect(scheduledTaskProjectForScope([app, billing], environmentId, scope, () => null)).toBe(
        app,
      );
      expect(scheduledTaskProjectForScope([app, billing], environmentId, null, () => null)).toBe(
        billing,
      );
      expect(scheduledTaskProjectForScope([billing], environmentId, scope, () => null)).toBeNull();
      expect(
        scheduledTaskProjectForScope([billing], environmentId, undefined, () => null),
      ).toBeNull();
    },
  );
  it("prefers an eligible member in the selected scope over an inactive member", () => {
    const old = makeProject("old", { archived: true });
    const live = makeProject("live");
    expect(
      scheduledTaskProjectForScope(
        [old, live],
        environmentId,
        { members: [{ project: old }, { project: live }] },
        () => null,
      ),
    ).toBe(live);
  });
});

describe("what a routine change says it was made on", () => {
  // Looked up by name: a build without it sends nothing, and must fail here, not at import.
  const seen = (task: ScheduledTask | null) =>
    (
      (routineDraft as Record<string, unknown>).routineSeen as
        | ((task: ScheduledTask | null) => unknown)
        | undefined
    )?.(task);
  const copy: ScheduledTask = { ...legacyTask, revision: 7, definitionHash: "shown-at-open" };

  it("sends the revision and the definition the row showed", () => {
    expect(seen(copy)).toEqual({ expectedRevision: 7, expectedDefinition: "shown-at-open" });
  });

  it("sends neither for a new routine or one that shows none", () => {
    expect(seen(null)).toEqual({});
    expect(seen(legacyTask)).toEqual({});
  });

  it("keeps what the form opened on, whatever the list shows later", () => {
    const draft = editDraft(copy);
    const later: ScheduledTask = { ...copy, revision: 8, definitionHash: "shown-later" };
    expect(later.definitionHash).not.toBe(draft.task?.definitionHash);
    expect(seen(draft.task)).toEqual({ expectedRevision: 7, expectedDefinition: "shown-at-open" });
  });
});

describe("the routines screen", () => {
  const screen = readFileSync(
    new URL("./SettingsScheduledTasksRouteScreen.tsx", import.meta.url),
    "utf8",
  );
  const helper = (name: string) =>
    (routineDraft as Record<string, unknown>)[name] as
      | ((...args: ReadonlyArray<unknown>) => unknown)
      | undefined;
  const copy: ScheduledTask = { ...legacyTask, revision: 7, definitionHash: "shown-at-open" };

  it("builds a toggle and a delete from the row, with what the row showed", () => {
    expect(helper("routineToggleInput")?.(copy)).toEqual({
      id: copy.id,
      enabled: !copy.enabled,
      expectedRevision: 7,
      expectedDefinition: "shown-at-open",
    });
    expect(helper("routineDeleteInput")?.(copy)).toEqual({
      id: copy.id,
      expectedRevision: 7,
      expectedDefinition: "shown-at-open",
    });
  });

  it("sends a toggle, a delete and a save only as those helpers build them", () => {
    expect(screen).toContain("setEnabled({ environmentId, input: routineToggleInput(task) })");
    expect(screen).toContain("remove({ environmentId, input: routineDeleteInput(task) })");
    expect(screen).toContain("...routineSeen(draft.task),");
    // No other place in the screen writes one of these inputs by hand.
    expect(screen).not.toMatch(/(setEnabled|remove)\(\{[^)]*input: \{/);
    expect(screen.match(/setEnabled\(\{/g)).toHaveLength(1);
    expect(screen.match(/remove\(\{/g)).toHaveLength(1);
    expect(screen.match(/await upsert\(/g)).toHaveLength(1);
  });
});
