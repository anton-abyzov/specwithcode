import * as Equal from "effect/Equal";
import * as DateTime from "effect/DateTime";
import {
  orchestrationV2RunStartMessageId,
  type MessageId,
  type OrchestrationV2ConversationMessage as Message,
  type OrchestrationV2Run as Run,
  type RunId,
} from "@specweave-studio/contracts";
import { runRanAfter } from "@specweave-studio/shared/orchestrationV2ThreadError";
import {
  CONTEXT_COMPACT_MESSAGE_PREFIX,
  CONTEXT_RETRY_MESSAGE_PREFIX,
} from "../orchestration-v2/contextRecoveryIds.ts";
import { limitBlockedContinuation, limitResumeText } from "../orchestration-v2/limitLifted.ts";
import {
  API_CREDIT_MESSAGE_PREFIX,
  fallbackMove,
  LIMIT_RETURN_MESSAGE_PREFIX,
} from "../orchestration-v2/providerOpenFailure.ts";
import {
  RESTART_CONTINUATION_MESSAGE_PREFIX,
  UPDATE_CONTINUATION_MESSAGE_PREFIX,
} from "../orchestration-v2/RestartQueueHold.ts";
import {
  PROVIDER_FALLBACK_CONTINUE_TEXT,
  PROVIDER_RETRY_MESSAGE_PREFIX,
} from "../orchestration-v2/unopenableFallback.ts";
import { personTyped } from "./routeGuards.ts";

interface Request {
  readonly run: Run;
  readonly message: Message;
}

interface Link extends Request {
  // A provider can itself fail during /compact. Follow that chain only to
  // verify the eventual re-send. No link in the compaction is a reply.
  readonly compacting?: Request;
  readonly move?: NonNullable<ReturnType<typeof fallbackMove>>;
  readonly retryOf?: RunId;
}

const plain = (m: Message) => m.attachments.length === 0 && m.context === undefined;

// The orchestrator appends openQuestionReminder to some continuations.
const continues = (m: Message, text = PROVIDER_FALLBACK_CONTINUE_TEXT) =>
  plain(m) &&
  (m.text === text || m.text.startsWith(text + "\n\nBefore the stop you asked the person "));

function matchesRequest(m: Message, request: Message) {
  return (
    m.text === request.text &&
    Equal.equals(m.attachments, request.attachments) &&
    Equal.equals(m.context, request.context)
  );
}

/** The arm id is opaque and may itself be a previous resume. Run ids can also
 * contain colons. Match the whole stopped run before checking the reset. */
function limitResume(m: Message, previous: Link, runs: readonly Run[]) {
  const prefix = "limit-resume:" + m.threadId + ":";
  const head = prefix + previous.run.id + ":";
  if (!m.id.startsWith(head)) return false;
  if (
    runs.some(
      (run) => run.id.length > previous.run.id.length && m.id.startsWith(prefix + run.id + ":"),
    )
  )
    return false;
  const suffix = m.id.slice(head.length);
  if (!/^(?:-?\d+|NaN):.+$/u.test(suffix)) return false;
  if (continues(m)) return true;
  const undelivered = previous.run.startedAt === null ? previous.message : undefined;
  return continues(
    m,
    limitResumeText({
      text: PROVIDER_FALLBACK_CONTINUE_TEXT,
      undelivered: undelivered?.text ?? null,
      undeliveredAttachments: undelivered?.attachments.length ?? 0,
    }),
  );
}

// A completed blocker report can be resumed after an account change. It is
// the only completed owner turn the recovery worker may continue this way.
function resumesLimitReport(m: Message, source: Run) {
  const head = "limit-lifted:" + source.threadId + ":" + source.id + ":";
  if (!m.id.startsWith(head) || !plain(m) || source.completedAt === null) return false;
  const changed = Number(m.id.slice(head.length));
  if (!Number.isSafeInteger(changed) || changed <= DateTime.toEpochMillis(source.completedAt))
    return false;
  const provider =
    /^Your last report named a usage limit as its blocker\. (.+?) on this machine is now signed in /u.exec(
      m.text,
    )?.[1];
  if (!provider) return false;
  const expected = limitBlockedContinuation(
    { id: source.threadId, latestRunId: source.id },
    provider,
    changed,
  );
  return expected.messageId === m.id && expected.text === m.text;
}

// ProviderFallbackWorker.sameProviderContinuation and the way back to the
// original subscription. A stopped request may be repeated verbatim.
const limitMoves = [
  LIMIT_RETURN_MESSAGE_PREFIX,
  API_CREDIT_MESSAGE_PREFIX,
  "limit-reset:",
  "limit-credits:",
  "limit-billing:",
];

