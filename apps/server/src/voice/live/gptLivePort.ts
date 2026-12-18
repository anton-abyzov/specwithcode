/**
 * The OpenAI side of GPT-Live voice for Persi (1690 AC-03, D-08), behind one
 * port so tests never reach OpenAI. The machine opens the primary GPT-Live
 * WebSocket itself with the owner's own voice key (never the Codex or ChatGPT
 * sign-in), streams the phone's microphone up and the model's audio down, and
 * sees every event on that one socket: no WebRTC and no sideband.
 *
 * What the primary WebSocket accepts (`openai@7.71.0`, `resources/live/live.d.ts`,
 * checked December 6, 2026):
 * - `session.start` with `audio.format` `{ type: "audio/pcm", rate: 24000 }`
 *   (16 or 24 kHz PCM16, or 8 kHz G.711), `delegation: { type: "client" }`,
 *   `input` (up to 128 text messages) and `instructions`.
 * - No `wake_policy` and no `idle_timeout_s`: those are WebRTC and SIP only
 *   (`MediaSessionConfig`), and `session.paused` comes only from WebRTC. The
 *   bridge gates silent frames and closes an idle session itself.
 * - No cancel or interrupt event. The model stops when it hears the person;
 *   the bridge drops what it already queued for the phone.
 * - `session.usage.updated` reports `seconds`; the active and paused split is
 *   for eligible WebRTC sessions only.
 *
 * Errors carry a fixed reason only: never the provider's text, never the key.
 */
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

/**
 * The model a session runs when its config names none: the one the phone has always run. Persi
 * Jarvis names its own (`LIVE_AGENT_LIVE_DEFAULT_MODEL`, 1953), so the phone stays on this one.
 */
export const GPT_LIVE_DEFAULT_MODEL = "gpt-live-1.1";
const GPT_LIVE_SAMPLE_RATE = 24_000;
/** OpenAI accepts at most 128 history messages. */
const MAX_HISTORY = 128;
const GPT_LIVE_URL = "wss://api.openai.com/v1/live/sessions";
/** The harness saw `session.started` within a few seconds; give up after this. */
const START_TIMEOUT = "20 seconds";
const Json = Schema.fromJsonString(Schema.Unknown);
const encodeJson = Schema.encodeSync(Json);
const decodeJson = Schema.decodeUnknownOption(Json);

