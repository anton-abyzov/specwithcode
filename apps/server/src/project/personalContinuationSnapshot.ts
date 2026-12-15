import {
  type OrchestrationV2ConversationMessage,
  FileContextRecord,
  ImageContextRecord,
  MessageId,
  OrchestrationV2RunStatus,
  RunId,
  type PersonalContinuationPlan,
  type ProjectId,
  type ThreadId,
} from "@specweave-studio/contracts";
import {
  replaceComposerContextReferences,
  sanitizeComposerContextLabel,
} from "@specweave-studio/shared/composerContextReferences";
import * as Option from "effect/Option";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  CONTINUATION_MAX_ATTACHMENTS,
  CONTINUATION_MAX_BYTES,
  CONTINUATION_MAX_MESSAGES,
  ConversationSnapshot,
} from "../handoff/personalContinuationWire.ts";
import { sha256 } from "../nodeCrypto.ts";
import { containsMemorySecret } from "./memorySecretScan.ts";
import { refused } from "./personalContinuationAccess.ts";
import { hasLocalContinuationReference } from "./personalContinuationReferences.ts";
import { attachmentReader, secretFound, tooLarge } from "./personalContinuationAttachments.ts";
import {
  personalConversationMessages,
  type ConversationRecords,
} from "./personalContinuationVisibility.ts";

export type { ConversationRecords } from "./personalContinuationVisibility.ts";

export const changed = () =>
  refused(
    "This conversation or its machine changed. Return to it and confirm again.",
    "stale_plan",
  );
const encodeRevision = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Tuple([
      Schema.Array(Schema.Tuple([MessageId, Schema.String])),
      Schema.Array(Schema.Tuple([RunId, OrchestrationV2RunStatus])),
    ]),
  ),
);
const localReference = () =>
  refused(
    "Persi found local context or formatting it could not check. A link could open a different file on the other machine. Start a new topic with a shorter excerpt and attach the files directly.",
  );
const isSnapshot = Schema.is(ConversationSnapshot);
const encode = Schema.encodeEffect(Schema.fromJsonString(ConversationSnapshot));

/** The hash contains only portable fields, in schema order. Also check what
 * arrived from the peer: a permit alone never makes its payload trustworthy. */
export function checkSnapshot(snapshot: ConversationSnapshot, plan?: PersonalContinuationPlan) {
  return Effect.gen(function* () {
    if (
      !isSnapshot(snapshot) ||
      !snapshot.title.trim() ||
      !snapshot.messages.some((message) => message.role === "user")
    )
      return yield* changed();
    if (containsMemorySecret(snapshot.title)) return yield* secretFound();
    if (hasLocalContinuationReference(snapshot.title)) return yield* localReference();
    let count = 0;
    for (const message of snapshot.messages) {
      if (containsMemorySecret(message.text)) return yield* secretFound();
      if (
        hasLocalContinuationReference(message.text) ||
        message.attachments.some((item) => hasLocalContinuationReference(item.name))
      )
        return yield* localReference();
      const time = DateTime.make(message.createdAt);
      if (Option.isNone(time) || DateTime.formatIso(time.value) !== message.createdAt)
        return yield* changed();
      count += message.attachments.length;
    }
    const json = yield* encode(snapshot).pipe(Effect.mapError(changed));
    // Leave room for IDs, the permit and the rest of the outer envelope.
    if (
      count > CONTINUATION_MAX_ATTACHMENTS ||
      Buffer.byteLength(json) + 4096 > CONTINUATION_MAX_BYTES
    ) {
      return yield* tooLarge();
    }
    const digest = sha256([json], "hex");
    if (plan && plan.digest !== digest) return yield* changed();
    return { digest, attachmentCount: count };
  });
}

const boundContext = Schema.is(Schema.Union([ImageContextRecord, FileContextRecord]));
function portableText(message: OrchestrationV2ConversationMessage) {
  const bindings = new Map<string, string>();
  for (const record of message.context?.records ?? []) {
    if (
      !boundContext(record) ||
      !message.attachments.some(
        (item) =>
          item.id === record.attachmentId &&
          item.type === record.kind &&
          item.name === record.name &&
          item.mimeType === record.mimeType &&
          item.sizeBytes === record.sizeBytes,
      )
    )
      return null;
    bindings.set(
      record.kind + "/" + record.contextId,
      sanitizeComposerContextLabel(record.name, record.kind),
    );
  }
  let unresolved = false;
  const text = replaceComposerContextReferences(message.text, ({ kind, contextId }) => {
    const name = bindings.get(kind + "/" + contextId);
    if (name === undefined) unresolved = true;
    return name ?? "";
  });
  return unresolved || text.includes("studio-context://") ? null : text;
}

export function readSnapshot(
  source: ConversationRecords,
  threadId: ThreadId,
  projectId: ProjectId,
  attachmentsDir: string,
) {
  return Effect.gen(function* () {
    const { thread, messages, runs } = source;
    if (
      !thread ||
      thread.id !== threadId ||
      thread.projectId !== projectId ||
      thread.deletedAt ||
      thread.archivedAt ||
      thread.origin ||
      thread.execution ||
      thread.movedTo ||
      thread.movedFrom ||
      thread.purpose ||
      thread.reviewOf ||
      thread.creationSource === "mcp" ||
      thread.createdBy === "agent" ||
      thread.lineage.relationshipToParent === "subagent"
    ) {
      return yield* refused(
        "Choose a personal topic or your main Persi conversation on this machine.",
        "not_found",
      );
    }
    if (thread.forkedFrom !== null || thread.lineage.relationshipToParent === "fork") {
      return yield* refused(
        "This topic includes history from its parent. Continue the original topic or start a new topic on the other machine.",
      );
    }
    if (
      runs.some((run) =>
        ["preparing", "queued", "starting", "running", "waiting"].includes(run.status),
      ) ||
      messages.some((message) => message.streaming)
    ) {
      return yield* refused(
        "Wait for this conversation to finish and clear any queued turns, then try again.",
      );
    }
    if (messages.length > CONTINUATION_MAX_MESSAGES || thread.title.length > 512)
      return yield* tooLarge();
    const read = attachmentReader(attachmentsDir, threadId);
    const portable: Array<ConversationSnapshot["messages"][number]> = [];
    let bytes = 0;
    for (const message of personalConversationMessages(source)) {
      const { role } = message;
      if (role === "system") continue;
      const text = portableText(message);
      if (text === null) return yield* localReference();
      if ((bytes += Buffer.byteLength(text)) > CONTINUATION_MAX_BYTES) return yield* tooLarge();
      portable.push({
        role,
        text,
        createdAt: DateTime.formatIso(message.createdAt),
        attachments: yield* Effect.forEach(message.attachments, read),
      });
    }
    if (!portable.some((message) => message.role === "user"))
      return yield* refused(
        "This conversation has no personal messages to copy. Start a new topic on the other machine.",
      );
    // Bind the confirmation to the underlying records, including any omitted
    // automated messages, without making those IDs or contents portable.
    const records = yield* encodeRevision([
      messages.map((message) => [message.id, DateTime.formatIso(message.updatedAt)] as const),
      runs.map((run) => [run.id, run.status] as const),
    ]).pipe(Effect.mapError(changed));
    const revision = sha256([records], "hex");
    const snapshot = { title: thread.title, revision, messages: portable };
    const { digest, attachmentCount } = yield* checkSnapshot(snapshot);
    return {
      snapshot,
      digest,
      attachmentCount,
      messageCount: portable.length,
      skippedCount: messages.length - portable.length,
    };
  });
}
