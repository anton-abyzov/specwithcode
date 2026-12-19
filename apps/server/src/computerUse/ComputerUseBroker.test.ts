import { TeamRules, teamRulesOf } from "../teamRules/TeamRules.ts";
import { expect, it } from "@effect/vitest";
import {
  type ComputerUseActionResult,
  type ComputerUseHostEvent,
  computerUseRpcs,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { RpcGroup, RpcTest } from "effect/rpc";

import * as ComputerUseBroker from "./ComputerUseBroker.ts";

const result: ComputerUseActionResult = {
  platform: "macos",
  permissions: { screenRecording: true, accessibility: true },
  display: { width: 1512, height: 982 },
  cursor: { x: 10, y: 20 },
  frontmostApplication: "System Settings",
};

/** Connects a host and returns its events as a queue the test reads from. */
const connectHost = (broker: ComputerUseBroker.ComputerUseBroker["Service"], platform = "macos") =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<ComputerUseHostEvent>();
    const fiber = yield* broker.host({ label: "test desktop", platform }).pipe(
      Stream.runForEach((event) => Queue.offer(events, event)),
      Effect.forkChild,
    );
    const connected = yield* Queue.take(events);
    if (connected.type !== "connected") throw new Error("expected a connected event first");
    return { hostId: connected.hostId, events, fiber };
  });

it.effect("refuses every action when the rules turn computer use off", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const refused = yield* broker.invoke({ kind: "screenshot" }).pipe(
      Effect.provideService(
        TeamRules,
        teamRulesOf({
          status: "active",
          rules: { version: 1, owner: "Acme", tools: { computerUse: false } },
          fingerprint: "3a9f",
          warnings: [],
        }),
      ),
      Effect.flip,
    );
    expect(refused.reason).toContain("Acme");
  }),
);

it.effect("tells the agent to open the desktop app when no host is connected", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    expect(yield* broker.hasHost).toBe(false);
    const exit = yield* broker.invoke({ kind: "screenshot" }).pipe(Effect.exit);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      expect(JSON.stringify(exit.cause)).toContain("desktop app is not open");
    }
  }),
);

it.effect.each([{ platform: "windows", name: "Windows" }])(
  "tells the agent computer use is macOS only when the app is open on $name",
  ({ platform, name }) =>
    Effect.gen(function* () {
      const broker = yield* ComputerUseBroker.make;
      const host = yield* connectHost(broker, platform);
      expect(yield* broker.hasHost).toBe(false);
      const exit = yield* broker.invoke({ kind: "screenshot" }).pipe(Effect.exit);
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const cause = JSON.stringify(exit.cause);
        expect(cause).toContain(`not available on ${name}`);
        expect(cause).toContain("macOS only");
        expect(cause).not.toContain("desktop app is not open");
      }
      // The unsupported host never receives the request.
      expect(yield* Queue.size(host.events)).toBe(0);
      yield* Fiber.interrupt(host.fiber);
    }),
);

it.effect("prefers a macOS host over a newer host that cannot run actions", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const mac = yield* connectHost(broker);
    const windows = yield* connectHost(broker, "windows");
    expect(yield* broker.hasHost).toBe(true);
    const pending = yield* broker.invoke({ kind: "screenshot" }).pipe(Effect.forkChild);
    const request = yield* Queue.take(mac.events);
    if (request.type !== "request") throw new Error("expected a request");
    yield* broker.respond({ hostId: mac.hostId, requestId: request.request.requestId, result });
    expect(yield* Fiber.join(pending)).toEqual(result);
    expect(yield* Queue.size(windows.events)).toBe(0);
    yield* Fiber.interrupt(windows.fiber);
    yield* Fiber.interrupt(mac.fiber);
  }),
);

it.effect("routes an action to the host and returns its answer", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const host = yield* connectHost(broker);
    expect(yield* broker.hasHost).toBe(true);

    const pending = yield* broker.invoke({ kind: "click", x: 5, y: 6 }).pipe(Effect.forkChild);
    const request = yield* Queue.take(host.events);
    expect(request.type).toBe("request");
    if (request.type !== "request") return;
    expect(request.request.action).toEqual({ kind: "click", x: 5, y: 6 });

    yield* broker.respond({ hostId: host.hostId, requestId: request.request.requestId, result });
    expect(yield* Fiber.join(pending)).toEqual(result);
    yield* Fiber.interrupt(host.fiber);
  }),
);

