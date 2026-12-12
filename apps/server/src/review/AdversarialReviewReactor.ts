/**
 * Automatic adversarial review when a feature completes: a thread's run
 * completes and the increment the thread is linked to has every task done or
 * skipped. The thread's own choice (`reviewMode`) decides first, the way the
 * advisor's does; a thread that follows the project reviews only when the
 * project's `adversarialReview.autoOnFeatureComplete` is on, and then for a
 * run a person started or one handed down from such a run: a coordinator's
 * worker, a delegated task (`runTakesAutoReview`).
 *
 * One review per increment: the launch's command id is derived from the
 * project and increment, so a repeat resumes the first review thread
 * (ThreadLaunchService's receipt) instead of starting another. Nothing starts
 * while a review the thread handed out is running, or when the commit under
 * review already has a recorded review by another model family.
 *
 * Review threads never trigger a review: they launch with no increment link,
 * and since their branch or title can still bind them to the increment, they
 * are also skipped by their stored mark (`isAdversarialReviewThread`).
 */
import {
  CommandId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type ProjectId,
  type RunId,
  type ThreadIncrementProgress,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as IdAllocator from "../orchestration-v2/IdAllocator.ts";
import { REVIEWER_SKIP_NOTES, threadReviewState } from "@specweave-studio/shared/adversarialReview";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import {
  completedRunCandidate,
  runStartedByPerson,
  threadTakesPromptSuggestions,
} from "../orchestration-v2/PromptSuggestionReactor.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ThreadIncrementProgressService from "../project/ThreadIncrementProgressService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import { withIncrementReviewLock } from "./reviewRounds.ts";
import * as AdversarialReviewService from "./AdversarialReviewService.ts";

const MAX_STARTED_INCREMENTS = 2_000;
/**
 * Increment progress reads are cached for 5s, so the read right after a run
 * can predate the run's last `task done`. A thread whose increment is not
 * finished yet is read once more after this.
 */
const RECHECK_AFTER = Duration.seconds(6);

/**
 * Whether a binding is strong enough to review the increment on: the thread
 * claimed its tasks, was linked by hand, works on its branch or is named by a
 * checkpoint. A number in the title (`name`) is not: a thread that only
 * mentions an increment never starts a review of it.
 */
export function bindingTakesAutoReview(binding: ThreadIncrementProgress["binding"]): boolean {
  return binding !== "name";
}

/**
 * Whether an increment's work is finished for review: readable, with tasks,
 * and every task done or skipped.
 */
export function featureCompleteForReview(
  progress: Pick<ThreadIncrementProgress, "readable" | "tasks"> | null | undefined,
): boolean {
  return (
    progress !== null &&
    progress !== undefined &&
    progress.readable &&
    progress.tasks.length > 0 &&
    progress.tasks.every((task) => task.status === "done" || task.status === "skipped")
  );
}

/** Whether a finished thread may get an automatic review: a person's thread, not a review. */
export function threadTakesAutoReview(
  thread: Pick<
    OrchestrationV2AppThread,
    "title" | "lineage" | "origin" | "archivedAt" | "deletedAt"
  >,
): boolean {
  return (
    threadTakesPromptSuggestions(thread) &&
    !AdversarialReviewService.isAdversarialReviewThread(thread)
  );
}

/**
 * Whether this finished run may start a review before the project setting is
 * read. A thread's own "On" holds wherever the thread is still open and is
 * neither a review nor an advisor child, like the advisor's On on any thread:
 * also a delegated thread and a run a person did not type. "Off" never
 * reviews. A thread that follows the project keeps the person-only rules.
 */
export function runMayTakeAutoReview(
  thread: Pick<
    OrchestrationV2AppThread,
    "title" | "lineage" | "origin" | "archivedAt" | "deletedAt" | "reviewMode" | "purpose"
  >,
  userMessage:
    | Pick<OrchestrationV2ConversationMessage, "scheduledTaskId" | "senderThreadId">
    | undefined,
): boolean {
  if (thread.reviewMode === "off") return false;
  if (thread.reviewMode === "on")
    return (
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      thread.purpose !== "advisor" &&
      !AdversarialReviewService.isAdversarialReviewThread(thread)
    );
  return (
    threadTakesAutoReview(thread) && (userMessage === undefined || runStartedByPerson(userMessage))
  );
}

/** How far a launch is followed back to the person who started the work. */
export const MAX_LAUNCH_HOPS = 4;

type LaunchMessage = Pick<
  OrchestrationV2ConversationMessage,
  "scheduledTaskId" | "senderThreadId" | "senderRunId"
>;
type LaunchThread = Pick<OrchestrationV2AppThread, "id" | "projectId" | "origin" | "title"> &
  Partial<Pick<OrchestrationV2AppThread, "reviewOf" | "routing" | "lineage">>;

/** A sending thread and the message that started the run it sent from. */
export interface LaunchChainLink {
  readonly thread: LaunchThread;
  readonly message: LaunchMessage | undefined;
}

/**
 * Whether a run another thread started goes back to a person: its message
 * names the sending thread and run, that run's message the one before, and so
 * on until a run a person started. Every thread on the way is in the same
 * project, was not started from outside (`origin`) and is not a review. No
 * review when a message names no sending run (a routine, an older launch), a
 * thread or run cannot be read, a thread comes up twice, or the person is not
 * reached within `MAX_LAUNCH_HOPS`.
 */
export const launchChainEndsAtPerson = <E>(input: {
  readonly thread: Pick<OrchestrationV2AppThread, "id" | "projectId">;
  readonly message: LaunchMessage;
  readonly read: (threadId: ThreadId, runId: RunId) => Effect.Effect<LaunchChainLink | null, E>;
}): Effect.Effect<boolean, E> =>
  Effect.gen(function* () {
    const seen = new Set<string>([input.thread.id]);
    let message = input.message;
    for (let hop = 0; hop < MAX_LAUNCH_HOPS; hop++) {
      const { senderThreadId, senderRunId } = message;
      if (senderThreadId === undefined || senderRunId === undefined) return false;
      if (seen.has(senderThreadId)) return false;
      seen.add(senderThreadId);
      const link = yield* input.read(senderThreadId, senderRunId);
      if (link === null || link.message === undefined) return false;
      if (
        link.thread.projectId !== input.thread.projectId ||
        link.thread.origin !== undefined ||
        AdversarialReviewService.isAdversarialReviewThread(link.thread)
      )
        return false;
      if (runStartedByPerson(link.message)) return true;
      message = link.message;
    }
    return false;
  });

/**
 * Whether work handed to this thread may be reviewed when the project says
 * so: an open thread of this machine that is not a review, an advisor or a
 * provider's own subagent. A worker a coordinator launched and a task handed
 * out with `delegate_task` both pass.
 */
export function handedThreadTakesAutoReview(
  thread: Pick<
    OrchestrationV2AppThread,
    "title" | "lineage" | "origin" | "archivedAt" | "deletedAt" | "purpose" | "creationSource"
  > &
    Partial<Pick<OrchestrationV2AppThread, "reviewOf" | "routing">>,
): boolean {
  return (
    thread.origin === undefined &&
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.purpose !== "advisor" &&
    !(thread.lineage.relationshipToParent === "subagent" && thread.creationSource === "provider") &&
    !AdversarialReviewService.isAdversarialReviewThread(thread)
  );
}

/**
 * Whether this finished run may start a review before the project setting is
 * read: as `runMayTakeAutoReview` says, or, for a thread that follows the
 * project, when the run was handed down from a run a person started.
 */
export const runTakesAutoReview = <E>(
  thread: Parameters<typeof runMayTakeAutoReview>[0] &
    Parameters<typeof handedThreadTakesAutoReview>[0] &
    Pick<OrchestrationV2AppThread, "id" | "projectId">,
  userMessage: LaunchMessage | undefined,
  read: (threadId: ThreadId, runId: RunId) => Effect.Effect<LaunchChainLink | null, E>,
): Effect.Effect<boolean, E> =>
  runMayTakeAutoReview(thread, userMessage)
    ? Effect.succeed(true)
    : thread.reviewMode === "off" ||
        thread.reviewMode === "on" ||
        userMessage === undefined ||
        !handedThreadTakesAutoReview(thread)
      ? Effect.succeed(false)
      : launchChainEndsAtPerson({ thread, message: userMessage, read });

/** One review per increment, whichever of its threads finishes it. */
export function autoReviewCommandId(projectId: ProjectId, incrementId: string): CommandId {
  return CommandId.make(`adversarial-review:${projectId}:${incrementId}`);
}

export const start = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const increments = yield* ThreadIncrementProgressService.ThreadIncrementProgressService;
  const reviews = yield* AdversarialReviewService.AdversarialReviewService;
  // The launch receipt already dedupes; this also skips re-reading the
  // reviewer chain for every later run of a finished increment's threads.
  const started = new Set<string>();
  const sink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const notified = new Set<string>();

  const admitReview = Effect.fn("AdversarialReviewReactor.startReview")(function* (
    threadId: ThreadId,
    projectId: ProjectId,
    progress: ThreadIncrementProgress,
    run: OrchestrationV2Run,
  ) {
    const commandId = autoReviewCommandId(projectId, progress.incrementId);
    if (started.has(commandId)) return;
    // The same content is reviewed once: a later run of the increment asks again.
    const standing = yield* reviews.standing(threadId);
    if (standing !== null) {
      yield* Effect.logInfo("review.adversarial.auto-covered", {
        threadId,
        incrementId: progress.incrementId,
        by: standing.kind,
        ...(standing.kind === "recorded" ? { head: standing.head } : {}),
      });
      return;
    }
    if (started.has(commandId)) return;
    started.add(commandId);
    if (started.size > MAX_STARTED_INCREMENTS) started.delete(started.values().next().value!);
    const result = yield* reviews
      .start({ threadId, commandId, trigger: "feature-complete" })
      .pipe(Effect.tapError(() => Effect.sync(() => started.delete(commandId))));
    if (result.status === "no-reviewer") {
      // Nothing could review yet: a later run of the increment tries again.
      started.delete(commandId);
      // The separate receipt survives restarts without consuming the launch
      // command. A later run may still find an available reviewer.
      yield* Effect.logInfo("review.adversarial.auto-skipped", {
        threadId,
        incrementId: progress.incrementId,
        skipped: result.skipped.map((skip) => `${skip.selection.instanceId}:${skip.reason}`),
      });
      if (notified.has(commandId)) return;
      const noticeId = CommandId.make(`skip:${commandId}`);
      const now = yield* DateTime.now;
      const message = [
        "No automatic review: no model from another family is ready.",
        ...result.skipped.map(
          ({ selection, reason }) =>
            `${selection.model} (${selection.instanceId}): ${REVIEWER_SKIP_NOTES[reason]}.`,
        ),
      ].join(" ");
      yield* sink.commitCommand({
        commandId: noticeId,
        threadId,
        commandType: "review.auto-skipped",
        acceptedAt: now,
        effects: [],
        events: [
          {
            id: yield* ids.allocate.event({ threadId, commandId: noticeId }),
            type: "turn-item.updated",
            threadId,
            runId: run.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
            payload: {
              id: ids.derive.runSignalTurnItem({ runId: run.id, signal: "review-skipped" }),
              threadId,
              runId: run.id,
              nodeId: run.rootNodeId,
              providerThreadId: run.providerThreadId,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: run.ordinal * 100 + 98,
              status: "completed",
              title: "Automatic review skipped",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "system_notice",
              message,
            },
          },
        ],
      });
      notified.add(commandId);
      if (notified.size > MAX_STARTED_INCREMENTS) notified.delete(notified.values().next().value!);
    }
  });

  const startReview = (
    threadId: ThreadId,
    projectId: ProjectId,
    progress: ThreadIncrementProgress,
    run: OrchestrationV2Run,
  ) =>
    withIncrementReviewLock(
      projectId,
      progress.incrementId,
      admitReview(threadId, projectId, progress, run),
    );

  /** A sending thread and the message that started the run it sent from; null when unreadable. */
  const readSender = (threadId: ThreadId, runId: RunId) =>
    Effect.gen(function* () {
      const { thread, runs } = yield* threads.getThreadRecords(threadId, ["runs"], {
        runIds: [runId],
      });
      const run = runs.find((candidate) => candidate.id === runId);
      if (run === undefined) return null;
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
        messageIds: [run.userMessageId],
      });
      return {
        thread,
        message: messages.find((message) => message.id === run.userMessageId),
      } satisfies LaunchChainLink;
    }).pipe(Effect.orElseSucceed(() => null));

  /**
   * The thread and its project when this run may start a review, from fresh
   * reads of the thread, its project and the settings. The recheck asks again:
   * the thread may have been set to Off or archived in the meantime.
   */
  const admit = Effect.fn("AdversarialReviewReactor.admit")(function* (
    threadId: ThreadId,
    userMessageId: OrchestrationV2Run["userMessageId"],
  ) {
    const records = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [userMessageId],
    });
    const thread = records.thread;
    const userMessage = records.messages.find((message) => message.id === userMessageId);
    if (thread.reviewMode === "off") return undefined;
    const project = Option.getOrUndefined(yield* projects.getById(thread.projectId));
    if (project === undefined) return undefined;
    const settings = resolveProjectSettings(
      yield* serverSettings.getSettings,
      project.id,
      project,
    ).settings;
    // The setting first: with the review off, no launch is followed back.
    if (!threadReviewState(thread.reviewMode, settings.adversarialReview).enabled) return undefined;
    if (!(yield* runTakesAutoReview(thread, userMessage, readSender))) return undefined;
    return { thread, project };
  });

  const review = Effect.fn("AdversarialReviewReactor.review")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
  ) {
    const userMessageId = run.userMessageId;
    const admitted = yield* admit(threadId, userMessageId);
    if (admitted === undefined) return;
    const { thread, project } = admitted;
    // Suspended, so the recheck below reads again instead of reusing the first answer.
    const progressOf = Effect.suspend(() =>
      increments.read({ projectId: project.id, threadIds: [thread.id] }),
    ).pipe(
      Effect.map((snapshot) => snapshot.threads.find((entry) => entry.threadId === thread.id)),
    );
    const progress = yield* progressOf;
    if (progress === undefined || !bindingTakesAutoReview(progress.binding)) return;
    if (featureCompleteForReview(progress))
      return yield* startReview(thread.id, project.id, progress, run);
    // Possibly a cached read from before the run's last task: look once more, without
    // holding up the events behind this one.
    yield* progressOf.pipe(
      Effect.delay(RECHECK_AFTER),
      Effect.flatMap((later) =>
        later !== undefined &&
        bindingTakesAutoReview(later.binding) &&
        featureCompleteForReview(later)
          ? admit(threadId, userMessageId).pipe(
              // A thread moved to another project meanwhile is left to its next run there.
              Effect.flatMap((still) =>
                still === undefined || still.project.id !== project.id
                  ? Effect.void
                  : startReview(thread.id, project.id, later, run),
              ),
            )
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logDebug("Automatic adversarial review recheck failed", { threadId, cause }),
      ),
      Effect.forkChild,
    );
  });

  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) => {
      const candidate = completedRunCandidate(event);
      if (candidate === null) return Effect.void;
      return review(candidate.threadId, candidate.run).pipe(
        Effect.catchCause((cause) =>
          Effect.logDebug("Automatic adversarial review failed", {
            threadId: candidate.threadId,
            cause,
          }),
        ),
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Adversarial review event stream failed", { cause }),
      ),
    ),
  );
});
