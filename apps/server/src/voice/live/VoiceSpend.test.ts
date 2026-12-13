// @effect-diagnostics nodeBuiltinImport:off globalDate:off - one test checks the real file mode in a temp folder; months are built from local calendar dates.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { VoiceConverseError } from "@specweave-studio/contracts";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { DEFAULT_VOICE_LIVE_PREFERENCES, type VoiceLiveBudgetShape } from "./liveBudget.ts";
import {
  costOf,
  finalCostOf,
  encodeVoiceSpend,
  EMPTY_VOICE_SPEND,
  makeVoiceSpend,
  monthKey,
  nodeVoiceSpendFile,
  parseVoiceSpend,
  readLockedPhoneVoice,
  reserve,
  shouldStop,
  voiceSpendPath,
  type VoiceSpendFile,
  type VoiceSpendState,
} from "./VoiceSpend.ts";

/** Mid-month instants in local time, so the month key is the same in every time zone. */
const DEC_15 = new Date(2026, 11, 15, 12, 0, 0).getTime();
const NOV_20 = new Date(2026, 10, 20, 12, 0, 0).getTime();
const JAN_10 = new Date(2027, 0, 10, 12, 0, 0).getTime();

/** An in-memory file: `text` is what is on disk, `writes` counts saves. */
const memoryFile = (initial: string | null = null, options?: { readonly unwritable?: boolean }) => {
  const box = { text: initial, writes: 0, unreadable: false };
  const file: VoiceSpendFile = {
    read: Effect.sync(() =>
      box.unreadable
        ? { type: "unreadable" as const }
        : box.text === null
          ? { type: "missing" as const }
          : { type: "text" as const, text: box.text },
    ),
    write: (text) =>
      Effect.sync(() => {
        if (options?.unwritable === true) return false;
        box.text = text;
        box.writes += 1;
        return true;
      }),
  };
  return { file, box, state: () => (box.text === null ? null : parseVoiceSpend(box.text)) };
};

const withMonth = (state: VoiceSpendState, month: string, usd: number): VoiceSpendState => ({
  ...state,
  months: { ...state.months, [month]: { usd, seconds: 0, sessions: 1 } },
});

const refusalOf = <A>(exit: Exit.Exit<A, VoiceConverseError>) => {
  assert.isTrue(Exit.isFailure(exit));
  const error = Exit.isFailure(exit)
    ? Option.getOrUndefined(Exit.findErrorOption(exit))
    : undefined;
  assert(error !== undefined);
  return error;
};

const store = (file: VoiceSpendFile): Effect.Effect<VoiceLiveBudgetShape> => makeVoiceSpend(file);

