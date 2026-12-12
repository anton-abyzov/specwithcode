// @effect-diagnostics nodeBuiltinImport:off globalDate:off - a small private JSON file in the state folder; month keys come from the Effect clock's instant.
/**
 * The spend store behind live voice (1690 AC-04, D-07): a monthly limit
 * (default $10), a per-session limit (default 20 minutes) and the locked-phone
 * switch, kept in `<stateDir>/voice-live.json`. It provides `VoiceLiveBudget`,
 * the service the bridge calls.
 *
 * - `reserve` grants a session no longer than the session limit and no longer
 *   than what is left of this month's limit at the active rate, and writes the
 *   reservation before OpenAI is called. Under 60 seconds it refuses with
 *   `monthly-cap`, which carries `fallback: "builtin"`.
 * - `meter` prices each `session.usage.updated` (cumulative, never summed) and
 *   says "stop" once this month's spend plus the session reaches the limit.
 * - `commit` records the session's cost from OpenAI's closing usage report.
 *   Without one (the socket dropped, or the machine cut it at a limit) the
 *   last periodic report is only a lower bound, so the wall clock at the
 *   active rate is charged when it is more.
 * - A reservation still open when the server starts belongs to a process that
 *   died; it is counted at its worst case.
 *
 * The file holds no secret. A missing file means nothing spent and the
 * defaults; nothing is written until a session or a preference change. A file
 * that exists but cannot be read refuses live voice instead of starting the
 * month again at $0.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { VoiceUpdatePreferencesInput } from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import type { GptLiveUsage } from "./gptLivePort.ts";
import {
  DEFAULT_VOICE_LIVE_PREFERENCES,
  VoiceLiveBudget,
  type VoiceLiveBudgetShape,
  type VoiceLivePreferences,
  type VoiceLiveSpend,
} from "./liveBudget.ts";
import { voiceRefusal } from "./voiceRefusal.ts";

const VOICE_SPEND_FILE = "voice-live.json";

/**
 * GPT-Live prices as measured by the December 6, 2026 Mac test (63 billable
 * seconds for $0.052). Not yet checked against OpenAI's price page.
 */
const ACTIVE_USD_PER_MINUTE = 0.05;
const STANDBY_USD_PER_MINUTE = 0.02;
/** A session shorter than this is not worth starting; the phone stays on the built-in engine. */
const MIN_GRANT_SECONDS = 60;

/** The bounds `voice.updatePreferences` accepts (the contract checks them too). */
const PREFERENCE_BOUNDS = {
  monthlyCapUsd: { min: 0, max: 100 },
  sessionLimitMinutes: { min: 1, max: 60 },
} as const;

interface VoiceSpendMonth {
  readonly usd: number;
  readonly seconds: number;
  readonly sessions: number;
}

interface VoiceSpendReservation {
  readonly id: string;
  /** OpenAI's session id once created; null while the create call is in flight. */
  readonly sessionId: string | null;
  readonly startedAt: string;
  /** The month the session is charged to: the month it started in. */
  readonly month: string;
  readonly grantedSeconds: number;
  /** The worst case: every granted second at the active rate. */
  readonly reservedUsd: number;
}

export interface VoiceSpendState {
  readonly version: 1;
  readonly preferences: VoiceLivePreferences;
  readonly months: Readonly<Record<string, VoiceSpendMonth>>;
  readonly open: ReadonlyArray<VoiceSpendReservation>;
}

export const EMPTY_VOICE_SPEND: VoiceSpendState = {
  version: 1,
  preferences: DEFAULT_VOICE_LIVE_PREFERENCES,
  months: {},
  open: [],
};

// ------------------------------------------------------------------ pure

const usd = (value: number) => Math.round(value * 1e6) / 1e6;

