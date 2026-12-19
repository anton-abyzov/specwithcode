/**
 * Test doubles for the GPT-Live port, with no key and no network (1953 AC-08). Two levels:
 *
 * - `FakeSocket` and `fakeSocketPort` drive the real `makeSocketGptLive` through a WebSocket the
 *   test controls by hand, for tests of the port itself.
 * - `makeFakeGptLive` is a whole `GptLiveShape` for a service that uses the port (Persi Jarvis
 *   voice, the phone bridge): it records every connect and every client event, and lets the test
 *   push server events, end a session or refuse a start.
 */
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import {
  GptLive,
  GptLiveError,
  makeSocketGptLive,
  type GptLiveClientEvent,
  type GptLiveServerEvent,
  type GptLiveShape,
} from "./gptLivePort.ts";

/** A WebSocket the test drives by hand. */
export class FakeSocket {
  readonly sent: Array<Record<string, unknown>> = [];
  readyState = 0;
  closed = false;
  private readonly listeners = new Map<string, Array<(event: { data?: unknown }) => void>>();
  readonly url: string;
  readonly headers: Record<string, string>;
  constructor(url: string, headers: Record<string, string>) {
    this.url = url;
    this.headers = headers;
  }
  addEventListener(type: string, listener: (event: { data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  /** `open`, `close` and `error` carry nothing; `message` carries `data` as JSON text. */
  emit(type: string, data?: unknown) {
    if (type === "open") this.readyState = 1;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(data === undefined ? {} : { data: JSON.stringify(data) });
    }
  }
}

/** The real port over fake sockets; `sockets` fills as the port opens them. */
export const fakeSocketPort = () => {
  const sockets: Array<FakeSocket> = [];
  const port = makeSocketGptLive((url, headers) => {
    const socket = new FakeSocket(url, headers);
    sockets.push(socket);
    return socket as unknown as WebSocket;
  });
  return { port, sockets };
};

export interface FakeGptLiveSession {
  /** 1-based, in connect order. */
  readonly index: number;
  readonly input: Parameters<GptLiveShape["connect"]>[0];
  /** Every client event sent on this session, in order. */
  readonly sent: Array<GptLiveClientEvent>;
  readonly closed: () => boolean;
  /** Delivers a server event to the session's stream. */
  readonly emit: (event: GptLiveServerEvent) => Effect.Effect<void>;
  /** OpenAI ends the session: the stream ends, as a socket close does. */
  readonly end: Effect.Effect<void>;
}

/**
 * A fake port. `refuse` fails every start with that reason, after the socket would have opened
 * (`onSocket` runs, as a real start's charge begins). A start whose `cancel` already fired fails
 * as `refused` and opens nothing.
 */
export const makeFakeGptLive = (
  options: { readonly refuse?: GptLiveError["reason"]; readonly onChange?: () => void } = {},
): Effect.Effect<{
  readonly port: GptLiveShape;
  readonly layer: Layer.Layer<GptLive>;
  readonly sessions: Array<FakeGptLiveSession>;
}> =>
  Effect.sync(() => {
    const sessions: Array<FakeGptLiveSession> = [];
    const port: GptLiveShape = {
      connect: (input) =>
        Effect.gen(function* () {
          if (input.cancel?.aborted === true) return yield* new GptLiveError({ reason: "refused" });
          input.onSocket?.();
          if (options.refuse !== undefined)
            return yield* new GptLiveError({ reason: options.refuse });
          const events = yield* Queue.unbounded<GptLiveServerEvent, Cause.Done>();
          let open = true;
          const close = Effect.suspend(() => {
            if (!open) return Effect.void;
            open = false;
            options.onChange?.();
            return Queue.end(events).pipe(Effect.asVoid);
          });
          yield* Effect.addFinalizer(() => close);
          input.cancel?.addEventListener("abort", () => Effect.runSync(close), { once: true });
          const sent: Array<GptLiveClientEvent> = [];
          const session: FakeGptLiveSession = {
            index: sessions.length + 1,
            input,
            sent,
            closed: () => !open,
            emit: (event) => Queue.offer(events, event).pipe(Effect.asVoid),
            end: close,
          };
          sessions.push(session);
          options.onChange?.();
          return {
            sessionId: `live_fake_${session.index}`,
            events: Stream.fromQueue(events),
            send: (event: GptLiveClientEvent) =>
              open
                ? Effect.sync(() => {
                    sent.push(event);
                    options.onChange?.();
                  })
                : Effect.fail(new GptLiveError({ reason: "unreachable" })),
            close,
          };
        }),
    };
    return { port, layer: Layer.succeed(GptLive)(port), sessions };
  });
