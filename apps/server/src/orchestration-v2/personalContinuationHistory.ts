import {
  EventId,
  MessageId,
  TurnItemId,
  type ChatAttachment,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

const prefixFor = (threadId: ThreadId) => `personal-continuation:${threadId}`;

export function isPersonalContinuationItem(item: OrchestrationV2TurnItem): boolean {
  return (
    item.runId === null &&
    (item.type === "user_message" || item.type === "assistant_message") &&
    item.id.startsWith(`${prefixFor(item.threadId)}:`)
  );
}

/**
 * A continuation is an ordinary new root with inert conversation history.
 * The caller supplies checked messages and local attachment IDs, and commits
 * this batch once under its copy receipt. Never dispatch the historical turns.
 */
export function personalContinuationEvents(input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly modelSelection: ModelSelection;
  readonly now: DateTime.Utc;
  readonly creationSource?: "web" | "mobile";
  readonly messages: ReadonlyArray<{
    readonly role: "user" | "assistant";
    readonly text: string;
    readonly createdAt: string;
    readonly attachments: ReadonlyArray<ChatAttachment>;
  }>;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const { threadId, projectId, title, modelSelection, now } = input;
  const prefix = prefixFor(threadId);
  const events: OrchestrationV2DomainEvent[] = [
    {
      id: EventId.make(`${prefix}:created`),
      type: "thread.created",
      threadId,
      providerInstanceId: modelSelection.instanceId,
      occurredAt: now,
      payload: {
        id: threadId,
        projectId,
        title,
        createdBy: "user",
        creationSource: input.creationSource ?? "server",
        providerInstanceId: modelSelection.instanceId,
        modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        continuationOrigin: "personal_continuation",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        snoozedUntil: null,
        snoozedAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      },
    },
  ];
  for (const [index, { role, text, createdAt, attachments }] of input.messages.entries()) {
    // Equal timestamps sort by message ID. Keep that order identical to item order.
    const key = `${prefix}:${String(index).padStart(6, "0")}`;
    const messageId = MessageId.make(key);
    const at = DateTime.makeUnsafe(createdAt);
    const shared = { threadId, runId: null, nodeId: null, text, attachments, updatedAt: at };
    const item = {
      ...shared,
      id: TurnItemId.make(`${key}:item`),
      messageId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: index + 1,
      status: "completed" as const,
      title: null,
      startedAt: at,
      completedAt: at,
    };
    // Applying events updates the thread's timestamp. Only the records inside
    // those events carry the original conversation's timestamps.
    events.push(
      {
        id: EventId.make(`${key}:message`),
        type: "message.updated",
        threadId,
        occurredAt: now,
        payload: {
          ...shared,
          id: messageId,
          createdBy: role === "user" ? "user" : "agent",
          creationSource: "server",
          role,
          streaming: false,
          createdAt: at,
        },
      },
      {
        id: EventId.make(`${key}:item`),
        type: "turn-item.updated",
        threadId,
        occurredAt: now,
        payload:
          role === "user"
            ? {
                ...item,
                type: "user_message",
                createdBy: "user",
                creationSource: "server",
                inputIntent: "turn_start",
              }
            : { ...item, type: "assistant_message", streaming: false },
      },
    );
  }
  return events;
}