/** The calendar month of an instant, `YYYY-MM`, in the server's local time zone. */
export const monthKey = (epochMillis: number): string => {
  const date = new Date(epochMillis);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

/** Seconds OpenAI bills for, split into active and paused. */
const billedSeconds = (spend: {
  readonly usage: GptLiveUsage | null;
  readonly wallSeconds: number;
}) => {
  const usage = spend.usage;
  const paused = finiteOr(usage?.paused_seconds, 0);
  // A WebSocket session reports only the total `seconds` (the split is WebRTC's).
  const active =
    usage?.active_seconds !== undefined && Number.isFinite(usage.active_seconds)
      ? usage.active_seconds
      : usage?.seconds !== undefined && Number.isFinite(usage.seconds)
        ? usage.seconds - paused
        : Math.max(0, finiteOr(spend.wallSeconds, 0) - paused);
  return { active: Math.max(0, active), paused: Math.max(0, paused) };
};

const finiteOr = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** Dollars for one session: OpenAI's usage when it reported any, else the wall clock. */
export const costOf = (spend: {
  readonly usage: GptLiveUsage | null;
  readonly wallSeconds: number;
}): number => {
  const { active, paused } = billedSeconds(spend);
  return usd((active / 60) * ACTIVE_USD_PER_MINUTE + (paused / 60) * STANDBY_USD_PER_MINUTE);
};

/** What a usage event says the session has cost so far; usage alone, never the clock. */
const meteredUsd = (usage: GptLiveUsage) => costOf({ usage, wallSeconds: 0 });

const committedUsd = (state: VoiceSpendState, month: string): number =>
  state.months[month]?.usd ?? 0;

/** Open reservations charged to `month`, except `exceptId`. */
const heldUsd = (state: VoiceSpendState, month: string, exceptId?: string) =>
  state.open.reduce(
    (sum, row) => (row.month === month && row.id !== exceptId ? sum + row.reservedUsd : sum),
    0,
  );

type ReserveResult =
  | {
      readonly type: "granted";
      readonly state: VoiceSpendState;
      readonly reservation: VoiceSpendReservation;
      /** Which limit set `grantedSeconds`. */
      readonly limitedBy: "session-limit" | "monthly-cap";
    }
  | { readonly type: "refused"; readonly reason: "monthly-cap" };

/**
 * Grants the session limit, or less when the rest of the month's limit is
 * smaller, with other open sessions counted at their worst case.
 */
export const reserve = (
  state: VoiceSpendState,
  input: { readonly id: string; readonly now: number },
): ReserveResult => {
  const month = monthKey(input.now);
  const left = state.preferences.monthlyCapUsd - committedUsd(state, month) - heldUsd(state, month);
  const byCap = Math.floor(Math.max(0, left) / (ACTIVE_USD_PER_MINUTE / 60) + 1e-6);
  const sessionSeconds = state.preferences.sessionLimitMinutes * 60;
  const grantedSeconds = Math.min(sessionSeconds, byCap);
  if (!(grantedSeconds >= MIN_GRANT_SECONDS)) return { type: "refused", reason: "monthly-cap" };
  const reservation: VoiceSpendReservation = {
    id: input.id,
    sessionId: null,
    startedAt: new Date(input.now).toISOString(),
    month,
    grantedSeconds,
    reservedUsd: usd((grantedSeconds / 60) * ACTIVE_USD_PER_MINUTE),
  };
  return {
    type: "granted",
    reservation,
    limitedBy: byCap < sessionSeconds ? "monthly-cap" : "session-limit",
    state: { ...state, open: [...state.open, reservation] },
  };
};

/**
 * Whether a session must end now: the month's committed spend, the other open
 * sessions at their worst case and this session's usage reach the limit. A
 * reservation that is not open (already committed, or unknown) stops.
 */
export const shouldStop = (
  state: VoiceSpendState,
  reservationId: string,
  usage: GptLiveUsage,
): boolean => {
  const row = state.open.find((open) => open.id === reservationId);
  if (row === undefined) return true;
  const total =
    committedUsd(state, row.month) + heldUsd(state, row.month, row.id) + meteredUsd(usage);
  return total >= state.preferences.monthlyCapUsd - 1e-9;
};

/**
 * What a finished session is charged: OpenAI's closing report when there is
 * one, else the larger of the last periodic report and the wall clock at the
 * active rate.
 */
export const finalCostOf = (
  spend: VoiceLiveSpend,
): { readonly usd: number; readonly seconds: number } => {
  const reported = billedSeconds(spend);
  const reportedUsd = costOf(spend);
  if (spend.final && spend.usage !== null) {
    return { usd: reportedUsd, seconds: reported.active + reported.paused };
  }
  const wall = { usage: null, wallSeconds: spend.wallSeconds };
  const wallUsd = costOf(wall);
  return wallUsd > reportedUsd
    ? { usd: wallUsd, seconds: billedSeconds(wall).active }
    : { usd: reportedUsd, seconds: reported.active + reported.paused };
};

/** Moves an open reservation into its month's total. Unknown or already committed: no change. */
const commit = (
  state: VoiceSpendState,
  reservationId: string,
  spend: VoiceLiveSpend,
): { readonly state: VoiceSpendState; readonly usd: number } => {
  const row = state.open.find((open) => open.id === reservationId);
  if (row === undefined) return { state, usd: 0 };
  const cost = finalCostOf(spend);
  return { state: chargeMonth(state, row, cost.usd, cost.seconds), usd: cost.usd };
};

const chargeMonth = (
  state: VoiceSpendState,
  row: VoiceSpendReservation,
  cost: number,
  seconds: number,
): VoiceSpendState => {
  const before = state.months[row.month] ?? { usd: 0, seconds: 0, sessions: 0 };
  return {
    ...state,
    months: {
      ...state.months,
      [row.month]: {
        usd: usd(before.usd + cost),
        seconds: before.seconds + Math.round(seconds),
        // A reservation whose create call failed never became a session.
        sessions: before.sessions + (row.sessionId === null ? 0 : 1),
      },
    },
    open: state.open.filter((open) => open.id !== row.id),
  };
};

/**
 * Reservations left open by a process that died: each is charged at its worst
 * case to the month it started in. OpenAI may still have billed standby time
 * until it expired the session; that part is not known here.
 */
const recoverOpen = (state: VoiceSpendState): VoiceSpendState =>
  state.open.reduce(
    (next, row) => chargeMonth(next, row, row.reservedUsd, row.grantedSeconds),
    state,
  );

/** Applies a preference change, or null when a value is outside its bounds. */
const applyPreferences = (
  preferences: VoiceLivePreferences,
  patch: VoiceUpdatePreferencesInput,
): VoiceLivePreferences | null => {
  const inBounds = (value: number, bounds: { readonly min: number; readonly max: number }) =>
    Number.isFinite(value) && value >= bounds.min && value <= bounds.max;
  if (
    patch.monthlyCapUsd !== undefined &&
    !inBounds(patch.monthlyCapUsd, PREFERENCE_BOUNDS.monthlyCapUsd)
  ) {
    return null;
  }
  if (
    patch.sessionLimitMinutes !== undefined &&
    !inBounds(patch.sessionLimitMinutes, PREFERENCE_BOUNDS.sessionLimitMinutes)
  ) {
    return null;
  }
  if (patch.lockedPhoneVoice !== undefined && typeof patch.lockedPhoneVoice !== "boolean") {
    return null;
  }
  return {
    monthlyCapUsd: patch.monthlyCapUsd ?? preferences.monthlyCapUsd,
    sessionLimitMinutes: patch.sessionLimitMinutes ?? preferences.sessionLimitMinutes,
    lockedPhoneVoice: patch.lockedPhoneVoice ?? preferences.lockedPhoneVoice,
  };
};

// ------------------------------------------------------------------ file

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const parsePreferences = (value: unknown): VoiceLivePreferences | null => {
  if (!isRecord(value)) return null;
  const { monthlyCapUsd, sessionLimitMinutes, lockedPhoneVoice } = value;
  if (!isAmount(monthlyCapUsd) || !isAmount(sessionLimitMinutes)) return null;
  if (typeof lockedPhoneVoice !== "boolean") return null;
  return applyPreferences(DEFAULT_VOICE_LIVE_PREFERENCES, {
    monthlyCapUsd,
    sessionLimitMinutes,
    lockedPhoneVoice,
  });
};

const parseMonth = (value: unknown): VoiceSpendMonth | null =>
  isRecord(value) && isAmount(value.usd) && isAmount(value.seconds) && isAmount(value.sessions)
    ? { usd: value.usd, seconds: value.seconds, sessions: value.sessions }
    : null;

const parseReservation = (value: unknown): VoiceSpendReservation | null =>
  isRecord(value) &&
  typeof value.id === "string" &&
  (value.sessionId === null || typeof value.sessionId === "string") &&
  typeof value.startedAt === "string" &&
  typeof value.month === "string" &&
  isAmount(value.grantedSeconds) &&
  isAmount(value.reservedUsd)
    ? {
        id: value.id,
        sessionId: value.sessionId,
        startedAt: value.startedAt,
        month: value.month,
        grantedSeconds: value.grantedSeconds,
        reservedUsd: value.reservedUsd,
      }
    : null;

/** The file's contents, or null when any part of it is not what this version writes. */
export const parseVoiceSpend = (text: string): VoiceSpendState | null => {
  const parsed = Option.getOrNull(decodeJson(text));
  if (!isRecord(parsed) || parsed.version !== 1) return null;
  const preferences = parsePreferences(parsed.preferences);
  if (preferences === null || !isRecord(parsed.months) || !Array.isArray(parsed.open)) return null;
  const months: Record<string, VoiceSpendMonth> = {};
  for (const [key, raw] of Object.entries(parsed.months)) {
    const month = parseMonth(raw);
    if (month === null || !/^\d{4}-\d{2}$/.test(key)) return null;
    months[key] = month;
  }
  const open: Array<VoiceSpendReservation> = [];
  for (const raw of parsed.open) {
    const row = parseReservation(raw);
    if (row === null) return null;
    open.push(row);
  }
  return { version: 1, preferences, months, open };
};

export const encodeVoiceSpend = (state: VoiceSpendState): string => `${encodeJson(state)}\n`;

/** How the store reaches its file; tests pass an in-memory one. */
export interface VoiceSpendFile {
  readonly read: Effect.Effect<
    | { readonly type: "missing" }
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "unreadable" }
  >;
  /** False when the write failed; the change is then not made. */
  readonly write: (text: string) => Effect.Effect<boolean>;
}

