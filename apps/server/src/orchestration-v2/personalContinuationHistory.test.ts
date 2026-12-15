import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  ProviderTurnId,
  MessageId,
  OrchestrationV2ShellSnapshotJson,
  OrchestrationV2ThreadShellJson,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type ChatAttachment,
  type OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import {
  DEFAULT_HANDOFF_TOKEN_CAP,
  historyCost,
  personalHistoryNotice,
} from "./ContextHandoffBudget.ts";
import * as IdAllocator from "./IdAllocator.ts";
import { makeSettleRunBeforeStart } from "./settleRunBeforeStart.ts";
import { EventSinkV2 } from "./EventSink.ts";
import { OrchestratorV2 } from "./Orchestrator.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import { layerFromAdapters } from "./ProviderAdapterRegistry.ts";
import { ProviderTurnStartServiceV2 } from "./ProviderTurnStartService.ts";
import { personalContinuationEvents } from "./personalContinuationHistory.ts";
import { layerWithRegistry } from "./testkit/ProviderReplayHarness.ts";

const encodeShellSnapshot = Schema.encodeEffect(OrchestrationV2ShellSnapshotJson);
const projectId = ProjectId.make("project:personal-copy");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const photo: ChatAttachment = {
  type: "image",
  id: "destination-photo",
  name: "diagram.png",
  mimeType: "image/png",
  sizeBytes: 400,
};
const layer = layerWithRegistry(
  { name: "personal-copy" },
  layerFromAdapters([
    {
      instanceId: modelSelection.instanceId,
      driver: ProviderDriverKind.make("codex"),
      getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: () => Effect.die("A native session must not start during copy or compaction"),
    } satisfies ProviderAdapterV2Shape,
  ]),
  { databaseLayer: fixtureProjectDatabase([projectId]), runEffectWorker: false },
);

function copy(id: string, count = 4) {
  return Effect.gen(function* () {
    const threadId = ThreadId.make(id);
    const now = DateTime.makeUnsafe("2026-12-12T15:00:00.000Z");
    const events = personalContinuationEvents({
      threadId,
      projectId,
      title: "Weekend plans",
      modelSelection,
      now,
      messages: Array.from({ length: count }, (_, index) => ({
        role: index % 2 === 0 ? "user" : "assistant",
        text:
          index === count - 1
            ? "We chose Saturday."
            : index === count - 2
              ? "/compact"
              : "Earlier message " + index + (count > 4 ? " x".repeat(5000) : ""),
        createdAt: "2026-12-11T12:00:00.000Z",
        attachments: index === count - 2 ? [photo] : [],
      })),
    });
    const sink = yield* EventSinkV2;
    yield* sink.write({ events });
    const app = yield* OrchestratorV2;
    const projection = yield* app.getThreadProjection(threadId);
    assert.isUndefined(projection.thread.historyOrigin);
    assert.equal(projection.thread.continuationOrigin, "personal_continuation");
    assert.equal(projection.thread.runtimeMode, "approval-required");
    assert.deepEqual(projection.thread.updatedAt, now);
    assert.isNull(projection.thread.activeProviderThreadId);
    assert.isNull(projection.thread.lineage.parentThreadId);
    assert.isEmpty(projection.runs);
    assert.isEmpty(projection.providerThreads);
    assert.isEmpty(projection.contextHandoffs);
    assert.lengthOf(projection.messages, count);
    assert.lengthOf(projection.visibleTurnItems, count);
    assert.deepEqual(
      projection.turnItems.map((item) => item.type),
      projection.messages.map((message) => message.role + "_message"),
    );
    assert.isTrue(projection.turnItems.every((item) => item.runId === null));
    assert.deepEqual(projection.messages.at(-2)?.attachments, [photo]);
    assert.equal(projection.messages.at(-1)?.text, "We chose Saturday.");
    const send = (key: string, text: string, queued = false) =>
      app.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(id + ":" + key),
        threadId,
        messageId: MessageId.make(id + ":" + key),
        createdBy: "user",
        creationSource: "web",
        text,
        attachments: [],
        modelSelection,
        dispatchMode: { type: queued ? "queue_after_active" : "start_immediately" },
      });
    return { app, threadId, send, projection };
  });
}

// Use the production settlement path directly. This fake local command
// never invokes a provider, its authentication service or a real sign-out.
function finishLocalCommand(projection: OrchestrationV2ThreadProjection) {
  return Effect.gen(function* () {
    const eventSink = yield* EventSinkV2;
    const idAllocator = yield* IdAllocator.IdAllocatorV2.pipe(Effect.provide(IdAllocator.layer));
    const run = projection.runs.find((run) => run.status === "starting")!;
    const rootNode = projection.nodes.find((node) => node.id === run.rootNodeId)!;
    const attempt = projection.attempts.find((attempt) => attempt.id === run.activeAttemptId)!;
    const providerThread = projection.providerThreads.find(
      (thread) => thread.id === run.providerThreadId,
    )!;
    const now = yield* DateTime.now;
    const committed = yield* makeSettleRunBeforeStart({ eventSink, idAllocator })({
      projection,
      run,
      rootNode,
      attempt,
    })({
      signal: "provider-sign-out",
      status: "completed",
      now,
      startedAt: now,
      providerInstanceId: run.providerInstanceId,
      itemProviderThreadId: providerThread.id,
      item: {
        type: "command_execution",
        title: "Provider signed out",
        input: "/logout",
        output: "Provider signed out",
        exitCode: 0,
      },
      providerThreadUpdate: {
        ...providerThread,
        status: providerThread.nativeThreadRef === null ? "not_loaded" : "idle",
        updatedAt: now,
      },
    });
    assert.isTrue(committed);
  });
}