describe("VoiceSpend pure rules", () => {
  it("prices active and paused seconds from usage, else the wall clock", () => {
    // The Mac test: 63 billable seconds.
    expect(costOf({ usage: { active_seconds: 63 }, wallSeconds: 500 })).toBeCloseTo(0.0525, 6);
    expect(
      costOf({ usage: { active_seconds: 60, paused_seconds: 120 }, wallSeconds: 0 }),
    ).toBeCloseTo(0.05 + 0.04, 6);
    expect(costOf({ usage: null, wallSeconds: 120 })).toBeCloseTo(0.1, 6);
    // A WebSocket session reports only its total, which is all active (D-08).
    expect(costOf({ usage: { seconds: 120 }, wallSeconds: 0 })).toBeCloseTo(0.1, 6);
    // Paused seconds without active ones: the rest of the wall clock was active.
    expect(costOf({ usage: { paused_seconds: 60 }, wallSeconds: 120 })).toBeCloseTo(0.05 + 0.02, 6);
    expect(costOf({ usage: null, wallSeconds: 0 })).toBe(0);
  });

  it("charges at least the wall clock when the closing usage report is missing", () => {
    // A 60 s report, then the socket drops at 120 s with no closing report.
    const dropped = { usage: { seconds: 60 }, final: false, wallSeconds: 120 };
    expect(finalCostOf(dropped).usd).toBeCloseTo(0.1, 6);
    expect(finalCostOf(dropped).seconds).toBe(120);
    // A later sample larger than the clock still wins.
    expect(
      finalCostOf({ usage: { seconds: 150 }, final: false, wallSeconds: 120 }).usd,
    ).toBeCloseTo(0.125, 6);
    // OpenAI's closing report is what is billed, even under the clock.
    expect(finalCostOf({ usage: { seconds: 60 }, final: true, wallSeconds: 120 }).usd).toBeCloseTo(
      0.05,
      6,
    );
  });

  it("keys months by the local calendar", () => {
    expect(monthKey(DEC_15)).toBe("2026-12");
    expect(monthKey(NOV_20)).toBe("2026-11");
    expect(monthKey(JAN_10)).toBe("2027-01");
    expect(monthKey(new Date(2026, 11, 31, 23, 59, 59).getTime())).toBe("2026-12");
    expect(monthKey(new Date(2027, 0, 1, 0, 0, 0).getTime())).toBe("2027-01");
  });

  it("grants the full 20 minutes at the defaults, reserved at the active rate", () => {
    const outcome = reserve(EMPTY_VOICE_SPEND, { id: "r1", now: DEC_15 });
    assert(outcome.type === "granted");
    expect(outcome.reservation.grantedSeconds).toBe(1200);
    expect(outcome.reservation.reservedUsd).toBeCloseTo(1, 6);
    expect(outcome.reservation.sessionId).toBeNull();
    expect(outcome.state.open).toHaveLength(1);
    expect(outcome.limitedBy).toBe("session-limit");
  });

  it("shortens the grant near the monthly limit instead of refusing it", () => {
    const outcome = reserve(withMonth(EMPTY_VOICE_SPEND, "2026-12", 9.5), {
      id: "r1",
      now: DEC_15,
    });
    assert(outcome.type === "granted");
    expect(outcome.reservation.grantedSeconds).toBe(600);
    // The month's limit set this grant, so its end is the spend limit.
    expect(outcome.limitedBy).toBe("monthly-cap");
  });

  it("refuses when the worst case of even one minute would pass the limit", () => {
    expect(
      reserve(withMonth(EMPTY_VOICE_SPEND, "2026-12", 9.96), { id: "r1", now: DEC_15 }),
    ).toEqual({
      type: "refused",
      reason: "monthly-cap",
    });
    const zeroCap = {
      ...EMPTY_VOICE_SPEND,
      preferences: { ...EMPTY_VOICE_SPEND.preferences, monthlyCapUsd: 0 },
    };
    expect(reserve(zeroCap, { id: "r1", now: DEC_15 }).type).toBe("refused");
  });

  it("counts other open sessions at their worst case", () => {
    const first = reserve(withMonth(EMPTY_VOICE_SPEND, "2026-12", 8.5), {
      id: "phone",
      now: DEC_15,
    });
    assert(first.type === "granted");
    expect(first.reservation.reservedUsd).toBeCloseTo(1, 6);
    const second = reserve(first.state, { id: "carplay", now: DEC_15 });
    assert(second.type === "granted");
    // $10 - $8.50 - $1.00 held = $0.50 = 10 minutes.
    expect(second.reservation.grantedSeconds).toBe(600);
  });

  it("stops when committed spend plus this session's usage reaches the limit", () => {
    const granted = reserve(withMonth(EMPTY_VOICE_SPEND, "2026-12", 9.5), {
      id: "r1",
      now: DEC_15,
    });
    assert(granted.type === "granted");
    expect(shouldStop(granted.state, "r1", { active_seconds: 300 })).toBe(false);
    expect(shouldStop(granted.state, "r1", { active_seconds: 600 })).toBe(true);
    // A WebSocket session's `seconds` alone also stops it (D-08).
    expect(shouldStop(granted.state, "r1", { seconds: 600 })).toBe(true);
    // Usage events are cumulative: a later, smaller report is not added to an earlier one.
    expect(shouldStop(granted.state, "r1", { active_seconds: 590 })).toBe(false);
    expect(shouldStop(granted.state, "unknown", { active_seconds: 1 })).toBe(true);
  });
});

