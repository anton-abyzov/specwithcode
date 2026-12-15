/**
 * How voice reaches this machine's Persi (1690), the way the Telegram channel
 * reaches a coordinator: find Persi's chat, queue the words as the owner's
 * message (never steering or interrupting work), and read the answer from the
 * run that message started. Cards are never answered by voice (D-04); a card
 * that waits is reported as "needs you".
 *
 * Commands and messages get ids from the caller's request key, so a retry or a
 * replayed delegation never sends the same words twice, and a reply can be
 * found again after a server restart without any memory here.
 */
import {
  VOICE_REPLY_MAX_CHARACTERS,
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type ProjectId,
  type RunId,
  type ThreadId,
  type VoiceConverseError,
  type VoicePercyState,
  type VoiceReplyResult,
  type VoiceSurface,
} from "@specweave-studio/contracts";
import { machineAssistantOf } from "@specweave-studio/shared/personalAssistant";
import { speakableText } from "@specweave-studio/shared/speakableText";
import * as Effect from "effect/Effect";

import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import {
  isTerminalRunStatus,
  ThreadManagementService,
} from "../../orchestration-v2/ThreadManagementService.ts";
import { personalAssistantEnabled } from "../../project/ProjectService.ts";
import { NEEDS_YOU_LINE } from "./liveConversation.ts";
import { voiceRefusal } from "./voiceRefusal.ts";

export interface PercyTarget {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
}

/** Said in place of the rest of a long answer; the phone shows the chat. */
const ON_YOUR_PHONE = {
  more: "The rest is on your phone.",
  none: "My answer is on your phone.",
};
const FAILED_LINE = "Persi's turn failed. Open Persi for details.";
const STOPPED_LINE = "Persi stopped before answering.";

const SURFACE_NAME: Record<VoiceSurface, string> = {
  phone: "iPhone",
  carplay: "CarPlay",
  siri: "Siri",
  watch: "Apple Watch",
};

/**
 * Mirrors the Watch's note (`SWCWatchCore/VoiceText.swift`): answers are short
 * to hear, detail comes on request, and a find request names one match or asks
 * one question (1702 AC-06, AC-07).
 */
export const listeningNote = (surface: VoiceSurface) =>
  `(Sent by voice from ${SURFACE_NAME[surface]}. Answer first in two or three short sentences that work read aloud; give detail only when asked. To find a thread or project, search for it, then name the best match or ask one clarifying question.)`;

/**
 * Words that ask for the full answer: such a message goes without the
 * listening note, so the detail is not cut short again (1702 AC-07). The same
 * phrases as `SpokenText.detailPhrases` in `SWCWatchCore/VoiceText.swift`.
 */
const DETAIL_PHRASES = [
  "tell me more",
  "more detail",
  "in detail",
  "full answer",
  "whole answer",
  "explain",
  "elaborate",
  "подробнее",
  "подробно",
  "расскажи больше",
  "объясни",
  "полный ответ",
];

export const asksForDetail = (text: string): boolean => {
  const lowered = text.toLowerCase();
  return DETAIL_PHRASES.some((phrase) => lowered.includes(phrase));
};

const commandIdOf = (key: string) => CommandId.make(`voice:${key}`);
/** The id of a request posted to Percy; `observePercy` finds the request by it. */
export const percyMessageIdOf = (key: string) => MessageId.make(`voice-message:${key}`);

type PercyLookup =
  | { readonly state: "ready"; readonly target: PercyTarget }
  | { readonly state: Exclude<VoicePercyState, "ready"> };

const lookup: Effect.Effect<PercyLookup, never, ProjectStore.ProjectStoreV2> = Effect.gen(
  function* () {
    if (!(yield* personalAssistantEnabled)) return { state: "off" } as const;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const rows = yield* projects.list().pipe(Effect.orElseSucceed(() => []));
    const percy = machineAssistantOf(rows);
    if (percy === undefined) return { state: "missing" } as const;
    // Persi is never created from the car: it must have started on the Mac once.
    const threadId = percy.workspaceSettings?.coordinatorThreadId ?? null;
    if (threadId === null) return { state: "not-started" } as const;
    return { state: "ready", target: { projectId: percy.projectId, threadId } } as const;
  },
);

const REFUSAL_OF = {
  off: "percy-off",
  missing: "percy-missing",
  "not-started": "percy-not-started",
} as const;

export const percyState = Effect.map(lookup, (found): VoicePercyState => found.state);

export const findPercy = Effect.flatMap(lookup, (found) =>
  found.state === "ready"
    ? Effect.succeed(found.target)
    : Effect.fail<VoiceConverseError>(voiceRefusal(REFUSAL_OF[found.state])),
);