export interface GptLiveHistoryTurn {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface GptLiveSessionConfig {
  readonly instructions: string;
  /** Earlier turns, so a session reopened later still knows what was said. */
  readonly history: ReadonlyArray<GptLiveHistoryTurn>;
  /** A built-in voice name (1705); `marin` when absent. */
  readonly voice?: string;
  /** The GPT-Live model id; `GPT_LIVE_DEFAULT_MODEL` when absent, so the phone is unchanged. */
  readonly model?: string;
}

/**
 * A server event, read loosely: the bridge looks only at the fields it uses
 * (`liveConversation.ts`, `liveRelay.ts`), so a new event kind never breaks
 * the session. For `session.output_audio.delta`, `delta` is base64 PCM.
 */
export interface GptLiveServerEvent {
  readonly type: string;
  readonly event_id?: string;
  readonly delta?: string;
  readonly delegation?: { readonly id?: string };
  readonly client_event_id?: string;
  readonly reason?: string;
  readonly usage?: GptLiveUsage;
}

export interface GptLiveUsage {
  /** Cumulative billable seconds; the only figure a WebSocket session reports. */
  readonly seconds?: number;
  readonly active_seconds?: number;
  readonly paused_seconds?: number;
  readonly [key: string]: unknown;
}

/**
 * The only commands the machine sends: microphone audio, input muted or heard again (half duplex,
 * 1953; OpenAI answers `session.input_audio.muted` or `unmuted` with this `event_id` as
 * `client_event_id`), a result to say, or the end.
 */
export type GptLiveClientEvent =
  | { readonly type: "session.input_audio.append"; readonly audio: string }
  | { readonly type: "session.input_audio.mute"; readonly event_id: string }
  | { readonly type: "session.input_audio.unmute"; readonly event_id: string }
  | {
      readonly type: "session.commentary.append";
      readonly event_id: string;
      readonly delegation_id: string | null;
      readonly content: string;
    }
  | { readonly type: "session.close"; readonly event_id: string };

export interface GptLiveConnection {
  readonly sessionId: string;
  /** Every server event after `session.started`; ends when the socket closes. */
  readonly events: Stream.Stream<GptLiveServerEvent>;
  readonly send: (event: GptLiveClientEvent) => Effect.Effect<void, GptLiveError>;
  /** Drops the socket now, without waiting for OpenAI or the scope; safe to repeat. */
  readonly close: Effect.Effect<void>;
}

export class GptLiveError extends Schema.TaggedError<GptLiveError>()("GptLiveError", {
  reason: Schema.Literals(["refused", "unreachable", "invalid-response"]),
}) {}

export interface GptLiveShape {
  /**
   * Opens the session and waits for `session.started`. The socket closes with
   * the scope. `cancel` closes it at once at any stage: mid-handshake the
   * connect fails as `refused`, after it the event stream ends. Once
   * cancelled, the session setup (and its history) is never sent. `onSocket`
   * runs when the socket is created, where a cancelled start's charge begins
   * (1690).
   */
  readonly connect: (input: {
    readonly key: Redacted.Redacted<string>;
    readonly session: GptLiveSessionConfig;
    readonly cancel?: AbortSignal;
    readonly onSocket?: () => void;
  }) => Effect.Effect<GptLiveConnection, GptLiveError, Scope.Scope>;
}

export class GptLive extends Context.Service<GptLive, GptLiveShape>()(
  "specweave-studio/voice/live/gptLivePort/GptLive",
) {}

/** The `session.start` body, as `harness/engines/gptlive.mjs` proved it on December 6, 2026. */
export const sessionStartEvent = (session: GptLiveSessionConfig) => ({
  type: "session.start",
  event_id: "start",
  session: {
    model: session.model ?? GPT_LIVE_DEFAULT_MODEL,
    instructions: session.instructions,
    audio: {
      format: { type: "audio/pcm", rate: GPT_LIVE_SAMPLE_RATE },
      output: { voice: session.voice ?? "marin" },
    },
    delegation: { type: "client" },
    ...(session.history.length === 0
      ? {}
      : {
          input: session.history.slice(-MAX_HISTORY).map((turn) => ({
            type: "message",
            role: turn.role,
            content: [
              { type: turn.role === "assistant" ? "output_text" : "input_text", text: turn.text },
            ],
          })),
        }),
  },
});

const stringAt = (value: unknown, ...path: ReadonlyArray<string>): string | null => {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return null;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === "string" && current.length > 0 ? current : null;
};

type WebSocketFactory = (url: string, headers: Record<string, string>) => WebSocket;

/** Node's own WebSocket takes headers in an init object (see `device/hubToken.ts`). */
const nodeWebSocket: WebSocketFactory = (url, headers) =>
  new globalThis.WebSocket(url, { headers } as unknown as string[]);

export const makeSocketGptLive = (openSocket: WebSocketFactory = nodeWebSocket): GptLiveShape => ({
  connect: ({ key, session, cancel, onSocket }) =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<GptLiveServerEvent, Cause.Done>();
      const opened = yield* Effect.acquireRelease(
        Effect.callback<{ socket: WebSocket; sessionId: string }, GptLiveError>((resume) => {
          if (cancel?.aborted === true) {
            resume(Effect.fail(new GptLiveError({ reason: "refused" })));
            return;
          }
          let socket: WebSocket;
          try {
            socket = openSocket(GPT_LIVE_URL, { Authorization: `Bearer ${Redacted.value(key)}` });
          } catch {
            resume(Effect.fail(new GptLiveError({ reason: "unreachable" })));
            return;
          }
          onSocket?.();
          let started = false;
          let settled = false;
          // Every failure before `session.started` closes the socket first: the
          // cleanup returned below runs only on interruption, and a failed
          // acquire registers no release, so nothing else would close it.
          const fail = (reason: GptLiveError["reason"]) => {
            if (settled) return;
            settled = true;
            try {
              socket.close();
            } catch {
              // Already closed.
            }
            resume(Effect.fail(new GptLiveError({ reason })));
          };
          // Called directly, not by interruption: the acquire is uninterruptible.
          // After `session.started` too: the owner of the session (the bridge)
          // drops it through this one signal at any stage, admitted or not (1690).
          cancel?.addEventListener(
            "abort",
            () => {
              if (!settled) return fail("refused");
              try {
                socket.close();
              } catch {
                // Already closed.
              }
            },
            { once: true },
          );
          socket.addEventListener("open", () => {
            // Cancelled while connecting: no setup, no history leaves this machine.
            if (settled || cancel?.aborted === true) return;
            try {
              socket.send(encodeJson(sessionStartEvent(session)));
            } catch {
              fail("unreachable");
            }
          });
          socket.addEventListener("message", (message) => {
            if (typeof message.data !== "string") return;
            const parsed = decodeJson(message.data);
            if (parsed._tag === "None") return;
            const event = parsed.value as GptLiveServerEvent | null;
            if (typeof event?.type !== "string") return;
            if (!started) {
              if (settled) return;
              if (event.type === "session.started") {
                const sessionId = stringAt(event, "session", "id");
                // OpenAI started (and bills) this session: never leave it open.
                if (sessionId === null || sessionId.length > 200) {
                  fail("invalid-response");
                  return;
                }
                started = true;
                settled = true;
                resume(Effect.succeed({ socket, sessionId }));
              } else if (event.type === "error") {
                // The provider's message stays out: only a fixed reason leaves.
                fail("refused");
              }
              return;
            }
            Queue.offerUnsafe(events, event);
          });
          const ended = () => {
            Queue.endUnsafe(events);
            if (!started) fail("unreachable");
          };
          socket.addEventListener("close", ended);
          socket.addEventListener("error", ended);
          // Interrupted before it started (the time limit): never leave it half open.
          return Effect.sync(() => {
            if (started) return;
            settled = true;
            try {
              socket.close();
            } catch {
              // Already closed.
            }
          });
        }).pipe(
          Effect.timeoutOrElse({
            duration: START_TIMEOUT,
            orElse: () => Effect.fail(new GptLiveError({ reason: "unreachable" })),
          }),
        ),
        ({ socket }) =>
          Effect.sync(() => {
            try {
              socket.close();
            } catch {
              // Already closed.
            }
            Queue.endUnsafe(events);
          }),
      );
      return {
        sessionId: opened.sessionId,
        events: Stream.fromQueue(events),
        send: (event) =>
          Effect.try({
            try: () => {
              if (opened.socket.readyState !== 1) throw new Error("closed");
              opened.socket.send(encodeJson(event));
            },
            catch: () => new GptLiveError({ reason: "unreachable" }),
          }),
        close: Effect.sync(() => {
          try {
            opened.socket.close();
          } catch {
            // Already closed.
          }
        }),
      } satisfies GptLiveConnection;
    }),
});

export const layerSocket = Layer.succeed(GptLive)(makeSocketGptLive());
