import {
  CommandId,
  ThreadId,
  type ModelSelection,
  type PersonalContinuationPrepareInput,
  type PersonalLinkError,
  type Project,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { sameModelSelection } from "./projectModelChange.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import type {
  PersonalContinuationRequest,
  PersonalContinuationResponse,
} from "../handoff/personalContinuationWire.ts";
import type { CommandReceiptStoreV2Shape } from "../orchestration-v2/CommandReceiptStore.ts";
import {
  CommitPreconditionRefused,
  CommitAuthorityEnded,
  type EventSinkV2Shape,
} from "../orchestration-v2/EventSink.ts";
import type { ProjectionStoreV2Shape } from "../orchestration-v2/ProjectionStore.ts";
import { personalContinuationEvents } from "../orchestration-v2/personalContinuationHistory.ts";
import { operationDigest, refused } from "./personalContinuationAccess.ts";
import { attachmentWriter } from "./personalContinuationAttachments.ts";
import { checkSnapshot } from "./personalContinuationSnapshot.ts";

const refusedAtCommit = Schema.is(CommitPreconditionRefused);
const expiredAtCommit = Schema.is(CommitAuthorityEnded);
const commandType = "personal-continuation";
export const targetId = (input: PersonalContinuationPrepareInput) =>
  ThreadId.make("persi-" + operationDigest(input));
const unavailable = () =>
  refused(
    "The copied topic was removed, moved or archived. Start again to create a new topic.",
    "not_found",
  );
const storage = () =>
  refused("Could not confirm that the topic was saved. Retry this copy.", "storage_failed");

export interface CopyStore {
  readonly attachmentsDir: string;
  readonly receipts: Pick<CommandReceiptStoreV2Shape, "getByCommandId">;
  readonly projections: Pick<ProjectionStoreV2Shape, "getThreadShell">;
  readonly sink: Pick<EventSinkV2Shape, "commitCommand">;
  readonly model: (project: Project) => Effect.Effect<ModelSelection, PersonalLinkError>;
}

/** Called inside the target project admission lock. The database receipt, not
 * a cached peer response or the existence of a topic, proves an earlier copy. */
export function commitCopy(
  store: CopyStore,
  input: PersonalContinuationRequest,
  authorize: Effect.Effect<{ expires: number; assistant: Project }, PersonalLinkError>,
): Effect.Effect<PersonalContinuationResponse, PersonalLinkError> {
  return Effect.gen(function* () {
    const { expires, assistant } = yield* authorize;
    const { plan, snapshot } = input;
    const threadId = targetId(input);
    const commandId = CommandId.make(commandType + ":" + operationDigest(input));
    const result = (reused: boolean) => ({
      result: { threadId, environmentId: plan.targetEnvironmentId, reused },
    });
    const receipt = store.receipts.getByCommandId(commandId).pipe(Effect.mapError(storage));
    const shell = store.projections.getThreadShell(threadId).pipe(Effect.mapError(storage));
    const prior = Effect.gen(function* () {
      const saved = yield* receipt;
      const thread = yield* shell;
      if (Option.isNone(saved)) {
        if (thread) return yield* unavailable();
        return false;
      }
      if (
        saved.value.status !== "accepted" ||
        saved.value.commandType !== commandType ||
        saved.value.threadId !== threadId ||
        !thread ||
        thread.id !== threadId ||
        thread.continuationOrigin !== "personal_continuation" ||
        thread.projectId !== plan.targetProjectId ||
        thread.deletedAt ||
        thread.archivedAt ||
        thread.movedTo ||
        thread.ownerMachineId ||
        thread.executionMachineId ||
        thread.origin
      )
        return yield* unavailable();
      return true;
    });
    if (yield* prior) return result(true);
    const modelSelection = yield* store.model(assistant);
    if (!snapshot) return result(false);
    yield* checkSnapshot(snapshot, plan);
    const writer = attachmentWriter(store.attachmentsDir, threadId);
    // A disconnect cannot interrupt a write half way through staging or the
    // commit. A duplicate never gets to reuse the files of the first attempt.
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const messages = yield* Effect.forEach(snapshot.messages, (message) =>
          Effect.gen(function* () {
            const attachments = yield* Effect.forEach(message.attachments, writer.write);
            return { ...message, attachments };
          }),
        );
        const now = yield* DateTime.now;
        const events = personalContinuationEvents({
          threadId,
          projectId: plan.targetProjectId,
          title: snapshot.title,
          modelSelection,
          now,
          messages,
        });
        const precondition = Effect.gen(function* () {
          const latest = yield* authorize;
          if (!sameModelSelection(yield* store.model(latest.assistant), modelSelection)) {
            return "The destination model changed. Check its settings and try again.";
          }
          return (yield* shell) ? "This topic already exists." : null;
        }).pipe(Effect.catch((error) => Effect.succeed(error.message)));
        const committed = yield* store.sink
          .commitCommand({
            commandId,
            threadId,
            commandType,
            authorityEndsAt: expires,
            precondition,
            acceptedAt: now,
            events,
            effects: [],
          })
          .pipe(
            Effect.mapError((error) =>
              refusedAtCommit(error.cause)
                ? refused(error.cause.message, "stale_plan")
                : expiredAtCommit(error.cause)
                  ? refused("The confirmation expired. Confirm again.", "stale_plan")
                  : storage(),
            ),
          );
        if (committed.committed) return result(false);
        yield* writer.cleanup;
        if (!(yield* prior)) return yield* storage();
        return result(true);
      }).pipe(
        Effect.onError(() =>
          // An error after the transaction was committed must not break a valid
          // topic. Preserve its files if durable state cannot currently be read.
          receipt.pipe(
            Effect.flatMap((saved) => (Option.isNone(saved) ? writer.cleanup : Effect.void)),
            Effect.ignore,
          ),
        ),
      ),
    );
  });
}
