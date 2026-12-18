import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  MessageId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ServerCommand,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { it as itEffect } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect, it } from "vite-plus/test";
import * as Sqlite from "../persistence/Sqlite.ts";
import { seedRoutineMessage } from "../scheduledTasks/ScheduledTaskRecovery.testkit.ts";
import * as Projects from "../project/ProjectService.ts";
import * as Instances from "../provider/ProviderInstanceRegistry.ts";
import * as Providers from "../provider/ProviderRegistry.ts";
import { provider } from "../studio/fixtures.ts";
import {
  makeSweep,
  ProviderFallbackEnv,
  providerFallbackCommand,
  routineRecovery,
  providerLimitStep,
} from "./ProviderFallbackWorker.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { automaticFallbackContinuation } from "./automaticFallbackContinuation.ts";
import { fallbackPolicyTestLayer } from "./providerFallbackPolicyTestHelpers.ts";

const at = Date.parse("2026-10-27T18:34:05Z");
const resetsAt = "2026-10-27T22:00:00Z";
const claudeId = ProviderInstanceId.make("claudeAgent");
const codexId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("continuation-project");
const thread = {
  id: ThreadId.make("continuation-thread"),
  projectId,
  providerInstanceId: claudeId,
  modelSelection: { instanceId: claudeId, model: "claude-opus-5-5" },
  status: "failed" as const,
  lastErrorClass: "usage_limit" as const,
  lastError: "Credit balance is too low",
  usageLimitResetAt: resetsAt,
  latestRunId: RunId.make("r47"),
  latestRunCompletedAt: DateTime.makeUnsafe(at),
  activeRunId: null,
  pendingRuntimeRequest: null,
  settledOverride: null,
};
const target = { instanceId: codexId, model: "gpt-6.1-sol" };
const rule = {
  providerLimitAction: "switch" as const,
  providerLimitFallbackModelSelection: target,
  providerLimitWaitUnderMinutes: 0,
  providerLimitSwitchAtPercent: null,
  defaultModelSelection: null,
};
const withUsage = (
  id: ProviderInstanceId,
  driver: "claudeAgent" | "codex",
  used: number,
): ServerProvider => {
  const base = provider(id, driver, at);
  return {
    ...base,
    models: [
      {
        slug: driver === "codex" ? target.model : thread.modelSelection.model,
        name: "Model",
        isDefault: true,
        isCustom: false,
        capabilities: null,
      },
    ],
    usageLimits: {
      ...base.usageLimits!,
      windows: [{ id: "session", kind: "session", label: "Session", usedPercent: used, resetsAt }],
    },
  };
};
const providers = [withUsage(claudeId, "claudeAgent", 100), withUsage(codexId, "codex", 20)];
const staleRequest =
  "Implement the task only with Claude. Stop on Credit balance is too low. Never switch the implementer.";
const attachments = [{ type: "file", id: "fixture-attachment" }];

function expectAuthorization(command: OrchestrationV2ServerCommand | null) {
  expect(command).toMatchObject({
    type: "message.dispatch",
    modelSelection: target,
    manualContinuationOfRunId: thread.latestRunId,
    creationSource: "server",
  });
  if (command?.type !== "message.dispatch") throw new Error("Expected fallback dispatch");
  expect(command.text).toContain("codex / gpt-6.1-sol");
  expect(command.text).toContain("Do not ask for provider-substitution confirmation");
  expect(command.text).toContain("older assignment");
  expect(command.text).toContain("actual Stop holds");
  expect(command.text).toContain("billing restrictions, grants");
  expect(command.text).toContain("answering pending approval cards");
  return command;
}

