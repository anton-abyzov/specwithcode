import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { BUILD_HOST, LINUX, outgoing, PROJECT } from "./CoordinatorMessageReceiver.testkit.ts";
import {
  CoordinatorMessageStore,
  coordinatorMessageRowId,
  layerMemory,
} from "./CoordinatorMessageStore.ts";
import {
  CoordinatorMessageOutboxError,
  makeOutbox,
  COORDINATOR_MESSAGE_OUTBOX_TTL_MS,
} from "./CoordinatorMessageOutbox.ts";
import { HandoffPeerError } from "../handoff/handoffPeers.ts";

/** Rows for a machine that never answers: three delivered (receipt due) and one queued. */
const slowMachineRows = [
  ...["one", "two", "three"].map((name) =>
    outgoing(`message-slow-${name}`, "finding", { peerEnvironmentId: LINUX }),
  ),
  (() => {
    const row = outgoing("message-slow-queued", "finding", {
      peerEnvironmentId: LINUX,
      state: "queued",
    });
    return { ...row, id: coordinatorMessageRowId(row) };
  })(),
];
const fastRow = (() => {
  const row = outgoing("message-fast", "finding", {
    peerEnvironmentId: BUILD_HOST,
    state: "queued",
  });
  return { ...row, id: coordinatorMessageRowId(row) };
})();

