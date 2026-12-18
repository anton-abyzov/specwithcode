import {
  CommandId,
  type EnvironmentId,
  type EventId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  OrchestrationV2ExecutionNodeJson,
  type OrchestrationV2TurnItem,
  OrchestrationV2TurnItemJson,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { localChildOwnership } from "./ChildMachineHandoff.ts";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "./IdAllocator.ts";

/**
 * Closes nodes and turn items a provider left open on a run that has ended:
 * Codex to-do lists, and reasoning or tool steps cut short by an interrupt.
 * Run finalization closes only the root and the run's subagents, so these
 * would read as running forever. A secret or access card still waiting on a
 * run that ended is closed as cancelled: the agent that asked has stopped.
 *
 * Each settle event is stamped with the thread's current updated time, so
 * the thread keeps its place in the list and its auto-archive date. The
 * write is refused inside its transaction when that time or any settled row
 * changed since the read; the next sweep reads again.
 */

export const LEAKED_NODE_SWEEP_INTERVAL = "5 minutes";
export const LEAKED_NODE_MIN_AGE = Duration.minutes(10);
export const LEAKED_NODE_BATCH = 200;

// A rolled-back run owns only request cards here; they settle as cancelled.
type EndedStatus = "completed" | "interrupted" | "failed" | "cancelled" | "rolled_back";
type SettledStatus = "completed" | "interrupted" | "failed" | "cancelled";

const ENDED_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
]);

interface ThreadColumns {
  readonly thread_id: string;
  readonly thread_updated_at: string;
  readonly moved_kind: string | null;
  readonly execution_type: string | null;
  readonly execution_machine_id: string | null;
}

interface OwnerColumns {
  readonly owner_status: string;
  readonly owner_completed_at: string;
}

export interface LeakedNodeRow extends ThreadColumns, OwnerColumns {
  readonly payload_json: string;
  /** The newest settled item on the node, when it has one. */
  readonly settled_item_status: string | null;
}

export interface LeakedItemRow extends ThreadColumns, OwnerColumns {
  readonly payload_json: string;
}

/** The same test as `localChildOwnership`, on a stored thread payload. */
const ownedHere = (
  sql: SqlClient.SqlClient,
  payload: Statement.Fragment,
  environmentId: string | null,
) => sql`
  (COALESCE(json_extract(${payload}, '$.movedTo.kind'), '') <> 'handoff'
    AND (COALESCE(json_type(${payload}, '$.execution'), 'null') = 'null'
      OR json_extract(${payload}, '$.execution.executionMachineId') = ${environmentId}))
`;

/** A provider-native child runs in its parent's process: the parent's owner decides. */
const nativeParentJoin = (sql: SqlClient.SqlClient) => sql`
  LEFT JOIN orchestration_v2_projection_threads p
    ON json_extract(t.payload_json, '$.creationSource') = 'provider'
    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
    AND p.thread_id = json_extract(t.payload_json, '$.lineage.parentThreadId')
`;

/**
 * What a sweep may touch on a thread: this machine owns it, nothing runs or
 * waits on a person, and no provider reports background work. A run (or
 * runless root) still owning background-capable items or open subagent rows
 * is left whole. A card on an ended run is settled with it, so only a runless
 * card holds its root.
 */
const quietFilters = (sql: SqlClient.SqlClient, environmentId: string | null) => sql`
  t.deleted_at IS NULL
  AND ${ownedHere(sql, sql`t.payload_json`, environmentId)}
  AND (p.thread_id IS NULL OR ${ownedHere(sql, sql`p.payload_json`, environmentId)})
  AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_runs ar
    WHERE ar.thread_id = t.thread_id
      AND ar.status IN ('preparing', 'starting', 'running', 'waiting')
  )
  AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_runtime_requests q
    WHERE q.thread_id = t.thread_id AND q.status = 'pending'
  )
  AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_provider_threads pt
    WHERE pt.thread_id = t.thread_id
      AND CASE WHEN json_valid(pt.payload_json)
        THEN json_array_length(pt.payload_json, '$.pendingBackgroundTasks') > 0
        ELSE 0 END
  )
  AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_turn_items b
    LEFT JOIN orchestration_v2_projection_nodes bn ON bn.node_id = b.node_id
    WHERE b.thread_id = t.thread_id
      AND b.status IN ('pending', 'running', 'waiting')
      AND (
        b.type IN (
          'command_execution', 'dynamic_tool', 'subagent',
          'approval_request', 'user_input_request'
        )
        OR (b.type IN ('secret_request', 'access_request') AND r.run_id IS NULL)
      )
      AND (
        (r.run_id IS NOT NULL AND b.run_id = r.run_id)
        OR (r.run_id IS NULL AND b.run_id IS NULL AND bn.root_node_id = root.node_id)
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_subagents s
    WHERE s.thread_id = t.thread_id
      AND ((r.run_id IS NOT NULL AND s.run_id = r.run_id)
        OR (r.run_id IS NULL AND s.run_id IS NULL))
      AND s.status IN ('idle', 'pending', 'running', 'waiting')
  )
`;

