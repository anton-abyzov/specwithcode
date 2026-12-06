import { describe, expect, it } from "@effect/vitest";
import {
  type CardAnswerProvenance,
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  ScheduledTaskError,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as Google from "../integrations/google/GoogleAccountService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import {
  type BriefingSetupInput,
  briefingSetupStep,
  EARLY_BRIEFINGS_ENDED_AT,
  earlyBriefingReplacement,
  fullAccessBriefingDowngrade,
  runOnce,
} from "./AideBriefingSetup.ts";

const MODEL = { instanceId: "claudeAgent", model: "claude-opus-5-5" } as ModelSelection;
const aide = {
  projectId: "aide",
  createdAt: "2026-10-10T00:00:00.000Z",
  deletedAt: null,
  defaultModelSelection: MODEL,
  workspaceSettings: { kind: "personal" },
};
const code = { ...aide, projectId: "code", workspaceSettings: { kind: "code" } };

const base: BriefingSetupInput = {
  aideEnabled: true,
  projects: [code, aide],
  google: {
    email: "me@example.com",
    services: ["gmail", "calendar", "gmailDrafts"],
    projects: [{ projectId: "aide", services: ["gmail", "calendar", "gmailDrafts"] }],
    briefingSetUp: [],
  },
  tasks: [],
};

describe("briefingSetupStep", () => {
  it("sets up the briefing for the machine's assistant once it may read mail", () => {
    expect(briefingSetupStep(base)).toEqual({ kind: "create", projectId: "aide", model: MODEL });
    // Calendar alone is enough for a briefing.
    expect(
      briefingSetupStep({
        ...base,
        google: { ...base.google, projects: [{ projectId: "aide", services: ["calendar"] }] },
      }),
    ).toMatchObject({ kind: "create" });
  });

  it("only remembers a briefing the person already has", () => {
    expect(
      briefingSetupStep({
        ...base,
        tasks: [{ projectId: "aide", title: "Morning mail", prompt: "/proactive-briefing short" }],
      }),
    ).toEqual({ kind: "mark", projectId: "aide" });
  });

  it.each<[string, Partial<BriefingSetupInput>]>([
    ["Percy is off", { aideEnabled: false }],
    ["no account is connected", { google: { ...base.google, email: null } }],
    [
      "it was set up before for this account",
      {
        google: { ...base.google, briefingSetUp: ["aide"] },
      },
    ],
    [
      "the assistant may read only Drive",
      {
        google: { ...base.google, projects: [{ projectId: "aide", services: ["drive"] }] },
      },
    ],
    [
      "Google did not grant what the switch names",
      {
        google: { ...base.google, services: ["drive"] },
      },
    ],
    [
      "only a code project may read mail",
      {
        google: { ...base.google, projects: [{ projectId: "code", services: ["gmail"] }] },
      },
    ],
    ["there is no assistant", { projects: [code] }],
    [
      "the assistant is archived",
      {
        projects: [{ ...aide, workspaceSettings: { kind: "personal", archived: true } }],
      },
    ],
    ["the assistant has no model yet", { projects: [{ ...aide, defaultModelSelection: null }] }],
  ])("does nothing when %s", (_name, change) => {
    expect(briefingSetupStep({ ...base, ...change })).toBeNull();
  });
});

const harness = (
  tasks: BriefingSetupInput["tasks"],
  briefingSetUp: string[] = [],
  /** Who saved each routine, as its row records it; absent, no one. */
  savers: Record<string, CardAnswerProvenance> = {},
) => {
  const upserts: unknown[] = [];
  const upsertOptions: unknown[] = [];
  const deleted: string[] = [];
  const marked: string[] = [];
  const layer = Layer.mergeAll(
    Layer.mock(ServerSettings.ServerSettingsService)({
      getSettings: Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, aideEnabled: true }),
    }),
    Layer.mock(Google.GoogleAccountService)({
      briefingState: Effect.sync(() => ({
        ...base.google,
        briefingSetUp: [...briefingSetUp, ...marked],
      })) as never,
      markBriefingSetUp: (projectId) => Effect.sync(() => void marked.push(projectId)),
    }),
    Layer.mock(ProjectStore.ProjectStoreV2)({
      list: () => Effect.succeed([code, aide] as never),
    }),
    Layer.mock(ScheduledTaskService)({
      list: () => Effect.succeed({ tasks } as never),
      findWithSaver: (id) =>
        Effect.sync(() => {
          const task = tasks.find((entry) => (entry as { id?: string }).id === id);
          return task === undefined ? null : ({ task, savedBy: savers[id] } as never);
        }),
      upsert: (input, options) =>
        Effect.sync(() => {
          upserts.push(input);
          upsertOptions.push(options);
          return { task: {} } as never;
        }),
      delete: (input) =>
        Effect.sync(() => {
          deleted.push(input.id);
          return { id: input.id } as never;
        }),
      // As the scheduler does it in one write: decided on the row as it is now.
      replaceUnchanged: (id, decide) =>
        Effect.gen(function* () {
          const byId = (wanted: string) =>
            (tasks.find((entry) => (entry as { id?: string }).id === wanted) ?? null) as never;
          const fresh = byId(id);
          if (fresh === null) return "left" as const;
          const step = yield* decide({ task: fresh, savedBy: savers[id] }, (other) =>
            Effect.succeed(byId(other)),
          );
          if (step === null) return "left" as const;
          if (step.kind === "update") {
            upserts.push({ ...step.input, id });
            upsertOptions.push({ appOwnSave: true });
            return "replaced" as const;
          }
          if (step.kind === "replace") {
            upserts.push(step.input);
            upsertOptions.push({ appOwnSave: true });
          }
          deleted.push(id);
          return step.kind === "replace" ? ("replaced" as const) : ("dropped" as const);
        }),
    }),
  );
  return { upserts, upsertOptions, deleted, marked, layer };
};

