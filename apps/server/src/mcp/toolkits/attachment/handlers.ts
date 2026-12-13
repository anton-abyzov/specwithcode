import { assertPersonalChatBoundary } from "../../personalChatBoundary.ts";
import { refuseNarrowWorkerThreadControl } from "../../../project/assistantAccess.ts";
import {
  type ChatAttachment,
  MessageId,
  OrchestratorMcpFailure,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Upload from "../../../assets/AttachmentUpload.ts";
import * as Claims from "../../../orchestration-v2/AttachmentClaims.ts";
import * as ThreadMessageIntake from "../../../orchestration-v2/ThreadMessageIntake.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { newCommandId, readThread, unavailable } from "../../threadAccess.ts";
import { AttachmentToolkit } from "./tools.ts";

export function resolveAttachmentReferences(
  requested: ReadonlyArray<ChatAttachment>,
  stored: ReadonlyArray<ChatAttachment>,
) {
  const owned = new Map(stored.map((attachment) => [attachment.id, attachment]));
  return Effect.forEach(requested, (attachment) => {
    const canonical = Claims.attachmentIsPendingUpload(attachment)
      ? attachment
      : owned.get(attachment.id);
    return canonical === undefined
      ? Effect.fail(
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Attachments must be pending uploads or already belong to the target thread.",
          }),
        )
      : Effect.succeed(canonical);
  });
}

export const layer = McpToolAccess.toLayer(AttachmentToolkit, {
  studio_attachment_prepare_upload: McpToolAccess.writes((input) =>
    Upload.issueAttachmentUploadUrl(input.upload).pipe(Effect.mapError(unavailable)),
  ),
  studio_attachment_discard: McpToolAccess.writes((input) =>
    Upload.deletePendingAttachment(input.attachmentId).pipe(Effect.as({})),
  ),
  studio_thread_send_attachments: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const { caller, projection } = yield* readThread(input.threadId, ["messages"]);
        yield* assertPersonalChatBoundary(caller?.projectId, projection.thread.projectId);
        // A narrow-mode worker drives no thread but its own (1687 AC-05).
        if (caller !== undefined && projection.thread.id !== caller.id)
          yield* refuseNarrowWorkerThreadControl(caller);
        if (projection.thread.archivedAt !== null)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Unarchive the target thread before sending attachments.",
          });
        const attachments = yield* resolveAttachmentReferences(
          input.attachments,
          projection.messages.flatMap((message) => message.attachments),
        );
        const commandId = yield* newCommandId();
        const messageId = MessageId.make(commandId);
        const result = yield* ThreadMessageIntake.sendToThread({
          projectId: projection.thread.projectId,
          threadId: projection.thread.id,
          commandId,
          messageId,
          ...(caller === undefined ? {} : { senderThreadId: caller.id }),
          text: input.message ?? "",
          attachments,
          mode: "auto",
          createdBy: "agent",
          creationSource: "mcp",
        }).pipe(
          Effect.mapError((error) =>
            error._tag === "AttachmentClaimError"
              ? new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message })
              : unavailable(),
          ),
        );
        return {
          threadId: projection.thread.id,
          messageId,
          runId: result.run.id,
          status: result.run.status,
        };
      }),
  ),
});
