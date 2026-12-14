import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  type OrchestrationV2ThreadOrigin,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const projectId = ProjectId.make("project:team-rules-carried");
const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for refused commands"),
} as ProviderAdapterV2Shape;
const layerDatabase = fixtureProjectDatabase([projectId]);
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "team-rules-carried" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const origin = {
  kind: "fleet_machine",
  label: "Persi",
  carried: {
    ceiling: "auto-accept-edits",
    owner: "Acme",
    from: EnvironmentId.make("env-sender"),
  },
} as const;

const create = (
  threadId: ThreadId,
  runtimeMode: "full-access" | "approval-required",
  source: OrchestrationV2ThreadOrigin = origin,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId,
      title: "Thread",
      modelSelection: { instanceId, model: "gpt-5" },
      runtimeMode,
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "agent",
      creationSource: "mcp",
      origin: source,
    });
  });

// No rules file in any of these: the ceiling came with the work.
it.layer(layerTest)("A carried ceiling at the orchestrator", (it) => {
  const sender = EnvironmentId.make("env-sender");
  const worker = {
    kind: "fleet_machine",
    label: "Persi",
    environmentId: sender,
    parentThreadRef: { environmentId: sender, threadId: ThreadId.make("parent") },
    carried: { from: sender, owner: "Persi", ceiling: "approval-required" },
  } as const;
  const person = { presence: "person", route: "connect-device" } as const;
  for (const legacy of [true, false]) {
    it.effect(`persists only explicit owner changes on a ${legacy ? "legacy" : "new"} worker`, () =>
      Effect.gen(function* () {
        const threadId = ThreadId.make(`worker-${legacy}`);
        yield* create(
          threadId,
          "approval-required",
          legacy
            ? worker
            : {
                ...worker,
                carried: { ...worker.carried, workerPolicyCeiling: null },
              },
        );
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const set = (id: string, runtimeMode: "full-access" | "approval-required" | "auto") => ({
          type: "thread.runtime-mode.set" as const,
          commandId: CommandId.make(`${threadId}-${id}`),
          threadId,
          runtimeMode,
          applyOnNextTurn: true,
        });
        for (const command of [
          set("agent", "full-access"),
          {
            ...set("code", "auto"),
            raisedBy: { presence: "code", route: "worker-grant" } as const,
            ownerWorkerFrom: sender,
          },
          { ...set("missing", "auto"), raisedBy: person },
          {
            ...set("wrong", "auto"),
            raisedBy: person,
            ownerWorkerFrom: EnvironmentId.make("other"),
          },
        ]) {
          assert.equal(
            (yield* orchestrator.dispatch(command).pipe(Effect.flip))._tag,
            "OrchestratorTeamRulesRefusedError",
          );
        }
        for (const mode of ["auto", "full-access"] as const) {
          yield* orchestrator.dispatch({
            ...set(mode, mode),
            raisedBy: person,
            ownerWorkerFrom: sender,
          });
          const shell = yield* store.getThreadShell(threadId);
          assert.equal(shell?.runtimeMode, mode);
          assert.equal(shell?.origin?.carried?.ceiling, mode);
          assert.equal(shell?.origin?.parentThreadRef?.threadId, worker.parentThreadRef.threadId);
        }
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`send-${threadId}`),
          messageId: MessageId.make(`msg-${threadId}`),
          threadId,
          text: "Continue",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* orchestrator.dispatch({ ...set("lower", "approval-required"), raisedBy: person });
        assert.equal(
          (yield* store.getThreadShell(threadId))?.origin?.carried?.ceiling,
          "approval-required",
        );
        assert.equal(
          (yield* orchestrator.dispatch(set("again", "auto")).pipe(Effect.flip))._tag,
          "OrchestratorTeamRulesRefusedError",
        );
      }),
    );
  }

  it.effect("preserves a real sender policy even if its owner is named Persi", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("worker-policy");
      yield* create(threadId, "approval-required", {
        ...worker,
        carried: { ...worker.carried, workerPolicyCeiling: "auto" },
      });
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const command = {
        type: "thread.runtime-mode.set",
        threadId,
        commandId: CommandId.make("policy-full"),
        runtimeMode: "full-access",
        raisedBy: person,
        ownerWorkerFrom: sender,
      } as const;
      assert.equal(
        (yield* orchestrator.dispatch(command).pipe(Effect.flip))._tag,
        "OrchestratorTeamRulesRefusedError",
      );
      yield* orchestrator.dispatch({
        ...command,
        commandId: CommandId.make("policy-auto"),
        runtimeMode: "auto",
      });
    }),
  );

  it.effect("refuses a new thread above it", () =>
    Effect.gen(function* () {
      const refused = yield* create(ThreadId.make("thread:carried-new"), "full-access").pipe(
        Effect.flip,
      );
      assert.equal(refused._tag, "OrchestratorTeamRulesRefusedError");
      assert.include(refused.message, "Acme");
    }),
  );

  it.effect("keeps the origin, and refuses raising the thread above it", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:carried-raise");
      yield* create(threadId, "approval-required");
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const shell = yield* store.getThreadShell(threadId);
      assert.equal(shell?.origin?.carried?.ceiling, "auto-accept-edits");

      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const raise = (runtimeMode: "full-access" | "auto-accept-edits", id: string) => ({
        type: "thread.runtime-mode.set" as const,
        commandId: CommandId.make(`raise:${id}`),
        threadId,
        runtimeMode,
        createdBy: "agent" as const,
        creationSource: "mcp" as const,
      });
      const refused = yield* orchestrator.dispatch(raise("full-access", "1")).pipe(Effect.flip);
      assert.equal(refused._tag, "OrchestratorTeamRulesRefusedError");
      yield* orchestrator.dispatch(raise("auto-accept-edits", "2"));
    }),
  );

  it.effect("takes a message inside it", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:carried-above");
      yield* create(threadId, "approval-required");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const accepted = yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("message:carried-ok"),
        messageId: MessageId.make("message:carried-ok"),
        threadId,
        text: "Do the work",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.ok(accepted);
    }),
  );
});
