import { assert, describe, it } from "@effect/vitest";
import {
  RunId,
  type OrchestrationV2ServerCommand,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { provider } from "../studio/fixtures.ts";
import { claudeLimitStop, claudeSweepHarness } from "./UsageLimitRecoveryWorker.testkit.ts";
import { signInMark, signInOf } from "./usageLimitRecovery.ts";

/**
 * 1684, the owner's thread on December 6, 2026: a stop with no reset time
 * ("Reset time unavailable"), tried again on the clock at 5 and 20 minutes.
 * Signing the instance in again must try it at once, without waiting for the
 * next slot of the clock, and must not turn a flapping status check into turns.
 */
const MIN = 60_000;

const read = (at: number, room: boolean, status = "authenticated"): ServerProvider => {
  const base = provider("claudeAgent", "claudeAgent", at);
  return {
    ...base,
    auth: { ...base.auth, status },
    usageLimits: {
      checkedAt: DateTime.formatIso(DateTime.makeUnsafe(at)),
      windows: [
        { id: "five_hour", kind: "session", label: "Session", usedPercent: room ? 3 : 100 },
      ],
      ordinaryUsageAllowed: room,
    },
  } as ServerProvider;
};

const resumes = (commands: ReadonlyArray<OrchestrationV2ServerCommand>) =>
  commands.filter((command) => command.type === "message.dispatch").map((c) => c.commandId);
const arms = (commands: ReadonlyArray<OrchestrationV2ServerCommand>) =>
  commands.filter((command) => command.type === "thread.metadata.update").map((c) => c.commandId);

/** A stop with no reset time, armed by the policy at the stop. */
const armedStop = (harness: Partial<Parameters<typeof claudeSweepHarness>[0]> = {}) =>
  Effect.gen(function* () {
    const world = { room: false, status: "authenticated" };
    const h = claudeSweepHarness({
      thread: { ...claudeLimitStop(0), usageLimitResetAt: null },
      globalAutoResume: true,
      provider: (at) => read(at, world.room, world.status),
      ...harness,
    });
    const running = yield* h.running;
    const tick = (minutes: number) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(`${minutes} minutes`);
        const at = DateTime.toEpochMillis(yield* DateTime.now);
        h.state.snapshot = read(at, world.room, world.status);
        yield* running;
        return at;
      });
    h.state.snapshot = read(0, false);
    yield* running;
    return { h, running, world, tick };
  });

