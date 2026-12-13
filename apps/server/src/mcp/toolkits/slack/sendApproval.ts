// @effect-diagnostics-next-line nodeBuiltinImport:off - a pure, synchronous id hash; Effect Crypto would make the id builder effectful.
import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  isSlackSendCard,
  NodeId,
  OrchestratorMcpFailure,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2UserInputQuestion,
  type ProjectId,
  RuntimeRequestId,
  SLACK_SEND_DECLINE,
  SlackError,
  type ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Slack from "../../../integrations/slack/SlackAccountService.ts";
import { isSlackTs } from "../../../integrations/slack/slackAccountLogic.ts";
import * as SlackSendApproval from "../../../integrations/slack/SlackSendApproval.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../../serverActivation.ts";
import * as ServiceUpdateClosedQuestions from "../../../serviceUpdate/ServiceUpdateClosedQuestions.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/**
 * The Slack send card (1769): one question holding the exact text, Send or
 * Don't send. It is a question card like ask_user's, so the thread waits on
 * the person and they are alerted. Only the person answers it
 * (`SLACK_SEND_PREFIX` in `cardAnswerProvenance.ts`), and a message is posted
 * only when this card, in the same thread, was answered Send. The agent's word
 * is never enough. Modelled on `google/sendApproval.ts`.
 */

export const SEND_LABEL = "Send";
export const SKIP_LABEL = SLACK_SEND_DECLINE;
const REOPEN_PREFIX = "update-reopen:";
const CARD_PREFIX = "slack-send:v1:";

const part = (value: string) => encodeURIComponent(value);

/** One card per thread and frozen copy, so a retry finds the card it made. */
export function sendRequestId(threadId: string, snapshotId: string): RuntimeRequestId {
  const digest = NodeCrypto.createHash("sha256").update(snapshotId).digest("hex").slice(0, 16);
  return RuntimeRequestId.make(`${CARD_PREFIX}${part(threadId)}:${digest}`);
}

export const messageQuestionId = (snapshotId: string) => `message:snapshot:${snapshotId}`;

const SNAPSHOT_QUESTION_PATTERN = /^message:snapshot:([a-f0-9]{64})$/u;

export interface CardMessage {
  readonly snapshotId: string;
  readonly workspace: string;
  readonly channelName: string | null;
  readonly channelId: string;
  readonly threadTs: string | null;
  readonly text: string;
}

const HEADER_LIMIT = 120;

const channelLabel = (message: CardMessage) =>
  message.channelName === null ? message.channelId : `#${message.channelName}`;