describe("coordinator message outbox", () => {
  it.effect("delivers to a machine that answers while another never does", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const delivered = yield* Deferred.make<void>();
      const asked: string[] = [];
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: (row, request) =>
          row.peerEnvironmentId === LINUX
            ? Effect.never
            : Deferred.succeed(delivered, undefined).pipe(
                Effect.as({
                  capabilities: ["coordinator-message.v1"],
                  outcome: "merged" as const,
                  messageId: request.messageId,
                  count: 1,
                }),
              ),
        receipt: (row) => {
          asked.push(row.externalId);
          return Effect.never;
        },
      });
      // The slow machine's rows come first in the store, as they would after a morning of work.
      yield* box.flush.pipe(Effect.forkChild);
      // No clock moves: the fast machine's row goes out while the slow machine's call hangs.
      yield* Deferred.await(delivered);
      // The state is written just after the answer; wait for the write, not for a turn count.
      while ((yield* store.all).find((row) => row.id === fastRow.id)!.state !== "delivered")
        yield* Effect.yieldNow;
      const rows = yield* store.all;
      expect(rows.find((row) => row.id === fastRow.id)!.state).toBe("delivered");
      expect(rows.filter((row) => row.peerEnvironmentId === LINUX).map((row) => row.state)).toEqual(
        ["delivered", "delivered", "delivered", "queued"],
      );
      // One call at a time to the slow machine: its second row waits for its first.
      expect(asked).toEqual(["message-slow-one"]);
    }).pipe(Effect.provide(layerMemory([...slowMachineRows, fastRow]))),
  );

  it.effect("a sender's own pass does not wait for a pass stuck on another machine", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const stuck = yield* Deferred.make<void>();
      const sends: string[] = [];
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: (row, request) => {
          sends.push(row.externalId);
          return row.peerEnvironmentId === LINUX
            ? Effect.never
            : Effect.succeed({
                capabilities: ["coordinator-message.v1"],
                outcome: "merged" as const,
                messageId: request.messageId,
                count: 1,
              });
        },
        receipt: (row) =>
          row.peerEnvironmentId === LINUX
            ? Deferred.succeed(stuck, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.succeed(undefined),
      });
      yield* box.flushPeer(LINUX).pipe(Effect.forkChild);
      // The other machine's pass is inside its call and holds that machine's lock.
      yield* Deferred.await(stuck);
      yield* box.flushPeer(BUILD_HOST);
      // A timed pass leaves the stuck machine to the pass it already has, and returns.
      yield* box.flush;
      expect(sends).toEqual(["message-fast"]);
      expect((yield* store.all).find((row) => row.id === fastRow.id)!.state).toBe("delivered");
    }).pipe(Effect.provide(layerMemory([...slowMachineRows, fastRow]))),
  );

  it.effect("asks nothing of a machine whose messages are all settled", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      let reads = 0;
      const box = yield* makeOutbox({
        store: {
          ...store,
          all: Effect.suspend(() => {
            reads++;
            return store.all;
          }),
        },
        authorize: () => Effect.die("settled rows need no check"),
        receiverProject: () => Effect.die("settled rows need no project"),
        deliver: () => Effect.die("settled rows are not sent"),
        receipt: () => Effect.die("settled rows need no receipt"),
      });
      yield* box.flush;
      // One read to see there is nothing to do; no pass per machine.
      expect(reads).toBe(1);
    }).pipe(
      Effect.provide(
        layerMemory([
          outgoing("message-settled-read", "finding", { peerEnvironmentId: LINUX, state: "read" }),
          outgoing("message-settled-quiet", "finding", {
            peerEnvironmentId: BUILD_HOST,
            receiptStopped: true,
          }),
        ]),
      ),
    ),
  );

  it.effect("keeps one machine's messages in order across concurrent passes", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const gate = yield* Deferred.make<void>();
      const sends: string[] = [];
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: (row, request) =>
          Effect.gen(function* () {
            sends.push(row.externalId);
            yield* Deferred.await(gate);
            return {
              capabilities: ["coordinator-message.v1"],
              outcome: "merged" as const,
              messageId: request.messageId,
              count: 1,
            };
          }),
      });
      const first = yield* box.flush.pipe(Effect.forkChild);
      const second = yield* box.flushPeer(BUILD_HOST).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      // The second pass waits for the first: nothing is sent twice at the same time.
      expect(sends).toEqual(["message-queued-a"]);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(first);
      yield* Fiber.join(second);
      expect(sends).toEqual(["message-queued-a", "message-queued-b"]);
    }).pipe(
      Effect.provide(
        layerMemory(
          ["a", "b"].map((name) => {
            const row = outgoing(`message-queued-${name}`, "finding", {
              peerEnvironmentId: BUILD_HOST,
              state: "queued",
            });
            return { ...row, id: coordinatorMessageRowId(row) };
          }),
        ),
      ),
    ),
  );

  it.effect("keeps a lost-response retry stable and persists before sending", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const requests: string[] = [];
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: (_row, request) =>
          Effect.gen(function* () {
            expect(yield* store.all).toHaveLength(1);
            requests.push(request.clientRequestId);
            if (requests.length === 1)
              return yield* Effect.fail(
                new CoordinatorMessageOutboxError({ message: "reply lost" }),
              );
            return {
              capabilities: ["coordinator-message.v1"],
              outcome: "duplicate" as const,
              messageId: request.messageId,
              count: 1,
            };
          }),
      });
      const row = outgoing("message-outbox-test", "finding", { state: "queued" });
      const record = { ...row, id: coordinatorMessageRowId(row) };
      yield* box.enqueue(record);
      yield* box.enqueue(record);
      yield* box.flush;
      expect((yield* store.all)[0]!.state).toBe("queued");
      yield* box.flush;
      expect(requests).toEqual([record.clientRequestIds[0], record.clientRequestIds[0]]);
      expect((yield* store.all)[0]!.state).toBe("delivered");
    }).pipe(Effect.provide(layerMemory())),
  );

  it.effect("expires queued messages at 24 hours without contacting the peer", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      let sends = 0;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => {
          sends++;
          return Effect.die("expired message sent");
        },
      });
      const row = outgoing("message-expiry-test", "finding", { state: "queued" });
      yield* box.enqueue({ ...row, id: coordinatorMessageRowId(row) });
      yield* TestClock.adjust(COORDINATOR_MESSAGE_OUTBOX_TTL_MS);
      yield* box.flush;
      expect(sends).toBe(0);
      expect((yield* store.all)[0]!.state).toBe("not_delivered");
    }).pipe(Effect.provide(layerMemory())),
  );
  it.effect("rechecks a grant revoked while resolving the remote project", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      let allowed = true;
      let sends = 0;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.sync(() => allowed),
        receiverProject: () =>
          Effect.sync(() => {
            allowed = false;
            return PROJECT;
          }),
        deliver: () => {
          sends++;
          return Effect.die("revoked message sent");
        },
      });
      const row = outgoing("message-revoke-test", "finding", { state: "queued" });
      yield* box.enqueue({ ...row, id: coordinatorMessageRowId(row) });
      yield* box.flush;
      expect(sends).toBe(0);
      expect((yield* store.all)[0]!.state).toBe("not_delivered");
    }).pipe(Effect.provide(layerMemory())),
  );

  it.effect("does not accept a response from an older peer as delivery", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: (_row, request) =>
          Effect.succeed({
            capabilities: [],
            outcome: "admitted" as const,
            messageId: request.messageId,
            count: 1,
          }),
      });
      const row = outgoing("message-old-peer", "finding", { state: "queued" });
      yield* box.enqueue({ ...row, id: coordinatorMessageRowId(row) });
      yield* box.flush;
      expect((yield* store.all)[0]!.state).toBe("queued");
    }).pipe(Effect.provide(layerMemory())),
  );
  it.effect("refuses changing content under a persisted retry key", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("must not send"),
      });
      const row = outgoing("message-collision", "finding", { state: "queued" });
      const record = { ...row, id: coordinatorMessageRowId(row) };
      yield* box.enqueue(record);
      const error = yield* box
        .enqueue({ ...record, text: "changed private content" })
        .pipe(Effect.flip);
      expect(error.message).toContain("cannot be reused");
      expect((yield* store.all)[0]!.text).toBe(record.text);
    }).pipe(Effect.provide(layerMemory())),
  );
  it.effect("records read receipts without resending a delivered message", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("must not resend"),
        receipt: () => Effect.succeed("read" as const),
      });
      yield* box.flush;
      expect((yield* store.all)[0]!.state).toBe("read");
    }).pipe(Effect.provide(layerMemory([outgoing("message-read-receipt", "finding")]))),
  );
  it.effect("does not downgrade an answered message during a receipt request", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("must not resend"),
        receipt: () =>
          store.update(0, (rows) => ({
            records: rows.map((row) => ({ ...row, state: "answered" as const })),
            result: "read" as const,
          })),
      });
      yield* box.flush;
      expect((yield* store.all)[0]!.state).toBe("answered");
    }).pipe(Effect.provide(layerMemory([outgoing("message-answer-receipt", "finding")]))),
  );
  it.effect("settles a definite peer refusal and keeps its reason", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () =>
          Effect.fail(
            new HandoffPeerError({
              code: "needs_grant",
              message: "linux-mini refused: no grant.",
              uncertain: false,
            }),
          ),
      });
      const row = outgoing("message-refused", "finding", { state: "queued" });
      const record = { ...row, id: coordinatorMessageRowId(row) };
      yield* box.enqueue(record);
      yield* box.flush;
      expect((yield* store.all)[0]!.state).toBe("not_delivered");
      expect(box.refusal(record.id)).toBe("linux-mini refused: no grant.");
    }).pipe(Effect.provide(layerMemory())),
  );
  it.effect("keeps a message queued on a transient peer failure", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const failures = [
        new HandoffPeerError({ code: "unreachable", message: "offline", uncertain: false }),
        new HandoffPeerError({ code: "busy", message: "busy", uncertain: false }),
        new HandoffPeerError({ code: "invalid", message: "lost", uncertain: true }),
      ];
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.fail(failures.shift()!),
      });
      const row = outgoing("message-transient", "finding", { state: "queued" });
      yield* box.enqueue({ ...row, id: coordinatorMessageRowId(row) });
      for (let pass = 0; pass < 3; pass++) {
        yield* box.flush;
        expect((yield* store.all)[0]!.state).toBe("queued");
      }
    }).pipe(Effect.provide(layerMemory())),
  );
  it.effect("keeps a row queued when authority cannot be read", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      let readable = true;
      const box = yield* makeOutbox({
        store,
        authorize: () =>
          readable
            ? Effect.succeed(true)
            : Effect.fail(new CoordinatorMessageOutboxError({ message: "store busy" })),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("must not send"),
      });
      const row = outgoing("message-auth-io", "finding", { state: "queued" });
      yield* box.enqueue({ ...row, id: coordinatorMessageRowId(row) });
      readable = false;
      yield* box.flush;
      expect((yield* store.all)[0]!.state).toBe("queued");
    }).pipe(Effect.provide(layerMemory())),
  );
  it.effect("stops asking for receipts once the receiver folded a message quietly", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      let asks = 0;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("must not resend"),
        receipt: () => Effect.sync(() => (asks++, "final" as const)),
      });
      yield* box.flush;
      yield* box.flush;
      expect(asks).toBe(1);
      // A message that reached the peer stays delivered; only the asking stops.
      expect((yield* store.all)[0]!.state).toBe("delivered");
      expect((yield* store.all)[0]!.receiptStopped).toBe(true);
    }).pipe(Effect.provide(layerMemory([outgoing("message-quiet-receipt", "finding")]))),
  );
  it.effect("stops asking an older peer that has no receipt path", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      let asks = 0;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("must not resend"),
        receipt: () =>
          Effect.suspend(() => {
            asks++;
            return Effect.fail(
              new HandoffPeerError({
                code: "invalid",
                message: "Needs update",
                uncertain: false,
                needsUpdate: true,
              }),
            );
          }),
      });
      yield* box.flush;
      yield* box.flush;
      expect(asks).toBe(1);
      expect((yield* store.all)[0]!.state).toBe("delivered");
      expect((yield* store.all)[0]!.receiptStopped).toBe(true);
    }).pipe(Effect.provide(layerMemory([outgoing("message-old-receipt", "finding")]))),
  );
  it.effect("keeps asking after a transient receipt failure", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      let asks = 0;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("must not resend"),
        receipt: () =>
          Effect.suspend(() => {
            asks++;
            return Effect.fail(
              new HandoffPeerError({ code: "unreachable", message: "offline", uncertain: false }),
            );
          }),
      });
      yield* box.flush;
      yield* box.flush;
      expect(asks).toBe(2);
      expect((yield* store.all)[0]!.state).toBe("delivered");
      expect((yield* store.all)[0]!.receiptStopped).toBeUndefined();
    }).pipe(Effect.provide(layerMemory([outgoing("message-flaky-receipt", "finding")]))),
  );
  it.effect("lets a woken turn send one message, and a retry of it again", () =>
    Effect.gen(function* () {
      const store = yield* CoordinatorMessageStore;
      const box = yield* makeOutbox({
        store,
        authorize: () => Effect.succeed(true),
        receiverProject: () => Effect.succeed(PROJECT),
        deliver: () => Effect.die("not flushed"),
      });
      const first = outgoing("message-woken-one", "finding", {
        state: "queued",
        sourceRunId: "run-woken",
      });
      const record = { ...first, id: coordinatorMessageRowId(first) };
      yield* box.enqueue(record, true);
      // The same request again replays; it is not a second message.
      expect(yield* box.enqueue(record, true)).toBe(record.externalId);
      const second = outgoing("message-woken-two", "finding", {
        state: "queued",
        sourceRunId: "run-woken",
      });
      const error = yield* box
        .enqueue({ ...second, id: coordinatorMessageRowId(second) }, true)
        .pipe(Effect.flip);
      expect(error.message).toBe("A woken turn sends one reply.");
      // A turn nobody woke is not limited.
      const free = outgoing("message-free", "finding", {
        state: "queued",
        sourceRunId: "run-woken",
      });
      yield* box.enqueue({ ...free, id: coordinatorMessageRowId(free) });
      expect(yield* store.all).toHaveLength(2);
    }).pipe(Effect.provide(layerMemory())),
  );
});