it.effect("tells the host which thread asked, so it can show the permission card there", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const host = yield* connectHost(broker);
    const pending = yield* broker
      .invoke({ kind: "screenshot" }, { threadId: "thread-1" })
      .pipe(Effect.forkChild);
    const request = yield* Queue.take(host.events);
    if (request.type !== "request") throw new Error("expected a request");
    expect(request.request.threadId).toBe("thread-1");
    yield* broker.respond({ hostId: host.hostId, requestId: request.request.requestId, result });
    yield* Fiber.join(pending);

    const anonymous = yield* broker.invoke({ kind: "status" }).pipe(Effect.forkChild);
    const second = yield* Queue.take(host.events);
    if (second.type !== "request") throw new Error("expected a request");
    expect("threadId" in second.request).toBe(false);
    yield* broker.respond({ hostId: host.hostId, requestId: second.request.requestId, result });
    yield* Fiber.join(anonymous);
    yield* Fiber.interrupt(host.fiber);
  }),
);

it.effect("passes the host's error message to the agent", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const host = yield* connectHost(broker);
    const pending = yield* broker.invoke({ kind: "type", text: "hi" }).pipe(Effect.forkChild);
    const request = yield* Queue.take(host.events);
    if (request.type !== "request") throw new Error("expected a request");
    yield* broker.respond({
      hostId: host.hostId,
      requestId: request.request.requestId,
      error: "Persi does not have Accessibility permission",
    });
    const exit = yield* Fiber.await(pending);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("Accessibility permission");
    yield* Fiber.interrupt(host.fiber);
  }),
);

it.effect("refuses an answer from a different host", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const host = yield* connectHost(broker);
    const pending = yield* broker.invoke({ kind: "status" }).pipe(Effect.forkChild);
    const request = yield* Queue.take(host.events);
    if (request.type !== "request") throw new Error("expected a request");
    const wrong = yield* broker
      .respond({ hostId: "someone-else", requestId: request.request.requestId, result })
      .pipe(Effect.exit);
    expect(Exit.isFailure(wrong)).toBe(true);
    yield* broker.respond({ hostId: host.hostId, requestId: request.request.requestId, result });
    expect(yield* Fiber.join(pending)).toEqual(result);
    yield* Fiber.interrupt(host.fiber);
  }),
);

it.effect("fails a pending action when its host disconnects", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const host = yield* connectHost(broker);
    const pending = yield* broker.invoke({ kind: "screenshot" }).pipe(Effect.forkChild);
    yield* Queue.take(host.events);
    yield* Fiber.interrupt(host.fiber);
    const exit = yield* Fiber.await(pending);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("disconnected");
    expect(yield* broker.hasHost).toBe(false);
  }),
);

it.effect("sends actions to the newest host", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const older = yield* connectHost(broker);
    const newer = yield* connectHost(broker);
    const pending = yield* broker.invoke({ kind: "status" }).pipe(Effect.forkChild);
    const request = yield* Queue.take(newer.events);
    if (request.type !== "request") throw new Error("expected a request");
    expect(yield* Queue.size(older.events)).toBe(0);
    yield* broker.respond({ hostId: newer.hostId, requestId: request.request.requestId, result });
    expect(yield* Fiber.join(pending)).toEqual(result);
    yield* Fiber.interrupt(older.fiber);
    yield* Fiber.interrupt(newer.fiber);
  }),
);

it.effect("serves the host RPCs from handlers provided by the enclosing context", () =>
  Effect.gen(function* () {
    // server.ts provides the handlers globally; each connection's RPC server reads them from
    // the request context, as this client's in-memory server does here.
    const client = yield* RpcTest.makeClient(RpcGroup.make(...computerUseRpcs));
    const broker = yield* ComputerUseBroker.ComputerUseBroker;
    const events = yield* Queue.unbounded<ComputerUseHostEvent>();
    const hostFiber = yield* client[WS_METHODS.computerUseHost]({
      label: "test desktop",
      platform: "macos",
    }).pipe(
      Stream.runForEach((event) => Queue.offer(events, event)),
      Effect.forkChild,
    );
    const connected = yield* Queue.take(events);
    if (connected.type !== "connected") throw new Error("expected a connected event first");

    const pending = yield* broker.invoke({ kind: "status" }).pipe(Effect.forkChild);
    const request = yield* Queue.take(events);
    if (request.type !== "request") throw new Error("expected a request");
    yield* client[WS_METHODS.computerUseRespond]({
      hostId: connected.hostId,
      requestId: request.request.requestId,
      result,
    });
    expect(yield* Fiber.join(pending)).toEqual(result);
    yield* Fiber.interrupt(hostFiber);
  }).pipe(
    Effect.provide(
      ComputerUseBroker.layerRpcHandlers.pipe(Layer.provideMerge(ComputerUseBroker.layer)),
    ),
  ),
);

/** Answers the next request on a host, checking its kind. */
const answerNext = (
  broker: ComputerUseBroker.ComputerUseBroker["Service"],
  host: { readonly hostId: string; readonly events: Queue.Queue<ComputerUseHostEvent> },
  kind: string,
  answer: ComputerUseActionResult = result,
) =>
  Effect.gen(function* () {
    const request = yield* Queue.take(host.events);
    if (request.type !== "request") throw new Error("expected a request");
    expect(request.request.action.kind).toBe(kind);
    yield* broker.respond({
      hostId: host.hostId,
      requestId: request.request.requestId,
      result: answer,
    });
  });