/** The run ended, or (runless) the root turn above it ended, before `olderThan`. */
const endedOwner = (sql: SqlClient.SqlClient, runId: Statement.Fragment, olderThan: string) => sql`
  (
    (${runId} IS NOT NULL
      AND r.status IN ('completed', 'interrupted', 'failed', 'cancelled')
      AND r.completed_at IS NOT NULL
      AND r.completed_at <= ${olderThan})
    OR (${runId} IS NULL
      AND root.status IN ('completed', 'interrupted', 'failed', 'cancelled')
      AND root.completed_at IS NOT NULL
      AND root.completed_at <= ${olderThan})
  )
`;

const threadColumns = (sql: SqlClient.SqlClient) => sql`
  t.thread_id AS thread_id,
  t.updated_at AS thread_updated_at,
  json_extract(t.payload_json, '$.movedTo.kind') AS moved_kind,
  json_type(t.payload_json, '$.execution') AS execution_type,
  json_extract(t.payload_json, '$.execution.executionMachineId') AS execution_machine_id,
  COALESCE(r.status, root.status) AS owner_status,
  COALESCE(r.completed_at, root.completed_at) AS owner_completed_at
`;

/**
 * Open nodes on ended runs (and runless nodes under an ended root turn). The
 * status filter repeats the partial index `orchestration_v2_projection_nodes_active_idx`.
 * Subagent nodes and runless root turns are left to their own settlement.
 */
export const selectLeakedOpenNodes = (
  sql: SqlClient.SqlClient,
  input: {
    readonly olderThan: string;
    readonly limit: number;
    readonly environmentId: string | null;
  },
) =>
  sql<LeakedNodeRow>`
    SELECT
      ${threadColumns(sql)},
      n.payload_json AS payload_json,
      (
        SELECT li.status FROM orchestration_v2_projection_turn_items li
        WHERE li.node_id = n.node_id
          AND li.status IN ('completed', 'interrupted', 'failed', 'cancelled')
        ORDER BY li.ordinal DESC
        LIMIT 1
      ) AS settled_item_status
    FROM orchestration_v2_projection_nodes n
    JOIN orchestration_v2_projection_threads t ON t.thread_id = n.thread_id
    ${nativeParentJoin(sql)}
    LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = n.run_id
    LEFT JOIN orchestration_v2_projection_nodes root
      ON n.run_id IS NULL
      AND root.node_id = n.root_node_id
      AND root.node_id <> n.node_id
      AND root.kind = 'root_turn'
      AND root.run_id IS NULL
    WHERE n.status IN ('pending','starting','running','waiting')
      AND n.kind <> 'subagent'
      AND NOT (n.kind = 'root_turn' AND n.run_id IS NULL)
      AND ${endedOwner(sql, sql`n.run_id`, input.olderThan)}
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_subagents os
        WHERE os.subagent_id = n.node_id
          AND os.status IN ('idle', 'pending', 'running', 'waiting')
      )
      AND ${quietFilters(sql, input.environmentId)}
    ORDER BY n.thread_id, n.node_id
    LIMIT ${input.limit}
  `;

/**
 * Open turn items on ended runs (and runless items under an ended root turn),
 * whatever their node's state. Background-capable and request items are left
 * to their owners, as are items directly on a runless root turn. A secret or
 * access card on a run is the exception: once that run ended, nothing answers it.
 */