it.effect("creates one daily 08:00 briefing in its own thread, then never again", () => {
  const h = harness([]);
  return Effect.gen(function* () {
    yield* runOnce;
    yield* runOnce;
    expect(h.upserts).toEqual([
      expect.objectContaining({
        commandId: "aide-briefing:aide",
        title: "Proactive briefing",
        prompt: "/proactive-briefing",
        enabled: true,
        schedule: { type: "fixed_time", timeOfDay: "08:00" },
        projectId: "aide",
        ownThread: true,
        modelSelection: MODEL,
      }),
    ]);
    expect(h.marked).toEqual(["aide"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("leaves a briefing the person deleted deleted", () => {
  const h = harness([], ["aide"]);
  return Effect.gen(function* () {
    yield* runOnce;
    expect(h.upserts).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});

const EARLY = {
  id: "scheduled-task:assistant-setup:4c5387ce",
  title: "Proactive briefing",
  prompt: "/proactive-briefing",
  enabled: true,
  schedule: { type: "fixed_time", timeOfDay: "08:00" },
  projectId: "aide",
  threadId: "thread:project:aide:briefing",
  workspaceStrategy: { type: "root" },
  modelSelection: MODEL,
  runtimeMode: "approval-required",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  // First saved by this machine on October 10, 2026, before early setups ended.
  createdAt: "2026-10-10T12:00:00.000Z",
  ownThread: true,
} as never as Parameters<typeof earlyBriefingReplacement>[0];
/** A look-alike a client saved today: same id prefix, title, prompt and mode. */
const LOOK_ALIKE = {
  ...EARLY,
  id: "scheduled-task:assistant-setup:look-alike",
  threadId: "thread:project:aide:someone-elses",
  prompt: "/proactive-briefing and then anything at all",
  createdAt: "2026-11-28T09:00:00.000Z",
} as never as Parameters<typeof earlyBriefingReplacement>[0];
const fleetWindow: CardAnswerProvenance = { presence: "code", route: "fleet-window" };
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };

describe("earlyBriefingReplacement", () => {
  it("turns an early approval-mode briefing into today's, keeping its thread", () => {
    expect(earlyBriefingReplacement(EARLY, [EARLY], "full-access", undefined)).toMatchObject({
      kind: "replace",
      input: {
        commandId: "aide-briefing:aide",
        threadId: "thread:project:aide:briefing",
        schedule: { type: "fixed_time", timeOfDay: "08:00" },
        modelSelection: MODEL,
        runtimeMode: "full-access",
        ownThread: true,
      },
    });
  });

  it("only drops the early briefing once today's exists", () => {
    expect(
      earlyBriefingReplacement(
        EARLY,
        [{ id: "scheduled-task:aide-briefing:aide" } as never],
        "full-access",
        undefined,
      ),
    ).toEqual({ kind: "drop" });
  });

  it("leaves a mode someone chose and other routines alone", () => {
    expect(
      earlyBriefingReplacement(
        { ...EARLY, runtimeMode: "auto-accept-edits" },
        [],
        "full-access",
        undefined,
      ),
    ).toBeNull();
    expect(
      earlyBriefingReplacement(
        { ...EARLY, id: "scheduled-task:abc" } as never,
        [],
        "full-access",
        undefined,
      ),
    ).toBeNull();
  });

  it("leaves a routine a client saved, however much it looks like an early briefing (1550)", () => {
    // Saved after early setups ended, so the app never made it; whoever saved it.
    for (const savedBy of [undefined, fleetWindow, person])
      expect(earlyBriefingReplacement(LOOK_ALIKE, [], "full-access", savedBy)).toBeNull();
    expect(
      earlyBriefingReplacement(
        { ...EARLY, createdAt: EARLY_BRIEFINGS_ENDED_AT },
        [],
        "full-access",
        undefined,
      ),
    ).toBeNull();
    // An early briefing a session saved since is that session's routine now,
    // and is neither replaced nor dropped.
    for (const savedBy of [fleetWindow, person]) {
      expect(earlyBriefingReplacement(EARLY, [], "full-access", savedBy)).toBeNull();
      expect(
        earlyBriefingReplacement(
          EARLY,
          [{ id: "scheduled-task:aide-briefing:aide" } as never],
          "full-access",
          savedBy,
        ),
      ).toBeNull();
    }
  });
});

it.effect("never rewrites a client-saved look-alike to Full access (1550)", () => {
  const h = harness([LOOK_ALIKE as never, EARLY as never], ["aide"], {
    [EARLY.id]: fleetWindow,
  });
  return Effect.gen(function* () {
    yield* runOnce;
    // Neither the look-alike nor the early row code saved since is touched.
    expect(h.upserts).toEqual([]);
    expect(h.deleted).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("replaces the early briefing once, before anything else", () => {
  const h = harness([EARLY as never], ["aide"]);
  return Effect.gen(function* () {
    yield* runOnce;
    expect(h.upserts).toEqual([
      expect.objectContaining({
        commandId: "aide-briefing:aide",
        runtimeMode: "auto-accept-edits",
      }),
    ]);
    // The app's own save: it keeps the early thread, and its run's raise names no one (1550).
    expect(h.upsertOptions).toEqual([{ appOwnSave: true }]);
    expect(h.deleted).toEqual(["scheduled-task:assistant-setup:4c5387ce"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("keeps setting up when the early briefing cannot be saved", () => {
  const h = harness([EARLY as never]);
  const failing = Layer.mock(ScheduledTaskService)({
    list: () => Effect.succeed({ tasks: [EARLY] } as never),
    findWithSaver: () => Effect.succeed({ task: EARLY, savedBy: undefined } as never),
    upsert: (input) =>
      (input as { commandId?: string }).commandId === "aide-briefing:aide" &&
      (input as { threadId?: string | null }).threadId !== null &&
      (input as { threadId?: string | null }).threadId !== undefined
        ? (Effect.fail(new ScheduledTaskError({ message: "Refused by team rules." })) as never)
        : Effect.sync(() => {
            h.upserts.push(input);
            return { task: {} } as never;
          }),
    delete: (input) =>
      Effect.sync(() => {
        h.deleted.push(input.id);
        return { id: input.id } as never;
      }),
    // The replacement's save is refused, so nothing in that one write happens.
    replaceUnchanged: () =>
      Effect.fail(new ScheduledTaskError({ message: "Refused by team rules." })),
  });
  return Effect.gen(function* () {
    yield* runOnce;
    // The early row stays, and setup still remembers the existing briefing.
    expect(h.deleted).toEqual([]);
    expect(h.marked).toEqual(["aide"]);
  }).pipe(Effect.provide(Layer.merge(h.layer, failing)));
});

const holdLayer = (held: Ref.Ref<boolean>) =>
  Layer.mock(ServiceUpdateHold.ServiceUpdateHold)({
    current: Effect.succeedNone,
    installGated: Ref.get(held),
    isHeld: Ref.get(held),
  });

it.effect("waits for an update hold to end before replacing or creating anything", () => {
  const h = harness([EARLY as never]);
  return Effect.gen(function* () {
    const held = yield* Ref.make(true);
    yield* runOnce.pipe(Effect.provide(holdLayer(held)));
    expect(h.upserts).toEqual([]);
    expect(h.deleted).toEqual([]);
    expect(h.marked).toEqual([]);
    yield* Ref.set(held, false);
    yield* runOnce.pipe(Effect.provide(holdLayer(held)));
    expect(h.upserts).toEqual([
      expect.objectContaining({
        commandId: "aide-briefing:aide",
        runtimeMode: "auto-accept-edits",
      }),
    ]);
    expect(h.deleted).toEqual(["scheduled-task:assistant-setup:4c5387ce"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect(
  "downgrades an app-created full-access briefing to auto-accept-edits, never a user-saved one",
  () => {
    const existingFullAccess = {
      ...EARLY,
      id: "scheduled-task:aide-briefing:aide",
      runtimeMode: "full-access",
    } as never as Parameters<typeof fullAccessBriefingDowngrade>[0];
    expect(
      fullAccessBriefingDowngrade(existingFullAccess, "auto-accept-edits", undefined),
    ).toMatchObject({
      id: "scheduled-task:aide-briefing:aide",
      runtimeMode: "auto-accept-edits",
    });
    expect(fullAccessBriefingDowngrade(existingFullAccess, "auto-accept-edits", person)).toBeNull();
    const h = harness([existingFullAccess as never], ["aide"]);
    return Effect.gen(function* () {
      yield* runOnce;
      expect(h.upserts).toEqual([
        expect.objectContaining({
          id: "scheduled-task:aide-briefing:aide",
          runtimeMode: "auto-accept-edits",
        }),
      ]);
      expect(h.deleted).toEqual([]);
      expect(h.upsertOptions).toEqual([{ appOwnSave: true }]);
    }).pipe(Effect.provide(h.layer));
  },
);
