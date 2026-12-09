// @effect-diagnostics-next-line nodeBuiltinImport:off - a pure, synchronous id hash; Effect Crypto would make the id builder effectful.
import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  NodeId,
  OrchestratorMcpFailure,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2UserInputQuestion,
  type ProjectId,
  RuntimeRequestId,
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
import * as Google from "../../../integrations/google/GoogleAccountService.ts";
import { isLocalDraftId } from "../../../integrations/google/googleAccountLogic.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../../serverActivation.ts";
import * as ServiceUpdateClosedQuestions from "../../../serviceUpdate/ServiceUpdateClosedQuestions.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/**
 * The reply card: one question per saved Gmail draft, Send or Don't send. It
 * is a question card like ask_user's, so the thread waits on the person and
 * they are alerted. A draft is sent only when this card, in the same thread,
 * was answered Send for it; the agent's word is never enough.
 */

export const SEND_LABEL = "Send";
export const SKIP_LABEL = "Don't send";
export const MAX_DRAFTS_PER_CARD = 5;
const REOPEN_PREFIX = "update-reopen:";

const part = (value: string) => encodeURIComponent(value);

/** One card per thread and set of drafts, so a retry finds the card it made. */
export function sendRequestId(threadId: string, draftIds: ReadonlyArray<string>): RuntimeRequestId {
  const digest = NodeCrypto.createHash("sha256")
    .update([...draftIds].toSorted().join(","))
    .digest("hex")
    .slice(0, 16);
  return RuntimeRequestId.make(`gmail-send:v2:${part(threadId)}:${digest}`);
}

export const draftQuestionId = (draftId: string, snapshotId: string) =>
  `draft:${draftId}:snapshot:${snapshotId}`;

export interface CardDraft {
  readonly draftId: string;
  readonly snapshotId: string;
  readonly headers: string;
  /** The address it is sent from; named on the card so the person sees which mailbox. */
  readonly from?: string | null | undefined;
  readonly to: string | null;
  readonly subject: string | null;
  readonly body: string;
}

const HEADER_LIMIT = 120;

/** "Reply to X from Y", shortening the recipient so the sending mailbox always shows. */
function sendHeader(draft: CardDraft): string {
  const from = draft.from ? ` from ${draft.from}` : "";
  const room = Math.max(HEADER_LIMIT - "Reply to ".length - from.length, 12);
  const to = draft.to ?? "unknown recipient";
  const verb = isLocalDraftId(draft.draftId) ? "Email to" : "Reply to";
  return `${verb} ${to.length > room ? `${to.slice(0, room - 1)}…` : to}${from}`;
}

export function sendQuestions(
  drafts: ReadonlyArray<CardDraft>,
): ReadonlyArray<OrchestrationV2UserInputQuestion> {
  return drafts.map((draft) => {
    const fence = "`".repeat(
      Math.max(
        3,
        ...[...draft.body.matchAll(/`+/gu), ...draft.headers.matchAll(/`+/gu)].map(
          (match) => match[0].length + 1,
        ),
      ),
    );
    // A message drafted in SpecWithCode (the shared client's gmail.send) has no Gmail draft.
    if (isLocalDraftId(draft.draftId)) {
      return {
        id: draftQuestionId(draft.draftId, draft.snapshotId),
        header: sendHeader(draft),
        question: `Send this exact message from ${draft.from}? It is kept in SpecWithCode, not in your Gmail drafts.\n\n${fence}text\n${draft.headers}\n\n${draft.body}\n${fence}`,
        options: [
          {
            label: SEND_LABEL,
            description: `Send this exact message from ${draft.from}.`,
          },
          {
            label: SKIP_LABEL,
            description: "Do not send it. To change it, reply in chat instead.",
          },
        ],
        allowCustomAnswer: true,
      };
    }
    return {
      id: draftQuestionId(draft.draftId, draft.snapshotId),
      header: sendHeader(draft),
      question: `Send this exact copy from ${draft.from}? The original draft will remain in Gmail after sending.\n\n${fence}text\n${draft.headers}\n\n${draft.body}\n${fence}`,
      options: [
        {
          label: SEND_LABEL,
          description: draft.from
            ? `Send this exact copy from ${draft.from}; keep the original draft.`
            : "Send this reply from your Gmail now.",
        },
        {
          label: SKIP_LABEL,
          description: "Keep it as a draft in Gmail. To change it, reply in chat instead.",
        },
      ],
      allowCustomAnswer: true,
    };
  });
}

