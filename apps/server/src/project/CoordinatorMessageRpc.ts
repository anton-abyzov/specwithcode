/**
 * `projects.coordinatorMessages`: the kept messages between this project's
 * coordinators, for the conversation's cards. Registered apart from ws.ts
 * (see `WsCoordinatorMessagesRpcGroup`).
 *
 * @module project/CoordinatorMessageRpc
 */
import {
  type CoordinatorMessageView,
  type ProjectCoordinatorMessagesInput,
  type ProjectCoordinatorMessagesSnapshot,
  type ProjectId,
  ProjectWorkspaceError,
  WS_METHODS,
  WsCoordinatorMessagesRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import {
  type CoordinatorMessageRecord,
  CoordinatorMessageStore,
  layer as storeLayer,
} from "./CoordinatorMessageStore.ts";

/** What a window may see of a kept message: no admission or wake bookkeeping. */
export const toCoordinatorMessageView = (
  record: CoordinatorMessageRecord,
): CoordinatorMessageView => ({
  id: record.id,
  externalId: record.externalId,
  direction: record.direction,
  ...(record.receiverMessageId === undefined
    ? {}
    : { receiverMessageId: record.receiverMessageId }),
  peerEnvironmentId: record.peerEnvironmentId,
  kind: record.kind,
  subject: record.subject,
  text: record.text,
  ...(record.userStep === undefined ? {} : { userStep: record.userStep }),
  refs: record.refs,
  ...(record.replyTo === undefined ? {} : { replyTo: record.replyTo }),
  count: record.count,
  state: record.state,
  receivedAt: record.receivedAt,
  updatedAt: record.updatedAt,
  ...(record.sourceRunId === undefined ? {} : { sourceRunId: record.sourceRunId }),
  ...(record.wokenRunId === undefined ? {} : { wokenRunId: record.wokenRunId }),
});

export const listCoordinatorMessages = (input: ProjectCoordinatorMessagesInput) =>
  Effect.gen(function* () {
    const rows = yield* (yield* CoordinatorMessageStore).all;
    if (input.otherStepProjectIds !== undefined) {
      // One store read per notification batch. Only the conversation needs full history.
      const requested = new Set([input.projectId, ...input.otherStepProjectIds]);
      const groups = new Map<ProjectId, CoordinatorMessageView[]>();
      for (const row of rows) {
        if (
          !requested.has(row.projectId) ||
          row.direction !== "incoming" ||
          row.userStep === undefined ||
          (row.state !== "delivered" && row.state !== "quiet")
        )
          continue;
        const messages = groups.get(row.projectId) ?? [];
        messages.push(toCoordinatorMessageView(row));
        groups.set(row.projectId, messages);
      }
      for (const messages of groups.values()) messages.sort((a, b) => a.receivedAt - b.receivedAt);
      const messages = groups.get(input.projectId) ?? [];
      groups.delete(input.projectId);
      return {
        messages,
        otherSteps: Array.from(groups, ([projectId, messages]) => ({ projectId, messages })),
      } satisfies ProjectCoordinatorMessagesSnapshot;
    }
    return {
      messages: rows
        // A refused message never reached the conversation.
        .filter((row) => row.projectId === input.projectId && row.state !== "refused")
        .toSorted((a, b) => a.receivedAt - b.receivedAt)
        .map(toCoordinatorMessageView),
    };
  }).pipe(
    Effect.mapError(
      () => new ProjectWorkspaceError({ code: "operation_failed", projectId: input.projectId }),
    ),
  );

export const layerRpcHandlers = WsCoordinatorMessagesRpcGroup.middleware(RpcInstrumentation)
  .toLayer(
    Effect.succeed({
      [WS_METHODS.projectsCoordinatorMessages]: listCoordinatorMessages,
    }),
    // The same layer value the outbox and receiver use, so one instance and one lock.
  )
  .pipe(Layer.provide(storeLayer));
