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
import { fallbackMove } from "../orchestration-v2/providerOpenFailure.ts";
import {
  PROVIDER_FALLBACK_CONTINUE_TEXT,
  PROVIDER_RETRY_MESSAGE_PREFIX,
} from "../orchestration-v2/unopenableFallback.ts";
import type { ProjectionRecords } from "../orchestration-v2/ProjectionStore.ts";
import { isPersonalContinuationItem } from "../orchestration-v2/personalContinuationHistory.ts";
import { personTyped } from "./routeGuards.ts";

export type ConversationRecords = ProjectionRecords<
  "messages" | "runs" | "attempts" | "nodes" | "turnItems"
>;

type ChatItem = Extract<OrchestrationV2TurnItem, { type: "user_message" | "assistant_message" }>;

function automatic(message: OrchestrationV2ConversationMessage) {
  return (
    message.notification !== undefined ||
    message.senderThreadId !== undefined ||
    message.senderRunId !== undefined ||
    message.peerMessage !== undefined ||
    message.scheduledTaskId !== undefined ||
    message.delegatedCompletion !== undefined
  );
}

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
        node.status === "cancelled" ||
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

type Move = NonNullable<ReturnType<typeof fallbackMove>>;

/**
 * A fallback starts with server text. Link that run to the last stopped run
 * only when its own visible start and every intervening hop are verified.
 * Later hop IDs name the original stop. An unrelated wake breaks the chain.
 */
function personalReplyRuns(
  runs: ConversationRecords["runs"],
  typed: ReadonlySet<RunId>,
  moves: ReadonlyMap<string, Move>,
  retries: ReadonlyMap<RunId, string>,
) {
  const allowed = new Set(typed);
  let previous: OrchestrationV2Run | undefined;
  for (const run of runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    if (run.status === "queued" || (run.status === "cancelled" && run.startedAt === null)) continue;
    const move = moves.get(run.id);
    if (
      previous &&
      allowed.has(previous.id) &&
      previous.ordinal < run.ordinal &&
      (previous.status === "failed" || previous.status === "interrupted")
    ) {
      // providerRetryCommand retries a failed start once. If that fails,
      // unopenableStop follows the retried run's original fallback chain.
      const retried = retries.get(previous.id);
      if (move) {
        const prior = moves.get(retried ?? previous.id);
        if (
          (move.hop === 0 && (move.runId === previous.id || move.runId === retried)) ||
          (prior &&
            prior.runId === move.runId &&
            prior.fromLimit === move.fromLimit &&
            move.hop === prior.hop + 1)
        )
          allowed.add(run.id);
      } else if (
        previous.status === "failed" &&
        retried === undefined &&
        retries.get(run.id) === previous.id
      ) {
        allowed.add(run.id);
      }
    }
    previous = run;
  }
  return allowed;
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
  const typed = new Set<RunId>();
  const moves = new Map<RunId, Move>();
  const retries = new Map<RunId, string>();
  const retryPrefix = PROVIDER_RETRY_MESSAGE_PREFIX + thread.id + ":";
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
      automatic(message) ||
      selected.has(message.id)
    )
      continue;

    if (item.type === "user_message") {
      // A promoted offer is only delivered when the provider acknowledges it.
      if (
        message.role !== "user" ||
        item.status !== "completed" ||
        item.createdBy !== "user" ||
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

    if (item.runId === null) {
      if (
        thread.continuationOrigin !== "personal_continuation" ||
        !isPersonalContinuationItem(item) ||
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
      if (item.type === "user_message") {
        const startsRun = orchestrationV2RunStartMessageId(run) === message.id;
        if (!personTyped(message)) {
          if (
            startsRun &&
            message.creationSource === "server" &&
            message.createdBy === "user" &&
            item.inputIntent === "turn_start" &&
            item.nodeId !== null &&
            run.restartContinuationOfRunId === undefined
          ) {
            const move = fallbackMove(thread.id, message.id);
            // The dispatcher can append a reminder about an unanswered
            // question. A retried /compact has no portable reply.
            if (move) {
              moves.set(run.id, move);
            } else if (
              message.id.startsWith(retryPrefix) &&
              message.attachments.length === 0 &&
              !item.attachments?.length &&
              item.context === undefined &&
              message.context === undefined &&
              item.text === message.text &&
              (message.text === PROVIDER_FALLBACK_CONTINUE_TEXT ||
                message.text.startsWith(PROVIDER_FALLBACK_CONTINUE_TEXT + "\n\n"))
            ) {
              retries.set(run.id, message.id.slice(retryPrefix.length));
            }
          }
          // Even a verified fallback prompt is never part of the conversation.
          continue;
        }
        if (startsRun) typed.add(run.id);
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

  const replies = personalReplyRuns(runs, typed, moves, retries);
  return Array.from(selected.values()).filter(
    (message) => message.role === "user" || message.runId === null || replies.has(message.runId),
  );
}
