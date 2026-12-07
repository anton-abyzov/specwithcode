import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeSocketGptLive, sessionStartEvent } from "./gptLivePort.ts";

const KEY = "sk-test-voice-0000000000000000000000";

/** A WebSocket the test drives by hand. */
class FakeSocket {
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
  emit(type: string, data?: unknown) {
    if (type === "open") this.readyState = 1;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(data === undefined ? {} : { data: JSON.stringify(data) });
    }
  }
}

const portWith = () => {
  const sockets: Array<FakeSocket> = [];
  const port = makeSocketGptLive((url, headers) => {
    const socket = new FakeSocket(url, headers);
    sockets.push(socket);
    return socket as unknown as WebSocket;
  });
  return { port, sockets };
};

const session = { instructions: "Be brief.", history: [{ role: "user" as const, text: "Hi" }] };

describe("the GPT-Live WebSocket port", () => {
  it("starts the session the way the Mac test proved, with no WebRTC-only fields", () => {
    const start = sessionStartEvent(session);
    expect(start).toEqual({
      type: "session.start",
      event_id: "start",
      session: {
        model: "gpt-live-1.1",
        instructions: "Be brief.",
        audio: { format: { type: "audio/pcm", rate: 24_000 }, output: { voice: "marin" } },
        delegation: { type: "client" },
        input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Hi" }] }],
      },
    });
    expect(JSON.stringify(start)).not.toMatch(/wake_policy|idle_timeout|sdp|webrtc/);
    expect(sessionStartEvent({ instructions: "x", history: [] }).session).not.toHaveProperty(
      "input",
    );
  });

  it.effect("sends the key only as a header, streams events and closes with the scope", () =>
    Effect.gen(function* () {
      const { port, sockets } = portWith();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const connecting = yield* Effect.forkChild(
            port.connect({ key: Redacted.make(KEY), session }),
          );
          yield* Effect.yieldNow;
          const socket = sockets[0]!;
          expect(socket.url).toBe("wss://api.openai.com/v1/live/sessions");
          expect(socket.headers).toEqual({ Authorization: `Bearer ${KEY}` });
          socket.emit("open");
          expect(socket.sent[0]).toMatchObject({ type: "session.start" });
          expect(JSON.stringify(socket.sent)).not.toContain(KEY);
          socket.emit("message", { type: "session.started", session: { id: "live_1" } });
          const connection = yield* Fiber.join(connecting);
          expect(connection.sessionId).toBe("live_1");

          yield* connection.send({ type: "session.input_audio.append", audio: "AAAA" });
          expect(socket.sent[1]).toEqual({ type: "session.input_audio.append", audio: "AAAA" });
          socket.emit("message", { type: "session.output_audio.delta", delta: "AAAA" });
          socket.emit("close");
          const events = yield* Stream.runCollect(connection.events);
          expect(Array.from(events)).toEqual([
            { type: "session.output_audio.delta", delta: "AAAA" },
          ]);
          socket.readyState = 3;
          const late = yield* Effect.exit(
            connection.send({ type: "session.close", event_id: "close_1" }),
          );
          expect(Exit.isFailure(late) && JSON.stringify(late.cause)).toContain("unreachable");
        }),
      );
      expect(sockets[0]!.closed).toBe(true);
    }),
  );

  it.effect("a cancel mid-handshake closes the real socket at once and sends no setup", () =>
    Effect.gen(function* () {
      const { port, sockets } = portWith();
      const cancel = new AbortController();
      let created = 0;
      const connecting = yield* Effect.forkChild(
        Effect.scoped(
          port.connect({
            key: Redacted.make(KEY),
            session,
            cancel: cancel.signal,
            onSocket: () => void (created += 1),
          }),
        ),
      );
      yield* Effect.yieldNow;
      expect(created).toBe(1);
      // The owner turns locked-phone voice off before OpenAI answers.
      cancel.abort();
      expect(sockets[0]!.closed).toBe(true);
      const exit = yield* Fiber.await(connecting);
      expect(Exit.isFailure(exit)).toBe(true);
      // A late open sends nothing: no setup, no conversation history.
      sockets[0]!.emit("open");
      expect(sockets[0]!.sent).toEqual([]);
    }),
  );

  it.effect("a cancel after OpenAI started the session still drops the socket at once", () =>
    Effect.gen(function* () {
      const { port, sockets } = portWith();
      const cancel = new AbortController();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const connecting = yield* Effect.forkChild(
            port.connect({ key: Redacted.make(KEY), session, cancel: cancel.signal }),
          );
          yield* Effect.yieldNow;
          const socket = sockets[0]!;
          socket.emit("open");
          socket.emit("message", { type: "session.started", session: { id: "live_1" } });
          const connection = yield* Fiber.join(connecting);
          // Started and billing, not yet admitted: the switch goes off.
          cancel.abort();
          expect(socket.closed).toBe(true);
          socket.emit("close");
          expect(Array.from(yield* Stream.runCollect(connection.events))).toEqual([]);
        }),
      );
    }),
  );

  it.effect("an already cancelled start never opens a socket", () =>
    Effect.gen(function* () {
      const { port, sockets } = portWith();
      const cancel = new AbortController();
      cancel.abort();
      const exit = yield* Effect.exit(
        Effect.scoped(port.connect({ key: Redacted.make(KEY), session, cancel: cancel.signal })),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect(sockets).toHaveLength(0);
    }),
  );

  it.effect("refuses with a fixed reason and keeps OpenAI's text and the key out", () =>
    Effect.gen(function* () {
      const { port, sockets } = portWith();
      const connecting = yield* Effect.forkChild(
        Effect.scoped(port.connect({ key: Redacted.make(KEY), session })),
      );
      yield* Effect.yieldNow;
      sockets[0]!.emit("open");
      sockets[0]!.emit("message", { type: "error", error: { message: `bad key ${KEY}` } });
      const exit = yield* Fiber.await(connecting);
      expect(Exit.isFailure(exit)).toBe(true);
      expect(JSON.stringify(exit)).toContain("refused");
      expect(JSON.stringify(exit)).not.toContain(KEY);
      expect(JSON.stringify(exit)).not.toContain("bad key");
      // OpenAI may leave the socket open after an error: the machine closes it.
      expect(sockets[0]!.closed).toBe(true);
    }),
  );

  it.effect("closes a started session whose id it cannot use", () =>
    Effect.gen(function* () {
      for (const started of [{}, { id: "" }, { id: "x".repeat(201) }]) {
        const { port, sockets } = portWith();
        const connecting = yield* Effect.forkChild(
          Effect.scoped(port.connect({ key: Redacted.make(KEY), session })),
        );
        yield* Effect.yieldNow;
        sockets[0]!.emit("open");
        sockets[0]!.emit("message", { type: "session.started", session: started });
        const exit = yield* Fiber.await(connecting);
        expect(JSON.stringify(exit)).toContain("invalid-response");
        expect(sockets[0]!.closed).toBe(true);
      }
    }),
  );

  it.effect("closes the socket when session.start cannot be sent", () =>
    Effect.gen(function* () {
      const { port, sockets } = portWith();
      const connecting = yield* Effect.forkChild(
        Effect.scoped(port.connect({ key: Redacted.make(KEY), session })),
      );
      yield* Effect.yieldNow;
      sockets[0]!.send = () => {
        throw new Error("send failed");
      };
      sockets[0]!.emit("open");
      const exit = yield* Fiber.await(connecting);
      expect(JSON.stringify(exit)).toContain("unreachable");
      expect(sockets[0]!.closed).toBe(true);
    }),
  );

  it.effect("gives up when session.started never comes, and closes the socket", () =>
    Effect.gen(function* () {
      const { port, sockets } = portWith();
      const connecting = yield* Effect.forkChild(
        Effect.scoped(port.connect({ key: Redacted.make(KEY), session })),
      );
      yield* Effect.yieldNow;
      sockets[0]!.emit("open");
      yield* TestClock.adjust("20 seconds");
      const exit = yield* Fiber.await(connecting);
      expect(JSON.stringify(exit)).toContain("unreachable");
      expect(sockets[0]!.closed).toBe(true);
    }),
  );
});