const isMissing = (error: unknown) =>
  isRecord(error) && (error.code === "ENOENT" || error.code === "ENOTDIR");

export const nodeVoiceSpendFile = (path: string): VoiceSpendFile => ({
  read: Effect.tryPromise({
    try: () => NodeFSP.readFile(path, "utf8"),
    catch: (error) => (isMissing(error) ? ("missing" as const) : ("unreadable" as const)),
  }).pipe(
    Effect.map((text) => ({ type: "text" as const, text })),
    Effect.catch((type) => Effect.succeed({ type })),
  ),
  write: (text) =>
    Effect.tryPromise(async () => {
      const temp = `${path}.${process.pid}.tmp`;
      await NodeFSP.writeFile(temp, text, { mode: 0o600 });
      await NodeFSP.rename(temp, path);
    }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    ),
});

/**
 * The locked-phone switch, read from the file on each call. Off when the file
 * is missing or unreadable. The relay mint gate (`cloud/voiceMint.ts`) uses it.
 */
export const readLockedPhoneVoice = (file: VoiceSpendFile): Effect.Effect<boolean> =>
  Effect.map(file.read, (read) =>
    read.type === "text"
      ? (parseVoiceSpend(read.text)?.preferences.lockedPhoneVoice ?? false)
      : false,
  );