export const selectLeakedOpenItems = (
  sql: SqlClient.SqlClient,
  input: {
    readonly olderThan: string;
    readonly limit: number;
    readonly environmentId: string | null;
  },
) =>
  sql<LeakedItemRow>`
    SELECT
      ${threadColumns(sql)},
      i.payload_json AS payload_json
    -- Otherwise SQLite can prefer an ordered scan over the entire item history.
    FROM orchestration_v2_projection_turn_items i
      INDEXED BY orchestration_v2_projection_turn_items_active_ordinal_idx
    JOIN orchestration_v2_projection_threads t ON t.thread_id = i.thread_id
    ${nativeParentJoin(sql)}
    LEFT JOIN orchestration_v2_projection_nodes n ON n.node_id = i.node_id
    LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = i.run_id
    LEFT JOIN orchestration_v2_projection_nodes root
      ON i.run_id IS NULL
      AND n.run_id IS NULL
      AND root.node_id = n.root_node_id
      AND root.node_id <> n.node_id
      AND root.kind = 'root_turn'
      AND root.run_id IS NULL
    WHERE i.status IN ('pending', 'running', 'waiting')
      AND (
        i.type NOT IN (
          'command_execution', 'dynamic_tool', 'subagent',
          'approval_request', 'user_input_request', 'secret_request', 'access_request'
        )
        OR (i.type IN ('secret_request', 'access_request') AND i.run_id IS NOT NULL)
      )
      AND (n.node_id IS NULL OR n.kind <> 'subagent')
      AND (
        ${endedOwner(sql, sql`i.run_id`, input.olderThan)}
        -- A rolled-back run never answers its card either.
        OR (i.type IN ('secret_request', 'access_request')
          AND r.status = 'rolled_back'
          AND r.completed_at IS NOT NULL
          AND r.completed_at <= ${input.olderThan})
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_subagents os
        WHERE os.subagent_id = i.node_id
          AND os.status IN ('idle', 'pending', 'running', 'waiting')
      )
      AND ${quietFilters(sql, input.environmentId)}
    ORDER BY i.thread_id, i.turn_item_id
    LIMIT ${input.limit}
  `;

/** A run or root that failed does not mean each step in it failed. */
export function endedOwnerOutcome(status: EndedStatus): SettledStatus {
  if (status === "rolled_back") return "cancelled";
  return status === "failed" ? "interrupted" : status;
}

const isSettledStatus = (status: string | null): status is SettledStatus =>
  status !== null && ENDED_STATUSES.has(status);

const later = (left: DateTime.Utc, right: DateTime.Utc) =>
  DateTime.toEpochMillis(left) >= DateTime.toEpochMillis(right) ? left : right;

export interface LeakedNode {
  readonly node: OrchestrationV2ExecutionNode;
  readonly ownerStatus: EndedStatus;
  readonly ownerCompletedAt: DateTime.Utc;
  readonly settledItemStatus: SettledStatus | null;
}

export interface LeakedItem {
  readonly item: OrchestrationV2TurnItem;
  readonly ownerStatus: EndedStatus;
  readonly ownerCompletedAt: DateTime.Utc;
}

/**
 * The events that close one thread's leaked nodes and items. A node takes its
 * newest settled item's status when it has no open item left, else its run's
 * outcome; an item on a node closed here takes that node's status. A secret or
 * access card is cancelled, so it takes no answer.
 */