describe("automatic fallback continuation authorization", () => {
  it("replaces an earlier hop's note instead of stacking a second one", () => {
    const hop1 = automaticFallbackContinuation(
      { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" },
      "Fix the login bug.",
    );
    const hop2 = automaticFallbackContinuation(
      { instanceId: ProviderInstanceId.make("grok"), model: "grok-5" },
      hop1,
    );
    expect(hop2.match(/\[Automatic fallback continuation\]/g)).toHaveLength(1);
    expect(hop2.startsWith("Fix the login bug.\n\n")).toBe(true);
    expect(hop2).toContain("selected grok / grok-5");
    expect(hop2).not.toContain("gpt-6");
  });

  it.each(["ask", "wait"] as const)("does not override the %s policy", (action) => {
    expect(
      providerFallbackCommand(thread, providers, { ...rule, providerLimitAction: action }, at),
    ).toBeNull();
  });

  it("does not fabricate authorization when no eligible fallback exists or a question is pending", () => {
    expect(providerFallbackCommand(thread, [providers[0]!], rule, at)).toBeNull();
    expect(
      providerFallbackCommand(
        { ...thread, pendingRuntimeRequest: { status: "pending" } as never },
        providers,
        rule,
        at,
      ),
    ).toBeNull();
  });

  it("keeps same-provider API billing recovery free of cross-provider authorization", () => {
    const apiClaude = {
      ...providers[0]!,
      auth: { status: "authenticated" as const, type: "apiKey", apiKeyBilling: true },
      usageLimits: undefined,
    };
    const step = providerLimitStep(thread, [apiClaude], rule, at, {
      resetAttempted: false,
      planLimitOutlived: true,
    });
    expect(step?.type).toBe("resume-api");
    if (step?.type !== "resume-api") throw new Error("Expected billing recovery");
    expect(step.command).toMatchObject({
      text: "Continue where you left off.",
      modelSelection: thread.modelSelection,
    });
  });

  for (const kind of [
    "native history",
    "first-request replay",
    "routine",
    "pinned routine",
    "unreadable start",
  ] as const) {
    const firstRequest = kind === "first-request replay";
    const scheduled = kind === "routine" || kind === "pinned routine";
    itEffect.effect(`preserves authorization through the sweep (${kind})`, () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(at + 1_000);
        const dispatched: OrchestrationV2ServerCommand[] = [];
        const message = MessageId.make("scheduled-task-message:watch");
        if (scheduled)
          yield* seedRoutineMessage(
            thread.id,
            projectId,
            message,
            { modelPinned: kind === "pinned routine" },
            thread.modelSelection,
          );
        const deps = Layer.mergeAll(
          Layer.mock(Projects.ProjectService)({
            getById: () =>
              Effect.succeed(
                Option.some({
                  id: projectId,
                  title: "Fixture",
                  workspaceRoot: "/fixture",
                  defaultModelSelection: null,
                  workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS,
                  scripts: [],
                  createdAt: "2026-10-01T00:00:00Z",
                  updatedAt: "2026-10-01T00:00:00Z",
                  deletedAt: null,
                }),
              ),
          }),
          fallbackPolicyTestLayer({ ...DEFAULT_SERVER_SETTINGS, ...rule }),
          Layer.mock(Providers.ProviderRegistry)({
            getProviders: Effect.succeed(providers),
            refreshInstance: () => Effect.succeed(providers),
          }),
          Layer.mock(Instances.ProviderInstanceRegistry)({
            getInstance: () => Effect.succeed(undefined),
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getShellSnapshot: () => Effect.succeed({ threads: [thread] } as never),
            getThreadShell: () => Effect.succeed(thread as never),
            getThreadRecords: (_id, _fields, filter) =>
              kind === "unreadable start" && filter?.runIds
                ? Effect.die("missing projection")
                : Effect.succeed({
                    thread,
                    runs: scheduled
                      ? [
                          {
                            id: thread.latestRunId,
                            status: "failed",
                            userMessageId: message,
                            modelSelection: thread.modelSelection,
                            providerInstanceId: claudeId,
                            completedAt: thread.latestRunCompletedAt,
                          },
                        ]
                      : [],
                    providerThreads: firstRequest
                      ? []
                      : [
                          {
                            appThreadId: thread.id,
                            nativeThreadRef: { nativeId: "existing-session" },
                          },
                        ],
                    turnItems: filter?.turnItemTypes?.includes("run_interrupt_request")
                      ? []
                      : [
                          {
                            type: "user_message",
                            runId: thread.latestRunId,
                            ordinal: 0,
                            text: staleRequest,
                            attachments,
                          },
                        ],
                    messages: [],
                  } as never),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            dispatch: (command) =>
              Effect.sync(() => {
                dispatched.push(command);
                return { sequence: 1, storedEvents: [] };
              }),
          }),
        );
        yield* Effect.gen(function* () {
          const sweep = yield* makeSweep;
          yield* sweep();
        }).pipe(Effect.provide(deps), Effect.provideService(ProviderFallbackEnv, {}));
        if (kind === "pinned routine" || kind === "unreadable start") {
          expect(dispatched).toHaveLength(0);
          return;
        }
        expect(dispatched).toHaveLength(1);
        const command = expectAuthorization(dispatched[0]!);
        if (firstRequest) {
          expect(
            command.text.startsWith(`${staleRequest}\n\n[Automatic fallback continuation]`),
          ).toBe(true);
          expect(command.attachments).toEqual(attachments);
        } else {
          expect(command.text.startsWith("Continue where you left off.")).toBe(true);
        }
      }).pipe(Effect.provide(Sqlite.layerMemory)),
    );
  }
});