describe("usage-limit recovery when the stopped instance is signed in again (1684)", () => {
  it.effect("resumes a stop with no reset time at the sign-in, before its backoff ends", () =>
    Effect.gen(function* () {
      const { h, world, tick, running } = yield* armedStop();
      assert.lengthOf(arms(h.state.commands), 1);
      world.status = "unauthenticated";
      yield* tick(1);
      assert.deepEqual(resumes(h.state.commands), []);
      world.status = "authenticated";
      world.room = true;
      const at = yield* tick(1);
      const sent = resumes(h.state.commands);
      assert.lengthOf(sent, 1);
      assert.include(sent[0], `${signInMark(at)}:`);
      assert.equal(signInOf(sent[0]!), at);
      // Keyed on the stop and the sign-in: later sweeps send nothing new.
      yield* running;
      yield* tick(1);
      assert.deepEqual([...new Set(resumes(h.state.commands))], sent);
    }),
  );

  it.effect("waits for the clock when the sign-in reads no room", () =>
    Effect.gen(function* () {
      const { h, world, tick } = yield* armedStop();
      world.status = "unauthenticated";
      yield* tick(1);
      world.status = "authenticated";
      yield* tick(1);
      yield* tick(1);
      assert.deepEqual(resumes(h.state.commands), []);
    }),
  );

  it.effect("takes a check that failed and recovered for no sign-in", () =>
    Effect.gen(function* () {
      const { h, world, tick } = yield* armedStop();
      world.status = "unknown";
      yield* tick(1);
      world.status = "authenticated";
      world.room = true;
      yield* tick(1);
      yield* tick(1);
      assert.deepEqual(resumes(h.state.commands), []);
    }),
  );

  it.effect("leaves a stop alone while auto-continue is off", () =>
    Effect.gen(function* () {
      const { h, world, tick } = yield* armedStop({ globalAutoResume: false });
      assert.deepEqual(arms(h.state.commands), []);
      world.status = "unauthenticated";
      yield* tick(1);
      world.status = "authenticated";
      world.room = true;
      yield* tick(1);
      yield* tick(1);
      assert.deepEqual(h.state.commands, []);
    }),
  );

  it.effect("leaves a paused project alone", () =>
    Effect.gen(function* () {
      const { h, world, tick } = yield* armedStop();
      h.state.projectPaused = true;
      world.status = "unauthenticated";
      yield* tick(1);
      world.status = "authenticated";
      world.room = true;
      yield* tick(1);
      assert.deepEqual(resumes(h.state.commands), []);
    }),
  );

  /** The fifth stop of a chain: its automatic tries ran out, nothing arms it. */
  const spentChain = {
    ...claudeLimitStop(0),
    usageLimitResetAt: null,
    limitRecovery: {
      runId: RunId.make("earlier-run"),
      resetAt: null,
      autoResume: true,
      requestId: `limit-arm:claude-limited:earlier-run:NaN:chain:3:${-10 * MIN}`,
    },
  } as unknown as ReturnType<typeof claudeLimitStop>;

  /** Signs the instance out and in again, a minute each, and sweeps twice (arm, then resume). */
  const reconnect = (ctx: Effect.Success<ReturnType<typeof armedStop>>) =>
    Effect.gen(function* () {
      ctx.world.status = "unauthenticated";
      yield* ctx.tick(1);
      ctx.world.status = "authenticated";
      ctx.world.room = true;
      const at = yield* ctx.tick(1);
      yield* ctx.running;
      return at;
    });

  it.effect("arms a stop whose tries ran out again, keeping its place in the chain", () =>
    Effect.gen(function* () {
      const ctx = yield* armedStop({ thread: spentChain });
      const { h, tick } = ctx;
      yield* tick(30);
      assert.deepEqual(h.state.commands, [], "left for the person, as before");
      const at = yield* reconnect(ctx);
      assert.deepEqual(arms(h.state.commands), [
        `limit-arm:claude-limited:failed-run:NaN:onsignin:${at}:chain:3:0`,
      ]);
      const sent = resumes(h.state.commands);
      assert.lengthOf(sent, 1);
      assert.equal(signInOf(sent[0]!), at);
    }),
  );

  it.effect("caps the tries when the limit keeps coming back", () =>
    Effect.gen(function* () {
      const ctx = yield* armedStop({ thread: spentChain });
      const { h, tick } = ctx;
      const stopAgain = (name: string) =>
        Effect.gen(function* () {
          const at = yield* tick(0);
          ctx.world.room = false;
          h.state.current = {
            ...h.state.current,
            latestRunId: RunId.make(name),
            latestRunCompletedAt: DateTime.makeUnsafe(at),
            updatedAt: DateTime.makeUnsafe(at),
          };
        });
      yield* reconnect(ctx);
      assert.lengthOf(resumes(h.state.commands), 1);
      // The limit is back; a second sign-in two minutes on is too soon.
      yield* stopAgain("failed-2");
      yield* reconnect(ctx);
      assert.lengthOf(resumes(h.state.commands), 1);
      // Five minutes after the first try the next sign-in gets one.
      yield* tick(2);
      yield* reconnect(ctx);
      assert.lengthOf(resumes(h.state.commands), 2);
      yield* stopAgain("failed-3");
      yield* tick(20);
      yield* reconnect(ctx);
      assert.lengthOf(resumes(h.state.commands), 3);
      // Three in the window: the fourth sign-in starts nothing.
      yield* stopAgain("failed-4");
      yield* tick(60);
      yield* reconnect(ctx);
      yield* tick(1);
      assert.lengthOf(resumes(h.state.commands), 3);
    }),
  );

  it.effect("counts a re-armed stop's resume once its wait is over, and a replay once", () =>
    Effect.gen(function* () {
      // Stopped six hours ago: the re-armed stop resumes on the plain id.
      const ctx = yield* armedStop({ thread: spentChain });
      const { h, tick } = ctx;
      yield* tick(360);
      yield* reconnect(ctx);
      const sent = resumes(h.state.commands);
      assert.lengthOf(sent, 1);
      assert.isNull(signInOf(sent[0]!));
      assert.include(sent[0], ":onsignin:");
      // The limit is back at once; a sign-in two minutes on is too soon.
      const at = yield* tick(0);
      ctx.world.room = false;
      h.state.current = {
        ...h.state.current,
        latestRunId: RunId.make("failed-2"),
        latestRunCompletedAt: DateTime.makeUnsafe(at),
        updatedAt: DateTime.makeUnsafe(at),
      };
      yield* reconnect(ctx);
      assert.deepEqual([...new Set(resumes(h.state.commands))], sent);
    }),
  );

  it.effect("leaves a Codex stop to its own availability check", () =>
    Effect.gen(function* () {
      const world = { status: "authenticated" };
      const codexRead = (at: number) =>
        ({ ...read(at, true, world.status), driver: "codex" }) as ServerProvider;
      const h = claudeSweepHarness({
        thread: spentChain,
        globalAutoResume: true,
        provider: codexRead,
      });
      const running = yield* h.running;
      for (const status of ["authenticated", "unauthenticated", "authenticated", "authenticated"]) {
        world.status = status;
        yield* TestClock.adjust("1 minute");
        h.state.snapshot = codexRead(DateTime.toEpochMillis(yield* DateTime.now));
        yield* running;
      }
      assert.deepEqual(h.state.commands, []);
    }),
  );
});