export function sendQuestion(message: CardMessage): OrchestrationV2UserInputQuestion {
  const fence = "`".repeat(
    Math.max(3, ...[...message.text.matchAll(/`+/gu)].map((match) => match[0].length + 1)),
  );
  const where = channelLabel(message);
  const header = `${message.threadTs === null ? "Message to" : "Thread reply in"} ${where} in ${message.workspace}`;
  const inThread =
    message.threadTs === null ? "" : `, as a reply in the thread started at ${message.threadTs}`;
  return {
    id: messageQuestionId(message.snapshotId),
    header: header.length > HEADER_LIMIT ? `${header.slice(0, HEADER_LIMIT - 1)}…` : header,
    question: `Post this exact message as you in ${where} (${message.workspace})${inThread}? Persi posts it once, exactly as shown.\n\n${fence}text\n${message.text}\n${fence}`,
    options: [
      { label: SEND_LABEL, description: `Post this exact text as you in ${where}.` },
      {
        label: SKIP_LABEL,
        description: "Nothing is posted. To change it, reply in chat instead.",
      },
    ],
    allowCustomAnswer: true,
  };
}

/** The card's id without the prefixes an update adds when it reopens a card. */
const baseRequestId = (id: string) => {
  let base = id;
  while (base.startsWith(REOPEN_PREFIX)) base = base.slice(REOPEN_PREFIX.length);
  return base;
};

const answeredSend = (answer: unknown) =>
  answer === SEND_LABEL ||
  (Array.isArray(answer) && answer.length === 1 && answer[0] === SEND_LABEL);

type RuntimeRequestSlice = Pick<
  OrchestrationV2RuntimeRequest,
  "id" | "kind" | "status" | "answers"
>;

type UserInputTurnItemSlice = {
  readonly type: string;
  readonly requestId?: string;
  readonly questions?: ReadonlyArray<{ readonly id: string }>;
};

const questionIdsByBaseRequest = (turnItems: ReadonlyArray<UserInputTurnItemSlice> = []) => {
  const byBase = new Map<string, string[]>();
  for (const item of turnItems) {
    if (item.type !== "user_input_request" || item.requestId === undefined) continue;
    const base = baseRequestId(item.requestId);
    const list = byBase.get(base) ?? [];
    for (const question of item.questions ?? []) list.push(question.id);
    byBase.set(base, list);
  }
  return byBase;
};

interface ThreadLockEntry {
  readonly lock: Semaphore.Semaphore;
  waiters: number;
}

const threadSendApprovalLocks = new Map<ThreadId, ThreadLockEntry>();

/**
 * Serializes card cleanup, proposals and sends per thread, so background
 * cleanup cannot drop a copy a new card was just made for.
 */
const withThreadSendApprovalLock = <A, E, R>(
  threadId: ThreadId,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      let entry = threadSendApprovalLocks.get(threadId);
      if (entry === undefined) {
        entry = { lock: Semaphore.makeUnsafe(1), waiters: 0 };
        threadSendApprovalLocks.set(threadId, entry);
      }
      entry.waiters += 1;
      return entry;
    }),
    (entry) => entry.lock.withPermits(1)(effect),
    (entry) =>
      Effect.sync(() => {
        entry.waiters -= 1;
        if (entry.waiters === 0 && threadSendApprovalLocks.get(threadId) === entry) {
          threadSendApprovalLocks.delete(threadId);
        }
      }),
  );

/** Copies on closed Slack cards that no pending, restorable or approved card still holds. */
export function unapprovedSnapshotsOnClosedCards(
  requests: ReadonlyArray<RuntimeRequestSlice>,
  turnItems: ReadonlyArray<UserInputTurnItemSlice> = [],
  preservedBaseRequestIds: ReadonlySet<string> = new Set(),
): ReadonlyArray<string> {
  const families = new Map<string, Array<RuntimeRequestSlice>>();
  for (const request of requests) {
    if (request.kind !== "user_input" || !isSlackSendCard(request.id)) continue;
    const base = baseRequestId(request.id);
    const group = families.get(base);
    if (group === undefined) families.set(base, [request]);
    else group.push(request);
  }
  const questionsByBase = questionIdsByBaseRequest(turnItems);
  const retained = new Set<string>();
  const closedCandidates = new Set<string>();
  for (const [base, group] of families.entries()) {
    const isPendingOrPreserved =
      group.some((card) => card.status === "pending") || preservedBaseRequestIds.has(base);
    const familySnapshots = new Set<string>();
    for (const questionId of questionsByBase.get(base) ?? []) {
      const match = SNAPSHOT_QUESTION_PATTERN.exec(questionId);
      if (match !== null) familySnapshots.add(match[1]!);
    }
    for (const card of group) {
      for (const [key, value] of Object.entries(card.answers ?? {})) {
        const match = SNAPSHOT_QUESTION_PATTERN.exec(key);
        if (match === null) continue;
        familySnapshots.add(match[1]!);
        if (card.status === "resolved" && answeredSend(value)) retained.add(match[1]!);
      }
    }
    const target = isPendingOrPreserved ? retained : closedCandidates;
    for (const id of familySnapshots) target.add(id);
  }
  return [...closedCandidates].filter((id) => !retained.has(id));
}

interface ThreadRestorationSnapshot {
  readonly preserved: ReadonlySet<string>;
  readonly fingerprint: string;
}

const preservedFromEntries = (
  threadId: ThreadId,
  entries: ReadonlyArray<ServiceUpdateClosedQuestions.ClosedQuestion>,
): ReadonlySet<string> => {
  const preserved = new Set<string>();
  for (const entry of entries) {
    if (entry.threadId === threadId && isSlackSendCard(entry.requestId)) {
      preserved.add(baseRequestId(entry.requestId));
    }
  }
  return preserved;
};

const optionalField = <T extends object, K extends keyof T>(target: T, key: K): T[K] | undefined =>
  Object.hasOwn(target, key) ? target[key] : undefined;

const restorationSnapshotForThread = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const closedQuestions = yield* Effect.serviceOption(
      ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions,
    );
    if (Option.isNone(closedQuestions)) {
      return Option.some<ThreadRestorationSnapshot>({
        preserved: new Set(),
        fingerprint: "none",
      });
    }
    const snapshotIfReadable = optionalField(closedQuestions.value, "snapshotIfReadable");
    const pendingIfReadable = optionalField(closedQuestions.value, "pendingIfReadable");
    const readSnapshot =
      snapshotIfReadable ??
      Effect.map(
        pendingIfReadable ??
          Effect.map(closedQuestions.value.pending, (entries) => Option.some(entries)),
        (entriesOption) =>
          Option.map(entriesOption, (entries) => ({
            pending: entries,
            fingerprint: entries
              .map((entry) => `${entry.requestId}:${entry.closedAt}:${entry.reopenedAt ?? ""}`)
              .toSorted()
              .join("\n"),
          })),
      );
    return yield* readSnapshot.pipe(
      Effect.map((snapshotOption) =>
        Option.map(snapshotOption, (snapshot): ThreadRestorationSnapshot => ({
          preserved: preservedFromEntries(threadId, snapshot.pending),
          fingerprint: snapshot.fingerprint,
        })),
      ),
      // Fail safe: when the restoration store cannot be read, copies stay until they expire.
      Effect.catchDefect(() => Effect.succeed(Option.none<ThreadRestorationSnapshot>())),
    );
  });

const MAX_RESTORATION_READ_ATTEMPTS = 3;

/** Returns the thread's records and the copies it dropped (none when that was not safe to decide). */
const discardClosedUnapprovedSnapshots = <
  R extends {
    readonly runtimeRequests: ReadonlyArray<RuntimeRequestSlice>;
    readonly turnItems: ReadonlyArray<UserInputTurnItemSlice>;
  },
  E,
  Env,
>(
  approvals: SlackSendApproval.SlackSendApproval["Service"],
  threadId: ThreadId,
  readRecords: Effect.Effect<R, E, Env>,
) =>
  Effect.gen(function* () {
    // A service update can close and reopen a card while the projection is read;
    // re-read until the restoration store is the same before and after.
    const discarded = new Set<string>();
    let before = yield* restorationSnapshotForThread(threadId);
    let records = yield* readRecords;
    if (Option.isNone(before)) return { records, discarded };
    for (let attempt = 0; attempt < MAX_RESTORATION_READ_ATTEMPTS; attempt += 1) {
      const after = yield* restorationSnapshotForThread(threadId);
      if (Option.isNone(after)) return { records, discarded };
      if (before.value.fingerprint === after.value.fingerprint) {
        for (const snapshotId of unapprovedSnapshotsOnClosedCards(
          records.runtimeRequests,
          records.turnItems,
          after.value.preserved,
        )) {
          yield* approvals.discard(snapshotId).pipe(Effect.catchDefect(() => Effect.void));
          discarded.add(snapshotId);
        }
        return { records, discarded };
      }
      before = after;
      if (attempt + 1 < MAX_RESTORATION_READ_ATTEMPTS) {
        records = yield* readRecords;
      }
    }
    return { records, discarded };
  });

const EXPIRED_SWEEP_EVERY = Duration.hours(1);

/**
 * Drops unapproved copies as soon as their card closes, and sweeps expired
 * copies on an idle server.
 */
export const startSendApprovalCleanup = Effect.gen(function* () {
  const approvals = yield* SlackSendApproval.SlackSendApproval;
  const eventSink = yield* EventSink.EventSinkV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  yield* ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions;
  const afterSequence = yield* eventSink.latestSequence().pipe(Effect.orElseSucceed(() => 0));
  yield* forkParked(
    eventSink.stream({ afterSequence, eventType: "runtime-request.updated" }).pipe(
      Stream.runForEach((stored) => {
        const event = stored.event;
        if (
          event.type !== "runtime-request.updated" ||
          event.payload.kind !== "user_input" ||
          event.payload.status === "pending" ||
          !isSlackSendCard(event.payload.id)
        ) {
          return Effect.void;
        }
        return withThreadSendApprovalLock(
          event.threadId,
          discardClosedUnapprovedSnapshots(
            approvals,
            event.threadId,
            projections.getThreadRecords(event.threadId, ["runtimeRequests", "turnItems"], {
              turnItemTypes: ["user_input_request"],
              messageRoles: [],
            }),
          ).pipe(
            Effect.asVoid,
            Effect.catchCause(() => Effect.void),
          ),
        );
      }),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logWarning("Slack send card cleanup stopped", { cause }),
      ),
    ),
  );
  yield* forkParked(
    approvals.purgeExpired().pipe(
      Effect.catchCause(() => Effect.void),
      Effect.repeat(Schedule.spaced(EXPIRED_SWEEP_EVERY)),
    ),
  );
});

/**
 * Whether the person answered Send for this copy on this thread's card.
 * Returns null when they did, else why nothing may be posted.
 */
export function sendRefusal(input: {
  readonly threadId: string;
  readonly approvalRequestId: string;
  readonly snapshotId: string;
  readonly requests: ReadonlyArray<RuntimeRequestSlice>;
}): string | null {
  const base = baseRequestId(input.approvalRequestId);
  if (!base.startsWith(`${CARD_PREFIX}${part(input.threadId)}:`)) {
    return "That is not a Slack send card from this thread. Show the message with studio_slack_propose_send first.";
  }
  const cards = input.requests.filter(
    (request) => request.kind === "user_input" && baseRequestId(request.id) === base,
  );
  if (cards.length === 0) return "That Slack send card was not found in this thread.";
  const questionId = messageQuestionId(input.snapshotId);
  const answered = cards.filter(
    (card) => card.status === "resolved" && card.answers?.[questionId] !== undefined,
  );
  if (answered.length === 0) {
    return cards.some((card) => card.status === "pending")
      ? "The person has not answered the Slack send card yet. End your turn; their answer arrives as a message."
      : "The Slack send card has no answer. Nothing was posted.";
  }
  // A card family holds at most one answer: an update reopens only a card left unanswered.
  return answered.some((card) => answeredSend(card.answers?.[questionId]))
    ? null
    : "The person did not choose Send for that message. Nothing was posted.";
}

const failure = (
  message: string,
  code: "invalid_request" | "capability_denied" = "invalid_request",
) => new OrchestratorMcpFailure({ code, message });

const callerThread = Effect.fn("mcp.slack.sendCallerThread")(function* (operation: string) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = scope.thread;
  if (thread === undefined) {
    return yield* failure(
      `${operation} needs an agent running inside a Persi thread.`,
      "capability_denied",
    );
  }
  const threads = yield* ThreadManagement.ThreadManagementService;
  return { scope, thread, threads };
});

const readCallerRecords = (
  threads: ThreadManagement.ThreadManagementService["Service"],
  threadId: ThreadId,
) =>
  threads
    .getThreadRecords(threadId, ["runs", "runtimeRequests", "turnItems"], {
      turnItemTypes: ["user_input_request"],
      messageRoles: [],
    })
    .pipe(Effect.mapError(() => failure("The calling thread could not be read.")));

/**
 * The signed-in workspace's id, which a frozen copy is bound to. Whether its
 * token still works is `resolveChannel`'s to prove, not the status's state:
 * a sign-in started in Settings shows "signing-in" over a working token.
 */
const connectedTeamId = (service: Slack.SlackAccountService["Service"]) =>
  service.status.pipe(Effect.map((status) => status.workspace?.teamId ?? null));

/** Freezes the message and shows the card in the calling thread. */
export const proposeSend = Effect.fn("mcp.slack.proposeSend")(function* (
  service: Slack.SlackAccountService["Service"],
  approvals: SlackSendApproval.SlackSendApproval["Service"],
  projectId: ProjectId,
  input: {
    readonly channel: string;
    readonly text: string;
    readonly threadTs?: string | undefined;
  },
) {
  const problem = SlackSendApproval.slackSendTextProblem(input.text);
  if (problem !== null) return yield* failure(problem);
  if (input.threadTs !== undefined && !isSlackTs(input.threadTs)) {
    return yield* failure(
      "Give threadTs as the parent message's timestamp, such as 1712345678.123456.",
    );
  }
  const { scope, thread, threads } = yield* callerThread("Proposing a Slack message");
  const threadId: ThreadId = thread.threadId;
  // Posting is checked here as well as at send: a project without send gets no card.
  const resolved = yield* service
    .resolveChannel(projectId, input.channel, "send")
    .pipe(Effect.mapError((error) => failure(error.detail)));
  const teamId = yield* connectedTeamId(service);
  if (teamId === null) {
    return yield* failure("Slack is not connected on this machine. Nothing was proposed.");
  }
  // The copy is bound to the workspace the channel was found in, not one signed in since.
  if (teamId !== resolved.teamId) {
    return yield* failure(
      "The Slack workspace on this machine changed while this ran. Nothing was proposed.",
    );
  }
  return yield* withThreadSendApprovalLock(
    threadId,
    Effect.gen(function* () {
      const { records, discarded } = yield* discardClosedUnapprovedSnapshots(
        approvals,
        threadId,
        readCallerRecords(threads, threadId),
      );
      const prepared = yield* approvals
        .prepare(projectId, threadId, {
          teamId,
          channelId: resolved.channel.id,
          channelName: resolved.channel.name,
          threadTs: input.threadTs ?? null,
          text: input.text,
        })
        .pipe(Effect.mapError((error) => failure(error.detail)));
      const requestId = sendRequestId(threadId, prepared.snapshotId);
      // Writing the copy comes first, as its id names the card; an exit that shows no card drops it.
      const dropCopy = approvals
        .discard(prepared.snapshotId)
        .pipe(Effect.catchDefect(() => Effect.void));
      const where = {
        workspace: resolved.workspace,
        channel: resolved.channel,
        threadTs: prepared.threadTs,
      };
      // A card an update reopened is the one still waiting; prefer it to the closed original.
      const family = records.runtimeRequests.filter(
        (request) => baseRequestId(request.id) === requestId,
      );
      const existing =
        family.find((request) => request.status === "pending") ??
        family.find((request) => request.status === "resolved") ??
        family.at(-1);
      if (existing !== undefined) {
        // A closed card nobody approved has no use for the copy just written again.
        if (discarded.has(prepared.snapshotId)) yield* dropCopy;
        return {
          approvalRequestId: existing.id,
          status:
            existing.status === "pending"
              ? ("asked" as const)
              : existing.status === "resolved"
                ? ("answered" as const)
                : ("dismissed" as const),
          ...where,
        };
      }
      const run = ThreadManagement.latestActiveRun(records);
      if (
        run === undefined ||
        run.rootNodeId === null ||
        run.providerInstanceId !== thread.providerInstanceId
      ) {
        yield* dropCopy;
        return yield* failure(
          "Showing the Slack send card needs a live turn of this thread. Give the message in your reply instead.",
        );
      }
      const suffix = requestId.slice("slack-send:".length);
      yield* threads
        .dispatch({
          type: "user_input_request.record",
          commandId: CommandId.make(
            `command:mcp:${part(scope.requestNamespace)}:slack-propose-send:${part(suffix)}`,
          ),
          threadId,
          runId: run.id,
          nodeId: run.rootNodeId,
          requestNodeId: NodeId.make(`node:slack-send:${suffix}`),
          requestId,
          turnItemId: TurnItemId.make(`turn-item:slack-send:${suffix}`),
          questions: [
            sendQuestion({
              snapshotId: prepared.snapshotId,
              workspace: resolved.workspace,
              channelId: prepared.channelId,
              channelName: prepared.channelName,
              threadTs: prepared.threadTs,
              text: prepared.text,
            }),
          ],
        })
        .pipe(
          // No card names the copy; a card that was recorded after all finds it gone and posts nothing.
          Effect.tapError(() => dropCopy),
          Effect.mapError(() => failure("Could not show the Slack send card.")),
        );
      return { approvalRequestId: requestId, status: "asked" as const, ...where };
    }),
  );
});

/** Posts the frozen copy the person answered Send for on this thread's card. */
export const sendApproved = Effect.fn("mcp.slack.sendApproved")(function* (
  service: Slack.SlackAccountService["Service"],
  approvals: SlackSendApproval.SlackSendApproval["Service"],
  projectId: ProjectId,
  input: { readonly approvalRequestId: string },
) {
  const { thread, threads } = yield* callerThread("Sending a Slack message");
  return yield* withThreadSendApprovalLock(
    thread.threadId,
    Effect.gen(function* () {
      const { records } = yield* discardClosedUnapprovedSnapshots(
        approvals,
        thread.threadId,
        readCallerRecords(threads, thread.threadId),
      );
      const base = baseRequestId(input.approvalRequestId);
      const snapshotIds = [
        ...new Set(
          [
            ...records.runtimeRequests
              .filter((request) => baseRequestId(request.id) === base)
              .flatMap((request) => Object.keys(request.answers ?? {})),
            ...(questionIdsByBaseRequest(records.turnItems).get(base) ?? []),
          ].flatMap((id) => {
            const match = SNAPSHOT_QUESTION_PATTERN.exec(id);
            return match === null ? [] : [match[1]!];
          }),
        ),
      ];
      const snapshotId = snapshotIds[0];
      if (snapshotIds.length !== 1 || snapshotId === undefined) {
        return yield* failure(
          "Show a new Slack send card; this card has no frozen copy of a message.",
          "capability_denied",
        );
      }
      const refused = sendRefusal({
        threadId: thread.threadId,
        approvalRequestId: input.approvalRequestId,
        snapshotId,
        requests: records.runtimeRequests,
      });
      if (refused !== null) return yield* failure(refused, "capability_denied");
      return yield* approvals
        .consume(
          projectId,
          thread.threadId,
          snapshotId,
          // Everything that can refuse runs before the single-use marker.
          (snapshot) =>
            Effect.gen(function* () {
              const teamId = yield* connectedTeamId(service);
              if (teamId !== snapshot.teamId) {
                return yield* new SlackError({
                  detail:
                    "The Slack workspace on this machine changed since the card was shown, or it is not connected. Nothing was posted.",
                });
              }
              const resolved = yield* service.resolveChannel(projectId, snapshot.channelId, "send");
              // The workspace can change between the status read and this lookup.
              if (resolved.teamId !== snapshot.teamId) {
                return yield* new SlackError({
                  detail:
                    "The Slack workspace on this machine changed since the card was shown, or it is not connected. Nothing was posted.",
                });
              }
              if (resolved.channel.id !== snapshot.channelId) {
                return yield* new SlackError({
                  detail:
                    "Slack names a different channel now. Nothing was posted. Show a new card.",
                });
              }
            }),
          (snapshot) =>
            service
              .postMessage(projectId, {
                channel: snapshot.channelId,
                text: snapshot.text,
                // The token used must still be the workspace the card was made for.
                teamId: snapshot.teamId,
                ...(snapshot.threadTs === null ? {} : { threadTs: snapshot.threadTs }),
              })
              .pipe(
                Effect.map((posted) => ({
                  sent: true as const,
                  workspace: posted.workspace,
                  channel: posted.channel,
                  threadTs: snapshot.threadTs,
                  ts: posted.ts,
                  permalink: posted.permalink,
                })),
              ),
        )
        .pipe(Effect.mapError((error) => failure(error.detail)));
    }),
  );
});