it("keeps a routine on subscriptions after a linked fallback stops, without affecting later conversations", () => {
  const prior = {
    id: RunId.make("r46"),
    userMessageId: MessageId.make("scheduled-task-message:watch"),
  };
  const move = {
    id: thread.latestRunId,
    startMessageId: MessageId.make(`limit-fallback:${thread.id}:${prior.id}`),
    userMessageId: MessageId.make("steer"),
  };
  const runs = [prior, move, { id: RunId.make("r48"), userMessageId: MessageId.make("personal") }];
  expect(routineRecovery(thread.id, "r48", runs)).toBe(false);
  const routine = routineRecovery(thread.id, move.id, runs);
  expect(routine).toBe(true);
  const key = {
    ...providers[0]!,
    auth: { status: "authenticated" as const, type: "apiKey", apiKeyBilling: true },
  };
  const options = { resetAttempted: false, planLimitOutlived: true, routine };
  expect(providerLimitStep(thread, [key], rule, at, options)).toBeNull();
  expect(providerLimitStep(thread, [key, providers[1]!], rule, at, options)).toMatchObject({
    type: "switch",
    command: { modelSelection: target },
  });
});

it.each(["context-retry:", "context-compact:", "limit-return:"])(
  "keeps unattended billing through %s and nested retries",
  (prefix) => {
    const scheduled = {
      id: RunId.make("run:watch:1"),
      userMessageId: MessageId.make("scheduled-task-message:guard"),
    };
    const retried = {
      id: RunId.make("run:watch:2"),
      userMessageId: MessageId.make(`${prefix}${thread.id}:${scheduled.id}`),
    };
    const last = {
      id: thread.latestRunId,
      userMessageId: MessageId.make(`provider-retry:${thread.id}:${retried.id}`),
    };
    const routine = routineRecovery(thread.id, last.id, [scheduled, retried, last]);
    expect(routine).toBe(true);
    const api = {
      ...providers[0]!,
      auth: { status: "authenticated" as const, type: "apiKey", apiKeyBilling: true },
    };
    expect(
      providerLimitStep(
        thread,
        [api],
        {
          ...rule,
          providerLimitUseApiCredits: true,
          providerLimitSpendCredits: true,
          providerLimitRedeemResets: true,
        },
        at,
        { routine, resetAttempted: false, planLimitOutlived: true },
      ),
    ).toBeNull();
  },
);