it.layer(layer)("personal conversation history", (it) => {
  it.effect("lets an older client decode the entire populated shell after a copy", () =>
    Effect.gen(function* () {
      const { app, threadId } = yield* copy("thread:compatible-copy");
      const snapshot = yield* app.getShellSnapshot();
      const wire = yield* encodeShellSnapshot({
        ...snapshot,
        projects: [],
      });
      const copied = wire.threads.find((thread) => thread.id === threadId);
      assert.equal(copied?.continuationOrigin, "personal_continuation");
      assert.isUndefined(copied?.historyOrigin);
      // A pre-continuation reader knows only these two origins. The unknown
      // field has to be ignored, without rejecting any thread in the shell.
      const priorThread = OrchestrationV2ThreadShellJson.mapFields(
        ({ continuationOrigin: _ignored, ...fields }) => ({
          ...fields,
          historyOrigin: Schema.optional(Schema.Literals(["native", "v1_import"])),
        }),
      );
      const priorSnapshot = OrchestrationV2ShellSnapshotJson.mapFields((fields) => ({
        ...fields,
        threads: Schema.Array(priorThread),
        archivedThreads: Schema.Array(priorThread),
      }));
      const old = yield* Schema.decodeUnknownEffect(priorSnapshot)(wire);
      const decoded = old.threads.find((thread) => thread.id === threadId);
      assert.lengthOf(old.threads, snapshot.threads.length);
      assert.equal(decoded?.visibleItemCount, 4);
      assert.isFalse("continuationOrigin" in decoded!);
    }),
  );

  it.effect("keeps long history pageable before and after a direct send with bounded context", () =>
    Effect.gen(function* () {
      const { app, threadId, send, projection } = yield* copy("thread:personal-long", 80);
      const page = yield* app.getThreadSnapshotWindow(threadId, { rowLimit: 6 });
      assert.equal(page.projection.turnItems[0]?.id, projection.turnItems[74]?.id);
      assert.isTrue(page.olderRowsUnloaded);
      const older = yield* app.getThreadSnapshotWindow(threadId, {
        rowLimit: 6,
        anchorItemId: page.projection.turnItems[0]!.id,
      });
      assert.equal(older.projection.turnItems.at(-1)?.id, projection.turnItems[74]?.id);
      assert.equal(older.projection.turnItems[0]?.id, projection.turnItems[69]?.id);
      yield* send("first", "What day did we choose?");
      const after = yield* app.getThreadProjection(threadId);
      assert.equal(after.turnItems.at(-1)?.runId, after.runs[0]?.id);
      assert.equal(after.turnItems.at(-2)?.id, projection.turnItems.at(-1)?.id);
      const duringRun = yield* app.getThreadSnapshotWindow(threadId, {
        rowLimit: 3,
        requiredRunId: after.runs[0]!.id,
      });
      assert.equal(duringRun.projection.turnItems[0]?.id, projection.turnItems[78]?.id);
      const handoff = after.contextHandoffs[0]!;
      const history = handoff.history!;
      assert.isAbove(history.omittedItems, 0);
      assert.isAtMost(historyCost(history.messages, history.coverage), DEFAULT_HANDOFF_TOKEN_CAP);
      assert.include(history.coverage, personalHistoryNotice);
      assert.include(history.coverage, "studio_thread_read");
      assert.include(history.messages.at(-2)!.text, "destination-photo");
      assert.include(history.messages.at(-2)!.text, "diagram.png");
      assert.equal(history.messages.at(-1)!.text, "We chose Saturday.");
      assert.notInclude(handoff.summaryText, "previous Persi orchestrator");
    }),
  );

  it.effect.each(["queued", "direct"] as const)(
    "refuses native compaction and keeps context for the %s retry",
    (mode) =>
      Effect.gen(function* () {
        const queued = mode === "queued";
        const { app, send, threadId } = yield* copy("thread:personal-retry-" + queued);
        const start = yield* ProviderTurnStartServiceV2;
        yield* send("compact", "/compact");
        if (queued) yield* send("retry", "Continue", true);
        const before = yield* app.getThreadProjection(threadId);
        if (queued) assert.equal(before.runs[1]?.status, "queued");
        yield* start.start({ threadId, runId: before.runs[0]!.id });
        const failed = yield* app.getThreadProjection(threadId);
        assert.equal(failed.runs[0]?.status, "failed");
        assert.isTrue(
          failed.turnItems.some(
            (item) => item.type === "error" && item.failure.message.includes("on this machine"),
          ),
        );
        if (!queued) yield* send("retry", "Continue");
        else if (failed.runs[1]?.status === "queued") {
          yield* app.dispatch({
            type: "queue.resume",
            commandId: CommandId.make("resume"),
            threadId,
          });
        }
        const retried = yield* app.getThreadProjection(threadId);
        assert.equal(retried.runs[1]?.status, "starting");
        const handoff = retried.contextHandoffs.find(
          (entry) => entry.targetRunId === retried.runs[1]?.id,
        );
        assert.equal(handoff?.history?.messages.at(-1)?.text, "We chose Saturday.");
        assert.lengthOf(handoff!.history!.messages, 4);
      }),
  );

  it.effect.each(["queued", "direct"] as const)(
    "preserves history for the first %s send after a successful local command",
    (mode) =>
      Effect.gen(function* () {
        const { app, send, threadId } = yield* copy("thread:local-" + mode);
        yield* send("maintenance", "/logout");
        if (mode === "queued") yield* send("real", "Which day?", true);
        const before = yield* app.getThreadProjection(threadId);
        if (mode === "queued") assert.equal(before.runs[1]?.status, "queued");
        yield* finishLocalCommand(before);
        const local = yield* app.getThreadProjection(threadId);
        assert.equal(local.runs[0]?.status, "completed");
        assert.isEmpty(local.providerTurns);
        if (mode === "direct") yield* send("real", "Which day?");
        else if (local.runs[1]?.status === "queued") {
          yield* app.dispatch({
            type: "queue.resume",
            commandId: CommandId.make("resume-local"),
            threadId,
          });
        }
        const first = yield* app.getThreadProjection(threadId);
        const run = first.runs[1]!;
        assert.equal(run.status, "starting");
        const history = first.contextHandoffs.filter((entry) => entry.targetRunId === run.id);
        assert.lengthOf(history, 1);
        assert.lengthOf(history[0]!.history!.messages, 4);
        assert.equal(history[0]!.history!.messages.at(-1)?.text, "We chose Saturday.");
        assert.notInclude(history[0]!.summaryText, "/logout");
        assert.notInclude(history[0]!.summaryText, "Provider signed out");
      }),
  );

  it.effect("a later successful local command never re-arms delivered history", () =>
    Effect.gen(function* () {
      const { app, threadId, send } = yield* copy("thread:delivered");
      yield* send("question", "Which day?");
      const first = yield* app.getThreadProjection(threadId);
      const run = first.runs[0]!;
      const attempt = first.attempts[0]!;
      const handoff = first.contextHandoffs[0]!;
      const root = first.nodes.find((node) => node.id === run.rootNodeId)!;
      const providerThread = first.providerThreads[0]!;
      const providerTurnId = ProviderTurnId.make("accepted");
      const now = yield* DateTime.now;
      const done = { status: "completed" as const, startedAt: now, completedAt: now };
      const event = (kind: string) => ({
        threadId,
        runId: run.id,
        occurredAt: now,
        id: EventId.make("accepted-" + kind),
      });
      const eventSink = yield* EventSinkV2;
      yield* eventSink.write({
        events: [
          {
            ...event("thread"),
            type: "provider-thread.updated",
            payload: {
              ...providerThread,
              status: "idle",
              nativeThreadRef: {
                driver: ProviderDriverKind.make("codex"),
                nativeId: "native",
                strength: "strong",
              },
            },
          },
          {
            ...event("turn"),
            type: "provider-turn.updated",
            payload: {
              ...done,
              id: providerTurnId,
              providerThreadId: providerThread.id,
              nodeId: root.id,
              runAttemptId: attempt.id,
              nativeTurnRef: null,
              ordinal: 1,
            },
          },
          {
            ...event("attempt"),
            type: "run-attempt.updated",
            payload: { ...attempt, ...done, providerTurnId },
          },
          { ...event("root"), type: "node.updated", payload: { ...root, ...done, providerTurnId } },
          { ...event("run"), type: "run.updated", payload: { ...run, ...done } },
          {
            ...event("history"),
            type: "context-handoff.updated",
            payload: {
              ...handoff,
              delivery: {
                nativeThreadId: "native",
                status: "inline",
                itemIds: handoff.history!.messages.map((message) => message.itemId),
              },
            },
          },
        ],
      });
      yield* send("local", "/logout");
      yield* finishLocalCommand(yield* app.getThreadProjection(threadId));
      yield* send("next", "What time?");
      const after = yield* app.getThreadProjection(threadId);
      assert.lengthOf(after.runs, 3);
      assert.equal(after.runs[2]?.status, "starting");
      assert.isNull(after.runs[2]?.contextHandoffId);
      assert.lengthOf(after.contextHandoffs, 1);
      assert.equal(after.contextHandoffs[0]?.delivery?.status, "inline");
    }),
  );
});
