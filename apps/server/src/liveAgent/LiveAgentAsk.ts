/**
 * Passes a reviewed request to the Persi assistant (AC-15). Only the text the person reviewed and
 * sent with a physical click arrives: no screenshot, history or screen text. It is queued in the
 * assistant's conversation as the owner's message, never steering work in progress, through the
 * same lookup and answer reading as voice (`voice/live/percyLink.ts`). The ids come from the
 * session and the request id, so a retry never sends it twice, also after a restart.
 *
 * The answer is plain text for one spoken line; it is never parsed as a command.
 */
import { CommandId } from "@specweave-studio/contracts";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_MAX_HANDOFF_ANSWER,
  toSayText,
  type HandoffState,
  type LiveAgentHandoffStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { speakableText } from "@specweave-studio/shared/speakableText";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  findPercy,
  observePercy,
  percyMessageIdOf,
  type PercyTarget,
} from "../voice/live/percyLink.ts";

/** Added after the person's words, so the answer fits one spoken line. */
export const HANDOFF_NOTE = `(Sent from ${LIVE_AGENT_NAME} on this Mac. Answer first in two or three short sentences that work read aloud.)`;
const IN_CHAT = " The rest is in the chat.";

/** The key both ids derive from. Session and request ids are `[A-Za-z0-9_-]`. */
export const handoffKey = (session: string, requestId: string) => `hands-${session}-${requestId}`;

/** The spoken answer: the speakable-text shortening, then one `say` line. */
export function handoffAnswer(text: string): string | null {
  const spoken = toSayText(speakableText(text, LIVE_AGENT_MAX_HANDOFF_ANSWER - IN_CHAT.length - 1));
  return spoken === "" ? null : spoken;
}

/** What the hand-off needs from the assistant's conversation. */
export interface AskPort {
  readonly find: Effect.Effect<PercyTarget | null>;
  /** Whether a message with this key is already in the conversation. */
  readonly exists: (target: PercyTarget, key: string) => Effect.Effect<boolean>;
  readonly send: (target: PercyTarget, key: string, text: string) => Effect.Effect<boolean>;
  /** null: no message with this key. */
  readonly observe: (
    target: PercyTarget,
    key: string,
  ) => Effect.Effect<{ readonly state: HandoffState; readonly text: string | null } | null>;
}

export type HandoffResult = LiveAgentHandoffStatus | "unavailable" | "not_found";

export class LiveAgentAsk extends Context.Service<
  LiveAgentAsk,
  {
    readonly send: (
      session: string,
      requestId: string,
      text: string,
    ) => Effect.Effect<HandoffResult>;
    readonly status: (session: string, requestId: string) => Effect.Effect<HandoffResult>;
  }
>()("specweave-studio/liveAgent/LiveAgentAsk") {}

/** The hand-off over any port. Exported for its idempotency test. */
export const makeAsk = (port: AskPort) =>
  Effect.gen(function* () {
    const lock = yield* Semaphore.make(1);
    const sent = new Set<string>();

    const status = (session: string, requestId: string) =>
      Effect.gen(function* (): Effect.fn.Return<HandoffResult> {
        const key = handoffKey(session, requestId);
        const target = yield* port.find;
        if (target === null) return "unavailable";
        const seen = yield* port.observe(target, key);
        if (seen === null) return sent.has(key) ? { state: "queued" } : "not_found";
        if (seen.state !== "done") return { state: seen.state };
        const answer = seen.text === null ? null : handoffAnswer(seen.text);
        return answer === null ? { state: "done" } : { state: "done", answer };
      });

    const send = (session: string, requestId: string, text: string) =>
      lock.withPermits(1)(
        Effect.gen(function* (): Effect.fn.Return<HandoffResult> {
          const key = handoffKey(session, requestId);
          const target = yield* port.find;
          if (target === null) return "unavailable";
          if (!sent.has(key) && !(yield* port.exists(target, key))) {
            if (!(yield* port.send(target, key, `${text}\n\n${HANDOFF_NOTE}`)))
              return "unavailable";
          }
          sent.add(key);
          yield* Effect.logInfo("live-agent hand-off queued").pipe(
            Effect.annotateLogs({ stage: "handoff", characters: text.length }),
          );
          return { state: "queued" };
        }),
      );

    return LiveAgentAsk.of({ send, status });
  });

export const layer = Layer.effect(
  LiveAgentAsk,
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    const provide = <A, E>(
      effect: Effect.Effect<A, E, ThreadManagementService | ProjectStore.ProjectStoreV2>,
    ): Effect.Effect<A, E> => {
      const withThreads = effect.pipe(
        Effect.provideService(ThreadManagementService, threads),
        Effect.provideService(ProjectStore.ProjectStoreV2, projects),
      );
      // The assistant's on/off switch is read from settings when the server has them.
      return Option.isSome(settings)
        ? withThreads.pipe(
            Effect.provideService(ServerSettings.ServerSettingsService, settings.value),
          )
        : withThreads;
    };
    const messages = (target: PercyTarget, key: string) =>
      threads
        .getProjectThreadRecords(target, ["messages"], { messageIds: [percyMessageIdOf(key)] })
        .pipe(
          Effect.map((records) => records.messages),
          Effect.orElseSucceed(() => []),
        );
    const port: AskPort = {
      find: provide(findPercy).pipe(Effect.orElseSucceed(() => null)),
      exists: (target, key) => Effect.map(messages(target, key), (list) => list.length > 0),
      send: (target, key, text) =>
        threads
          .sendToThread({
            projectId: target.projectId,
            threadId: target.threadId,
            commandId: CommandId.make(`hands:${key}`),
            messageId: percyMessageIdOf(key),
            text,
            attachments: [],
            // Never interrupts or steers work in progress.
            mode: "queue",
            createdBy: "user",
            // The closest existing source to the desktop app: it runs the web client.
            creationSource: "web",
          })
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          ),
      observe: (target, key) =>
        Effect.gen(function* () {
          const seen = yield* provide(observePercy(target, { key, waitMs: 0 })).pipe(Effect.option);
          if (Option.isNone(seen)) return null;
          if (seen.value.state !== "done") return { state: seen.value.state, text: null };
          const question = (yield* messages(target, key))[0];
          if (question?.runId == null) return { state: "done" as const, text: null };
          const answers = yield* threads
            .getProjectThreadRecords(target, ["messages"], {
              messageRunIds: [question.runId],
              messageRoles: ["assistant"],
            })
            .pipe(Effect.orElseSucceed(() => ({ messages: [] })));
          const text = answers.messages.at(-1)?.text?.trim() ?? "";
          return { state: "done" as const, text: text === "" ? null : text };
        }),
    };
    return yield* makeAsk(port);
  }),
);
