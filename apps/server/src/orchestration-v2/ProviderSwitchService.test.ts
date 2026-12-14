import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";
import { OPEN_MODEL_PRESET_ENV } from "@specweave-studio/shared/openModelPresets";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { makeClaudeContinuationGroupKey } from "../provider/Drivers/ClaudeHome.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { acpSelectionTransition } from "./ProviderSelectionTransition.ts";
import * as ProviderSwitch from "./ProviderSwitchService.ts";

const driver = ProviderDriverKind.make("codex");
const currentInstanceId = ProviderInstanceId.make("codex_primary");
const currentSessionId = ProviderSessionId.make("session_primary");
const now = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
const capabilitiesWithoutModelSwitch = {
  ...CodexProviderCapabilitiesV2,
  sessions: {
    ...CodexProviderCapabilitiesV2.sessions,
    supportsModelSwitchInSession: false,
  },
};

function projection(): OrchestrationV2ThreadProjection {
  return {
    thread: {
      id: ThreadId.make("thread_switch_service"),
      modelSelection: { instanceId: currentInstanceId, model: "gpt-5.1-codex" },
      runtimeMode: "full-access",
      interactionMode: "default",
      worktreePath: "/repo",
    },
    providerSessions: [
      {
        id: currentSessionId,
        providerInstanceId: currentInstanceId,
        status: "ready",
        cwd: "/repo",
        capabilities: capabilitiesWithoutModelSwitch,
        updatedAt: now,
      },
    ],
    providerThreads: [],
  } as unknown as OrchestrationV2ThreadProjection;
}

function deadSessionRecord(
  id: string,
  status: "stopped" | "error",
  updatedAt: DateTime.Utc = DateTime.add(now, { seconds: 1 }),
) {
  return {
    ...projection().providerSessions[0]!,
    id: ProviderSessionId.make(id),
    status,
    updatedAt,
  };
}

function layerTest(
  metadata: Readonly<Record<string, { continuationKey: string }>>,
  planSelectionTransition: ProviderAdapterV2Shape["planSelectionTransition"] = () =>
    Effect.succeed({ type: "restart_session" }),
  /** What the driver itself declares, apart from any session record. */
  declared: typeof capabilitiesWithoutModelSwitch = capabilitiesWithoutModelSwitch,
) {
  const adapter = (instanceId: ProviderInstanceId): ProviderAdapterV2Shape => ({
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(declared),
    planSelectionTransition,
    openSession: () => Effect.die("ProviderSwitchService tests do not open sessions."),
  });
  const layerRegistry = Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
    get: (instanceId) =>
      metadata[instanceId] === undefined
        ? Effect.fail(
            new ProviderAdapterRegistry.ProviderAdapterRegistryLookupError({ instanceId }),
          )
        : Effect.succeed(adapter(instanceId)),
    list: () => Effect.succeed(Object.keys(metadata).map((id) => ProviderInstanceId.make(id))),
    getMetadata: (instanceId) => {
      const value = metadata[instanceId];
      return value === undefined
        ? Effect.fail(
            new ProviderAdapterRegistry.ProviderAdapterRegistryLookupError({ instanceId }),
          )
        : Effect.succeed({
            driver,
            continuationKey: value.continuationKey,
            enabled: true,
            capabilities: declared,
          });
    },
  });
  return ProviderSwitch.layer.pipe(Layer.provide(Layer.merge(layerRegistry, NodeServices.layer)));
}

const otherInstanceId = ProviderInstanceId.make("claude_second");

/** A thread whose native session lives in the current instance's Claude home. */
function projectionWithNativeThread(): OrchestrationV2ThreadProjection {
  const base = projection();
  return {
    ...base,
    thread: { ...base.thread, activeProviderThreadId: ProviderThreadId.make("pt_native") },
    providerThreads: [
      {
        id: ProviderThreadId.make("pt_native"),
        providerInstanceId: currentInstanceId,
        nativeThreadRef: { nativeId: "sess-1" },
      },
    ],
  } as unknown as OrchestrationV2ThreadProjection;
}

