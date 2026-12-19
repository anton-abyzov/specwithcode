import { assert, it } from "@effect/vitest";
import {
  EventId,
  type LifecycleReceipt,
  type OrchestrationV2AppThread,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { shellStreamItemFromThreadShell } from "./ShellStream.ts";

const layerSql = ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
const layers = [
  ["sql", layerSql],
  ["memory", ProjectionStore.layerMemory],
] as const;

const providerInstanceId = ProviderInstanceId.make("codex");
const at = (clock: string) => DateTime.makeUnsafe(`2026-12-10T${clock}Z`);

const verifiedGate = {
  status: "verified" as const,
  reference: "receipt://check/1",
  observedAt: "2026-12-10T07:20:00Z",
  scopeRevision: "rev-1",
};

const sampleReceipt: LifecycleReceipt = {
  requestId: "req-1",
  runId: "run-1",
  acceptanceRevision: "run-1",
  requestedAt: "2026-12-10T07:00:00Z",
  kind: "code",
  scope: "Ship status alignment across Threads and Board",
  scopeRevision: "rev-1",
  recordedAt: "2026-12-10T07:30:00Z",
  validUntil: "2026-12-11T07:30:00Z",
  reportedBy: "thread:worker",
  obligations: [
    {
      kind: "deployment",
      reason: "Waiting for scheduled release train",
      owner: "thread:release-owner",
      nextEvent: "Installed verification receipt",
      needsUserOutput: false,
    },
  ],
  push: verifiedGate,
  merge: verifiedGate,
  deployment: { status: "pending", reason: "Release train pending" },
  deliverable: verifiedGate,
  verification: verifiedGate,
};

const baseThread = (
  name: string,
  patch: Partial<OrchestrationV2AppThread> = {},
): OrchestrationV2AppThread => {
  const id = ThreadId.make(`thread:lifecycle-summary:${name}`);
  return {
    createdBy: "user",
    creationSource: "web",
    id,
    projectId: ProjectId.make("project:lifecycle-summary"),
    title: name,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    forkedFrom: null,
    createdAt: at("07:00:00"),
    updatedAt: at("07:00:00"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...patch,
  };
};

for (const [label, layer] of layers) {
  it.layer(layer)(`ProjectionStore lifecycleSummary parity (${label})`, (it) => {
    it.effect(
      "projects identical lifecycleSummary in threadShellFromProjection and getShellSnapshot",
      () =>
        Effect.gen(function* () {
          const store = yield* ProjectionStore.ProjectionStoreV2;
          const plain = baseThread("plain");
          const waiting = baseThread("waiting", {
            lifecycleReceipt: sampleReceipt,
            lifecycleRevision: "rev-custom",
          });
          const scoped = baseThread("scoped", {
            lifecycleReceipt: {
              ...sampleReceipt,
              obligations: [],
              deployment: {
                status: "not_applicable",
                rationale: "Worker scope ends at merge; parent owns release",
              },
            },
          });

          for (const [idx, thread] of [plain, waiting, scoped].entries()) {
            yield* store.apply({
              id: EventId.make(`event:${label}:create:${idx}`),
              type: "thread.created",
              threadId: thread.id,
              occurredAt: thread.createdAt,
              payload: thread,
            });
          }

          const snapshot = yield* store.getShellSnapshot({ location: "active" });
          for (const thread of [plain, waiting, scoped]) {
            const fromSnapshot = snapshot.threads.find((entry) => entry.id === thread.id);
            assert.isDefined(fromSnapshot);
            const projection = yield* store.getThreadProjection(thread.id);
            const fromProjection = ProjectionStore.threadShellFromProjection(projection);
            assert.deepEqual(fromSnapshot?.lifecycleSummary, fromProjection.lifecycleSummary);
          }

          const plainShell = snapshot.threads.find((entry) => entry.id === plain.id);
          assert.isUndefined(plainShell?.lifecycleSummary);

          const waitingShell = snapshot.threads.find((entry) => entry.id === waiting.id);
          assert.equal(waitingShell?.lifecycleSummary?.threadLifecycleRevision, "rev-custom");
          assert.equal(waitingShell?.lifecycleSummary?.obligationCount, 1);
          assert.equal(
            waitingShell?.lifecycleSummary?.obligations[0]?.owner,
            "thread:release-owner",
          );
          assert.equal(waitingShell?.lifecycleSummary?.pendingGates[0]?.gate, "deployment");

          const scopedShell = snapshot.threads.find((entry) => entry.id === scoped.id);
          assert.equal(scopedShell?.lifecycleSummary?.scopedDeploymentExempt, true);
          assert.deepEqual(scopedShell?.lifecycleSummary?.pendingGates, []);
        }),
    );

    it.effect("refreshes shell lifecycleSummary on thread.metadata-updated", () =>
      Effect.gen(function* () {
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const thread = baseThread("updated");
        yield* store.apply({
          id: EventId.make(`event:${label}:upd:create`),
          type: "thread.created",
          threadId: thread.id,
          occurredAt: thread.createdAt,
          payload: thread,
        });

        const before = yield* store.getShellSnapshot({ location: "active" });
        assert.isUndefined(
          before.threads.find((entry) => entry.id === thread.id)?.lifecycleSummary,
        );

        yield* store.apply({
          id: EventId.make(`event:${label}:upd:meta`),
          type: "thread.metadata-updated",
          threadId: thread.id,
          occurredAt: at("07:35:00"),
          payload: {
            ...thread,
            lifecycleReceipt: sampleReceipt,
            updatedAt: at("07:35:00"),
          },
        });

        const after = yield* store.getShellSnapshot({ location: "active" });
        const afterShell = after.threads.find((entry) => entry.id === thread.id);
        assert.equal(afterShell?.lifecycleSummary?.runId, "run-1");
        assert.equal(afterShell?.lifecycleSummary?.obligationCount, 1);

        // Live shell stream emits thread.updated carrying the updated lifecycleSummary directly.
        const streamItem = shellStreamItemFromThreadShell({
          stored: {
            sequence: 2,
            event: {
              threadId: thread.id,
            },
          },
          shell: afterShell!,
        });
        assert.equal(streamItem?.kind, "thread.updated");
        if (streamItem?.kind === "thread.updated") {
          assert.equal(streamItem.thread.lifecycleSummary?.runId, "run-1");
          assert.equal(streamItem.thread.lifecycleSummary?.obligationCount, 1);
        }
      }),
    );
  });
}
