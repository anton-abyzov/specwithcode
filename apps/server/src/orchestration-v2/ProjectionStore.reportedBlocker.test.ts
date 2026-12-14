import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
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

const layerSql = ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
const layers = [
  ["sql", layerSql],
  ["memory", ProjectionStore.layerMemory],
] as const;

const providerInstanceId = ProviderInstanceId.make("claudeAgent");
const at = (clock: string) => DateTime.makeUnsafe(`2026-12-10T${clock}Z`);

const threadOf = (name: string, threadId?: string): OrchestrationV2AppThread => {
  const id = ThreadId.make(threadId ?? `thread:open-decision:${name}`);
  return {
    createdBy: "agent",
    creationSource: "mcp",
    id,
    projectId: ProjectId.make("project:open-decision"),
    title: name,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "test-model" },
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
  };
};

const scenario = Effect.fn(function* (name: string, threadId?: string) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const thread = threadOf(name, threadId);
  yield* store.apply({
    id: EventId.make(`event:${thread.id}`),
    type: "thread.created",
    threadId: thread.id,
    occurredAt: thread.createdAt,
    payload: thread,
  });
  let sequence = 0;
  const message = (
    role: "user" | "assistant",
    text: string,
    clock: string,
    sender: "person" | "agent" = "person",
  ) => {
    sequence += 1;
    return store.apply({
      id: EventId.make(`event:${thread.id}:message:${sequence}`),
      type: "message.updated",
      threadId: thread.id,
      occurredAt: at(clock),
      payload: {
        createdBy: role === "assistant" || sender === "agent" ? "agent" : "user",
        creationSource: role === "assistant" ? "provider" : sender === "agent" ? "mcp" : "web",
        id: MessageId.make(`message:${thread.id}:${sequence}`),
        threadId: thread.id,
        runId: null,
        nodeId: null,
        role,
        text,
        attachments: [],
        streaming: false,
        createdAt: at(clock),
        updatedAt: at(clock),
      },
    });
  };
  const dismiss = (clock: string) =>
    store.apply({
      id: EventId.make(`event:${thread.id}:dismiss:${clock}`),
      type: "thread.metadata-updated",
      threadId: thread.id,
      occurredAt: at(clock),
      payload: { ...thread, reportBlockerDismissedAt: at(clock), updatedAt: at(clock) },
    });
  /** The list shell and the settlement read must always agree. */
  const blocker = Effect.gen(function* () {
    const shell = (yield* store.getShellSnapshot()).threads.find(
      (candidate) => candidate.id === thread.id,
    );
    const [candidate] = yield* store.getSettlementCandidates(thread.id);
    assert.strictEqual(candidate?.reportedBlocker ?? null, shell?.reportedBlocker ?? null);
    return shell?.reportedBlocker ?? null;
  });
  return { message, dismiss, blocker };
});

const decisions =
  "Both rounds are published.\n\n**Blockers:** two decisions are yours.\n\n1. Hero: Glass (my recommendation), Molten or Metal?\n2. App icon: should I refine D, or stay with A?";

it.effect.each(layers)(
  "%s: a decision outlives a coordinator's side question and the person's question back",
  ([, testLayer]) =>
    Effect.gen(function* () {
      const { message, blocker } = yield* scenario("persi");
      // Run 48: the report asks for two decisions.
      yield* message("user", "Check the hero work", "17:03:00", "agent");
      yield* message("assistant", decisions, "17:03:49");
      const asked = yield* blocker;
      assert.include(asked, "two decisions are yours");
      // Run 49: the coordinator asks something else, and the thread answers it.
      yield* message(
        "user",
        "Question from Anton, answer only: Persi or Persi Studio?",
        "17:22:49",
        "agent",
      );
      assert.strictEqual(yield* blocker, asked);
      yield* message("assistant", "It's settled: both are Persi.", "17:22:55");
      assert.strictEqual(yield* blocker, asked);
      // Run 50: the person asks back and answers neither decision.
      yield* message("user", "Glass, Molten or Metal: what do you mean exactly?", "17:39:13");
      assert.strictEqual(yield* blocker, asked);
      yield* message(
        "assistant",
        "They differ in material.\n\nGlass, Molten or Metal?",
        "17:39:26",
      );
      assert.strictEqual(yield* blocker, asked);
    }).pipe(Effect.provide(testLayer)),
);