/** The card's id without the prefixes an update adds when it reopens a card. */
const baseRequestId = (id: string) => {
  let base = id;
  while (base.startsWith(REOPEN_PREFIX)) base = base.slice(REOPEN_PREFIX.length);
  return base;
};

/**
 * A reply card, also as an update reopened it. Only the person answers one:
 * studio_pending_request_respond refuses it, so no agent can approve its own send.
 */
export const isGmailSendRequestId = (id: string) => baseRequestId(id).startsWith("gmail-send:");

const answeredSend = (answer: unknown) =>
  answer === SEND_LABEL ||
  (Array.isArray(answer) && answer.length === 1 && answer[0] === SEND_LABEL);

const SNAPSHOT_QUESTION_PATTERN = /^draft:.+:snapshot:([a-f0-9]{64})$/u;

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
 * Serializes card cleanup, proposal publication, and send consumption per thread
 * so background cleanup cannot delete a snapshot prepared for a new card.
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

/** Snapshot ids on closed reply cards that are not retained by any pending, restorable, or approved card. */
export function unapprovedSnapshotsOnClosedCards(
  requests: ReadonlyArray<RuntimeRequestSlice>,
  turnItems: ReadonlyArray<UserInputTurnItemSlice> = [],
  preservedBaseRequestIds: ReadonlySet<string> = new Set(),
): ReadonlyArray<string> {
  const families = new Map<string, Array<RuntimeRequestSlice>>();
  for (const request of requests) {
    if (request.kind !== "user_input" || !isGmailSendRequestId(request.id)) continue;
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
    if (isPendingOrPreserved) {
      for (const id of familySnapshots) retained.add(id);
    } else {
      for (const id of familySnapshots) closedCandidates.add(id);
    }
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
    if (entry.threadId === threadId && isGmailSendRequestId(entry.requestId)) {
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
      // Fail safe: if the restoration store cannot be read, keep snapshots until expiry.
      Effect.catchDefect(() => Effect.succeed(Option.none<ThreadRestorationSnapshot>())),
    );
  });

const MAX_RESTORATION_READ_ATTEMPTS = 3;

const discardClosedUnapprovedSnapshots = <
  R extends {
    readonly runtimeRequests: ReadonlyArray<RuntimeRequestSlice>;
    readonly turnItems: ReadonlyArray<UserInputTurnItemSlice>;
  },
  E,
  Env,
>(
  service: Google.GoogleAccountService["Service"],
  threadId: ThreadId,
  readRecords: Effect.Effect<R, E, Env>,
) =>
  Effect.gen(function* () {
    if (service.gmailDiscardSendApproval === undefined) {
      return yield* readRecords;
    }
    // Verify the restoration store did not mutate across the projection read.
    // A card can go through a complete record -> close -> reopen -> markReopened
    // cycle while the projection read is in flight, leaving `pending` empty both
    // before and after while the projection only captured the closed card. If the
    // fingerprint changes, re-read the projection against the newer restoration state.
    let before = yield* restorationSnapshotForThread(threadId);
    let records = yield* readRecords;
    if (Option.isNone(before)) return records;
    for (let attempt = 0; attempt < MAX_RESTORATION_READ_ATTEMPTS; attempt += 1) {
      const after = yield* restorationSnapshotForThread(threadId);
      if (Option.isNone(after)) return records;
      if (before.value.fingerprint === after.value.fingerprint) {
        for (const snapshotId of unapprovedSnapshotsOnClosedCards(
          records.runtimeRequests,
          records.turnItems,
          after.value.preserved,
        )) {
          yield* service.gmailDiscardSendApproval(snapshotId).pipe(
            Effect.catchDefect(() => Effect.void),
            Effect.ignore,
          );
        }
        return records;
      }
      before = after;
      if (attempt + 1 < MAX_RESTORATION_READ_ATTEMPTS) {
        records = yield* readRecords;
      }
    }
    return records;
  });