/** Queues the words in Persi's chat as the owner's own message from a phone. */
export const sendToPercy = (
  target: PercyTarget,
  input: { readonly key: string; readonly text: string; readonly surface: VoiceSurface },
) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService;
    const sent = yield* threads
      .sendToThread({
        projectId: target.projectId,
        threadId: target.threadId,
        commandId: commandIdOf(input.key),
        messageId: percyMessageIdOf(input.key),
        text: asksForDetail(input.text)
          ? input.text
          : `${input.text}\n\n${listeningNote(input.surface)}`,
        attachments: [],
        // Voice never interrupts work in progress.
        mode: "queue",
        // The owner's own words, from a phone: Persi routes them as the owner's.
        createdBy: "user",
        creationSource: "mobile",
      })
      .pipe(
        Effect.mapError((error) =>
          voiceRefusal(
            error._tag === "ThreadManagementThreadNotFoundError" ||
              error._tag === "ThreadManagementThreadArchivedError"
              ? "percy-not-started"
              : "invalid",
          ),
        ),
      );
    return {
      runId: sent.run.id,
      delivery: sent.delivery === "queued" ? ("queued" as const) : ("started" as const),
    };
  });

const spokenOf = (
  text: string,
  question: string,
): { readonly spoken: string; readonly more: boolean } => {
  // Leave room for the ellipsis, separating space and omission notice.
  const limit = asksForDetail(question)
    ? VOICE_REPLY_MAX_CHARACTERS - ON_YOUR_PHONE.more.length - 2
    : undefined;
  const spoken = speakableText(text, limit, ON_YOUR_PHONE);
  return {
    spoken,
    more: spoken.endsWith(ON_YOUR_PHONE.more) || spoken === ON_YOUR_PHONE.none,
  };
};

const finished = (
  target: PercyTarget,
  run: OrchestrationV2Run,
  question: string,
): Effect.Effect<VoiceReplyResult, VoiceConverseError, ThreadManagementService> =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService;
    const answers = yield* threads
      .getProjectThreadRecords(target, ["messages"], {
        messageRunIds: [run.id],
        messageRoles: ["assistant"],
      })
      .pipe(Effect.mapError(() => voiceRefusal("not-found")));
    const text = answers.messages.at(-1)?.text?.trim() ?? "";
    if (run.status === "completed" && text !== "")
      return { state: "done", ...spokenOf(text, question) };
    if (run.status === "completed") return { state: "done", spoken: null, more: false };
    return {
      state: "failed",
      spoken: run.status === "failed" ? FAILED_LINE : STOPPED_LINE,
      more: false,
    };
  });

/**
 * Whether this run waits on a card (an approval or a question). A run's
 * `waiting` status alone is not enough: it also covers other waits.
 */
const waitingForCard = (target: PercyTarget, run: OrchestrationV2Run) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService;
    const records = yield* threads
      .getProjectThreadRecords(target, ["turnItems", "runtimeRequests"], {
        turnItemRunIds: [run.id],
        turnItemTypes: ["approval_request", "user_input_request"],
      })
      .pipe(Effect.orElseSucceed(() => ({ turnItems: [], runtimeRequests: [] })));
    const pending = new Set(
      records.runtimeRequests
        .filter((request) => request.status === "pending")
        .map((request) => request.id),
    );
    return records.turnItems.some(
      (item) =>
        (item.type === "approval_request" || item.type === "user_input_request") &&
        item.runId === run.id &&
        pending.has(item.requestId),
    );
  });

/**
 * Where the answer to one request stands, waiting up to `waitMs` for it. The
 * request is found by its message id, so a reply survives a server restart.
 */
export const observePercy = (
  target: PercyTarget,
  input: { readonly key: string; readonly waitMs: number },
): Effect.Effect<VoiceReplyResult, VoiceConverseError, ThreadManagementService> =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService;
    const sent = yield* threads
      .getProjectThreadRecords(target, ["messages"], { messageIds: [percyMessageIdOf(input.key)] })
      .pipe(Effect.mapError(() => voiceRefusal("not-found")));
    const question = sent.messages[0];
    const runId: RunId | null = question?.runId ?? null;
    if (!question || runId === null) return yield* voiceRefusal("not-found");
    const current = yield* threads
      .getProjectThreadRecords(target, ["runs"], { runIds: [runId] })
      .pipe(Effect.mapError(() => voiceRefusal("not-found")));
    let run = current.runs.find((candidate) => candidate.id === runId);
    if (run === undefined) return yield* voiceRefusal("not-found");
    if (!isTerminalRunStatus(run.status) && input.waitMs > 0) {
      if (yield* waitingForCard(target, run)) {
        return { state: "needs-you", spoken: NEEDS_YOU_LINE, more: false };
      }
      const waited = yield* threads
        .waitForThread({ ...target, runId, timeoutMs: input.waitMs })
        .pipe(Effect.orElseSucceed(() => ({ run: null })));
      run = waited.run ?? run;
    }
    if (isTerminalRunStatus(run.status)) return yield* finished(target, run, question.text);
    if (yield* waitingForCard(target, run)) {
      return { state: "needs-you", spoken: NEEDS_YOU_LINE, more: false };
    }
    return { state: "working", spoken: null, more: false };
  });
