import * as TestClock from "effect/testing/TestClock";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { ProviderInstanceId, type OrchestrationV2Command } from "@specweave-studio/contracts";
import { followsRecoveredModel, makeUsageReader } from "./fallbackRecovery.ts";

it.effect("shares a failed read across sends and sweeps, then retries after five minutes", () =>
  Effect.gen(function* () {
    const id = ProviderInstanceId.make("codex");
    let calls = 0;
    const read = makeUsageReader(() =>
      Effect.sync(() => {
        calls++;
      }).pipe(Effect.andThen(Effect.fail("offline"))),
    );
    yield* Effect.all([read(id, 0), read(id, 0)], { concurrency: "unbounded" });
    expect(yield* read(id, 299999)).toBe(false);
    expect(calls).toBe(1);
    yield* read(id, 300000);
    expect(calls).toBe(2);
  }),
);
it.effect("leaves explicit, maintenance, queued, credit and automatic messages alone", () =>
  Effect.sync(() => {
    const ordinary = {
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      dispatchMode: { type: "start_immediately" },
      text: "Next task",
    };
    const eligible = (overrides: object) =>
      followsRecoveredModel({ ...ordinary, ...overrides } as OrchestrationV2Command);
    expect(eligible({})).toBe(true);
    for (const special of [
      { modelSelection: {} },
      { text: "/compact" },
      { dispatchMode: { type: "queue_after_active" } },
      { deliveryIntent: "steer" },
      { manualCodexCreditIntent: {} },
      { creationSource: "server" },
      { scheduledTaskId: "r" },
    ])
      expect(eligible(special)).toBe(false);
  }),
);

it.effect("a slow refresh outlives the send deadline and updates the shared source once", () =>
  Effect.gen(function* () {
    let starts = 0,
      finished = 0;
    const id = ProviderInstanceId.make("codex");
    const read = makeUsageReader(() =>
      Effect.gen(function* () {
        starts++;
        yield* Effect.sleep("8 seconds");
        finished++;
      }),
    );
    let released = false;
    yield* Effect.forkChild(
      read(id, 0).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            released = true;
          }),
        ),
      ),
    );
    yield* TestClock.adjust("4 seconds");
    expect(released).toBe(true);
    expect(finished).toBe(0);
    yield* TestClock.adjust("5 seconds");
    expect(finished).toBe(1);
    yield* read(id, 9000);
    expect(starts).toBe(1);
  }),
);

it.effect("a target joins a slow send read and wakes the sweep even on timeout", () =>
  Effect.gen(function* () {
    const id = ProviderInstanceId.make("codex");
    let calls = 0;
    let wakes = 0;
    const wake = Effect.sync(() => {
      wakes++;
    });
    const read = makeUsageReader(() =>
      Effect.sync(() => {
        calls++;
      }).pipe(Effect.andThen(Effect.never)),
    );
    yield* Effect.forkChild(read(id, 0));
    yield* TestClock.adjust("4 seconds");
    expect(yield* read(id, 4000, wake)).toBe("pending");
    expect(yield* read(id, 4100, wake)).toBe("pending");
    expect(wakes).toBe(0);
    yield* TestClock.adjust("57 seconds");
    expect(wakes).toBe(1);
    expect(yield* read(id, 61000, wake)).toBe(false);
    expect(calls).toBe(1);
  }),
);

it.effect("an interrupted send releases the shared wait without cancelling the refresh", () =>
  Effect.gen(function* () {
    const id = ProviderInstanceId.make("codex");
    let calls = 0;
    let wakes = 0;
    const read = makeUsageReader(() =>
      Effect.gen(function* () {
        calls++;
        yield* Effect.sleep("10 seconds");
      }),
    );
    const starter = yield* Effect.forkChild(read(id, 0));
    yield* TestClock.adjust("1 second");
    yield* Fiber.interrupt(starter);
    const results: unknown[] = [];
    const wake = Effect.sync(() => {
      wakes++;
    });
    yield* Effect.forkChild(
      Effect.gen(function* () {
        results.push(yield* read(id, 1000, wake));
        results.push(yield* read(id, 1001, wake));
      }),
    );
    yield* TestClock.adjust("1 second");
    expect(results).toEqual(["pending", "pending"]);
    yield* TestClock.adjust("9 seconds");
    expect(wakes).toBe(1);
    expect(calls).toBe(1);
  }),
);
