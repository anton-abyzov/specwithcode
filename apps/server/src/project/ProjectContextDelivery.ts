import { parseJson, stringifyJson } from "../json.ts";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import {
  ProjectWorkspaceError,
  type MessageId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import {
  contextDigest,
  projectContextDelta,
  type ProjectContextSnapshot,
} from "./ProjectContextSnapshot.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Workspace from "./ProjectWorkspaceService.ts";
import { ownerCheckWords } from "./assistantOwnership.ts";
import * as ProjectKnowledge from "./knowledge/ProjectKnowledge.ts";
import { isKnowledgeDocumentSection } from "./knowledge/knowledgeSections.ts";

export type ProjectContextIdentity = {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly providerInstanceId: string;
  readonly driver: string;
  readonly providerThreadId: string;
  readonly nativeThreadId: string | null;
  readonly runId: string;
  /**
   * Whether worker threads receive memory files and hub artifacts in full.
   * Off for drivers that confirm no delivery, which would be sent every
   * document again on every turn, and for native commands; they get the
   * knowledge catalog and search it.
   */
  readonly inlineKnowledge?: boolean;
};
type Prepared = {
  readonly text: string;
  readonly accepted: Effect.Effect<void, ProjectWorkspaceError>;
};
type Row = {
  accepted_json: string | null;
  accepted_epoch: string | null;
  pending_run_id: string | null;
  pending_json: string | null;
  pending_epoch: string | null;
  pending_text: string | null;
};
export class ProjectContextDelivery extends Context.Service<
  ProjectContextDelivery,
  {
    readonly prepare: (
      identity: ProjectContextIdentity,
    ) => Effect.Effect<Prepared, ProjectWorkspaceError>;
    /** The full snapshot for a native history whose context was compacted away. */
    readonly restore: (
      identity: ProjectContextIdentity,
    ) => Effect.Effect<string, ProjectWorkspaceError>;
    /**
     * The personal assistant coordinator's owner-check note for the words the
     * person typed in the run's message, read as stored (1771); "" elsewhere.
     * Outside the receipt: it is computed again for each message, so no
     * section revision changes.
     */
    readonly ownerNote?: (input: {
      readonly projectId: ProjectId;
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly messageId: MessageId;
    }) => Effect.Effect<string>;
  }
>()("specweave-studio/project/ProjectContextDelivery") {}

// A stale/corrupt receipt cannot justify omitting context. Recover conservatively.
function decodeSnapshot(value: string | null): ProjectContextSnapshot | null {
  if (value === null) return null;
  try {
    const decoded: unknown = parseJson(value);
    return Array.isArray(decoded) &&
      decoded.every(
        (section) =>
          section !== null &&
          typeof section === "object" &&
          typeof section.name === "string" &&
          typeof section.value === "string" &&
          typeof section.revision === "string",
      )
      ? decoded
      : null;
  } catch {
    return null;
  }
}

/** A receipt keeps each knowledge document's revision, not its text; deltas compare revisions only. */
function receiptOf(snapshot: ProjectContextSnapshot): ProjectContextSnapshot {
  return snapshot.map((section) =>
    isKnowledgeDocumentSection(section.name) ? { ...section, value: "" } : section,
  );
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const workspace = yield* Workspace.ProjectWorkspaceService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  /**
   * The words the person typed in the message the run answers, from the stored
   * message: the provider text can carry handoff history, child results and
   * notes in front of it. A restart continuation repeats no typed words.
   */
  const typedWords = (threadId: ThreadId, runId: RunId, messageId: MessageId) =>
    projections
      .getThreadRecords(threadId, ["messages", "runs"], {
        messageIds: [messageId],
        runIds: [runId],
      })
      .pipe(
        Effect.map(({ messages, runs }) => {
          const run = runs.find((candidate) => candidate.id === runId);
          if (run === undefined || run.restartContinuationOfRunId !== undefined) return null;
          const stored = messages.find((candidate) => candidate.id === messageId);
          if (stored === undefined || stored.role !== "user") return null;
          return ownerCheckWords({ ...stored, messageId: stored.id });
        }),
        Effect.orElseSucceed(() => null),
      );
  const knowledge = yield* Effect.serviceOption(ProjectKnowledge.ProjectKnowledge);
  /** Index work happens here, before the transaction; the snapshot only reads the result. */
  const knowledgeReady = (projectId: ProjectId) =>
    Option.isSome(knowledge) ? knowledge.value.ready(projectId) : Effect.void;
  const failure = (projectId: ProjectId) =>
    Effect.mapError((cause: unknown) =>
      Schema.is(ProjectWorkspaceError)(cause)
        ? cause
        : new ProjectWorkspaceError({ projectId, code: "operation_failed" }),
    );
  // Runtime process/session IDs and model choice do not identify retained native history.
  // Unknown native identity is conservative: no cross-run receipt reuse.
  const scopeKey = (identity: ProjectContextIdentity) =>
    contextDigest(
      stringifyJson([
        identity.projectId,
        identity.threadId,
        identity.driver,
        identity.providerInstanceId,
        identity.nativeThreadId ?? `unknown:${identity.providerThreadId}:${identity.runId}`,
      ]),
    );
  const prepare = (identity: ProjectContextIdentity) =>
    knowledgeReady(identity.projectId).pipe(
      // Compute the memory/knowledge snapshot before opening the SQLite write
      // transaction so disk reads do not hold the SQLite writer lock.
      Effect.andThen(
        workspace.contextSnapshot(
          identity.projectId,
          identity.threadId,
          false,
          identity.inlineKnowledge ?? true,
        ),
      ),
      Effect.flatMap((next) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const { projectId, threadId, nativeThreadId, runId } = identity;
            // Re-check inside the transaction so a project deletion that committed
            // after contextSnapshot cannot have its purged receipt recreated.
            const liveProject = yield* sql<{ readonly project_id: string }>`
      SELECT project_id FROM projection_projects
      WHERE project_id = ${projectId} AND deleted_at IS NULL
      LIMIT 1`;
            if (liveProject.length === 0) {
              return yield* new ProjectWorkspaceError({ projectId, code: "not_found" });
            }
            const key = scopeKey(identity);
            const compactions =
              nativeThreadId === null
                ? []
                : yield* sql<{ turn_item_id: string }>`
      SELECT item.turn_item_id FROM orchestration_v2_projection_turn_items item
      JOIN orchestration_v2_projection_runs run ON run.run_id = item.run_id
      WHERE item.thread_id = ${threadId}
        AND item.type = 'compaction' AND item.status = 'completed'
        AND EXISTS (SELECT 1 FROM orchestration_v2_projection_run_attempts attempt
          WHERE attempt.run_id = item.run_id AND attempt.provider_thread_id = item.provider_thread_id
            AND attempt.provider = ${identity.driver} AND attempt.provider_instance_id = ${identity.providerInstanceId}
            AND json_extract(attempt.payload_json, '$.nativeThreadId') = ${nativeThreadId})
      ORDER BY run.ordinal DESC, item.ordinal DESC, item.turn_item_id DESC LIMIT 1`;
            const epoch = compactions[0]?.turn_item_id ?? "initial";
            const rows =
              yield* sql<Row>`SELECT * FROM project_context_deliveries WHERE scope_key=${key}`;
            const previous = rows[0];
            // A retry of the same run reuses its immutable snapshot even if memory was edited meanwhile.
            // A different real prompt after ambiguous acceptance restores the current full snapshot.
            const pendingSameRun =
              previous?.pending_run_id === runId &&
              previous.pending_epoch === epoch &&
              previous.pending_text !== null &&
              decodeSnapshot(previous.pending_json) !== null;
            const snapshotJson = pendingSameRun
              ? previous.pending_json!
              : stringifyJson(receiptOf(next));
            const baseline =
              previous?.accepted_json &&
              previous.accepted_epoch === epoch &&
              previous.pending_run_id === null
                ? decodeSnapshot(previous.accepted_json)
                : null;
            const text = pendingSameRun
              ? previous.pending_text!
              : projectContextDelta(projectId, next, baseline);
            yield* sql`INSERT INTO project_context_deliveries (scope_key,project_id,thread_id,accepted_json,accepted_epoch,pending_run_id,pending_json,pending_epoch,pending_text,updated_at)
      VALUES (${key},${projectId},${threadId},${previous?.accepted_json ?? null},${previous?.accepted_epoch ?? null},${runId},${snapshotJson},${epoch},${text},${DateTime.formatIso(DateTime.nowUnsafe())})
      ON CONFLICT(scope_key) DO UPDATE SET pending_run_id=excluded.pending_run_id,pending_json=excluded.pending_json,pending_epoch=excluded.pending_epoch,pending_text=excluded.pending_text,updated_at=excluded.updated_at`;
            const accepted =
              sql`UPDATE project_context_deliveries SET accepted_json=pending_json,accepted_epoch=pending_epoch,pending_run_id=NULL,pending_json=NULL,pending_epoch=NULL,pending_text=NULL,updated_at=${DateTime.formatIso(DateTime.nowUnsafe())}
      WHERE scope_key=${key} AND pending_run_id=${runId} AND pending_json=${snapshotJson} AND pending_epoch=${epoch}`.pipe(
                Effect.asVoid,
                failure(projectId),
              );
            return { text, accepted };
          }),
        ),
      ),
      failure(identity.projectId),
    );
  return ProjectContextDelivery.of({
    prepare,
    ownerNote: ({ projectId, threadId, runId, messageId }) =>
      workspace.assistantOwnerNote(projectId, threadId, typedWords(threadId, runId, messageId)),
    // Hook delivery is deliberately not an acceptance receipt. A crash/compaction race may
    // restore context once more on the next real prompt, but never replays user work.
    restore: ({ projectId, threadId, ...identity }) =>
      knowledgeReady(projectId).pipe(
        // A restore is not receipted, so knowledge comes as the catalog.
        Effect.andThen(workspace.contextSnapshot(projectId, threadId, true, false)),
        Effect.map((snapshot) => projectContextDelta(projectId, snapshot, null)),
        // The restore replaces what this native history holds, so its receipt
        // no longer says what the model saw. Retire it: the accepted value no
        // longer matches any epoch and a pending one can no longer be
        // accepted, so the next prompt sends the full snapshot, never a line
        // diff against a replaced value. Other histories of the thread keep
        // theirs. Codex makes the next turn wait for the injection, so that
        // full snapshot reaches the model after this one.
        Effect.tap(() =>
          sql`UPDATE project_context_deliveries SET accepted_epoch = accepted_epoch || ':restored', pending_epoch = pending_epoch || ':restored', updated_at=${DateTime.formatIso(DateTime.nowUnsafe())}
      WHERE scope_key=${scopeKey({ projectId, threadId, ...identity })}`.pipe(failure(projectId)),
        ),
      ),
  });
});
export const layer = Layer.effect(ProjectContextDelivery, make);
