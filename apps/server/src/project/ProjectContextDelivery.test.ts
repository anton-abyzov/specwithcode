import { assert, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EventId,
  ProjectId,
  ThreadId,
  PROJECT_CONTEXT_CHARACTER_LIMIT,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Persistence from "../persistence/Sqlite.ts";
import * as Workspace from "./ProjectWorkspaceService.ts";
import * as Delivery from "./ProjectContextDelivery.ts";
import { projectContextDelta, projectContextSnapshot } from "./ProjectContextSnapshot.ts";
import { applyProjectContextLineDiff } from "./ProjectContextLineDiff.ts";

const storage = ProjectStore.layer.pipe(Layer.provideMerge(Persistence.layerMemory));
const workspace = Workspace.layer.pipe(Layer.provideMerge(storage));
const layer = Delivery.layer.pipe(Layer.provideMerge(workspace));
const identity = (id: string, runId = "run-1"): Delivery.ProjectContextIdentity => ({
  projectId: ProjectId.make(id),
  threadId: ThreadId.make(`thread-${id}`),
  driver: "claude",
  providerInstanceId: "claude-a",
  providerThreadId: `provider-${id}`,
  nativeThreadId: `native-${id}`,
  runId,
});
const seed = (id: string) =>
  Effect.gen(function* () {
    const projectId = ProjectId.make(id);
    yield* (yield* ProjectStore.ProjectStoreV2).apply({
      sequence: 1,
      eventId: EventId.make(`create-${id}`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: "2026-10-09T00:00:00.000Z",
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: id,
        workspaceRoot: `/tmp/${id}`,
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-10-09T00:00:00.000Z",
        updatedAt: "2026-10-09T00:00:00.000Z",
      },
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE projection_projects SET workspace_settings_json=${JSON.stringify({ ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, goal: "Ship a useful project", instructions: "Preserve user files" })} WHERE project_id=${projectId}`;
    return identity(id);
  });
const compact = (
  input: Delivery.ProjectContextIdentity,
  ordinal: number,
  status = "completed",
  nativeId = input.nativeThreadId,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const run = `compact-${input.threadId}-${ordinal}`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,provider_thread_id,status,requested_at,payload_json) VALUES(${run},${input.threadId},${ordinal},'claude',${input.providerThreadId},'completed','now','{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_run_attempts(attempt_id,thread_id,run_id,attempt_ordinal,root_node_id,provider,provider_thread_id,provider_instance_id,status,payload_json) VALUES(${run},${input.threadId},${run},1,${run},'claude',${input.providerThreadId},${input.providerInstanceId},'completed',${JSON.stringify({ nativeThreadId: nativeId })})`;
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,provider_thread_id,ordinal,type,status,updated_at,payload_json) VALUES(${run},${input.threadId},${run},${input.providerThreadId},${ordinal},'compaction',${status},'now','{}')`;
  });

it.layer(layer)("Project context durable delivery", (it) => {
  it.effect.each(["{broken", '[{"name":"goal","value":"stale"}]'])(
    "restores full context from a corrupt accepted receipt without acknowledging it early: %s",
    (corrupt) =>
      Effect.gen(function* () {
        const input = yield* seed(`corrupt-${corrupt.length}`);
        const service = yield* Delivery.ProjectContextDelivery;
        const sql = yield* SqlClient.SqlClient;
        yield* (yield* Workspace.ProjectWorkspaceService).writeMemory({
          projectId: input.projectId,
          name: "MEMORY.md",
          content: "Keep the project decision",
          expectedRevision: null,
        });
        yield* (yield* service.prepare(input)).accepted;
        yield* sql`UPDATE project_context_deliveries SET accepted_json=${corrupt} WHERE project_id=${input.projectId}`;
        const restored = yield* Effect.gen(function* () {
          return yield* (yield* Delivery.ProjectContextDelivery).prepare({
            ...input,
            runId: "recovery",
          });
        }).pipe(Effect.provide(Layer.fresh(Delivery.layer)));
        for (const text of [
          "current snapshot",
          "Ship a useful project",
          "Preserve user files",
          "Keep the project decision",
        ])
          assert.include(restored.text, text);
        const rows = () => sql<{
          accepted_json: string;
          pending_run_id: string | null;
          pending_json: string | null;
        }>`
        SELECT accepted_json,pending_run_id,pending_json FROM project_context_deliveries WHERE project_id=${input.projectId}`;
        const pending = (yield* rows())[0]!;
        assert.equal(pending.accepted_json, corrupt);
        assert.equal(pending.pending_run_id, "recovery");
        assert.isArray(JSON.parse(pending.pending_json!));
        yield* restored.accepted;
        const accepted = (yield* rows())[0]!;
        assert.equal(accepted.accepted_json, pending.pending_json);
        assert.isNull(accepted.pending_run_id);
        assert.isNull(accepted.pending_json);
        assert.equal((yield* service.prepare({ ...input, runId: "after-recovery" })).text, "");
      }),
  );
  it.effect(
    "omits unchanged sections after acceptance and reloads receipts in a fresh service instance",
    () =>
      Effect.gen(function* () {
        const input = yield* seed("unchanged");
        const service = yield* Delivery.ProjectContextDelivery;
        const first = yield* service.prepare(input);
        assert.include(first.text, "Ship a useful project");
        yield* first.accepted;
        // Rebuild the service against the same persisted database, without its previous closure.
        const second = yield* Effect.gen(function* () {
          return yield* (yield* Delivery.ProjectContextDelivery).prepare({
            ...input,
            runId: "run-2",
          });
        }).pipe(Effect.provide(Delivery.layer));
        assert.equal(second.text, "");
        yield* second.accepted;
      }),
  );
  it.effect(
    "sends only edited memory sections and explicit removal after deleting and recreating the index",
    () =>
      Effect.gen(function* () {
        const input = yield* seed("edits");
        const service = yield* Delivery.ProjectContextDelivery;
        const memory = yield* Workspace.ProjectWorkspaceService;
        yield* (yield* service.prepare(input)).accepted;
        yield* memory.writeMemory({
          projectId: input.projectId,
          name: "MEMORY.md",
          content: "Decision A",
          expectedRevision: null,
        });
        const edit = yield* service.prepare({ ...input, runId: "edit" });
        assert.include(edit.text, "Decision A");
        assert.notInclude(edit.text, "Ship a useful project");
        assert.notInclude(edit.text, "Preserve user files");
        yield* edit.accepted;
        yield* memory.deleteMemory({
          projectId: input.projectId,
          name: "MEMORY.md",
          expectedRevision: 1,
        });
        const removal = yield* service.prepare({ ...input, runId: "delete" });
        assert.include(removal.text, "[memory_index]\n(empty; previous content removed)");
        yield* removal.accepted;
        yield* memory.writeMemory({
          projectId: input.projectId,
          name: "MEMORY.md",
          content: "Decision A",
          expectedRevision: null,
        });
        const recreated = yield* service.prepare({ ...input, runId: "recreate" });
        assert.include(recreated.text, "[memory_index]");
        assert.include(recreated.text, "Decision A");
      }),
  );
  it.effect(
    "retains immutable pending snapshots but restores current context on the next real prompt after ambiguous acceptance",
    () =>
      Effect.gen(function* () {
        const input = yield* seed("crash");
        const service = yield* Delivery.ProjectContextDelivery;
        const memory = yield* Workspace.ProjectWorkspaceService;
        const beforeCrash = yield* service.prepare(input);
        yield* memory.writeMemory({
          projectId: input.projectId,
          name: "MEMORY.md",
          content: "New evidence",
          expectedRevision: null,
        });
        assert.equal((yield* service.prepare(input)).text, beforeCrash.text);
        const newPrompt = yield* service.prepare({ ...input, runId: "new-user-message" });
        assert.include(newPrompt.text, "New evidence");
        assert.include(newPrompt.text, "current snapshot");
        yield* beforeCrash.accepted; // A late acknowledgement cannot acknowledge the newer run.
        const sql = yield* SqlClient.SqlClient;
        assert.equal(
          (yield* sql<{
            pending_run_id: string;
          }>`SELECT pending_run_id FROM project_context_deliveries WHERE project_id=${input.projectId}`)[0]
            ?.pending_run_id,
          "new-user-message",
        );
        yield* newPrompt.accepted;
        assert.equal((yield* service.prepare({ ...input, runId: "third" })).text, "");
      }),
  );
  it.effect(
    "isolates provider accounts, native continuations and projects; returning to retained native history reuses its receipt",
    () =>
      Effect.gen(function* () {
        const input = yield* seed("mixed");
        const service = yield* Delivery.ProjectContextDelivery;
        yield* (yield* service.prepare(input)).accepted;
        for (const change of [
          { driver: "codex", providerInstanceId: "codex-a" },
          { providerInstanceId: "claude-b" },
          { nativeThreadId: "fork" },
        ]) {
          assert.include(
            (yield* service.prepare({ ...input, ...change, runId: JSON.stringify(change) })).text,
            "current snapshot",
          );
        }
        assert.equal(
          (yield* service.prepare({
            ...input,
            providerThreadId: "new-runtime-handle",
            runId: "return",
          })).text,
          "",
        );
        const other = yield* seed("mixed-other");
        assert.include((yield* service.prepare(other)).text, "current snapshot");
        const unknown = { ...input, nativeThreadId: null, runId: "unknown-1" };
        yield* (yield* service.prepare(unknown)).accepted;
        assert.include(
          (yield* service.prepare({ ...unknown, runId: "unknown-2" })).text,
          "current snapshot",
        );
      }),
  );
  it.effect(
    "restores after completed native compaction, ignoring failed and foreign compactions",
    () =>
      Effect.gen(function* () {
        const input = yield* seed("compact");
        const service = yield* Delivery.ProjectContextDelivery;
        yield* (yield* service.prepare(input)).accepted;
        yield* compact(input, 1, "failed");
        yield* compact(input, 2, "completed", "foreign-native");
        const unchanged = yield* service.prepare({ ...input, runId: "unchanged" });
        assert.equal(unchanged.text, "");
        yield* unchanged.accepted;
        yield* compact(input, 3);
        const restored = yield* service.prepare({
          ...input,
          providerThreadId: "new-handle-for-same-native",
          runId: "after-compaction",
        });
        assert.include(restored.text, "current snapshot");
        yield* restored.accepted;
        assert.equal((yield* service.prepare({ ...input, runId: "after-restore" })).text, "");
      }),
  );
  it.effect(
    "fresh compaction restoration sees edits while paused, and deletion prevents stale acknowledgements or restoration",
    () =>
      Effect.gen(function* () {
        const input = yield* seed("purge-context");
        const other = yield* seed("purge-other");
        const service = yield* Delivery.ProjectContextDelivery;
        const sql = yield* SqlClient.SqlClient;
        const pending = yield* service.prepare(input);
        yield* (yield* service.prepare(other)).accepted;
        yield* (yield* Workspace.ProjectWorkspaceService).writeMemory({
          projectId: input.projectId,
          name: "MEMORY.md",
          content: "Latest memory",
          expectedRevision: null,
        });
        yield* sql`UPDATE projection_projects SET workspace_settings_json=${JSON.stringify({ ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, paused: true, archived: true })} WHERE project_id=${input.projectId}`;
        assert.include(yield* service.restore(input), "Latest memory");
        yield* (yield* ProjectStore.ProjectStoreV2).apply({
          sequence: 2,
          eventId: EventId.make("purge-context"),
          aggregateKind: "project",
          aggregateId: input.projectId,
          occurredAt: "now",
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.deleted",
          payload: { projectId: input.projectId, deletedAt: "now" },
        });
        yield* pending.accepted;
        assert.deepEqual(
          yield* sql`SELECT * FROM project_context_deliveries WHERE project_id=${input.projectId}`,
          [],
        );
        assert.equal(
          (yield* sql`SELECT * FROM project_context_deliveries WHERE project_id=${other.projectId}`)
            .length,
          1,
        );
        assert.equal((yield* service.restore(input).pipe(Effect.flip)).code, "not_found");
      }),
  );
  it.effect("sends a MEMORY.md edit as the changed lines, which rebuild the new index", () =>
    Effect.gen(function* () {
      const input = yield* seed("index-diff");
      const service = yield* Delivery.ProjectContextDelivery;
      const memory = yield* Workspace.ProjectWorkspaceService;
      const lines = Array.from(
        { length: 80 },
        (_, n) => `- [Topic ${n}](topic-${n}.md) - fact ${n}`,
      );
      yield* memory.writeMemory({
        projectId: input.projectId,
        name: "MEMORY.md",
        content: lines.join("\n"),
        expectedRevision: null,
      });
      const first = yield* service.prepare(input);
      yield* first.accepted;
      const before = (yield* memory.contextSnapshot(input.projectId, input.threadId)).find(
        (section) => section.name === "memory_index",
      )!.value;
      lines[40] = "- [Topic 40](topic-40.md) - fact 40, revised";
      yield* memory.writeMemory({
        projectId: input.projectId,
        name: "MEMORY.md",
        content: lines.join("\n"),
        expectedRevision: 1,
      });
      const after = (yield* memory.contextSnapshot(input.projectId, input.threadId)).find(
        (section) => section.name === "memory_index",
      )!.value;
      const edit = yield* service.prepare({ ...input, runId: "index-edit" });
      const body = edit.text.split("[memory_index]\n")[1]!.split("\n\n[")[0]!;
      const diff = body.split("\n").slice(1).join("\n");
      assert.include(body, "line changes to the previous [memory_index]");
      assert.notInclude(edit.text, "fact 39\n");
      assert.notInclude(edit.text, "Inventory revision");
      assert.equal(applyProjectContextLineDiff(before, diff), after);
      assert.isBelow(edit.text.length, after.length);
      yield* edit.accepted;
      // Unchanged inputs: byte-identical snapshots and an empty delta.
      const again = yield* memory.contextSnapshot(input.projectId, input.threadId);
      const twice = yield* memory.contextSnapshot(input.projectId, input.threadId);
      assert.equal(JSON.stringify(again), JSON.stringify(twice));
      assert.equal((yield* service.prepare({ ...input, runId: "index-same" })).text, "");
    }),
  );
  it.effect("sends the full snapshot after a restore, even one that lands after a receipt", () =>
    Effect.gen(function* () {
      const input = yield* seed("late-restore");
      const service = yield* Delivery.ProjectContextDelivery;
      const memory = yield* Workspace.ProjectWorkspaceService;
      const lines = Array.from({ length: 40 }, (_, n) => `- fact ${n}`);
      yield* memory.writeMemory({
        projectId: input.projectId,
        name: "MEMORY.md",
        content: lines.join("\n"),
        expectedRevision: null,
      });
      // B is acknowledged.
      yield* (yield* service.prepare(input)).accepted;
      // Another thread adds a line, then a late restore delivers that state (C)
      // to the model without any receipt.
      lines.push("- fact added elsewhere");
      yield* memory.writeMemory({
        projectId: input.projectId,
        name: "MEMORY.md",
        content: lines.join("\n"),
        expectedRevision: 1,
      });
      const restored = yield* service.restore(input);
      assert.include(restored, "fact added elsewhere");
      // Comparing against B would send the added line again as a diff.
      const next = yield* service.prepare({ ...input, runId: "after-restore" });
      assert.include(next.text, "current snapshot");
      assert.notInclude(next.text, "line changes to the previous");
      yield* next.accepted;
      assert.equal((yield* service.prepare({ ...input, runId: "settled" })).text, "");
    }),
  );
  it.effect("keeps the receipt of another native history when one is restored", () =>
    Effect.gen(function* () {
      const input = yield* seed("restore-scope");
      const other = { ...input, nativeThreadId: "native-other", runId: "other-1" };
      const service = yield* Delivery.ProjectContextDelivery;
      yield* (yield* service.prepare(input)).accepted;
      yield* (yield* service.prepare(other)).accepted;
      yield* service.restore(input);
      const restoredHistory = yield* service.prepare({ ...input, runId: "after" });
      assert.include(restoredHistory.text, "current snapshot");
      // The other history still holds its value, so nothing is resent there.
      assert.equal((yield* service.prepare({ ...other, runId: "other-2" })).text, "");
    }),
  );
  it.effect("never acknowledges a prompt prepared before a restore", () =>
    Effect.gen(function* () {
      const input = yield* seed("restore-pending");
      const service = yield* Delivery.ProjectContextDelivery;
      yield* (yield* service.prepare(input)).accepted;
      const pending = yield* service.prepare({ ...input, runId: "before-restore" });
      yield* service.restore(input);
      yield* pending.accepted;
      const next = yield* service.prepare({ ...input, runId: "after-restore" });
      assert.include(next.text, "current snapshot");
    }),
  );
  it.effect("restores the whole index and role after a compaction, not a diff", () =>
    Effect.gen(function* () {
      const input = yield* seed("index-compaction");
      const service = yield* Delivery.ProjectContextDelivery;
      const memory = yield* Workspace.ProjectWorkspaceService;
      yield* memory.writeMemory({
        projectId: input.projectId,
        name: "MEMORY.md",
        content: "first fact\nsecond fact",
        expectedRevision: null,
      });
      yield* (yield* service.prepare(input)).accepted;
      yield* memory.writeMemory({
        projectId: input.projectId,
        name: "MEMORY.md",
        content: "first fact\nsecond fact, revised",
        expectedRevision: 1,
      });
      yield* compact(input, 1);
      const resumed = yield* service.prepare({ ...input, runId: "after-compaction" });
      for (const text of [
        "current snapshot",
        "[role]",
        "[environment]",
        "Ship a useful project",
        "first fact\nsecond fact, revised",
      ])
        assert.include(resumed.text, text);
      assert.notInclude(resumed.text, "line changes to the previous");
    }),
  );
  it.effect("sends nothing again when a topic file is written", () =>
    Effect.gen(function* () {
      const input = yield* seed("topic-files");
      const service = yield* Delivery.ProjectContextDelivery;
      const memory = yield* Workspace.ProjectWorkspaceService;
      const first = (yield* service.prepare(input)).text;
      assert.notInclude(first, "[memory_inventory]");
      yield* (yield* service.prepare(input)).accepted;
      for (let n = 0; n < 3; n++)
        yield* memory.writeMemory({
          projectId: input.projectId,
          name: `decision_topic_${n}.md`,
          content: "x",
          expectedRevision: null,
        });
      const late = (yield* service.prepare({ ...input, runId: "late-edit" })).text;
      assert.notInclude(late, "[memory_index]");
      assert.notInclude(late, "[memory_core]");
      assert.notInclude(late, "[memory_inventory]");
    }),
  );
  it.effect("replaces the index with CORE.md once the project has one", () =>
    Effect.gen(function* () {
      const input = yield* seed("core");
      const service = yield* Delivery.ProjectContextDelivery;
      const memory = yield* Workspace.ProjectWorkspaceService;
      yield* (yield* service.prepare(input)).accepted;
      yield* memory.writeMemory({
        projectId: input.projectId,
        name: "CORE.md",
        content: "- Never force an update on a busy machine.",
        expectedRevision: null,
      });
      const changed = (yield* service.prepare({ ...input, runId: "core-added" })).text;
      assert.include(changed, "[memory_core]");
      assert.include(changed, "Never force an update on a busy machine.");
      assert.include(changed, "[memory_index]\n(empty; previous content removed)");
      assert.include(changed, "keep no index");
    }),
  );
  it.effect("computes workspace contextSnapshot before opening the SQLite transaction", () =>
    Effect.gen(function* () {
      const input = yield* seed("tx-scope");
      const baseSql = yield* SqlClient.SqlClient;
      const baseWorkspace = yield* Workspace.ProjectWorkspaceService;
      const events: Array<string> = [];

      const instrumentedSql: SqlClient.SqlClient = Object.assign(
        (...args: Parameters<SqlClient.SqlClient>) => baseSql(...args),
        baseSql,
        {
          withTransaction: <R, E, A>(effect: Effect.Effect<A, E, R>) =>
            Effect.sync(() => {
              events.push("tx:start");
            }).pipe(
              Effect.andThen(baseSql.withTransaction(effect)),
              Effect.tap(() =>
                Effect.sync(() => {
                  events.push("tx:end");
                }),
              ),
            ),
        },
      );
      const instrumentedWorkspace: Workspace.ProjectWorkspaceService["Service"] = {
        ...baseWorkspace,
        contextSnapshot: (...args) =>
          Effect.sync(() => {
            events.push("snapshot:start");
          }).pipe(
            Effect.andThen(baseWorkspace.contextSnapshot(...args)),
            Effect.tap(() =>
              Effect.sync(() => {
                events.push("snapshot:end");
              }),
            ),
          ),
      };

      const instrumentedLayer = Layer.fresh(Delivery.layer).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(SqlClient.SqlClient, instrumentedSql),
            Layer.succeed(Workspace.ProjectWorkspaceService, instrumentedWorkspace),
          ),
        ),
      );

      const prepared = yield* Effect.gen(function* () {
        return yield* (yield* Delivery.ProjectContextDelivery).prepare(input);
      }).pipe(Effect.provide(instrumentedLayer));

      assert.include(prepared.text, "Ship a useful project");
      assert.deepStrictEqual(events, ["snapshot:start", "snapshot:end", "tx:start", "tx:end"]);
    }),
  );
  it.effect(
    "fails with not_found and does not recreate receipts if the project is deleted after contextSnapshot",
    () =>
      Effect.gen(function* () {
        const input = yield* seed("delete-race");
        const baseSql = yield* SqlClient.SqlClient;
        const baseWorkspace = yield* Workspace.ProjectWorkspaceService;
        const projectStore = yield* ProjectStore.ProjectStoreV2;

        const racingWorkspace: Workspace.ProjectWorkspaceService["Service"] = {
          ...baseWorkspace,
          contextSnapshot: (...args) =>
            baseWorkspace.contextSnapshot(...args).pipe(
              Effect.tap(() =>
                projectStore
                  .apply({
                    sequence: 2,
                    eventId: EventId.make("delete-race-evt"),
                    aggregateKind: "project",
                    aggregateId: input.projectId,
                    occurredAt: "now",
                    commandId: null,
                    causationEventId: null,
                    correlationId: null,
                    metadata: {},
                    type: "project.deleted",
                    payload: { projectId: input.projectId, deletedAt: "now" },
                  })
                  .pipe(Effect.orDie),
              ),
            ),
        };

        const racingLayer = Layer.fresh(Delivery.layer).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(SqlClient.SqlClient, baseSql),
              Layer.succeed(Workspace.ProjectWorkspaceService, racingWorkspace),
            ),
          ),
        );

        const error = yield* Effect.gen(function* () {
          return yield* (yield* Delivery.ProjectContextDelivery).prepare(input);
        }).pipe(Effect.provide(racingLayer), Effect.flip);

        assert.equal(error.code, "not_found");
        assert.deepEqual(
          yield* baseSql`SELECT * FROM project_context_deliveries WHERE project_id=${input.projectId}`,
          [],
        );
      }),
  );
});

it("bounds snapshots and Unicode without silently retaining removed sections", () => {
  const snapshot = projectContextSnapshot([
    ["goal", "g".repeat(8000)],
    ["instructions", "i".repeat(16000)],
    ["memory_index", "😀".repeat(32000)],
  ]);
  const text = projectContextDelta("bounded", snapshot, null);
  assert.isAtMost(text.length, PROJECT_CONTEXT_CHARACTER_LIMIT);
  assert.isFalse(/[\uD800-\uDBFF]$/.test(snapshot.at(-1)!.value));
  assert.include(projectContextDelta("bounded", [], snapshot), "previous content removed");
});

it("never calls a section that was always empty removed", () => {
  // Regression: a first snapshot printed "[goal] (empty; previous content removed)" for a
  // goal nobody ever set, which read as data loss.
  const first = projectContextDelta("p", projectContextSnapshot([["goal", ""]]), null);
  assert.include(first, "[goal]\n(empty)");
  assert.notInclude(first, "previous content removed");
  const cleared = projectContextDelta(
    "p",
    projectContextSnapshot([["goal", ""]]),
    projectContextSnapshot([["goal", "Ship it"]]),
  );
  assert.include(cleared, "[goal]\n(empty; previous content removed)");
});