it.effect(
  "resumes the native session in another Claude home when its transcript can be copied",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "studio-switch-homes-" });
      const homeA = path.join(root, "a");
      const homeB = path.join(root, "b");
      const metadata = {
        [currentInstanceId]: { continuationKey: `claude:home:${homeA}` },
        [otherInstanceId]: { continuationKey: `claude:home:${homeB}` },
      };
      const plan = () =>
        Effect.gen(function* () {
          const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
          return yield* service.plan({
            projection: projectionWithNativeThread(),
            targetModelSelection: { instanceId: otherInstanceId, model: "gpt-5.1-codex" },
          });
        }).pipe(Effect.provide(layerTest(metadata)));
      assert.equal((yield* plan()).transition.type, "create_with_handoff", "no transcript yet");
      yield* fs.makeDirectory(path.join(homeA, "projects", "-repo"), { recursive: true });
      yield* fs.writeFileString(path.join(homeA, "projects", "-repo", "sess-1.jsonl"), "{}\n");
      const result = yield* plan();
      assert.equal(result.transition.type, "restart_and_resume");
      assert.deepEqual(result.releaseProviderSessionIds, [currentSessionId]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

/** Environments as the Claude driver merges them; only the marker makes a preset instance. */
const subscriptionEnv = {} satisfies NodeJS.ProcessEnv;
const presetEnv = (preset: string, baseUrl: string): NodeJS.ProcessEnv => ({
  [OPEN_MODEL_PRESET_ENV]: preset,
  ANTHROPIC_BASE_URL: baseUrl,
  ANTHROPIC_AUTH_TOKEN: "sk-test-not-a-real-key",
});
const deepseekEnv = presetEnv("deepseek", "https://api.deepseek.com/anthropic");
const kimiEnv = presetEnv("kimi", "https://api.moonshot.ai/anthropic");
const handBuiltEnv = { ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic" };

/**
 * Plans a switch from the current instance to the other one, both on Claude
 * homes under a temp root, with the native transcript written to `withTranscript`.
 */
const planClaudeSwitch = (input: {
  readonly from: { readonly home: string; readonly env: NodeJS.ProcessEnv };
  readonly to: { readonly home: string; readonly env: NodeJS.ProcessEnv };
  readonly withTranscript: string;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "studio-switch-endpoints-" });
    const home = (name: string) => path.join(root, name);
    const transcriptDir = path.join(home(input.withTranscript), "projects", "-repo");
    yield* fs.makeDirectory(transcriptDir, { recursive: true });
    yield* fs.writeFileString(path.join(transcriptDir, "sess-1.jsonl"), "{}\n");
    const keyOf = (side: typeof input.from) =>
      makeClaudeContinuationGroupKey({ homePath: home(side.home) }, side.env);
    const metadata = {
      [currentInstanceId]: { continuationKey: yield* keyOf(input.from) },
      [otherInstanceId]: { continuationKey: yield* keyOf(input.to) },
    };
    return yield* Effect.gen(function* () {
      const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
      return yield* service.plan({
        projection: projectionWithNativeThread(),
        targetModelSelection: { instanceId: otherInstanceId, model: "gpt-5.1-codex" },
      });
    }).pipe(Effect.provide(layerTest(metadata)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("hands off, never resumes, when a Claude thread changes endpoint on one home", () =>
  Effect.gen(function* () {
    const onto = yield* planClaudeSwitch({
      from: { home: "claude", env: subscriptionEnv },
      to: { home: "claude", env: deepseekEnv },
      withTranscript: "claude",
    });
    assert.equal(onto.transition.type, "create_with_handoff", "subscription to a preset");
    assert.deepEqual(onto.releaseProviderSessionIds, [currentSessionId]);

    const off = yield* planClaudeSwitch({
      from: { home: "claude", env: deepseekEnv },
      to: { home: "claude", env: subscriptionEnv },
      withTranscript: "claude",
    });
    assert.equal(off.transition.type, "create_with_handoff", "a preset back to subscription");

    const between = yield* planClaudeSwitch({
      from: { home: "claude", env: deepseekEnv },
      to: { home: "claude", env: kimiEnv },
      withTranscript: "claude",
    });
    assert.equal(between.transition.type, "create_with_handoff", "two preset endpoints");
  }),
);

it.effect("hands off between endpoints on separate homes even with the transcript there", () =>
  Effect.gen(function* () {
    for (const [from, to] of [
      [subscriptionEnv, deepseekEnv],
      [deepseekEnv, subscriptionEnv],
      [deepseekEnv, kimiEnv],
    ] as const) {
      const result = yield* planClaudeSwitch({
        from: { home: "a", env: from },
        to: { home: "b", env: to },
        withTranscript: "a",
      });
      assert.equal(result.transition.type, "create_with_handoff");
    }
  }),
);

it.effect("still resumes natively on the same endpoint and home", () =>
  Effect.gen(function* () {
    const samePreset = yield* planClaudeSwitch({
      from: { home: "claude", env: deepseekEnv },
      to: {
        home: "claude",
        env: presetEnv("deepseek", "HTTPS://API.DeepSeek.com/anthropic/"),
      },
      withTranscript: "claude",
    });
    assert.equal(samePreset.transition.type, "restart_and_resume", "one preset endpoint");
    assert.deepEqual(samePreset.releaseProviderSessionIds, [currentSessionId]);

    const subscriptions = yield* planClaudeSwitch({
      from: { home: "claude", env: subscriptionEnv },
      to: { home: "claude", env: subscriptionEnv },
      withTranscript: "claude",
    });
    assert.equal(subscriptions.transition.type, "restart_and_resume", "two subscriptions");
  }),
);

it.effect("keeps today's behaviour for a base URL instance built by hand (no marker)", () =>
  Effect.gen(function* () {
    const sameHome = yield* planClaudeSwitch({
      from: { home: "claude", env: subscriptionEnv },
      to: { home: "claude", env: handBuiltEnv },
      withTranscript: "claude",
    });
    assert.equal(sameHome.transition.type, "restart_and_resume");

    const otherHome = yield* planClaudeSwitch({
      from: { home: "a", env: subscriptionEnv },
      to: { home: "b", env: handBuiltEnv },
      withTranscript: "a",
    });
    assert.equal(otherHome.transition.type, "restart_and_resume", "transcript copied across");
  }),
);

it.effect.each(["stopped", "error"] as const)(
  "restarts and releases the live session when a newer %s session exists",
  (deadStatus) =>
    Effect.gen(function* () {
      const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
      const thread = projection();
      const result = yield* service.plan({
        projection: {
          ...thread,
          providerSessions: [
            ...thread.providerSessions,
            deadSessionRecord("dead_session", deadStatus),
          ],
        },
        targetModelSelection: { instanceId: currentInstanceId, model: "gpt-5.2-codex" },
      });
      assert.equal(result.transition.type, "restart_and_resume");
      assert.deepEqual(result.releaseProviderSessionIds, [currentSessionId]);
    }).pipe(
      Effect.provide(
        layerTest({ [currentInstanceId]: { continuationKey: "codex:account:primary" } }),
      ),
    ),
);

it.effect("releases the newest live session, not the newest record overall", () =>
  Effect.gen(function* () {
    const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
    const thread = projection();
    const newerLiveSessionId = ProviderSessionId.make("session_newer_live");
    const result = yield* service.plan({
      projection: {
        ...thread,
        providerSessions: [
          ...thread.providerSessions,
          {
            ...thread.providerSessions[0]!,
            id: newerLiveSessionId,
            updatedAt: DateTime.add(now, { seconds: 1 }),
          },
          deadSessionRecord("dead_session", "stopped", DateTime.add(now, { seconds: 2 })),
        ],
      },
      targetModelSelection: { instanceId: currentInstanceId, model: "gpt-5.2-codex" },
    });
    assert.equal(result.transition.type, "restart_and_resume");
    assert.deepEqual(result.releaseProviderSessionIds, [newerLiveSessionId]);
  }).pipe(
    Effect.provide(
      layerTest({ [currentInstanceId]: { continuationKey: "codex:account:primary" } }),
    ),
  ),
);

it.effect("creates a fresh session with handoff when every recorded session is dead", () =>
  Effect.gen(function* () {
    const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
    const thread = projection();
    const result = yield* service.plan({
      projection: {
        ...thread,
        providerSessions: [
          deadSessionRecord("dead_session_older", "stopped"),
          deadSessionRecord("dead_session_newer", "error", DateTime.add(now, { seconds: 2 })),
        ],
      },
      targetModelSelection: { instanceId: currentInstanceId, model: "gpt-5.2-codex" },
    });
    assert.equal(result.transition.type, "create_with_handoff");
    assert.deepEqual(result.releaseProviderSessionIds, []);
  }).pipe(
    Effect.provide(
      layerTest({ [currentInstanceId]: { continuationKey: "codex:account:primary" } }),
    ),
  ),
);

function deadNativeThreadProjection(
  status: "stopped" | "error",
  capabilities = capabilitiesWithoutModelSwitch,
): OrchestrationV2ThreadProjection {
  const thread = projection();
  return {
    ...thread,
    thread: {
      ...thread.thread,
      activeProviderThreadId: ProviderThreadId.make("provider-thread:native"),
    },
    providerSessions: [{ ...deadSessionRecord("dead_session", status), capabilities }],
    providerThreads: [
      {
        id: ProviderThreadId.make("provider-thread:native"),
        driver,
        providerInstanceId: currentInstanceId,
        providerSessionId: ProviderSessionId.make("dead_session"),
        appThreadId: thread.thread.id,
        ownerNodeId: null,
        nativeThreadRef: {
          driver,
          nativeId: "native-thread:abc",
          strength: "strong",
        },
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: null,
        lastRunOrdinal: null,
        handoffIds: [],
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  } as OrchestrationV2ThreadProjection;
}

it.effect("falls back to the native provider thread when every recorded session is dead", () =>
  Effect.gen(function* () {
    const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
    const result = yield* service.plan({
      projection: deadNativeThreadProjection("stopped"),
      targetModelSelection: { instanceId: currentInstanceId, model: "gpt-5.2-codex" },
    });
    assert.equal(result.transition.type, "restart_and_resume");
    assert.deepEqual(result.releaseProviderSessionIds, []);
  }).pipe(
    Effect.provide(
      layerTest({ [currentInstanceId]: { continuationKey: "codex:account:primary" } }),
    ),
  ),
);

it.effect("hands off from a native provider thread after its session detaches", () =>
  Effect.gen(function* () {
    const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
    const result = yield* service.plan({
      projection: { ...deadNativeThreadProjection("stopped"), providerSessions: [] },
      targetModelSelection: {
        instanceId: ProviderInstanceId.make("codex_other"),
        model: "gpt-5.2-codex",
      },
    });
    assert.equal(result.transition.type, "create_with_handoff");
    assert.deepEqual(result.releaseProviderSessionIds, []);
  }).pipe(
    Effect.provide(
      layerTest({
        [currentInstanceId]: { continuationKey: "codex:account:primary" },
        codex_other: { continuationKey: "codex:account:other" },
      }),
    ),
  ),
);

it.effect("moves a thread off a provider instance that can no longer run", () =>
  Effect.gen(function* () {
    const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
    // The current instance is gone from the registry (an agent not prepared
    // on this machine); its native thread and dead session stay recorded.
    const result = yield* service.plan({
      projection: deadNativeThreadProjection("error"),
      targetModelSelection: {
        instanceId: ProviderInstanceId.make("codex_other"),
        model: "gpt-5.2-codex",
      },
    });
    assert.equal(result.transition.type, "create_with_handoff");
    assert.deepEqual(result.releaseProviderSessionIds, []);
  }).pipe(Effect.provide(layerTest({ codex_other: { continuationKey: "codex:account:other" } }))),
);

it.effect.each(["stopped", "error"] as const)(
  "applies a model change on next turn when a %s session negotiated model switching",
  (deadStatus) =>
    Effect.gen(function* () {
      const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
      const result = yield* service.plan({
        projection: deadNativeThreadProjection(deadStatus, CodexProviderCapabilitiesV2),
        targetModelSelection: { instanceId: currentInstanceId, model: "gpt-5.2-codex" },
      });
      // Static capabilities report no in-session switch, but the dead
      // record's negotiated capabilities describe the provider: without
      // them the ACP classification rejects the selection instead of
      // reopening with the requested model on the next run.
      assert.equal(result.transition.type, "switch_model_in_session");
      assert.deepEqual(result.releaseProviderSessionIds, []);
    }).pipe(
      Effect.provide(
        layerTest({ [currentInstanceId]: { continuationKey: "codex:account:primary" } }, (input) =>
          Effect.succeed(acpSelectionTransition(input)),
        ),
      ),
    ),
);

it.effect("rejects a model change the dead record never negotiated support for", () =>
  Effect.gen(function* () {
    const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
    const result = yield* service
      .plan({
        projection: deadNativeThreadProjection("stopped"),
        targetModelSelection: { instanceId: currentInstanceId, model: "gpt-5.2-codex" },
      })
      .pipe(Effect.flip);
    assert.instanceOf(result, ProviderSwitch.ProviderSwitchPlanError);
  }).pipe(
    Effect.provide(
      layerTest({ [currentInstanceId]: { continuationKey: "codex:account:primary" } }, (input) =>
        Effect.succeed(acpSelectionTransition(input)),
      ),
    ),
  ),
);

// Muse sets the model at turn start though its agent lists no model option,
// and session records saved before that was known say it cannot switch.
it.effect.each(["live", "stopped"] as const)(
  "accepts a model change the driver declares though the %s session record says it cannot",
  (session) =>
    Effect.gen(function* () {
      const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
      const result = yield* service.plan({
        projection: session === "live" ? projection() : deadNativeThreadProjection("stopped"),
        targetModelSelection: { instanceId: currentInstanceId, model: "gpt-5.2-codex" },
      });
      assert.equal(result.transition.type, "switch_model_in_session");
      assert.deepEqual(result.releaseProviderSessionIds, []);
    }).pipe(
      Effect.provide(
        layerTest(
          { [currentInstanceId]: { continuationKey: "codex:account:primary" } },
          (input) => Effect.succeed(acpSelectionTransition(input)),
          CodexProviderCapabilitiesV2,
        ),
      ),
    ),
);

it.effect("distinguishes compatible and incompatible instances of the same driver", () =>
  Effect.gen(function* () {
    const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
    const compatibleId = ProviderInstanceId.make("codex_compatible");
    const incompatibleId = ProviderInstanceId.make("codex_incompatible");
    const compatible = yield* service.plan({
      projection: projection(),
      targetModelSelection: { instanceId: compatibleId, model: "gpt-5.1-codex" },
    });
    const incompatible = yield* service.plan({
      projection: projection(),
      targetModelSelection: { instanceId: incompatibleId, model: "gpt-5.1-codex" },
    });
    assert.equal(compatible.transition.type, "restart_and_resume");
    assert.equal(incompatible.transition.type, "create_with_handoff");
  }).pipe(
    Effect.provide(
      layerTest({
        [currentInstanceId]: { continuationKey: "codex:account:primary" },
        codex_compatible: { continuationKey: "codex:account:primary" },
        codex_incompatible: { continuationKey: "codex:account:other" },
      }),
    ),
  ),
);

it.effect(
  "plans switches cleanly from a detached cross-provider fallback activeProviderThreadId",
  () =>
    Effect.gen(function* () {
      const service = yield* ProviderSwitch.ProviderSwitchServiceV2;
      const claudeId = ProviderInstanceId.make("claudeAgent");
      const codexId = ProviderInstanceId.make("codex");
      const antigravityId = ProviderInstanceId.make("antigravity");
      const claudeThreadId = ProviderThreadId.make("pt_claude_1");
      const codexThreadId = ProviderThreadId.make("pt_codex_23");
      const fallbackProjection = {
        thread: {
          id: ThreadId.make("thread_fallback_detached"),
          activeProviderThreadId: codexThreadId,
          modelSelection: { instanceId: claudeId, model: "claude-opus-5-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          worktreePath: "/repo",
        },
        providerSessions: [
          {
            id: ProviderSessionId.make("session_claude_stopped"),
            providerInstanceId: claudeId,
            status: "stopped",
            cwd: "/repo",
            capabilities: CodexProviderCapabilitiesV2,
            updatedAt: now,
          },
        ],
        providerThreads: [
          {
            id: claudeThreadId,
            appThreadId: ThreadId.make("thread_fallback_detached"),
            providerInstanceId: claudeId,
            providerSessionId: ProviderSessionId.make("session_claude_stopped"),
            nativeThreadRef: { driver: "claudeAgent", nativeId: "claude-1", strength: "strong" },
          },
          {
            id: codexThreadId,
            appThreadId: ThreadId.make("thread_fallback_detached"),
            providerInstanceId: codexId,
            providerSessionId: ProviderSessionId.make("session_codex_detached"),
            nativeThreadRef: { driver: "codex", nativeId: "codex-23", strength: "strong" },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;

      const toThirdProvider = yield* service.plan({
        projection: fallbackProjection,
        targetModelSelection: { instanceId: antigravityId, model: "gemini-4-neon" },
      });
      assert.equal(toThirdProvider.transition.type, "create_with_handoff");
      assert.equal(toThirdProvider.targetProviderThreadId, null);

      const toFallbackProvider = yield* service.plan({
        projection: fallbackProjection,
        targetModelSelection: { instanceId: codexId, model: "gpt-6.3-astra" },
      });
      assert.equal(toFallbackProvider.transition.type, "create_with_handoff");
      assert.equal(toFallbackProvider.targetProviderThreadId, codexThreadId);

      const toAnotherClaudeModel = yield* service.plan({
        projection: fallbackProjection,
        targetModelSelection: { instanceId: claudeId, model: "claude-fable-5-2" },
      });
      assert.equal(toAnotherClaudeModel.transition.type, "create_with_handoff");
      assert.equal(toAnotherClaudeModel.targetProviderThreadId, claudeThreadId);
    }).pipe(
      Effect.provide(
        layerTest(
          {
            claudeAgent: { continuationKey: "claude:default" },
            codex: { continuationKey: "codex:default" },
            antigravity: { continuationKey: "antigravity:default" },
          },
          undefined,
          CodexProviderCapabilitiesV2,
        ),
      ),
    ),
);