const EXPIRED_SWEEP_EVERY = Duration.hours(1);

/**
 * Discards unapproved Gmail send-approval snapshots as soon as their reply card
 * reaches a terminal state, and sweeps expired snapshots on an idle server.
 */
export const startSendApprovalCleanup = Effect.gen(function* () {
  const google = yield* Google.GoogleAccountService;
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
          !isGmailSendRequestId(event.payload.id)
        ) {
          return Effect.void;
        }
        return withThreadSendApprovalLock(
          event.threadId,
          discardClosedUnapprovedSnapshots(
            google,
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
          : Effect.logWarning("Gmail send-approval card cleanup stopped", { cause }),
      ),
    ),
  );
  if (google.gmailPurgeExpiredSendApprovals !== undefined) {
    const purge = google.gmailPurgeExpiredSendApprovals;
    yield* forkParked(
      purge().pipe(
        Effect.catchCause(() => Effect.void),
        Effect.repeat(Schedule.spaced(EXPIRED_SWEEP_EVERY)),
      ),
    );
  }
});

/**
 * Whether the person answered Send for this draft on this thread's card.
 * Returns null when they did, else why the draft may not be sent.
 */
export function sendRefusal(input: {
  readonly threadId: string;
  readonly approvalRequestId: string;
  readonly draftId: string;
  readonly snapshotId: string;
  readonly requests: ReadonlyArray<
    Pick<OrchestrationV2RuntimeRequest, "id" | "kind" | "status" | "answers">
  >;
}): string | null {
  const base = baseRequestId(input.approvalRequestId);
  if (!base.startsWith(`gmail-send:v2:${part(input.threadId)}:`)) {
    return "That is not a reply card from this thread. Show the draft with studio_google_gmail_propose_send first.";
  }
  const cards = input.requests.filter(
    (request) => request.kind === "user_input" && baseRequestId(request.id) === base,
  );
  if (cards.length === 0) return "That reply card was not found in this thread.";
  const questionId = draftQuestionId(input.draftId, input.snapshotId);
  const answered = cards.filter(
    (card) => card.status === "resolved" && card.answers?.[questionId] !== undefined,
  );
  if (answered.length === 0) {
    return cards.some((card) => card.status === "pending")
      ? "The person has not answered the reply card yet. End your turn; their answer arrives as a message."
      : "The reply card has no answer for that draft. Nothing was sent.";
  }
  // A card family holds at most one answer: an update reopens only a card left unanswered.
  return answered.some((card) => answeredSend(card.answers?.[questionId]))
    ? null
    : isLocalDraftId(input.draftId)
      ? "The person did not choose Send for that message. Nothing was sent."
      : "The person did not choose Send for that draft. Nothing was sent; it stays in Gmail as a draft.";
}

const failure = (
  message: string,
  code: "invalid_request" | "capability_denied" = "invalid_request",
) => new OrchestratorMcpFailure({ code, message });