export const voiceSpendPath = (stateDir: string) => NodePath.join(stateDir, VOICE_SPEND_FILE);

// ------------------------------------------------------------------ service

export const makeVoiceSpend = (file: VoiceSpendFile): Effect.Effect<VoiceLiveBudgetShape> =>
  Effect.gen(function* () {
    const read = yield* file.read;
    const loaded =
      read.type === "missing"
        ? EMPTY_VOICE_SPEND
        : read.type === "text"
          ? parseVoiceSpend(read.text)
          : null;
    if (loaded === null) {
      yield* Effect.logWarning("voice.spend.unreadable");
    }
    const broken = loaded === null;
    let initial = loaded ?? EMPTY_VOICE_SPEND;
    if (!broken && initial.open.length > 0) {
      initial = recoverOpen(initial);
      const saved = yield* file.write(encodeVoiceSpend(initial));
      yield* Effect.logInfo("voice.spend.recovered", { saved });
    }
    const state = yield* Ref.make(initial);
    const lock = yield* Semaphore.make(1);
    let reservations = 0;

    /**
     * Runs one change; the new state is kept only once it is on disk. A step
     * that returns no state changes nothing and writes nothing.
     */
    const change = <A>(
      step: (current: VoiceSpendState) => {
        readonly state: VoiceSpendState | null;
        readonly value: A;
      },
    ): Effect.Effect<{ readonly saved: boolean; readonly value: A }> =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const next = step(yield* Ref.get(state));
          if (next.state === null) return { saved: true, value: next.value };
          const saved = yield* file.write(encodeVoiceSpend(next.state));
          if (saved) yield* Ref.set(state, next.state);
          return { saved, value: next.value };
        }),
      );

    const snapshot: VoiceLiveBudgetShape["snapshot"] = Effect.gen(function* () {
      const current = yield* Ref.get(state);
      const now = yield* Clock.currentTimeMillis;
      return {
        preferences: current.preferences,
        monthlySpentUsd: committedUsd(current, monthKey(now)),
      };
    });

    const reserveLive: VoiceLiveBudgetShape["reserve"] = Effect.gen(function* () {
      if (broken) return yield* voiceRefusal("live-unavailable");
      const now = yield* Clock.currentTimeMillis;
      reservations += 1;
      const id = `voice-reservation-${now.toString(36)}-${reservations}`;
      let refused = false;
      const result = yield* change((current) => {
        const outcome = reserve(current, { id, now });
        if (outcome.type === "refused") {
          refused = true;
          return { state: null, value: null };
        }
        return {
          state: outcome.state,
          value: { current, reservation: outcome.reservation, limitedBy: outcome.limitedBy },
        };
      });
      if (refused) return yield* voiceRefusal("monthly-cap");
      if (!result.saved || result.value === null) return yield* voiceRefusal("live-unavailable");
      const { current, reservation, limitedBy } = result.value;
      return {
        id: reservation.id,
        grantedSeconds: reservation.grantedSeconds,
        monthlySpentUsd: committedUsd(current, reservation.month),
        monthlyCapUsd: current.preferences.monthlyCapUsd,
        limitedBy,
      };
    });

    const opened: VoiceLiveBudgetShape["opened"] = (reservationId, sessionId) =>
      change((current) => ({
        state: {
          ...current,
          open: current.open.map((row) => (row.id === reservationId ? { ...row, sessionId } : row)),
        },
        value: undefined,
      })).pipe(
        Effect.tap(({ saved }) =>
          saved ? Effect.void : Effect.logWarning("voice.spend.write-failed", { step: "opened" }),
        ),
        Effect.asVoid,
      );

    const meter: VoiceLiveBudgetShape["meter"] = (reservationId, usage) =>
      Effect.map(Ref.get(state), (current) =>
        shouldStop(current, reservationId, usage) ? ("stop" as const) : ("continue" as const),
      );

    const commitLive: VoiceLiveBudgetShape["commit"] = (reservationId, spend) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const outcome = commit(yield* Ref.get(state), reservationId, spend);
          // Kept in memory even when the write fails: the month's total must
          // not lose a session that was billed.
          yield* Ref.set(state, outcome.state);
          const saved = yield* file.write(encodeVoiceSpend(outcome.state));
          if (!saved) yield* Effect.logWarning("voice.spend.write-failed", { step: "commit" });
          return outcome.usd;
        }),
      );

    const updatePreferences: VoiceLiveBudgetShape["updatePreferences"] = (patch) =>
      Effect.gen(function* () {
        if (broken) return yield* voiceRefusal("live-unavailable");
        let invalid = false;
        const result = yield* change((current) => {
          const preferences = applyPreferences(current.preferences, patch);
          if (preferences === null) {
            invalid = true;
            return { state: null, value: current.preferences };
          }
          return { state: { ...current, preferences }, value: preferences };
        });
        if (invalid) return yield* voiceRefusal("invalid");
        if (!result.saved) return yield* voiceRefusal("live-unavailable");
        return result.value;
      });

    return {
      available: !broken,
      snapshot,
      reserve: reserveLive,
      opened,
      meter,
      commit: commitLive,
      updatePreferences,
    };
  });

/** The server's spend store over `<stateDir>/voice-live.json`. */
export const layer = Layer.effect(
  VoiceLiveBudget,
  Effect.flatMap(ServerConfig.ServerConfig, (config) =>
    makeVoiceSpend(nodeVoiceSpendFile(voiceSpendPath(config.stateDir))),
  ),
);