it.effect.each(layers)(
  "%s: a later report's Blockers part replaces or closes the decision",
  ([, testLayer]) =>
    Effect.gen(function* () {
      const { message, blocker } = yield* scenario("verdict");
      yield* message("assistant", decisions, "10:00:00");
      yield* message("user", "Glass.", "10:05:00");
      yield* message(
        "assistant",
        "Glass is in.\n\n**Blockers:** App icon: refine D, or stay with A?",
        "10:06:00",
      );
      assert.strictEqual(yield* blocker, "App icon: refine D, or stay with A?");
      yield* message("user", "Refine D.", "10:10:00");
      // A message between tool calls has no Blockers part and changes nothing.
      yield* message("assistant", "Refining D now.", "10:10:30");
      assert.strictEqual(yield* blocker, "App icon: refine D, or stay with A?");
      yield* message("assistant", "Icon D is refined.\n\n**Blockers:** none", "10:12:00");
      assert.isNull(yield* blocker);
      yield* message("user", "Thanks", "10:13:00");
      yield* message("assistant", "You're welcome.", "10:13:05");
      assert.isNull(yield* blocker);
    }).pipe(Effect.provide(testLayer)),
);

it.effect.each(layers)(
  "%s: a dismissal closes the decision until a report asks again",
  ([, testLayer]) =>
    Effect.gen(function* () {
      const { message, dismiss, blocker } = yield* scenario("dismiss");
      yield* message("assistant", decisions, "10:00:00");
      yield* message("user", "Unrelated: what is the branch called?", "10:05:00", "agent");
      yield* message("assistant", "It is called persi-hero.", "10:05:10");
      assert.include(yield* blocker, "two decisions are yours");
      yield* dismiss("10:06:00");
      assert.isNull(yield* blocker);
      yield* message("user", "Carry on", "10:07:00");
      yield* message("assistant", "Done.\n\n**Blockers:** Ship today, or wait?", "10:08:00");
      assert.strictEqual(yield* blocker, "Ship today, or wait?");
    }).pipe(Effect.provide(testLayer)),
);

it.effect.each(layers)(
  "%s: a wait on something else still ends at the next message",
  ([, testLayer]) =>
    Effect.gen(function* () {
      const { message, blocker } = yield* scenario("wait");
      yield* message("assistant", "Pushed.\n\n**Blockers:** Waiting for CI on #1440.", "10:00:00");
      assert.include(yield* blocker, "Waiting for CI");
      yield* message("user", "CI finished", "10:05:00", "agent");
      assert.isNull(yield* blocker);
    }).pipe(Effect.provide(testLayer)),
);

const relayed =
  "**Blockers:** On M4, open [Backup check](studio://thread/env-m4/thread%3Aworker) and approve the command request.";

it.effect.each(layers)(
  "%s: a coordinator's pointer at a worker's ask opens nothing and closes nothing (1863)",
  ([, testLayer]) =>
    Effect.gen(function* () {
      const coordinator = yield* scenario(
        "coordinator",
        "project-coordinator:project:open-decision",
      );
      yield* coordinator.message("user", "Worker waits on the user", "17:03:00", "agent");
      yield* coordinator.message("assistant", relayed, "17:03:49");
      assert.isNull(yield* coordinator.blocker);
      // Its own decision still opens, and a later pointer does not replace it.
      yield* coordinator.message("assistant", "**Blockers:** Ship tonight or Monday?", "17:10:00");
      const own = yield* coordinator.blocker;
      assert.include(own, "Ship tonight or Monday?");
      yield* coordinator.message("user", "Worker waits on the user", "17:20:00", "agent");
      yield* coordinator.message("assistant", relayed, "17:20:30");
      assert.strictEqual(yield* coordinator.blocker, own);
      // The same words from a worker are its own blocker.
      const worker = yield* scenario("worker");
      yield* worker.message("assistant", relayed, "17:03:49");
      assert.include(yield* worker.blocker, "approve the command request");
    }).pipe(Effect.provide(testLayer)),
);
