import * as Equal from "effect/Equal";
import {
  orchestrationV2RunStartMessageId,
  type MessageId,
  type RunId,
  type NodeId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import { createOrchestrationV2TurnItemVisibility } from "@specweave-studio/shared/orchestrationV2Timeline";
import { personalReplyRuns } from "./personalContinuationRecovery.ts";
import type { ProjectionRecords } from "../orchestration-v2/ProjectionStore.ts";
import { isPersonalContinuationItem } from "../orchestration-v2/personalContinuationHistory.ts";
import { personTyped } from "./routeGuards.ts";

export type ConversationRecords = ProjectionRecords<
  "messages" | "runs" | "attempts" | "nodes" | "turnItems"
>;

type ChatItem = Extract<OrchestrationV2TurnItem, { type: "user_message" | "assistant_message" }>;

/**
 * A provider's answer normally has its own node. Verify the path to an actual
 * root of this run, never crossing a tool or worker. A steering restart changes
 * the current root but the previous attempt's messages are still visible.
 */
function conversationNodeCheck({ nodes, attempts }: ConversationRecords) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const attemptByRoot = new Map(attempts.map((attempt) => [attempt.rootNodeId, attempt]));
  return (item: ChatItem, run: OrchestrationV2Run): boolean => {
    if (item.parentItemId !== null) return false;
    if (item.nodeId === null) return run.rootNodeId === null;
    const seen = new Set<NodeId>();
    let node = byId.get(item.nodeId);
    const root = node?.rootNodeId;
    while (node && !seen.has(node.id)) {
      if (
        node.threadId !== item.threadId ||
        node.runId !== run.id ||
        node.rootNodeId !== root ||
        node.status === "rolled_back" ||
        // A restart cancels the root of an already delivered request. Retain
        // its completed start only if a real continuation proves delivery below.
        (node.status === "cancelled" &&
          !(
            run.status === "cancelled" &&
            item.type === "user_message" &&
            item.inputIntent === "turn_start" &&
            node.id === run.rootNodeId
          )) ||
        (item.providerThreadId !== null &&
          node.providerThreadId !== null &&
          item.providerThreadId !== node.providerThreadId)
      )
        return false;
      if (node.kind === "root_turn") {
        return (
          node.parentNodeId === null &&
          node.id === root &&
          (node.id === run.rootNodeId || attemptByRoot.get(node.id)?.runId === run.id)
        );
      }
      if (
        item.type !== "assistant_message" ||
        node.kind !== "assistant_message" ||
        node.parentNodeId === null
      ) {
        return false;
      }
      seen.add(node.id);
      node = byId.get(node.parentNodeId);
    }
    return false;
  };
}

/**
 * Display order and portable content come from the same items as the chat.
 * The separate message records establish provenance. They may also contain a
 * cancelled queue entry, an automatic wake or a command with no visible item.
 */
export function personalConversationMessages(records: ConversationRecords) {
  const { thread, messages, runs, attempts, turnItems } = records;
  const byId = new Map(messages.map((message) => [message.id, message]));
  const runById = new Map(runs.map((run) => [run.id, run]));
  const visible = createOrchestrationV2TurnItemVisibility({ runs, attempts, items: turnItems });
  const conversationNode = conversationNodeCheck(records);
  const starts = new Map<RunId, OrchestrationV2ConversationMessage>();
  const cancelledRoots = new Set(
    records.nodes
      .filter((node) => node.kind === "root_turn" && node.status === "cancelled")
      .map((node) => node.id),
  );
  const wakes = new Set<RunId>();
  const selected = new Map<MessageId, OrchestrationV2ConversationMessage>();

  for (const item of turnItems) {
    if (item.type !== "user_message" && item.type !== "assistant_message") continue;
    const message = byId.get(item.messageId);
    if (
      !message ||
      !visible(item) ||
      item.threadId !== thread.id ||
      message.threadId !== thread.id ||
      message.runId !== item.runId ||
      message.nodeId !== item.nodeId ||
      message.streaming ||
      message.senderThreadId !== undefined ||
      message.senderRunId !== undefined ||
      message.peerMessage !== undefined ||
      message.scheduledTaskId !== undefined ||
      selected.has(message.id)
    )
      continue;

    if (item.type === "user_message") {
      // A promoted offer is only delivered when the provider acknowledges it.
      if (
        message.role !== "user" ||
        item.status !== "completed" ||
        item.createdBy !== message.createdBy ||
        item.creationSource !== message.creationSource ||
        item.scheduledTaskId !== undefined ||
        item.senderThreadId !== undefined
      )
        continue;
    } else if (
      message.role !== "assistant" ||
      message.createdBy !== "agent" ||
      item.streaming ||
      (item.status !== "completed" && item.status !== "interrupted")
    )
      continue;

    const wake = message.notification !== undefined || message.delegatedCompletion !== undefined;
    if (item.runId === null) {
      if (
        wake ||
        thread.continuationOrigin !== "personal_continuation" ||
        !isPersonalContinuationItem(item) ||
        (item.type === "user_message" && item.createdBy !== "user") ||
        item.nodeId !== null ||
        message.creationSource !== "server" ||
        !message.id.startsWith("personal-continuation:" + thread.id + ":")
      )
        continue;
    } else {
      const run = runById.get(item.runId);
      if (
        !run ||
        run.threadId !== thread.id ||
        (run.status === "cancelled" && run.startedAt === null) ||
        !conversationNode(item, run)
      )
        continue;
      const startsRun = orchestrationV2RunStartMessageId(run) === message.id;
      if (wake || run.delegatedCompletion !== undefined) {
        // ContextOverflowRecoveryWorker looks past background notifications.
        // Their messages and responses can never enter the copied history.
        if (
          startsRun &&
          wake &&
          item.type === "user_message" &&
          (message.creationSource === "server" || message.creationSource === "provider")
        )
          wakes.add(run.id);
        continue;
      }
      if (item.type === "user_message") {
        if (!personTyped(message)) {
          if (
            startsRun &&
            message.creationSource === "server" &&
            item.inputIntent === "turn_start" &&
            item.nodeId !== null &&
            item.text === message.text &&
            Equal.equals(item.attachments ?? [], message.attachments) &&
            Equal.equals(item.context, message.context)
          )
            starts.set(run.id, message);
          // A server start can establish ancestry, never become copied text.
          continue;
        }
        if (startsRun) starts.set(run.id, message);
      } else if (message.creationSource !== "provider") continue;
    }
    selected.set(message.id, {
      ...message,
      text: item.text,
      attachments: item.attachments ?? [],
      context: item.type === "user_message" ? item.context : undefined,
      createdAt: item.startedAt ?? item.updatedAt,
    });
  }

  const { replies, restarted } = personalReplyRuns(runs, starts, selected, wakes);
  return Array.from(selected.values()).filter((message) => {
    if (message.runId === null) return true;
    if (message.role !== "user") return replies.has(message.runId);
    return (
      message.nodeId === null || !cancelledRoots.has(message.nodeId) || restarted.has(message.runId)
    );
  });
}