describe("VoiceSpend store", () => {
  it.effect("writes nothing while no session or preference change happens", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile();
      const budget = yield* store(disk.file);
      expect(budget.available).toBe(true);
      expect(yield* budget.snapshot).toEqual({
        preferences: DEFAULT_VOICE_LIVE_PREFERENCES,
        monthlySpentUsd: 0,
      });
      expect(DEFAULT_VOICE_LIVE_PREFERENCES).toEqual({
        monthlyCapUsd: 10,
        sessionLimitMinutes: 20,
        lockedPhoneVoice: false,
      });
      expect(disk.box.writes).toBe(0);
      expect(disk.box.text).toBeNull();
    }),
  );

  it.effect("persists the reservation before OpenAI is called", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile();
      const budget = yield* store(disk.file);
      const reservation = yield* budget.reserve;
      expect(reservation.grantedSeconds).toBe(1200);
      expect(reservation.monthlyCapUsd).toBe(10);
      expect(reservation.monthlySpentUsd).toBe(0);
      const saved = disk.state();
      expect(saved?.open).toEqual([
        expect.objectContaining({
          id: reservation.id,
          sessionId: null,
          month: "2026-12",
          reservedUsd: 1,
        }),
      ]);
      yield* budget.opened(reservation.id, "sess_test_1");
      expect(disk.state()?.open[0]?.sessionId).toBe("sess_test_1");
    }),
  );

  it.effect("refuses with monthly-cap and the built-in fallback when the limit is reached", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile(encodeVoiceSpend(withMonth(EMPTY_VOICE_SPEND, "2026-12", 9.99)));
      const budget = yield* store(disk.file);
      const writesBefore = disk.box.writes;
      const error = refusalOf(yield* Effect.exit(budget.reserve));
      expect(error.reason).toBe("monthly-cap");
      expect(error.fallback).toBe("builtin");
      expect(disk.box.writes).toBe(writesBefore);
    }),
  );

  it.effect("commits from OpenAI's usage, and from the wall clock when there is none", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile();
      const budget = yield* store(disk.file);

      const first = yield* budget.reserve;
      yield* budget.opened(first.id, "sess_a");
      const firstUsd = yield* budget.commit(first.id, {
        usage: { active_seconds: 63 },
        final: true,
        wallSeconds: 900,
      });
      expect(firstUsd).toBeCloseTo(0.0525, 6);

      const second = yield* budget.reserve;
      yield* budget.opened(second.id, "sess_b");
      const secondUsd = yield* budget.commit(second.id, {
        usage: null,
        final: true,
        wallSeconds: 120,
      });
      expect(secondUsd).toBeCloseTo(0.1, 6);

      // Committing twice never counts a session twice.
      expect(yield* budget.commit(second.id, { usage: null, final: true, wallSeconds: 120 })).toBe(
        0,
      );

      const snapshot = yield* budget.snapshot;
      expect(snapshot.monthlySpentUsd).toBeCloseTo(0.1525, 6);
      expect(disk.state()?.months["2026-12"]).toEqual({ usd: 0.1525, seconds: 183, sessions: 2 });
      expect(disk.state()?.open).toEqual([]);
    }),
  );

  it.effect("a refund for a session OpenAI never created costs nothing", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile();
      const budget = yield* store(disk.file);
      const reservation = yield* budget.reserve;
      expect(
        yield* budget.commit(reservation.id, { usage: null, final: true, wallSeconds: 0 }),
      ).toBe(0);
      expect(disk.state()?.months["2026-12"]).toEqual({ usd: 0, seconds: 0, sessions: 0 });
      expect(disk.state()?.open).toEqual([]);
    }),
  );

  it.effect("meters each usage event and says stop once the month's limit is reached", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const budget = yield* store(
        memoryFile(encodeVoiceSpend(withMonth(EMPTY_VOICE_SPEND, "2026-12", 9.5))).file,
      );
      const reservation = yield* budget.reserve;
      expect(reservation.grantedSeconds).toBe(600);
      expect(yield* budget.meter(reservation.id, { active_seconds: 120 })).toBe("continue");
      expect(yield* budget.meter(reservation.id, { active_seconds: 600 })).toBe("stop");
      yield* budget.commit(reservation.id, {
        usage: { active_seconds: 600 },
        final: true,
        wallSeconds: 600,
      });
      // A committed session no longer meters; nothing more is billed through it.
      expect(yield* budget.meter(reservation.id, { active_seconds: 1 })).toBe("stop");
      // And the next start is refused.
      expect(refusalOf(yield* Effect.exit(budget.reserve)).reason).toBe("monthly-cap");
    }),
  );

  it.effect("a limit lowered mid-session stops that session at its next usage event", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const budget = yield* store(memoryFile().file);
      const reservation = yield* budget.reserve;
      expect(yield* budget.meter(reservation.id, { active_seconds: 240 })).toBe("continue");
      yield* budget.updatePreferences({ monthlyCapUsd: 0.1 });
      expect(yield* budget.meter(reservation.id, { active_seconds: 240 })).toBe("stop");
    }),
  );

  it.effect("the per-session limit sets the grant", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const budget = yield* store(memoryFile().file);
      yield* budget.updatePreferences({ sessionLimitMinutes: 5 });
      expect((yield* budget.reserve).grantedSeconds).toBe(300);
    }),
  );

  it.effect("a new month starts at zero and keeps the old month's total", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOV_20);
      const disk = memoryFile();
      const budget = yield* store(disk.file);
      const november = yield* budget.reserve;
      yield* budget.opened(november.id, "sess_nov");
      yield* budget.commit(november.id, {
        usage: { active_seconds: 600 },
        final: true,
        wallSeconds: 600,
      });
      expect((yield* budget.snapshot).monthlySpentUsd).toBeCloseTo(0.5, 6);

      yield* TestClock.setTime(DEC_15);
      expect((yield* budget.snapshot).monthlySpentUsd).toBe(0);
      const december = yield* budget.reserve;
      expect(december.monthlySpentUsd).toBe(0);
      expect(december.grantedSeconds).toBe(1200);
      expect(disk.state()?.months["2026-11"]?.usd).toBeCloseTo(0.5, 6);
    }),
  );

  it.effect("a session left open by a crash is counted at its worst case on the next start", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile();
      const before = yield* store(disk.file);
      const reservation = yield* before.reserve;
      yield* before.opened(reservation.id, "sess_crashed");
      // The process dies here: no commit.

      const after = yield* store(disk.file);
      expect((yield* after.snapshot).monthlySpentUsd).toBeCloseTo(1, 6);
      expect(disk.state()?.open).toEqual([]);
      expect(disk.state()?.months["2026-12"]).toEqual({ usd: 1, seconds: 1200, sessions: 1 });
      // The dead process's commit, if it ever came, changes nothing.
      expect(
        yield* after.commit(reservation.id, { usage: null, final: true, wallSeconds: 5 }),
      ).toBe(0);
      expect((yield* after.snapshot).monthlySpentUsd).toBeCloseTo(1, 6);
    }),
  );

  it.effect("an unreadable file refuses live voice and is never overwritten", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile("{ not json");
      const budget = yield* store(disk.file);
      expect(budget.available).toBe(false);
      expect(refusalOf(yield* Effect.exit(budget.reserve)).reason).toBe("live-unavailable");
      expect(
        refusalOf(yield* Effect.exit(budget.updatePreferences({ lockedPhoneVoice: true }))).reason,
      ).toBe("live-unavailable");
      expect(disk.box.text).toBe("{ not json");
      expect(disk.box.writes).toBe(0);

      const unreadable = memoryFile();
      unreadable.box.unreadable = true;
      expect((yield* store(unreadable.file)).available).toBe(false);

      // A file from another version is not reset either.
      const future = memoryFile(JSON.stringify({ ...EMPTY_VOICE_SPEND, version: 2 }));
      expect((yield* store(future.file)).available).toBe(false);
    }),
  );

  it.effect("a reservation that cannot be saved is refused", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const budget = yield* store(memoryFile(null, { unwritable: true }).file);
      expect(refusalOf(yield* Effect.exit(budget.reserve)).reason).toBe("live-unavailable");
    }),
  );

  it.effect("refuses limits outside the bounds and keeps the previous ones", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile();
      const budget = yield* store(disk.file);
      for (const patch of [
        { monthlyCapUsd: 100.01 },
        { monthlyCapUsd: -1 },
        { monthlyCapUsd: Number.NaN },
        { monthlyCapUsd: Number.POSITIVE_INFINITY },
        { sessionLimitMinutes: 0 },
        { sessionLimitMinutes: 61 },
      ]) {
        const error = refusalOf(yield* Effect.exit(budget.updatePreferences(patch)));
        expect(error.reason).toBe("invalid");
      }
      expect(disk.box.writes).toBe(0);
      expect((yield* budget.snapshot).preferences).toEqual(DEFAULT_VOICE_LIVE_PREFERENCES);

      const updated = yield* budget.updatePreferences({
        monthlyCapUsd: 25,
        sessionLimitMinutes: 30,
      });
      expect(updated).toEqual({
        monthlyCapUsd: 25,
        sessionLimitMinutes: 30,
        lockedPhoneVoice: false,
      });
      expect(disk.state()?.preferences).toEqual(updated);
    }),
  );

  it.effect("the locked-phone switch is off until the owner turns it on", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      const disk = memoryFile();
      expect(yield* readLockedPhoneVoice(disk.file)).toBe(false);
      const budget = yield* store(disk.file);
      yield* budget.updatePreferences({ lockedPhoneVoice: true });
      expect(yield* readLockedPhoneVoice(disk.file)).toBe(true);
      expect((yield* budget.snapshot).preferences.lockedPhoneVoice).toBe(true);
      expect(yield* readLockedPhoneVoice(memoryFile("garbage").file)).toBe(false);
    }),
  );

  it.effect("the state file is private, replaced whole, and holds no secret", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DEC_15);
      yield* Effect.acquireUseRelease(
        Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "voice-spend-"))),
        (dir) =>
          Effect.gen(function* () {
            const path = voiceSpendPath(dir);
            const file = nodeVoiceSpendFile(path);
            expect(yield* file.read).toEqual({ type: "missing" });
            const budget = yield* store(file);
            yield* budget.reserve;
            const stat = yield* Effect.promise(() => NodeFSP.stat(path));
            expect(stat.mode & 0o777).toBe(0o600);
            const text = yield* Effect.promise(() => NodeFSP.readFile(path, "utf8"));
            expect(parseVoiceSpend(text)?.open).toHaveLength(1);
            expect(text).not.toMatch(/sk-|key|token/i);
            expect(yield* Effect.promise(() => NodeFSP.readdir(dir))).toEqual(["voice-live.json"]);
          }),
        (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
      );
    }),
  );
});
