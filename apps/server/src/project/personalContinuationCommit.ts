import {
  CommandId,
  ThreadId,
  type ModelSelection,
  type PersonalContinuationPrepareInput,
  type PersonalContinuationDraft,
  type ProjectId,
  type PersonalLinkError,
  type Project,
} from "@specweave-studio/contracts";
import type { KeyedLock } from "@specweave-studio/shared/KeyedLock";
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
import {
  operationDigest,
  refused,
  remainingApproval,
  type OwnerCheck,
} from "./personalContinuationAccess.ts";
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
  readonly saveDraft: (input: {
    draft: PersonalContinuationDraft;
    threadId: ThreadId;
    beforePublish: Effect.Effect<void, PersonalLinkError>;
    guard: Effect.Effect<void, PersonalLinkError>;
  }) => Effect.Effect<boolean, PersonalLinkError>;
  readonly receipts: Pick<CommandReceiptStoreV2Shape, "getByCommandId">;
  readonly projections: Pick<ProjectionStoreV2Shape, "getThreadShell">;
  readonly sink: Pick<EventSinkV2Shape, "commitCommand">;
  readonly model: (project: Project) => Effect.Effect<ModelSelection, PersonalLinkError>;
}

/** A sender check runs after staging, outside both the admission lock and
 * database transaction. The durable receipt serializes concurrent retries. */
export function commitCopy(
  store: CopyStore,
  input: PersonalContinuationRequest,
  admission: KeyedLock<ProjectId>,
  confirmSource: OwnerCheck,
  authorize: Effect.Effect<{ expires: number; assistant: Project }, PersonalLinkError>,
): Effect.Effect<PersonalContinuationResponse, PersonalLinkError> {
  return Effect.gen(function* () {
    const { expires, assistant } = yield* authorize;
    const { plan, snapshot } = input;
    const threadId = targetId(input);
    const commandId = CommandId.make(commandType + ":" + operationDigest(input));
    const result = (reused: boolean, draftCopied = false) => ({
      checksSource: true as const,
      result: {
        threadId,
        environmentId: plan.targetEnvironmentId,
        reused,
        ...(input.draftDigest ? { draftCopied } : {}),
      },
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
    if (yield* admission.withLock(plan.targetProjectId, prior)) return result(true);
    const modelSelection = yield* store.model(assistant);
    if (!snapshot) return result(false);
    yield* checkSnapshot(snapshot, plan);
    const writer = attachmentWriter(store.attachmentsDir, threadId);
    // A disconnect cannot interrupt a write half way through staging or the
    // commit. A duplicate never gets to reuse the files of the first attempt.
    let attempted = false;
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const messages = yield* Effect.forEach(snapshot.messages, (message) =>
          Effect.gen(function* () {
            const attachments = yield* Effect.forEach(message.attachments, writer.write);
            return { ...message, attachments };
          }),
        );
        // Require a prompt commit after the bounded acknowledgement, even
        // when a busy target delays the admission lock or database writer.
        const deadline = Math.min(expires, yield* restore(confirmSource));
        yield* remainingApproval(deadline);
        const imported = yield* admission.withLock(
          plan.targetProjectId,
          Effect.gen(function* () {
            if (yield* prior) return false;
            const authorityEndsAt = Math.min(deadline, (yield* authorize).expires);
            yield* remainingApproval(authorityEndsAt);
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
              if (yield* shell) return "This topic already exists.";
              // Model resolution and contention can outlast a local approval.
              // The final read uses only local stores, never a peer call.
              if (Math.min(latest.expires, (yield* authorize).expires) < authorityEndsAt)
                return "The copy approval changed. Confirm it again.";
              return null;
            }).pipe(Effect.catch((error) => Effect.succeed(error.message)));
            attempted = true;
            const committed = yield* store.sink
              .commitCommand({
                commandId,
                threadId,
                commandType,
                authorityEndsAt,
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
            return committed.committed;
          }),
        );
        if (!imported) {
          yield* writer.cleanup;
          if (!(yield* prior)) return yield* storage();
          return result(true);
        }
        const draft = input.draft;
        if (!draft) return result(false);
        // A saved conversation is independent of its optional draft. Never
        // replace work that may have arrived on the new topic in the meantime.
        const copied = yield* Effect.gen(function* () {
          let draftDeadline = 0;
          const beforePublish = Effect.gen(function* () {
            draftDeadline = Math.min(expires, yield* restore(confirmSource));
            yield* remainingApproval(draftDeadline);
          });
          const guard = Effect.gen(function* () {
            if (!(yield* prior)) return yield* unavailable();
            const current = yield* shell;
            if (!current || current.activeRunId || current.latestRunId) return yield* unavailable();
            // Recheck the original local worker and pairing under the lease,
            // immediately before the atomic rename.
            yield* remainingApproval(Math.min(draftDeadline, (yield* authorize).expires));
          });
          yield* authorize;
          return yield* store.saveDraft({ draft, threadId, beforePublish, guard });
        }).pipe(Effect.orElseSucceed(() => false));
        return result(false, copied);
      }).pipe(
        Effect.onError(() =>
          // An error after the transaction was committed must not break a valid
          // topic. Preserve its files if durable state cannot currently be read.
          !attempted
            ? writer.cleanup
            : receipt.pipe(
                Effect.flatMap((saved) => (Option.isNone(saved) ? writer.cleanup : Effect.void)),
                Effect.ignore,
              ),
        ),
      ),
    );
  });
}