const callerThread = Effect.fn("mcp.google.sendCallerThread")(function* (operation: string) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = scope.thread;
  if (thread === undefined) {
    return yield* failure(
      `${operation} needs an agent running inside a SpecWithCode thread.`,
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

/** Reads each draft from Gmail and shows the card in the calling thread. */
export const proposeSend = Effect.fn("mcp.google.proposeSend")(function* (
  service: Google.GoogleAccountService["Service"],
  projectId: ProjectId,
  draftIds: ReadonlyArray<string>,
) {
  const unique = [...new Set(draftIds)];
  if (unique.length === 0) return yield* failure("Name at least one draft to propose.");
  if (unique.length > MAX_DRAFTS_PER_CARD) {
    return yield* failure(`One card holds at most ${MAX_DRAFTS_PER_CARD} drafts.`);
  }
  const { scope, thread, threads } = yield* callerThread("Proposing a reply");
  const threadId: ThreadId = thread.threadId;
  return yield* withThreadSendApprovalLock(
    threadId,
    Effect.gen(function* () {
      const records = yield* discardClosedUnapprovedSnapshots(
        service,
        threadId,
        readCallerRecords(threads, threadId),
      );
      const drafts = yield* Effect.forEach(unique, (draftId) =>
        service
          .gmailPrepareSend(projectId, threadId, draftId)
          .pipe(Effect.mapError((error) => failure(`Draft ${draftId}: ${error.detail}`))),
      );
      const requestId = sendRequestId(
        threadId,
        drafts.map((draft) => draft.snapshotId),
      );
      // A card an update reopened is the one still waiting; prefer it to the closed original.
      const family = records.runtimeRequests.filter(
        (request) => baseRequestId(request.id) === requestId,
      );
      const existing =
        family.find((request) => request.status === "pending") ??
        family.find((request) => request.status === "resolved") ??
        family.at(-1);
      if (existing !== undefined) {
        return {
          approvalRequestId: existing.id,
          status:
            existing.status === "pending"
              ? ("asked" as const)
              : existing.status === "resolved"
                ? ("answered" as const)
                : ("dismissed" as const),
        };
      }
      const run = ThreadManagement.latestActiveRun(records);
      if (
        run === undefined ||
        run.rootNodeId === null ||
        run.providerInstanceId !== thread.providerInstanceId
      ) {
        return yield* failure(
          "Showing the reply card needs a live turn of this thread. List the drafts in your reply instead.",
        );
      }
      const suffix = requestId.slice("gmail-send:".length);
      yield* threads
        .dispatch({
          type: "user_input_request.record",
          commandId: CommandId.make(
            `command:mcp:${part(scope.requestNamespace)}:gmail-propose-send:${part(suffix)}`,
          ),
          threadId,
          runId: run.id,
          nodeId: run.rootNodeId,
          requestNodeId: NodeId.make(`node:gmail-send:${suffix}`),
          requestId,
          turnItemId: TurnItemId.make(`turn-item:gmail-send:${suffix}`),
          questions: sendQuestions(drafts),
        })
        .pipe(Effect.mapError(() => failure("Could not show the reply card.")));
      return {
        approvalRequestId: requestId,
        status: "asked" as const,
        drafts: drafts.map((draft) => ({
          draftId: draft.draftId,
          from: draft.from,
          to: draft.to,
          subject: draft.subject,
        })),
      };
    }),
  );
});

/** Sends one draft the person answered Send for on this thread's card. */
export const sendApproved = Effect.fn("mcp.google.sendApproved")(function* (
  service: Google.GoogleAccountService["Service"],
  projectId: ProjectId,
  input: { readonly draftId: string; readonly approvalRequestId: string },
) {
  const { thread, threads } = yield* callerThread("Sending a reply");
  return yield* withThreadSendApprovalLock(
    thread.threadId,
    Effect.gen(function* () {
      const records = yield* discardClosedUnapprovedSnapshots(
        service,
        thread.threadId,
        readCallerRecords(threads, thread.threadId),
      );
      const base = baseRequestId(input.approvalRequestId);
      const prefix = `draft:${input.draftId}:snapshot:`;
      const snapshotIds = [
        ...new Set(
          [
            ...records.runtimeRequests
              .filter((request) => baseRequestId(request.id) === base)
              .flatMap((request) => Object.keys(request.answers ?? {})),
            ...(questionIdsByBaseRequest(records.turnItems).get(base) ?? []),
          ]
            .filter((id) => id.startsWith(prefix))
            .map((id) => id.slice(prefix.length)),
        ),
      ];
      const snapshotId = snapshotIds[0];
      if (snapshotIds.length !== 1 || !snapshotId || !/^[a-f0-9]{64}$/u.test(snapshotId))
        return yield* failure(
          "Show a new reply card; this card has no immutable message snapshot.",
          "capability_denied",
        );
      const refused = sendRefusal({
        threadId: thread.threadId,
        approvalRequestId: input.approvalRequestId,
        draftId: input.draftId,
        snapshotId,
        requests: records.runtimeRequests,
      });
      if (refused !== null) {
        return yield* failure(refused, "capability_denied");
      }
      return yield* service
        .gmailSendDraft(projectId, input.draftId, thread.threadId, snapshotId)
        .pipe(Effect.mapError((error) => failure(error.detail)));
    }),
  );
});