const checksBundleIds = { ...result, bundleIdChecks: true };
const bundleInput = {
  kind: "click",
  x: 5,
  y: 6,
  application: "Notes",
  expectedBundleId: "com.apple.Notes",
} as const;

it.effect(
  "AC-04 refuses input that carries a bundle id when the host never declared it checks it",
  () =>
    Effect.gen(function* () {
      const broker = yield* ComputerUseBroker.make;
      const host = yield* connectHost(broker);
      for (const action of [
        bundleInput,
        { kind: "appWindow", application: "Notes" } as const,
        { kind: "open", application: "Notes", bundleId: "com.apple.Notes" } as const,
        {
          kind: "drag",
          fromX: 1,
          fromY: 1,
          toX: 2,
          toY: 2,
          toBundleId: "com.apple.Notes",
        } as const,
      ]) {
        const pending = yield* broker.invoke(action).pipe(Effect.forkChild);
        // The broker asks this host for its status first, once.
        if (action === bundleInput) yield* answerNext(broker, host, "status");
        const exit = yield* Fiber.await(pending);
        expect(Exit.isFailure(exit), action.kind).toBe(true);
        expect(JSON.stringify(exit)).toMatch(/update Persi on this Mac/i);
      }
      expect(yield* Queue.size(host.events)).toBe(0);
      expect(yield* broker.bundleIdChecks).toBe(false);
      yield* Fiber.interrupt(host.fiber);
    }),
);

it.effect("sends input with a bundle id to a host that declared it checks it, asking once", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const host = yield* connectHost(broker);
    const first = yield* broker.invoke(bundleInput).pipe(Effect.forkChild);
    yield* answerNext(broker, host, "status", checksBundleIds);
    yield* answerNext(broker, host, "click");
    expect(yield* Fiber.join(first)).toEqual(result);
    const second = yield* broker.invoke(bundleInput).pipe(Effect.forkChild);
    yield* answerNext(broker, host, "click");
    expect(yield* Fiber.join(second)).toEqual(result);
    expect(yield* broker.bundleIdChecks).toBe(true);
    // Input without a bundle id goes out as before.
    const plain = yield* broker.invoke({ kind: "click", x: 1, y: 2 }).pipe(Effect.forkChild);
    yield* answerNext(broker, host, "click");
    yield* Fiber.join(plain);
    yield* Fiber.interrupt(host.fiber);
  }),
);

it.effect("checks a host that connected after the last check again", () =>
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker.make;
    const updated = yield* connectHost(broker);
    const status = yield* broker.invoke({ kind: "status" }).pipe(Effect.forkChild);
    yield* answerNext(broker, updated, "status", checksBundleIds);
    yield* Fiber.join(status);
    yield* Fiber.interrupt(updated.fiber);
    const older = yield* connectHost(broker);
    const pending = yield* broker.invoke(bundleInput).pipe(Effect.forkChild);
    yield* answerNext(broker, older, "status");
    const exit = yield* Fiber.await(pending);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toMatch(/update Persi on this Mac/i);
    expect(yield* Queue.size(older.events)).toBe(0);
    yield* Fiber.interrupt(older.fiber);
  }),
);

it.effect(
  "refuses a per-window screenshot and a settings-pane open on a host that reconnected without bundle id checks",
  () =>
    Effect.gen(function* () {
      const broker = yield* ComputerUseBroker.make;
      const updated = yield* connectHost(broker);
      const status = yield* broker.invoke({ kind: "status" }).pipe(Effect.forkChild);
      yield* answerNext(broker, updated, "status", checksBundleIds);
      yield* Fiber.join(status);
      yield* Fiber.interrupt(updated.fiber);
      const older = yield* connectHost(broker);
      const actions = [
        {
          kind: "screenshot",
          application: "Notes",
          expectedBundleId: "com.apple.Notes",
        } as const,
        {
          kind: "open",
          url: "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
        } as const,
      ];
      for (const [index, action] of actions.entries()) {
        const pending = yield* broker.invoke(action).pipe(Effect.forkChild);
        // The new connection is asked for its status once, before anything is sent.
        if (index === 0) yield* answerNext(broker, older, "status");
        const exit = yield* Fiber.await(pending);
        expect(Exit.isFailure(exit), action.kind).toBe(true);
        expect(JSON.stringify(exit), action.kind).toMatch(/update Persi on this Mac/i);
      }
      expect(yield* Queue.size(older.events)).toBe(0);
      // A whole-screen screenshot names no bundle id and still goes out.
      const plain = yield* broker.invoke({ kind: "screenshot" }).pipe(Effect.forkChild);
      yield* answerNext(broker, older, "screenshot");
      yield* Fiber.join(plain);
      yield* Fiber.interrupt(older.fiber);
    }),
);