function recover(
  current: Request,
  previous: Link,
  runs: readonly Run[],
  afterWake: boolean,
): Link | undefined {
  const { run, message: m } = current;
  const source = previous.run;
  if (source.threadId !== run.threadId || !runRanAfter(run, source)) return;
  const key = run.threadId + ":" + source.id;
  if (run.restartContinuationOfRunId !== undefined) {
    // RestartContinuation persists an explicit link alongside the delivery id.
    // Generic agent wakes and recovered background work have no such authority.
    const update = source.status === "interrupted";
    if (
      !afterWake &&
      !previous.compacting &&
      m.createdBy === "agent" &&
      plain(m) &&
      run.restartContinuationOfRunId === source.id &&
      source.providerInstanceId === run.providerInstanceId &&
      (update ||
        source.status === "cancelled" ||
        (source.status === "failed" && source.restartContinuationOfRunId !== undefined)) &&
      m.id ===
        (update ? UPDATE_CONTINUATION_MESSAGE_PREFIX : RESTART_CONTINUATION_MESSAGE_PREFIX) +
          source.id
    )
      return current;
    return;
  }
  if (m.createdBy === "system") {
    if (
      !previous.compacting &&
      source.status === "failed" &&
      m.id === CONTEXT_COMPACT_MESSAGE_PREFIX + key &&
      m.text === "/compact" &&
      plain(m)
    )
      return { ...current, compacting: previous };
    return;
  }
  if (m.createdBy !== "user") return;
  const original = previous.compacting ?? previous;
  if (m.id === CONTEXT_RETRY_MESSAGE_PREFIX + run.threadId + ":" + original.run.id) {
    if (
      (source.status === "failed" || (previous.compacting && source.status === "completed")) &&
      (matchesRequest(m, original.message) ||
        (plain(m) && m.text === PROVIDER_FALLBACK_CONTINUE_TEXT)) &&
      !original.message.id.startsWith(CONTEXT_RETRY_MESSAGE_PREFIX + run.threadId + ":")
    )
      return current;
    return;
  }
  if (afterWake) return;
  if (source.status === "completed" && !previous.compacting && resumesLimitReport(m, source))
    return current;
  if (source.status !== "failed" && source.status !== "interrupted") return;
  const link = previous.compacting ? { ...current, compacting: previous.compacting } : current;
  const move = fallbackMove(run.threadId, m.id);
  if (move) {
    const prior = previous.move;
    if (
      (move.hop === 0 && (move.runId === source.id || move.runId === previous.retryOf)) ||
      (prior &&
        prior.runId === move.runId &&
        prior.fromLimit === move.fromLimit &&
        move.hop === prior.hop + 1)
    )
      return { ...link, move };
    return;
  }
  if (source.status !== "failed") return;
  if (m.id === PROVIDER_RETRY_MESSAGE_PREFIX + key) {
    // providerRetryCommand retries a failed start once, preserving its fallback hop.
    const compact =
      previous.compacting &&
      previous.message.id.startsWith(CONTEXT_COMPACT_MESSAGE_PREFIX + run.threadId + ":");
    if (!previous.retryOf && (compact ? m.text === "/compact" && plain(m) : continues(m))) {
      return { ...link, retryOf: source.id, ...(previous.move && { move: previous.move }) };
    }
    return;
  }
  if (limitResume(m, previous, runs)) return link;
  if (
    limitMoves.some((prefix) => m.id === prefix + key) &&
    (continues(m) || matchesRequest(m, previous.message))
  )
    return link;
}

/**
 * Starts are joined to visible items on verified roots by the caller. The
 * order is execution order, since a restart can run ahead of a held queue.
 * Every gap breaks ancestry. Only context recovery deliberately looks past
 * explicit background notifications while re-sending the named request.
 */
export function personalReplyRuns(
  runs: readonly Run[],
  starts: ReadonlyMap<RunId, Message>,
  selected: ReadonlyMap<MessageId, Message>,
  wakes: ReadonlySet<RunId>,
) {
  const replies = new Set<RunId>();
  const restarted = new Set<RunId>();
  let previous: Link | undefined;
  let afterWake = false;
  const executionOrder = runs.toSorted((a, b) =>
    runRanAfter(a, b) ? 1 : runRanAfter(b, a) ? -1 : 0,
  );
  for (const run of executionOrder) {
    if (run.status === "queued" || (run.status === "cancelled" && run.startedAt === null)) continue;
    if (wakes.has(run.id)) {
      afterWake = true;
      continue;
    }
    const message = starts.get(run.id);
    let link: Link | undefined;
    if (message && message.id === orchestrationV2RunStartMessageId(run)) {
      if (personTyped(message)) link = { run, message };
      else if (previous && message.creationSource === "server") {
        link = recover({ run, message }, previous, runs, afterWake);
        if (link && run.restartContinuationOfRunId === previous.run.id)
          restarted.add(previous.run.id);
      }
    }
    afterWake = false;
    previous = link;
    if (!link) continue;
    if (!link.compacting) replies.add(run.id);
    // A steering restart keeps the initial message as provenance but resends
    // the latest request. Only a visible, delivered steer may replace it.
    if (run.userMessageId !== link.message.id) {
      const steer = selected.get(run.userMessageId);
      previous =
        steer?.runId === run.id && personTyped(steer) ? { ...link, message: steer } : undefined;
    }
  }
  return { replies, restarted, executionOrder };
}