export function planLeakedNodeSettlement(input: {
  readonly thread: { readonly id: ThreadId; readonly updatedAt: DateTime.Utc };
  readonly nodes: ReadonlyArray<LeakedNode>;
  readonly items: ReadonlyArray<LeakedItem>;
  readonly eventIds: () => EventId;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const occurredAt = input.thread.updatedAt;
  const openItemNodes = new Set(input.items.map((entry) => entry.item.nodeId));
  const nodeStatus = new Map<string, SettledStatus>();
  const events: Array<OrchestrationV2DomainEvent> = [];
  for (const entry of input.nodes) {
    const status =
      !openItemNodes.has(entry.node.id) && entry.settledItemStatus !== null
        ? entry.settledItemStatus
        : endedOwnerOutcome(entry.ownerStatus);
    nodeStatus.set(entry.node.id, status);
    events.push({
      id: input.eventIds(),
      type: "node.updated",
      threadId: input.thread.id,
      ...(entry.node.runId === null ? {} : { runId: entry.node.runId }),
      nodeId: entry.node.id,
      occurredAt,
      payload: {
        ...entry.node,
        status,
        completedAt: entry.node.completedAt ?? entry.ownerCompletedAt,
      },
    });
  }
  for (const entry of input.items) {
    const item = entry.item;
    const card = item.type === "secret_request" || item.type === "access_request";
    const status = card
      ? "cancelled"
      : ((item.nodeId === null ? undefined : nodeStatus.get(item.nodeId)) ??
        endedOwnerOutcome(entry.ownerStatus));
    const completedAt = item.completedAt ?? entry.ownerCompletedAt;
    events.push({
      id: input.eventIds(),
      type: "turn-item.updated",
      threadId: input.thread.id,
      ...(item.runId === null ? {} : { runId: item.runId }),
      ...(item.nodeId === null ? {} : { nodeId: item.nodeId }),
      occurredAt,
      payload: {
        ...item,
        status,
        completedAt,
        updatedAt: later(item.updatedAt, completedAt),
        ...(item.type === "secret_request" && item.secretStatus === "pending"
          ? { secretStatus: "cancelled" }
          : {}),
        ...(item.type === "access_request" && item.accessStatus === "pending"
          ? { accessStatus: "cancelled" }
          : {}),
        ...(item.type === "reasoning" ||
        item.type === "assistant_message" ||
        item.type === "proposed_plan"
          ? { streaming: false }
          : {}),
      } as OrchestrationV2TurnItem,
    });
  }
  return events;
}

/** A short stable digest, so a command id names the exact rows it settled. */
function digest(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(16);
}

const decodeNode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ExecutionNodeJson),
);
const decodeItem = Schema.decodeUnknownEffect(Schema.fromJsonString(OrchestrationV2TurnItemJson));

function locallyOwned(row: ThreadColumns, environmentId: EnvironmentId | null): boolean {
  const thread = {
    movedTo: row.moved_kind === null ? null : { kind: row.moved_kind },
    execution:
      row.execution_type === null || row.execution_type === "null"
        ? null
        : { executionMachineId: row.execution_machine_id },
  } as unknown as Pick<OrchestrationV2AppThread, "execution" | "movedTo">;
  return localChildOwnership(thread, environmentId);
}

interface ThreadBatch {
  readonly columns: ThreadColumns;
  readonly nodes: Array<LeakedNodeRow>;
  readonly items: Array<LeakedItemRow>;
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const updateHold = yield* ServiceUpdateHold.optional;
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const environmentId = Option.isNone(environment)
    ? null
    : yield* environment.value.getEnvironmentId;

  /** Read inside the write: the thread's time and every settled row are as read. */
  const unchangedSinceRead = (
    batch: ThreadBatch,
    nodeIds: ReadonlyArray<string>,
    itemIds: ReadonlyArray<string>,
  ) =>
    Effect.gen(function* () {
      const thread = yield* sql<{
        readonly updated_at: string;
        readonly deleted_at: string | null;
      }>`
        SELECT updated_at, deleted_at FROM orchestration_v2_projection_threads
        WHERE thread_id = ${batch.columns.thread_id}
      `;
      if (
        thread[0] === undefined ||
        thread[0].deleted_at !== null ||
        thread[0].updated_at !== batch.columns.thread_updated_at
      ) {
        return "The thread changed after the leaked node sweep read it.";
      }
      if (nodeIds.length > 0) {
        const open = yield* sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count FROM orchestration_v2_projection_nodes
          WHERE node_id IN ${sql.in(nodeIds)}
            AND status IN ('pending', 'starting', 'running', 'waiting')
        `;
        if ((open[0]?.count ?? 0) !== nodeIds.length)
          return "A leaked node changed after the sweep read it.";
      }
      if (itemIds.length > 0) {
        const open = yield* sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count FROM orchestration_v2_projection_turn_items
          WHERE turn_item_id IN ${sql.in(itemIds)}
            AND status IN ('pending', 'running', 'waiting')
        `;
        if ((open[0]?.count ?? 0) !== itemIds.length)
          return "A leaked item changed after the sweep read it.";
      }
      return null;
    }).pipe(Effect.orElseSucceed(() => "Could not recheck the leaked rows."));

