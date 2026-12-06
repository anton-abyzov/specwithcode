/**
 * Liveness check for a backend that was ready.
 *
 * The desktop app restarts its backend when the process exits. A process that
 * is alive and does no work never exits: on December 5, 2026 one sat like
 * that for 24.5 minutes while the window showed "busy" (increment 1668). So
 * once a backend is ready, the app keeps asking it for the readiness document
 * and reports one that stops answering.
 *
 * By default it only reports. A backend busy with long synchronous work is
 * silent in the same way, and ending it would interrupt that work, so ending
 * and restarting is a setting (`STUDIO_BACKEND_LIVENESS=restart`) until the
 * reports show it is safe as the default. The server ends itself when it
 * began to exit and did not finish, which is the case that was seen.
 *
 * Any HTTP answer counts as alive, whatever its status: the question is
 * whether the backend's event loop still runs. Misses do not add up across a
 * gap in the checks themselves (the computer slept, or the app was held), and
 * not while the backend says it blocks on purpose (a heap snapshot write, see
 * `SERVER_HOLD_MARKER_FILE`).
 *
 * @module backendLiveness
 */
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpClient, HttpClientRequest } from "effect/http";

const BACKEND_LIVENESS_INTERVAL = Duration.seconds(10);
const BACKEND_LIVENESS_REQUEST_TIMEOUT = Duration.seconds(5);
/** Nine checks ten seconds apart: about 90 s without an answer. */
const BACKEND_LIVENESS_MISS_LIMIT = 9;
/** A hold marker older than this is left over from a backend that died while it held. */
const BACKEND_HOLD_MAX_AGE = Duration.minutes(30);

export interface BackendLivenessSettings {
  readonly interval: Duration.Duration;
  readonly requestTimeout: Duration.Duration;
  readonly missLimit: number;
  /** Whether a backend that stops answering is ended so it restarts, or only reported. */
  readonly restart: boolean;
}

export const DEFAULT_BACKEND_LIVENESS: BackendLivenessSettings = {
  interval: BACKEND_LIVENESS_INTERVAL,
  requestTimeout: BACKEND_LIVENESS_REQUEST_TIMEOUT,
  missLimit: BACKEND_LIVENESS_MISS_LIMIT,
  restart: false,
};

const RESTARTING_BACKEND_LIVENESS: BackendLivenessSettings = {
  ...DEFAULT_BACKEND_LIVENESS,
  restart: true,
};

/**
 * `STUDIO_BACKEND_LIVENESS=restart` also ends and restarts a silent backend.
 * `0` turns the check off, for a debugger session on the backend.
 */
export function backendLivenessFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): BackendLivenessSettings | undefined {
  const value = env.STUDIO_BACKEND_LIVENESS?.trim().toLowerCase();
  if (value === "0" || value === "false" || value === "off") return undefined;
  return value === "restart" ? RESTARTING_BACKEND_LIVENESS : DEFAULT_BACKEND_LIVENESS;
}

export interface BackendLivenessState {
  /** Checks in a row without an answer. */
  readonly misses: number;
  /** When the previous check finished. */
  readonly lastCheckAt: number | undefined;
  /** When the backend last answered, or when watching began. */
  readonly lastAnswerAt: number;
}

export const initialBackendLivenessState = (now: number): BackendLivenessState => ({
  misses: 0,
  lastCheckAt: undefined,
  lastAnswerAt: now,
});

export interface BackendLivenessCheck {
  readonly now: number;
  readonly answered: boolean;
  /** The backend said it blocks on purpose. */
  readonly held: boolean;
  readonly intervalMs: number;
  readonly missLimit: number;
}

/** Counts one finished check. `unresponsive` is true once the limit is reached. */
export function backendLivenessStep(
  state: BackendLivenessState,
  check: BackendLivenessCheck,
): { readonly state: BackendLivenessState; readonly unresponsive: boolean } {
  if (check.answered || check.held) {
    return {
      state: { misses: 0, lastCheckAt: check.now, lastAnswerAt: check.now },
      unresponsive: false,
    };
  }
  // Checks are one interval apart plus one request. A longer gap means this
  // side did not run either, so what came before it proves nothing. A clock
  // that moved back says the same: the time between the two checks is unknown.
  const gap = state.lastCheckAt === undefined ? 0 : check.now - state.lastCheckAt;
  const gapped = gap < 0 || gap > 3 * check.intervalMs;
  const misses = gapped ? 1 : state.misses + 1;
  return {
    state: {
      misses,
      lastCheckAt: check.now,
      lastAnswerAt: gapped ? check.now - check.intervalMs : state.lastAnswerAt,
    },
    unresponsive: misses >= check.missLimit,
  };
}

/** One request. True when the backend answered at all within the timeout. */
export const probeBackendOnce = (
  url: URL,
  timeout: Duration.Duration,
): Effect.Effect<boolean, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    return yield* client.execute(HttpClientRequest.get(url.href)).pipe(
      // Reading the body lets the connection go.
      Effect.tap((response) => response.text.pipe(Effect.ignore)),
      Effect.timeoutOption(timeout),
      Effect.map(Option.isSome),
      Effect.orElseSucceed(() => false),
    );
  });

export interface BackendUnresponsive {
  readonly misses: number;
  /** Time since the last answer. */
  readonly silentMs: number;
}

export const describeBackendUnresponsive = (info: BackendUnresponsive): string =>
  `unresponsive: no answer for ${Math.round(info.silentMs / 1_000)} s (${info.misses} checks in a row); ended by the app`;

/**
 * Checks until the backend has missed `missLimit` checks in a row, then
 * returns. It never returns for a healthy backend: the caller interrupts it
 * when the process exits.
 */
export const watchBackendLiveness = <R>(input: {
  readonly settings: BackendLivenessSettings;
  readonly check: Effect.Effect<boolean, never, R>;
  readonly isHeld?: Effect.Effect<boolean> | undefined;
}): Effect.Effect<BackendUnresponsive, never, R> =>
  Effect.gen(function* () {
    const intervalMs = Duration.toMillis(input.settings.interval);
    let state = initialBackendLivenessState(yield* Clock.currentTimeMillis);
    let wait = intervalMs;
    while (true) {
      yield* Effect.sleep(Duration.millis(wait));
      const startedAt = yield* Clock.currentTimeMillis;
      const answered = yield* input.check;
      const held = answered ? false : yield* input.isHeld ?? Effect.succeed(false);
      const now = yield* Clock.currentTimeMillis;
      // Checks start one interval apart, however long a check took. The wait
      // never exceeds one interval, whatever the wall clock did meanwhile.
      wait = Math.min(intervalMs, Math.max(0, intervalMs - (now - startedAt)));
      const step = backendLivenessStep(state, {
        now,
        answered,
        held,
        intervalMs,
        missLimit: input.settings.missLimit,
      });
      state = step.state;
      if (step.unresponsive) {
        return { misses: state.misses, silentMs: Math.max(0, now - state.lastAnswerAt) };
      }
    }
  });

/**
 * Whether a hold marker belongs to this backend and is recent. The marker
 * holds the backend's pid, so one left by an earlier backend never counts.
 */
export function backendHoldApplies(input: {
  readonly markerText: string;
  readonly markerWrittenAt: number | undefined;
  readonly pid: number;
  readonly now: number;
}): boolean {
  if (input.markerWrittenAt === undefined) return false;
  if (input.now - input.markerWrittenAt > Duration.toMillis(BACKEND_HOLD_MAX_AGE)) return false;
  return input.markerText.trim() === String(input.pid);
}
