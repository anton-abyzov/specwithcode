import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  RunId,
  type OrchestrationV2ServerCommand,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { provider } from "../studio/fixtures.ts";
import { claudeLimitStop, claudeSweepHarness } from "./UsageLimitRecoveryWorker.testkit.ts";
import { limitRecoveryCommand } from "./UsageLimitRecoveryWorker.ts";
import {
  earlyRoomMark,
  earlyRoomOf,
  earlyRoomShowsRoom,
  spentWindowIdsForModel,
} from "./usageLimitRecovery.ts";

/**
 * 1664: a Fable thread stops on the Fable weekly (reset in three days) while
 * the account's weekly still has room. The same subscription clears early (a
 * redeemed Fable reset). Recovery resumes the thread once, before the old
 * reset, only when a fresh read shows the window that stopped it with room.
 */
const HOUR = 60 * 60_000;
const RESET = 72 * HOUR;
const FABLE = "claude-fable-5-2";
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const read = (
  at: number,
  options: {
    readonly fable?: number | null;
    readonly weekly?: number;
    readonly unavailable?: boolean;
    readonly denied?: boolean;
  } = {},
): ServerProvider => {
  const base = provider("claudeAgent", "claudeAgent", at);
  const fable = options.fable === undefined ? 0 : options.fable;
  return {
    ...base,
    usageLimits: {
      checkedAt: iso(at),
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: options.weekly ?? 63,
          resetsAt: iso(RESET),
        },
        ...(fable === null
          ? []
          : [
              {
                id: "seven_day_fable",
                kind: "weekly" as const,
                label: "Weekly · Fable",
                modelScope: "Fable",
                usedPercent: fable,
                resetsAt: iso(RESET),
              },
            ]),
      ],
      ...(options.denied
        ? { ordinaryUsageAllowed: false, nativeDenialObservedAt: iso(at) }
        : { ordinaryUsageAllowed: true }),
      ...(options.unavailable ? { unavailable: { reason: "probeFailed" as const } } : {}),
    },
  } as ServerProvider;
};

const fableStop = () => ({ ...claudeLimitStop(RESET), model: FABLE });

const resumes = (commands: ReadonlyArray<OrchestrationV2ServerCommand>) =>
  commands.filter((command) => command.type === "message.dispatch").map((c) => c.commandId);

/** Armed at the stop with Fable spent, then an hour on with `later` as every read. */
const afterEarlyReset = (
  later: (at: number) => ServerProvider,
  harness: Partial<Parameters<typeof claudeSweepHarness>[0]> = {},
) =>
  Effect.gen(function* () {
    let readFn: (at: number) => ServerProvider = (at) => read(at, { fable: 100 });
    const h = claudeSweepHarness({
      thread: fableStop(),
      globalAutoResume: true,
      provider: (at) => readFn(at),
      ...harness,
    });
    // One sweep kept across calls, as the scheduler runs it.
    const running = yield* h.running;
    h.state.snapshot = read(0, { fable: 100 });
    yield* running;
    assert.equal(h.state.commands[0]?.type, "thread.metadata.update");
    yield* running;
    assert.deepEqual(resumes(h.state.commands), []);
    yield* TestClock.adjust("1 hour");
    readFn = later;
    h.state.snapshot = later(HOUR);
    return { h, running };
  });