  const settleThread = Effect.fn("LeakedNodeSettlement.settleThread")(function* (
    batch: ThreadBatch,
  ) {
    const threadId = ThreadId.make(batch.columns.thread_id);
    const nodes: Array<LeakedNode> = [];
    for (const row of batch.nodes) {
      nodes.push({
        node: yield* decodeNode(row.payload_json),
        ownerStatus: row.owner_status as EndedStatus,
        ownerCompletedAt: DateTime.makeUnsafe(row.owner_completed_at),
        settledItemStatus: isSettledStatus(row.settled_item_status)
          ? row.settled_item_status
          : null,
      });
    }
    const items: Array<LeakedItem> = [];
    for (const row of batch.items) {
      items.push({
        item: yield* decodeItem(row.payload_json),
        ownerStatus: row.owner_status as EndedStatus,
        ownerCompletedAt: DateTime.makeUnsafe(row.owner_completed_at),
      });
    }
    const nodeIds = nodes.map((entry) => entry.node.id).toSorted();
    const itemIds = items.map((entry) => entry.item.id).toSorted();
    // The thread's time is part of the id: a row a late provider event
    // reopened is settled again by a new command, never refused as a repeat.
    const commandId = CommandId.make(
      `command:leaked-nodes:${threadId}:${digest(
        [batch.columns.thread_updated_at, ...nodeIds, "|", ...itemIds].join(","),
      )}`,
    );
    const events: Array<OrchestrationV2DomainEvent> = [];
    const eventIds: Array<EventId> = [];
    for (let index = 0; index < nodes.length + items.length; index += 1) {
      eventIds.push(yield* ids.allocate.event({ threadId, commandId }));
    }
    events.push(
      ...planLeakedNodeSettlement({
        thread: { id: threadId, updatedAt: DateTime.makeUnsafe(batch.columns.thread_updated_at) },
        nodes,
        items,
        eventIds: () => eventIds.shift()!,
      }),
    );
    if (events.length === 0) return { nodes: 0, items: 0 };
    const result = yield* eventSink.commitCommand({
      commandId,
      threadId,
      commandType: "leaked-nodes.settle",
      acceptedAt: yield* DateTime.now,
      precondition: unchangedSinceRead(batch, nodeIds, itemIds),
      events,
      effects: [],
    });
    return result.committed ? { nodes: nodes.length, items: items.length } : { nodes: 0, items: 0 };
  });

  const sweep = Effect.fn("LeakedNodeSettlement.sweep")(function* () {
    // An update about to install reads the whole database while it holds.
    if (yield* updateHold.isHeld) return 0;
    const now = yield* DateTime.now;
    const olderThan = DateTime.formatIso(DateTime.subtractDuration(now, LEAKED_NODE_MIN_AGE));
    const query = { olderThan, limit: LEAKED_NODE_BATCH, environmentId };
    const nodeRows = yield* selectLeakedOpenNodes(sql, query);
    const itemRows = yield* selectLeakedOpenItems(sql, query);
    const batches = new Map<string, ThreadBatch>();
    const batchOf = (row: ThreadColumns) => {
      const existing = batches.get(row.thread_id);
      if (existing !== undefined) return existing;
      const created: ThreadBatch = { columns: row, nodes: [], items: [] };
      batches.set(row.thread_id, created);
      return created;
    };
    for (const row of nodeRows) batchOf(row).nodes.push(row);
    for (const row of itemRows) batchOf(row).items.push(row);
    let threads = 0;
    let nodes = 0;
    let items = 0;
    for (const batch of batches.values()) {
      if (!locallyOwned(batch.columns, environmentId)) continue;
      const settled = yield* settleThread(batch).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Leaked node sweep skipped a thread", {
            threadId: batch.columns.thread_id,
            cause,
          }).pipe(Effect.as({ nodes: 0, items: 0 })),
        ),
      );
      if (settled.nodes + settled.items === 0) continue;
      threads += 1;
      nodes += settled.nodes;
      items += settled.items;
    }
    if (threads > 0) {
      yield* Effect.logInfo("Closed nodes and items left open on ended runs", {
        threads,
        nodes,
        items,
      });
    }
    return threads;
  });

  const start = (): Effect.Effect<void, never, Scope.Scope> =>
    forkParked(
      sweep().pipe(
        Effect.catchCause((cause) => Effect.logWarning("Leaked node sweep failed", { cause })),
        Effect.repeat(Schedule.spaced(LEAKED_NODE_SWEEP_INTERVAL)),
        Effect.asVoid,
      ),
    );

  return { start, sweep };
});