describe("usage-limit recovery when the same subscription clears early", () => {
  it.effect("resumes once before the reset when the stopping window reads room", () =>
    Effect.gen(function* () {
      const { h, running } = yield* afterEarlyReset((at) => read(at, { fable: 0 }));
      yield* running;
      const sent = resumes(h.state.commands);
      assert.lengthOf(sent, 1);
      assert.include(sent[0], `${earlyRoomMark(0)}:`);
      assert.equal(earlyRoomOf(sent[0]!), 0);
      const resume = h.state.commands.find((command) => command.type === "message.dispatch");
      assert.equal(
        resume?.type === "message.dispatch" ? resume.text : undefined,
        "Continue where you left off.",
      );
      // Keyed on the stop, not the read: later sweeps send the same id.
      yield* TestClock.adjust("3 minutes");
      yield* running;
      assert.deepEqual([...new Set(resumes(h.state.commands))], sent);
    }),
  );

  it.effect.each([
    ["Fable still spent", (at: number) => read(at, { fable: 100 })],
    ["Fable reads a rounded 95%", (at: number) => read(at, { fable: 95 })],
    ["a read that leaves the Fable window out", (at: number) => read(at, { fable: null })],
    ["a failed read", (at: number) => read(at, { fable: 0, unavailable: true })],
    ["a read that refused a turn", (at: number) => read(at, { fable: 0, denied: true })],
  ] as const)("waits for the reset after %s", ([, later]) =>
    Effect.gen(function* () {
      const { h, running } = yield* afterEarlyReset(later);
      yield* running;
      yield* TestClock.adjust("10 minutes");
      yield* running;
      assert.deepEqual(resumes(h.state.commands), []);
    }),
  );

  it.effect("resumes nothing early while auto-continue is off", () =>
    Effect.gen(function* () {
      const h = claudeSweepHarness({
        thread: fableStop(),
        provider: (at) => read(at, { fable: at === 0 ? 100 : 0 }),
      });
      h.state.snapshot = read(0, { fable: 100 });
      const running = yield* h.running;
      yield* running;
      yield* TestClock.adjust("1 hour");
      h.state.snapshot = read(HOUR, { fable: 0 });
      yield* running;
      yield* TestClock.adjust("5 minutes");
      yield* running;
      assert.deepEqual(resumes(h.state.commands), []);
    }),
  );

  it.effect("after a restart that finds the limit already cleared, waits for the reset", () =>
    Effect.gen(function* () {
      const h = claudeSweepHarness({
        thread: fableStop(),
        globalAutoResume: true,
        provider: (at) => read(at, { fable: at === 0 ? 100 : 0 }),
      });
      h.state.snapshot = read(0, { fable: 100 });
      yield* h.sweep;
      yield* TestClock.adjust("1 hour");
      h.state.snapshot = read(HOUR, { fable: 0 });
      // A fresh sweep per call: nothing it saw spent survives, as after a restart.
      yield* h.sweep;
      yield* TestClock.adjust("3 minutes");
      yield* h.sweep;
      assert.deepEqual(resumes(h.state.commands), []);
    }),
  );

  it.effect("a held thread is not resumed early", () =>
    Effect.gen(function* () {
      const { h, running } = yield* afterEarlyReset((at) => read(at, { fable: 0 }));
      h.state.handoffBlocked = true;
      yield* running;
      assert.deepEqual(
        h.state.commands.filter((command) => command.type === "message.dispatch").length,
        0,
      );
    }),
  );
});

describe("earlyRoomShowsRoom", () => {
  const base = { stopMs: 0, resetMs: RESET, nowMs: HOUR, model: FABLE } as const;

  const spentIds = ["seven_day_fable"];

  it("returns the read time for a fresh read with the stopping window cleared", () => {
    assert.equal(
      earlyRoomShowsRoom({ ...base, spentIds, provider: read(HOUR, { fable: 0 }) }),
      HOUR,
    );
  });

  it("proves nothing without a window seen spent for the stop (after a restart)", () => {
    assert.isNull(earlyRoomShowsRoom({ ...base, provider: read(HOUR, { fable: 0 }) }));
  });

  it("leaves a stop to the account-change path once another account signed in", () => {
    const switched = read(HOUR, { fable: 0 });
    const moved = {
      ...switched,
      usageLimits: { ...switched.usageLimits!, accountChangedAt: iso(HOUR - 60_000) },
    } as ServerProvider;
    assert.isNull(earlyRoomShowsRoom({ ...base, spentIds, provider: moved }));
  });

  it("ignores a read from before the stop or older than the check interval", () => {
    assert.isNull(earlyRoomShowsRoom({ ...base, spentIds, stopMs: HOUR, provider: read(HOUR) }));
    assert.isNull(
      earlyRoomShowsRoom({ ...base, spentIds, nowMs: HOUR + 6 * 60_000, provider: read(HOUR) }),
    );
  });

  it("needs every window seen spent for the stop again, with room", () => {
    const spent = spentWindowIdsForModel(read(0, { fable: 100 }), 0, 0, FABLE);
    assert.deepEqual(spent, ["seven_day_fable"]);
    // An Opus thread is not stopped by the Fable weekly.
    assert.deepEqual(spentWindowIdsForModel(read(0, { fable: 100 }), 0, 0, "claude-opus-5-5"), []);
    assert.isNull(
      earlyRoomShowsRoom({ ...base, provider: read(HOUR, { fable: null }), spentIds: spent }),
    );
  });

  it("does nothing once the reset has passed: the reset-time resume takes over", () => {
    assert.isNull(
      earlyRoomShowsRoom({ ...base, spentIds, nowMs: RESET + 1, provider: read(RESET + 1) }),
    );
  });
});

describe("limitRecoveryCommand with early room", () => {
  const armed = (requestId: string) => ({
    ...fableStop(),
    limitRecovery: {
      requestId: CommandId.make(requestId),
      runId: RunId.make("failed-run"),
      resetAt: iso(RESET),
      autoResume: true,
      snooze: false,
    },
  });

  it("resumes a first stop early", () => {
    const command = limitRecoveryCommand(
      armed("limit-arm:claude-limited:failed-run:" + RESET),
      true,
      HOUR,
      false,
      false,
      null,
      false,
      HOUR,
    );
    assert.equal(command?.type, "message.dispatch");
    assert.include(command?.commandId ?? "", earlyRoomMark(0));
  });

  it("gives a stop that came back after a resume no second early try", () => {
    const command = limitRecoveryCommand(
      armed(`limit-arm:claude-limited:failed-run:${RESET}:chain:1:0`),
      true,
      HOUR,
      false,
      false,
      null,
      false,
      HOUR,
    );
    assert.isNull(command);
  });
});
