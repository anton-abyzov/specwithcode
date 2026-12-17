import { withRelayClientTracing } from "@specweave-studio/shared/relayTracing";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Tracer from "effect/Tracer";

import { clearEnvironmentRequestCooldown } from "../state/environmentHttpAuth.ts";
import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import { withoutMachineLabelsInRelaySpans } from "./relaySpanPrivacy.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  type ConnectionAttemptError,
  type ConnectionTarget,
  ConnectionTransientError,
  type NetworkStatus,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "./model.ts";
import * as RpcSession from "../rpc/session.ts";
import { safeErrorLogAttributes } from "../errors/safeLog.ts";
import * as ConnectionWakeups from "./wakeups.ts";
import { connectionRouteId, connectionRoutes, entryWithRoutes } from "./routes.ts";
import {
  isThisMachineRoute,
  LOOPBACK_BACKOFF_RESET_AFTER_MS,
  LOOPBACK_CONNECTION_ESTABLISHMENT_TIMEOUT,
  LOOPBACK_RECENT_TRAFFIC_MS,
  LOOPBACK_RETRY_MAX_DELAY_MS,
} from "./thisMachine.ts";

export { LOOPBACK_BACKOFF_RESET_AFTER_MS, LOOPBACK_RETRY_MAX_DELAY_MS } from "./thisMachine.ts";

const RETRY_BASE_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 300_000;
/**
 * Cap when the relay reports the machine itself unreachable: it is asleep or
 * off, so each retry only costs a relay request and a failed mint through its
 * tunnel. Returning to the app does not cut this wait short (1902), so it is
 * also the longest a machine that comes back waits to be found: five minutes.
 * The network coming back, a wake from sleep and an explicit retry still
 * reconnect at once.
 */
export const OFFLINE_MACHINE_RETRY_MAX_DELAY_MS = 300_000;
/**
 * Cap for a machine this device had a session with in the last
 * {@link RECENT_CONNECTION_WINDOW_MS}: it was just here, so it is most likely
 * restarting or busy, and every window finds it again within a minute of its
 * return whether or not anyone is looking at it.
 */
export const RECENT_MACHINE_RETRY_MAX_DELAY_MS = 60_000;
export const RECENT_CONNECTION_WINDOW_MS = 30 * 60_000;
/**
 * Cap for a machine this device had a session with in the last
 * {@link KNOWN_CONNECTION_WINDOW_MS}, after the recent window. A home machine
 * that slept or lost its tunnel while the owner is away comes back on its own;
 * waiting up to ten minutes between tries left it reading offline long after
 * it returned. Two minutes is about 30 relay requests an hour per window.
 */
export const KNOWN_MACHINE_RETRY_MAX_DELAY_MS = 120_000;
export const KNOWN_CONNECTION_WINDOW_MS = 7 * 24 * 60 * 60_000;
/**
 * The soonest a window taking focus may bring forward the next attempt to a
 * machine that was connected in the last {@link RECENT_CONNECTION_WINDOW_MS},
 * counted from its latest failure. Focus never brings forward an attempt to
 * any other failing machine, and never restarts the retry ladder (1902).
 */
export const FOCUS_RETRY_FLOOR_MS = 10_000;
/**
 * Spread of the attempts focus brings forward, so machines lost together do
 * not all set up, fail and publish in the same moment the window comes back.
 */
export const FOCUS_RETRY_STAGGER_MS = 1_000;
/** How often a live session refreshes the saved time of the last session (1517). */
const LAST_CONNECTED_REFRESH = Duration.hours(1);
const CONNECTION_ESTABLISHMENT_TIMEOUT = "15 seconds";
const establishmentTimeout = Duration.fromInputUnsafe(CONNECTION_ESTABLISHMENT_TIMEOUT);
const loopbackEstablishmentTimeout = Duration.fromInputUnsafe(
  LOOPBACK_CONNECTION_ESTABLISHMENT_TIMEOUT,
);
const CONNECTION_PROBE_TIMEOUT = "15 seconds";
// Mobile resumes and offline events want a fast answer: the app just came
// back, or the network may be gone. An explicit retry does not use it: a
// machine that answers slowly would lose its session to the person's click.
const QUICK_CONNECTION_PROBE_TIMEOUT = "3 seconds";
const BACKOFF_RESET_AFTER_MS = 30_000;
// While connected over a fallback route, how often to look for a better one.
// Network changes and returning to the app also trigger a check.
const BETTER_ROUTE_CHECK_INTERVAL_MS = 60_000;
// Each check of a dead route can wait out the full probe timeout, so a route
// that keeps failing is checked half as often each time, until the network
// changes and it may answer again.
const SILENT_ROUTE_BACKOFF_MAX_MS = 1_800_000;
// A better route that answered the check but then failed to connect is not
// tried again for this long, so a flaky LAN cannot bounce the connection.
const BETTER_ROUTE_COOLDOWN_MS = 300_000;

interface SupervisorIntent {
  readonly desired: boolean;
  readonly network: NetworkStatus;
}

type SupervisorSignal =
  | { readonly _tag: "ConnectRequested" }
  | { readonly _tag: "DisconnectRequested" }
  | { readonly _tag: "RetryRequested" }
  | { readonly _tag: "NetworkChanged"; readonly network: NetworkStatus }
  | { readonly _tag: "Wakeup"; readonly reason: ConnectionWakeups.ConnectionWakeup }
  | { readonly _tag: "BetterRouteAvailable"; readonly routeId: string };

interface PendingRetryTrace {
  readonly previousAttempt: Tracer.Span;
  readonly failureCount: number;
  readonly delayMs: number;
  readonly reason: ConnectionAttemptError["reason"];
}

interface TracedAttemptFailure {
  readonly error: ConnectionAttemptError;
  readonly attemptSpan: Option.Option<Tracer.Span>;
}

type AttemptOutcome =
  | {
      readonly _tag: "Interrupted";
      readonly established: boolean;
      readonly stable: boolean;
      readonly resetRetry: boolean;
    }
  | {
      readonly _tag: "Failure";
      readonly established: boolean;
      readonly stable: boolean;
      readonly failure: TracedAttemptFailure;
    };

type EstablishmentEvent =
  | {
      readonly _tag: "Completed";
      readonly exit: Exit.Exit<
        {
          readonly attemptSpan: Option.Option<Tracer.Span>;
          readonly lease: ConnectionDriver.EnvironmentConnectionLease;
        },
        TracedAttemptFailure
      >;
    }
  | { readonly _tag: "Interrupted"; readonly resetRetry: boolean }
  | { readonly _tag: "TimedOut" };

function exitUnlessInterrupted<A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<Exit.Exit<A, E>, never, R> {
  return Effect.matchCauseEffect(effect, {
    onFailure: (cause) =>
      Cause.hasInterrupts(cause) ? Effect.interrupt : Effect.succeed(Exit.failCause(cause)),
    onSuccess: (value) => Effect.succeed(Exit.succeed(value)),
  });
}

export interface EnvironmentSupervisorOptions {
  readonly initiallyDesired?: boolean;
  /**
   * The primary environment is the server on this machine. Its primary
   * loopback route then rides out stalls (see `thisMachine.ts`): it is never
   * parked offline, setup and probes get long budgets, any recent traffic
   * answers a probe, the socket tolerates a long silence, and it retries on a
   * short ladder. Bearer and SSH routes at a loopback address are port
   * forwards to another machine, so those keep the remote policy.
   */
  readonly thisMachine?: boolean;
  /**
   * Saves the direct addresses the server reports once a session is ready and
   * returns the entry with its updated routes, which later attempts use. The
   * live session is left alone: it already works.
   */
  readonly learnRoutes?: (input: {
    readonly activeRoute: ConnectionRoute;
    readonly reported: ReadonlyArray<{ readonly httpBaseUrl: string }>;
  }) => Effect.Effect<Option.Option<ConnectionCatalogEntry>>;
  /**
   * When this device last had a session with the machine, kept across app
   * restarts: read once at start, written when a session starts or ends, so
   * the retry cap for a machine used this week survives a relaunch (1517).
   */
  readonly lastConnected?: {
    readonly read: Effect.Effect<number | null>;
    readonly write: (at: number) => Effect.Effect<void>;
  };
}

interface SilentRoute {
  readonly failures: number;
  readonly until: bigint;
}

function backOffSilentRoute(previous: SilentRoute | undefined, now: bigint): SilentRoute {
  const failures = (previous?.failures ?? 0) + 1;
  const delayMs = Math.min(
    SILENT_ROUTE_BACKOFF_MAX_MS,
    BETTER_ROUTE_CHECK_INTERVAL_MS * 2 ** failures,
  );
  return { failures, until: now + BigInt(delayMs) * 1_000_000n };
}

/**
 * Delay before the next attempt after `failureCount` consecutive failures
 * (0 for the first retry). The ceiling doubles from 2s up to `maxDelayMs`
 * (5 minutes unless given), and the delay is a random point in its upper
 * half: never quicker than half the ceiling, and spread out so clients that
 * lost the same server do not all reconnect in the same second. `random` is
 * in [0, 1).
 *
 * The long cap only applies to a connection that keeps failing. The network
 * coming back, a wake from sleep and an explicit retry skip the wait. A
 * window taking focus skips it only for this machine's own server and brings
 * it forward for a machine connected recently (see `waitForRetrySignal`).
 */
export function retryDelayMs(
  failureCount: number,
  random: number,
  maxDelayMs: number = RETRY_MAX_DELAY_MS,
): number {
  const ceiling = Math.min(maxDelayMs, RETRY_BASE_DELAY_MS * 2 ** (failureCount + 1));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

export function retryMaxDelayMs(
  prefersLoopback: boolean,
  error: ConnectionAttemptError,
  /** How long ago this device last had a session with the machine; null when it has had none. */
  sinceLastConnectedMs: number | null = null,
): number {
  if (prefersLoopback) return LOOPBACK_RETRY_MAX_DELAY_MS;
  if (sinceLastConnectedMs !== null && sinceLastConnectedMs < RECENT_CONNECTION_WINDOW_MS) {
    return RECENT_MACHINE_RETRY_MAX_DELAY_MS;
  }
  if (sinceLastConnectedMs !== null && sinceLastConnectedMs < KNOWN_CONNECTION_WINDOW_MS) {
    return KNOWN_MACHINE_RETRY_MAX_DELAY_MS;
  }
  // Only the machine itself being away earns the long cap; a relay or
  // provisioning failure keeps the normal ladder so clients recover quickly.
  return error._tag === "ConnectionTransientError" && error.machineOffline === true
    ? OFFLINE_MACHINE_RETRY_MAX_DELAY_MS
    : RETRY_MAX_DELAY_MS;
}

/**
 * The soonest a retry may come: a machine that refused this client for a
 * while says how long, and an earlier attempt would only be refused.
 */
export function retryAfterFloorMs(error: ConnectionAttemptError): number {
  return error._tag === "ConnectionTransientError" ? (error.retryAfterMs ?? 0) : 0;
}

function annotateTarget(target: ConnectionTarget) {
  return Effect.annotateCurrentSpan({
    "environment.id": target.environmentId,
    "environment.label": target.label,
    "environment.target.kind": target._tag,
  });
}

function availableState(intent: SupervisorIntent, generation: number): SupervisorConnectionState {
  return {
    desired: false,
    network: intent.network,
    phase: "available",
    stage: null,
    attempt: 0,
    generation,
    lastFailure: null,
    retryAt: null,
  };
}

function offlineState(
  intent: SupervisorIntent,
  generation: number,
  attempt: number,
  lastFailure: ConnectionAttemptError | null,
): SupervisorConnectionState {
  return {
    desired: true,
    network: intent.network,
    phase: "offline",
    stage: null,
    attempt,
    generation,
    lastFailure,
    retryAt: null,
  };
}

function connectingState(
  intent: SupervisorIntent,
  generation: number,
  attempt: number,
  lastFailure: ConnectionAttemptError | null,
  stage: SupervisorConnectionState["stage"] = "preparing",
): SupervisorConnectionState {
  return {
    desired: true,
    network: intent.network,
    phase: "connecting",
    stage,
    attempt,
    generation,
    lastFailure,
    retryAt: null,
  };
}

type ConnectionReach = Required<
  Pick<SupervisorConnectionState, "lastConnectedAt" | "lostAt" | "lossFailure">
>;

/**
 * The reach facts that go with `next`. A session starting clears the loss; a
 * connection nobody wants has none; every other state keeps the moment the
 * loss began and the latest failure, including through an explicit retry that
 * starts over with no failure of its own.
 */
function nextReach(
  previous: ConnectionReach,
  next: SupervisorConnectionState,
  now: number,
): ConnectionReach {
  switch (next.phase) {
    case "connected":
      return { lastConnectedAt: now, lostAt: null, lossFailure: null };
    case "available":
      return { lastConnectedAt: previous.lastConnectedAt, lostAt: null, lossFailure: null };
    case "offline":
    case "connecting":
    case "backoff":
    case "blocked":
      return {
        lastConnectedAt: previous.lastConnectedAt,
        lostAt: previous.lostAt ?? now,
        lossFailure: next.lastFailure ?? previous.lossFailure,
      };
  }
}

function sameOption<A>(left: Option.Option<A>, right: Option.Option<A>): boolean {
  if (Option.isNone(left)) return Option.isNone(right);
  return Option.isSome(right) && left.value === right.value;
}

/** Field by field; failures compare by identity, as each attempt makes a new one. */
function sameConnectionState(
  left: SupervisorConnectionState,
  right: SupervisorConnectionState,
): boolean {
  return (
    left.desired === right.desired &&
    left.network === right.network &&
    left.phase === right.phase &&
    left.stage === right.stage &&
    left.attempt === right.attempt &&
    left.generation === right.generation &&
    left.lastFailure === right.lastFailure &&
    left.retryAt === right.retryAt &&
    (left.lastConnectedAt ?? null) === (right.lastConnectedAt ?? null) &&
    (left.lostAt ?? null) === (right.lostAt ?? null) &&
    (left.lossFailure ?? null) === (right.lossFailure ?? null)
  );
}

function failureFromExit<A>(
  target: ConnectionTarget,
  exit: Exit.Exit<A, TracedAttemptFailure>,
  established: boolean,
  stable: boolean,
): AttemptOutcome {
  if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) {
    return { _tag: "Interrupted", established, stable, resetRetry: false };
  }
  const typedFailure = exit.cause.reasons.find(Cause.isFailReason);
  if (typedFailure) {
    return {
      _tag: "Failure",
      established,
      stable,
      failure: typedFailure.error,
    };
  }
  return {
    _tag: "Failure",
    established,
    stable,
    failure: {
      error: new ConnectionTransientError({
        reason: "transport",
        detail: `${target.label} connection failed unexpectedly.`,
      }),
      attemptSpan: Option.none(),
    },
  };
}

export class EnvironmentSupervisor extends Context.Service<
  EnvironmentSupervisor,
  {
    readonly target: ConnectionTarget;
    /**
     * The target is the server on this machine (the loopback primary). It is
     * busy, never gone, while it has no session. Optional so test doubles can
     * leave it out; absent means another machine.
     */
    readonly thisMachine?: boolean;
    readonly state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>;
    readonly session: SubscriptionRef.SubscriptionRef<Option.Option<RpcSession.RpcSession>>;
    readonly prepared: SubscriptionRef.SubscriptionRef<Option.Option<PreparedConnection>>;
    readonly connect: Effect.Effect<void>;
    readonly disconnect: Effect.Effect<void>;
    readonly retryNow: Effect.Effect<void>;
  }
>()("@specweave-studio/client-runtime/connection/supervisor/EnvironmentSupervisor") {}

export const make = Effect.fn("EnvironmentSupervisor.make")(function* (
  entry: ConnectionCatalogEntry,
  options?: EnvironmentSupervisorOptions,
): Effect.fn.Return<
  EnvironmentSupervisor["Service"],
  never,
  | Connectivity.Connectivity
  | ConnectionDriver.ConnectionDriver
  | Scope.Scope
  | ConnectionWakeups.ConnectionWakeups
> {
  const target = entry.target;
  // Relay-specific handling applies when any route is Studio Connect, since the
  // attempt or the live session may be using it.
  const usesRelay = connectionRoutes(entry).some(
    (route) => route.target._tag === "RelayConnectionTarget",
  );
  // No network hint: setup reached past the relay, so the silence is the
  // machine's, not this device's network.
  const setupTimeoutDetail = `${target.label} did not respond during connection setup.`;
  // Names a host reported for itself while connecting; relay spans leave them out too.
  const preparedLabels = new Set<string>();
  yield* annotateTarget(target);

  const connectivity = yield* Connectivity.Connectivity;
  const driver = yield* ConnectionDriver.ConnectionDriver;
  const wakeups = yield* ConnectionWakeups.ConnectionWakeups;
  const initialIntent: SupervisorIntent = {
    desired: options?.initiallyDesired ?? false,
    network: yield* connectivity.status,
  };
  const intent = yield* Ref.make(initialIntent);
  const thisMachine = options?.thisMachine ?? false;
  const isLoopbackRoute = (route: ConnectionRoute | undefined) =>
    isThisMachineRoute(thisMachine, route);
  const initiallyLoopback = isLoopbackRoute(connectionRoutes(entry)[0]);
  const signals = yield* Queue.unbounded<SupervisorSignal>();
  const resetRetryState = yield* Ref.make(false);
  // Set while a probe of the live session is running, and kept when it fails
  // or times out: something asked whether the connection still works and it
  // closed or failed before answering, so the follow-up reconnect skips the
  // first backoff rung instead of sleeping.
  const probeUnanswered = yield* Ref.make(false);
  // When this device last had a session with the machine, since when it has
  // had none while wanting one, and why the latest attempt failed. Merged into
  // every published state, so a retry cannot blank what a person reads.
  const rememberLastConnected = (at: number) => options?.lastConnected?.write(at) ?? Effect.void;
  // The last session from an earlier run of the app counts only toward the
  // retry cap; what a person reads starts fresh, so a first attempt after a
  // relaunch does not read as a reconnect.
  const rememberedLastConnectedAt = options?.lastConnected
    ? yield* options.lastConnected.read
    : null;
  const reach = yield* Ref.make<ConnectionReach>({
    lastConnectedAt: null,
    lostAt: initialIntent.desired ? yield* Clock.currentTimeMillis : null,
    lossFailure: null,
  });
  const state = yield* SubscriptionRef.make<SupervisorConnectionState>({
    ...(!initialIntent.desired
      ? availableState(initialIntent, 0)
      : initialIntent.network === "offline" && !initiallyLoopback
        ? offlineState(initialIntent, 0, 0, null)
        : connectingState(initialIntent, 0, 1, null)),
    ...(yield* Ref.get(reach)),
  });
  const session = yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(Option.none());
  const prepared = yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none());
  // Learned routes arrive while a session is live, so the route list is read
  // fresh by each attempt and check instead of being fixed at creation.
  const currentEntry = yield* Ref.make(entry);
  const currentRoutes = Ref.get(currentEntry).pipe(Effect.map(connectionRoutes));
  // Whether the next attempt starts on a route to this machine. Routes are
  // ranked loopback first, so that route answers whenever the server does.
  const prefersLoopback = currentRoutes.pipe(Effect.map((routes) => isLoopbackRoute(routes[0])));
  // Whether a live session runs over a route to this machine.
  const leaseIsLoopback = (lease: ConnectionDriver.EnvironmentConnectionLease) =>
    currentRoutes.pipe(
      Effect.map((routes) =>
        isLoopbackRoute(
          routes.find(
            (route) => connectionRouteId(route.target) === connectionRouteId(lease.prepared.target),
          ),
        ),
      ),
    );
  // Set when a better route answered while connected over a worse one; the
  // replacement attempt tries it first. Cleared once an attempt starts.
  const preferredRouteId = yield* Ref.make(Option.none<string>());
  // Monotonic deadline per route that answered a check but failed to connect.
  const routeCooldowns = yield* Ref.make<ReadonlyMap<string, bigint>>(new Map());
  // Routes whose check went unanswered, with when to check them next. The
  // generation keeps a check that started before a reset from recording its
  // stale failures after it.
  const silentRoutes = yield* Ref.make({
    generation: 0,
    routes: new Map<string, SilentRoute>() as ReadonlyMap<string, SilentRoute>,
  });
  const forgetSilentRoutes = Ref.update(silentRoutes, ({ generation }) => ({
    generation: generation + 1,
    routes: new Map(),
  }));

  const attemptEntry = Effect.gen(function* () {
    const latest = yield* Ref.get(currentEntry);
    const routes = connectionRoutes(latest);
    const preferred = yield* Ref.getAndSet(preferredRouteId, Option.none());
    if (Option.isNone(preferred)) return latest;
    const route = routes.find(
      (candidate) => connectionRouteId(candidate.target) === preferred.value,
    );
    return route === undefined
      ? latest
      : entryWithRoutes(latest, [route, ...routes.filter((candidate) => candidate !== route)]);
  });

  const learnRoutesFrom = Effect.fnUntraced(function* (
    learn: NonNullable<EnvironmentSupervisorOptions["learnRoutes"]>,
    lease: ConnectionDriver.EnvironmentConnectionLease,
  ) {
    const config = yield* lease.session.initialConfig.pipe(Effect.option);
    const reported = Option.getOrUndefined(config)?.directEndpoints;
    if (reported === undefined) return;
    const activeId = connectionRouteId(lease.prepared.target);
    const activeRoute = (yield* currentRoutes).find(
      (route) => connectionRouteId(route.target) === activeId,
    );
    if (activeRoute === undefined) return;
    const updated = yield* learn({ activeRoute, reported });
    if (Option.isSome(updated)) {
      yield* Ref.set(currentEntry, updated.value);
      // A learned route may rank above the one in use.
      yield* requestBetterRouteCheck(lease);
    }
  });

  const routeIndex = (lease: ConnectionDriver.EnvironmentConnectionLease) =>
    currentRoutes.pipe(
      Effect.map((routes) =>
        routes.findIndex(
          (route) => connectionRouteId(route.target) === connectionRouteId(lease.prepared.target),
        ),
      ),
    );

  /**
   * Preflights the routes ranked above the one in use and signals the best
   * that would connect. Routes without a cheap check (Studio Connect, SSH) never
   * pass, so they are fallbacks, not destinations.
   */
  const checkBetterRoutes = Effect.fnUntraced(function* (
    lease: ConnectionDriver.EnvironmentConnectionLease,
  ) {
    const latest = yield* Ref.get(currentEntry);
    const current = yield* routeIndex(lease);
    if (current <= 0) return;
    const now = yield* Clock.monotonicTimeNanos;
    const cooldowns = yield* Ref.get(routeCooldowns);
    const silent = yield* Ref.get(silentRoutes);
    const better = connectionRoutes(latest)
      .slice(0, current)
      .filter((route) => {
        const id = connectionRouteId(route.target);
        return (cooldowns.get(id) ?? 0n) <= now && (silent.routes.get(id)?.until ?? 0n) <= now;
      });
    const results = yield* Effect.forEach(
      better,
      (route: ConnectionRoute) => driver.preflight(latest, route),
      { concurrency: "unbounded" },
    );
    yield* Ref.update(silentRoutes, (previous) => {
      if (previous.generation !== silent.generation) return previous;
      const routes = new Map(previous.routes);
      for (const [position, route] of better.entries()) {
        const id = connectionRouteId(route.target);
        if (results[position] !== "silent") routes.delete(id);
        else routes.set(id, backOffSilentRoute(previous.routes.get(id), now));
      }
      return { generation: previous.generation, routes };
    });
    const index = results.indexOf("ready");
    if (index === -1) return;
    // The check may outlive the session it was asked about.
    const live = yield* SubscriptionRef.get(session);
    if (Option.isNone(live) || live.value !== lease.session) return;
    yield* signal({
      _tag: "BetterRouteAvailable",
      routeId: connectionRouteId(better[index]!.target),
    });
  });

  // One check at a time; a trigger during a check is dropped, not queued.
  const betterRouteChecks = yield* Queue.dropping<ConnectionDriver.EnvironmentConnectionLease>(1);
  const requestBetterRouteCheck = (lease: ConnectionDriver.EnvironmentConnectionLease) =>
    routeIndex(lease).pipe(
      Effect.flatMap((index) =>
        index > 0 ? Queue.offer(betterRouteChecks, lease).pipe(Effect.asVoid) : Effect.void,
      ),
    );

  // Every publish on these refs reaches the shell, every open thread and the
  // connection atoms, so a value that did not change is not published again
  // (1902: a failed attempt published 5 times, 3 of them unchanged). Only the
  // supervisor's own fiber writes them, so reading first cannot race.
  const setOption = <A>(
    ref: SubscriptionRef.SubscriptionRef<Option.Option<A>>,
    next: Option.Option<A>,
  ) =>
    SubscriptionRef.get(ref).pipe(
      Effect.flatMap((current) =>
        sameOption(current, next) ? Effect.void : SubscriptionRef.set(ref, next),
      ),
    );

  const clearLease = Effect.all(
    [setOption(session, Option.none()), setOption(prepared, Option.none())],
    { discard: true },
  );

  const setState = Effect.fn("EnvironmentSupervisor.setState")(function* (
    next: SupervisorConnectionState,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const current = yield* Ref.updateAndGet(reach, (previous) => nextReach(previous, next, now));
    if (next.phase === "connected") yield* rememberLastConnected(now);
    const published = { ...next, ...current };
    if (sameConnectionState(yield* SubscriptionRef.get(state), published)) return;
    yield* SubscriptionRef.set(state, published);
  });

  const signal = Effect.fn("EnvironmentSupervisor.signal")(function* (next: SupervisorSignal) {
    yield* Queue.offer(signals, next);
  });

  const logManagedRelayAccountChange = Effect.logInfo(
    "Managed relay account changed; restarting the environment connection.",
  ).pipe(
    Effect.annotateLogs({
      "environment.id": target.environmentId,
      "environment.label": target.label,
    }),
  );

  const reportProgress = Effect.fn("EnvironmentSupervisor.reportProgress")(function* (
    attempt: number,
    generation: number,
    lastFailure: ConnectionAttemptError | null,
    progress: ConnectionDriver.ConnectionDriverProgress,
  ) {
    if ("prepared" in progress) {
      preparedLabels.add(progress.prepared.label);
      yield* setOption(prepared, Option.some(progress.prepared));
    }
    yield* setState(
      connectingState(yield* Ref.get(intent), generation, attempt, lastFailure, progress.stage),
    );
  });

  const establishConnection = Effect.fnUntraced(function* (
    attempt: number,
    generation: number,
    lastFailure: ConnectionAttemptError | null,
  ) {
    return yield* driver.connect(
      yield* attemptEntry,
      (progress) => reportProgress(attempt, generation, lastFailure, progress),
      { thisMachine },
    );
  });

  const traceRelayEstablishment = (
    effect: Effect.Effect<
      ConnectionDriver.EnvironmentConnectionLease,
      ConnectionAttemptError,
      Scope.Scope
    >,
    attempt: number,
    generation: number,
    pendingRetry: Option.Option<PendingRetryTrace>,
  ) => {
    const traced = Effect.gen(function* () {
      const attemptSpan = yield* Effect.currentSpan.pipe(Effect.orDie);
      // Relay spans leave the device, so they carry no machine label.
      yield* Effect.annotateCurrentSpan({
        "environment.id": target.environmentId,
        "environment.target.kind": target._tag,
        "connection.attempt": attempt,
        "connection.generation": generation,
        "connection.retry.failure_count": Option.match(pendingRetry, {
          onNone: () => 0,
          onSome: (retry) => retry.failureCount,
        }),
      });
      const lease = yield* effect.pipe(
        Effect.mapError((error): TracedAttemptFailure => ({
          error,
          attemptSpan: Option.some(attemptSpan),
        })),
      );
      return { attemptSpan: Option.some(attemptSpan), lease };
    }).pipe(Effect.withSpan("relay.connection.attempt", { root: true }));

    return Option.match(pendingRetry, {
      onNone: () => traced,
      onSome: (retry) =>
        traced.pipe(
          Effect.linkSpans(retry.previousAttempt, {
            "connection.retry.delay_ms": retry.delayMs,
            "connection.retry.reason": retry.reason,
          }),
        ),
    }).pipe(
      withRelayClientTracing,
      // Errors name the machine for the person; the relay never sees that name.
      withoutMachineLabelsInRelaySpans(() => [target.label, ...preparedLabels]),
    );
  };

  const establishTracedConnection = Effect.fnUntraced(function* (
    attempt: number,
    generation: number,
    lastFailure: ConnectionAttemptError | null,
    pendingRetry: Option.Option<PendingRetryTrace>,
  ) {
    if (usesRelay) {
      return yield* traceRelayEstablishment(
        establishConnection(attempt, generation, lastFailure),
        attempt,
        generation,
        pendingRetry,
      );
    }
    return yield* establishConnection(attempt, generation, lastFailure).pipe(
      Effect.map((lease) => ({
        attemptSpan: Option.none<Tracer.Span>(),
        lease,
      })),
      Effect.mapError((error): TracedAttemptFailure => ({
        error,
        attemptSpan: Option.none(),
      })),
    );
  });

  const waitForEstablishmentInterrupt = Effect.fnUntraced(function* (loopback: boolean) {
    for (;;) {
      const next = yield* Queue.take(signals);
      switch (next._tag) {
        case "DisconnectRequested":
        case "RetryRequested":
          return false;
        case "NetworkChanged":
          // Reaching this machine does not need the network.
          if (next.network === "offline" && !loopback) {
            return false;
          }
          break;
        case "ConnectRequested":
        case "BetterRouteAvailable":
          break;
        case "Wakeup":
          if (next.reason === "application-active-reconnect") {
            return true;
          }
          // An attempt to this machine may hold a request to the backend that
          // just restarted; others are not affected.
          if (ConnectionWakeups.isLocalBackendWakeup(next.reason) && loopback) {
            return true;
          }
          if (next.reason === "credentials-changed" && usesRelay) {
            yield* logManagedRelayAccountChange;
            return false;
          }
          break;
      }
    }
  });

  // Signals that end a connected lease whatever its health: "reset" ends it
  // and restarts the retry ladder, "end" ends it, undefined keeps it.
  const isRelayLease = (lease: ConnectionDriver.EnvironmentConnectionLease) =>
    lease.prepared.target._tag === "RelayConnectionTarget";

  const connectedLeaseEnd = Effect.fnUntraced(function* (
    next: SupervisorSignal,
    lease: ConnectionDriver.EnvironmentConnectionLease,
  ) {
    if (next._tag === "DisconnectRequested") {
      return "end" as const;
    }
    if (next._tag === "BetterRouteAvailable") {
      // Replaced like a long resume: the new attempt prefers the better route
      // and its session takes over the durable subscriptions.
      yield* Ref.set(preferredRouteId, Option.some(next.routeId));
      return "reset" as const;
    }
    if (next._tag !== "Wakeup") {
      return undefined;
    }
    if (next.reason === "application-active-reconnect") {
      // Mobile operating systems often kill a suspended socket without a close
      // event. A probe would show a dead socket as "Resuming" until it times
      // out, so a long background resume replaces the session at once.
      return "reset" as const;
    }
    // A session to this machine predates the backend's restart: its socket is
    // gone or about to be. A remote session keeps going.
    if (ConnectionWakeups.isLocalBackendWakeup(next.reason) && (yield* leaseIsLoopback(lease))) {
      return "reset" as const;
    }
    // Only a session over Studio Connect holds the old account's credential.
    if (next.reason === "credentials-changed" && isRelayLease(lease)) {
      yield* logManagedRelayAccountChange;
      return "end" as const;
    }
    return undefined;
  });

  // How long a signal waits for the live session to answer a probe, or
  // undefined when the signal does not question the connection. A session to
  // this machine is never questioned by an offline report, and its probes get
  // the full timeout: its server can stall for seconds (a full disk, a busy
  // event loop) while the socket stays healthy, and a quick probe would tear
  // that session down.
  const probeTimeoutFor = (
    next: SupervisorSignal,
    loopback: boolean,
  ): Duration.Input | undefined => {
    if (loopback) {
      if (next._tag === "NetworkChanged") return undefined;
      return remoteProbeTimeoutFor(next) === undefined ? undefined : CONNECTION_PROBE_TIMEOUT;
    }
    return remoteProbeTimeoutFor(next);
  };

  const remoteProbeTimeoutFor = (next: SupervisorSignal): Duration.Input | undefined => {
    switch (next._tag) {
      case "RetryRequested":
        return CONNECTION_PROBE_TIMEOUT;
      case "NetworkChanged":
        return next.network === "offline" ? QUICK_CONNECTION_PROBE_TIMEOUT : undefined;
      case "Wakeup":
        if (next.reason === "application-active" || next.reason === "desktop-window-active") {
          return CONNECTION_PROBE_TIMEOUT;
        }
        // A socket opened on the previous network may now be unroutable.
        return next.reason === "application-active-probe" || next.reason === "network-changed"
          ? QUICK_CONNECTION_PROBE_TIMEOUT
          : undefined;
      case "ConnectRequested":
      case "DisconnectRequested":
      case "BetterRouteAvailable":
        return undefined;
    }
  };

  // Whether the session saw a frame within the recent-traffic window.
  const sawRecentTraffic = Effect.fnUntraced(function* (live: RpcSession.RpcSession) {
    if (live.lastInboundAt === undefined) return false;
    const lastInboundAt = yield* live.lastInboundAt;
    if (lastInboundAt === undefined) return false;
    return (yield* Clock.currentTimeMillis) - lastInboundAt <= LOOPBACK_RECENT_TRAFFIC_MS;
  });

  // Holds a connected lease until it must end, and returns whether to restart
  // the retry ladder. Returning to the app, an explicit retry, and the network
  // reporting offline all probe the live session instead of replacing it, so a
  // healthy socket is not torn down (the offline report is often wrong; a
  // session to this machine ignores it). Only a long mobile resume replaces the
  // session without a probe. A failed probe fails this effect, and the
  // supervisor reconnects.
  const monitorConnectedLease = Effect.fnUntraced(function* (
    lease: ConnectionDriver.EnvironmentConnectionLease,
  ) {
    // A probe answers an explicit retry here, so the retry must not also reset
    // the backoff of a later, unrelated failure.
    const takeSignal = Queue.take(signals).pipe(
      Effect.tap((next) =>
        next._tag === "RetryRequested" ? Ref.set(resetRetryState, false) : Effect.void,
      ),
    );
    const loopback = yield* leaseIsLoopback(lease);
    // Ticks always run: the check skips the preferred route itself, and the
    // route list can grow while connected (learned routes).
    yield* Stream.tick(Duration.millis(BETTER_ROUTE_CHECK_INTERVAL_MS)).pipe(
      Stream.drop(1),
      Stream.runForEach(() => requestBetterRouteCheck(lease)),
      Effect.forkScoped,
    );
    for (;;) {
      const next = yield* takeSignal;
      const end = yield* connectedLeaseEnd(next, lease);
      if (end !== undefined) {
        return end === "reset";
      }
      // A new network or a return to the app may have brought a better route back.
      if (
        (next._tag === "NetworkChanged" && next.network !== "offline") ||
        (next._tag === "Wakeup" && ConnectionWakeups.checksBetterRoute(next.reason))
      ) {
        yield* requestBetterRouteCheck(lease);
      }
      const probeTimeout = probeTimeoutFor(next, loopback);
      if (probeTimeout === undefined) {
        continue;
      }
      // Traffic from the server on this machine proves the socket works, so a
      // health check it has just answered that way needs no reply of its own.
      if (loopback && (yield* sawRecentTraffic(lease.session))) {
        continue;
      }
      yield* Ref.set(probeUnanswered, true);
      const probe = yield* Effect.forkChild(lease.session.probe);
      // Monotonic nanoseconds, so a wall-clock correction cannot move the deadline.
      let deadline = (yield* Clock.monotonicTimeNanos) + Duration.toNanosUnsafe(probeTimeout);
      for (;;) {
        const remaining = deadline - (yield* Clock.monotonicTimeNanos);
        const probeEvent = yield* Effect.raceAllFirst([
          Fiber.await(probe).pipe(
            Effect.map((exit) => ({ _tag: "ProbeCompleted" as const, exit })),
          ),
          // A busy server on this machine may answer other requests before
          // the probe; any frame from it counts as the answer.
          ...(loopback && lease.session.nextInbound !== undefined
            ? [lease.session.nextInbound.pipe(Effect.as({ _tag: "TrafficSeen" as const }))]
            : []),
          takeSignal.pipe(Effect.map((signal) => ({ _tag: "Signal" as const, signal }))),
          Effect.sleep(Duration.nanos(remaining > 0n ? remaining : 0n)).pipe(
            Effect.as({ _tag: "TimedOut" as const }),
          ),
        ]);
        if (probeEvent._tag === "TimedOut") {
          yield* Fiber.interrupt(probe);
          return yield* new ConnectionTransientError({
            reason: "timeout",
            detail: `${target.label} did not respond to a connection health check.`,
          });
        }
        if (probeEvent._tag === "TrafficSeen") {
          yield* Fiber.interrupt(probe);
          yield* Ref.set(probeUnanswered, false);
          break;
        }
        if (probeEvent._tag === "ProbeCompleted") {
          if (Exit.isSuccess(probeEvent.exit)) {
            yield* Ref.set(probeUnanswered, false);
          }
          yield* probeEvent.exit;
          break;
        }
        const endDuringProbe = yield* connectedLeaseEnd(probeEvent.signal, lease);
        if (endDuringProbe !== undefined) {
          yield* Fiber.interrupt(probe);
          return endDuringProbe === "reset";
        }
        // An offline report or a mobile resume during a running probe wants
        // its quicker answer, so it shortens the running probe.
        const signalTimeout = probeTimeoutFor(probeEvent.signal, loopback);
        if (signalTimeout !== undefined) {
          const signalDeadline =
            (yield* Clock.monotonicTimeNanos) + Duration.toNanosUnsafe(signalTimeout);
          if (signalDeadline < deadline) deadline = signalDeadline;
        }
      }
    }
  });

  const runAttempt = Effect.fnUntraced(function* (
    attempt: number,
    generation: number,
    lastFailure: ConnectionAttemptError | null,
    pendingRetry: Option.Option<PendingRetryTrace>,
    ignoreOffline: boolean,
  ) {
    const switchingTo = yield* Ref.get(preferredRouteId);
    const attemptLoopback = yield* prefersLoopback;
    yield* setOption(prepared, Option.none());
    const establishment = yield* Effect.raceAllFirst([
      exitUnlessInterrupted(
        establishTracedConnection(attempt, generation, lastFailure, pendingRetry),
      ).pipe(
        Effect.map((exit): EstablishmentEvent => ({
          _tag: "Completed",
          exit,
        })),
      ),
      waitForEstablishmentInterrupt(attemptLoopback).pipe(
        Effect.map((resetRetry): EstablishmentEvent => ({
          _tag: "Interrupted",
          resetRetry,
        })),
      ),
      // Each route may use the full setup time before the next is tried. The
      // route to the server on this machine gets a longer budget: while it is
      // starved for CPU every setup step queues behind its other work, and
      // giving up only throws away work it has already started. Its LAN or
      // Tailscale routes keep the remote budget, as the driver treats them.
      Effect.sleep(
        connectionRoutes(yield* Ref.get(currentEntry)).reduce(
          (total, route) =>
            Duration.sum(
              total,
              isLoopbackRoute(route) ? loopbackEstablishmentTimeout : establishmentTimeout,
            ),
          Duration.zero,
        ),
      ).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            // A busy relay peer can take the whole setup budget to send its
            // first config. Give an already open socket one more window instead
            // of restarting the subscription. Only session.ready admits the peer.
            const current = yield* SubscriptionRef.get(state);
            const route = yield* SubscriptionRef.get(prepared);
            if (
              current.stage === "synchronizing" &&
              Option.isSome(route) &&
              route.value.target._tag === "RelayConnectionTarget"
            ) {
              yield* Effect.sleep("30 seconds");
            }
          }),
        ),
        Effect.as<EstablishmentEvent>({ _tag: "TimedOut" }),
      ),
    ]);

    if (establishment._tag === "Interrupted") {
      return {
        _tag: "Interrupted",
        established: false,
        stable: false,
        resetRetry: establishment.resetRetry,
      } satisfies AttemptOutcome;
    }
    if (establishment._tag === "TimedOut") {
      return {
        _tag: "Failure",
        established: false,
        stable: false,
        failure: {
          error: new ConnectionTransientError({
            reason: "timeout",
            detail: setupTimeoutDetail,
          }),
          attemptSpan: Option.none(),
        },
      } satisfies AttemptOutcome;
    }
    if (Exit.isFailure(establishment.exit)) {
      const isUnexpectedDefect =
        !Cause.hasInterruptsOnly(establishment.exit.cause) &&
        !establishment.exit.cause.reasons.some(Cause.isFailReason);
      const outcome = failureFromExit(target, establishment.exit, false, false);
      if (isUnexpectedDefect) {
        const defect = establishment.exit.cause.reasons.find(Cause.isDieReason)?.defect;
        yield* Effect.logError("Connection attempt failed with an unexpected defect.").pipe(
          Effect.annotateLogs({
            "environment.id": target.environmentId,
            "environment.label": target.label,
            "cause.reason_count": establishment.exit.cause.reasons.length,
            ...safeErrorLogAttributes(defect),
          }),
        );
      }
      return outcome;
    }

    const active = establishment.exit.value;
    if (Option.isSome(switchingTo)) {
      const landed = connectionRouteId(active.lease.prepared.target);
      if (landed !== switchingTo.value) {
        const until =
          (yield* Clock.monotonicTimeNanos) + BigInt(BETTER_ROUTE_COOLDOWN_MS) * 1_000_000n;
        yield* Ref.update(routeCooldowns, (current) =>
          new Map(current).set(switchingTo.value, until),
        );
      }
    }
    const currentIntent = yield* Ref.get(intent);
    const loopback = yield* leaseIsLoopback(active.lease);
    if (
      !currentIntent.desired ||
      (currentIntent.network === "offline" && !ignoreOffline && !loopback)
    ) {
      return {
        _tag: "Interrupted",
        established: false,
        stable: false,
        resetRetry: false,
      } satisfies AttemptOutcome;
    }

    const stableAfterMs = loopback ? LOOPBACK_BACKOFF_RESET_AFTER_MS : BACKOFF_RESET_AFTER_MS;
    const connectedAt = yield* Clock.currentTimeMillis;
    yield* setOption(prepared, Option.some(active.lease.prepared));
    yield* setOption(session, Option.some(active.lease.session));
    // Connected with a fresh credential: requests held back by an earlier refusal may try again.
    clearEnvironmentRequestCooldown(active.lease.prepared.environmentId);
    if (options?.learnRoutes !== undefined) {
      yield* learnRoutesFrom(options.learnRoutes, active.lease).pipe(Effect.forkScoped);
    }
    if (options?.lastConnected !== undefined) {
      // Kept fresh while the session lasts: closing the app can skip the write
      // at its end, and a session older than the window would lose the cap.
      yield* Effect.sleep(LAST_CONNECTED_REFRESH).pipe(
        Effect.andThen(Clock.currentTimeMillis),
        Effect.flatMap(rememberLastConnected),
        Effect.forever,
        Effect.forkScoped,
      );
    }
    yield* setState({
      desired: true,
      network: currentIntent.network,
      phase: "connected",
      stage: null,
      attempt,
      generation,
      lastFailure: null,
      retryAt: null,
    });

    const connectedExit = yield* Effect.raceFirst(
      active.lease.session.closed.pipe(
        Effect.mapError((error): TracedAttemptFailure => ({
          error,
          attemptSpan: active.attemptSpan,
        })),
      ),
      monitorConnectedLease(active.lease).pipe(
        Effect.mapError((error): TracedAttemptFailure => ({
          error,
          attemptSpan: active.attemptSpan,
        })),
      ),
    ).pipe(exitUnlessInterrupted);
    const endedAt = yield* Clock.currentTimeMillis;
    const connectedForMs = endedAt - connectedAt;
    // The session is gone from here on, whatever state is published next.
    yield* Ref.update(reach, (previous) => ({
      ...previous,
      lastConnectedAt: endedAt,
      lostAt: endedAt,
    }));
    yield* rememberLastConnected(endedAt);
    if (Exit.isSuccess(connectedExit)) {
      return {
        _tag: "Interrupted",
        established: true,
        stable: connectedForMs >= stableAfterMs,
        resetRetry: connectedExit.value,
      } satisfies AttemptOutcome;
    }
    const outcome = failureFromExit(target, connectedExit, true, connectedForMs >= stableAfterMs);
    if (outcome._tag === "Failure") {
      // A live session ending is otherwise invisible in the client trace, so
      // record why, and how long it lasted, as its own root span.
      yield* Effect.void.pipe(
        Effect.withSpan("EnvironmentSupervisor.connectionLost", {
          root: true,
          attributes: {
            "environment.id": target.environmentId,
            "environment.label": target.label,
            "environment.target.kind": target._tag,
            "connection.connected_ms": connectedForMs,
            "connection.failure.reason": outcome.failure.error.reason,
            "connection.failure.detail": outcome.failure.error.detail,
          },
        }),
      );
    }
    return outcome;
  }, Effect.ensuring(clearLease));

  // Waits out a retry delay and returns whether the ladder restarts. Any
  // signal that ends the wait starts the next attempt at once.
  //
  // A window taking focus or coming back (`isFocusWakeup`) is not news about
  // the machine: on its own it never ends the wait for a machine that keeps
  // failing, and never restarts the ladder, or every focus would send one
  // attempt to each unreachable machine and keep their waits at a few
  // seconds (1902: 158 of 163 attempts failed in 36 minutes). Only this
  // machine's own server is retried at once, as before. A machine connected
  // in the last 30 minutes is most likely back soon, so focus brings its
  // next attempt forward to {@link FOCUS_RETRY_FLOOR_MS} after its latest
  // failure. A machine that said how long to wait (`retryAfterMs`) is not
  // asked again sooner because a window took focus.
  const waitForRetrySignal = Effect.fnUntraced(function* (
    delayMs: number,
    options: {
      readonly ignoreFocus: boolean;
      readonly loopback: boolean;
      readonly connectedRecently: boolean;
      /** Publishes the wall-clock time of the next attempt when focus brings it forward. */
      readonly retryAtChanged: (retryAt: number) => Effect.Effect<void>;
    },
  ) {
    // Monotonic milliseconds, so a wall-clock correction during the wait
    // cannot stretch or shorten it.
    const monotonicMillis = Clock.monotonicTimeNanos.pipe(
      Effect.map((nanos) => Number(nanos / 1_000_000n)),
    );
    const failedAt = yield* monotonicMillis;
    let deadline = failedAt + delayMs;
    for (;;) {
      const remaining = Math.max(0, deadline - (yield* monotonicMillis));
      // @effect-diagnostics-next-line raceFirstWithSleepToTimeout:off - the sleep is the retry delay, not a timeout around the signal
      const next = yield* Effect.raceFirst(
        Effect.sleep(remaining).pipe(Effect.as(undefined)),
        Queue.take(signals),
      );
      if (next === undefined) return false;
      switch (next._tag) {
        case "Wakeup": {
          if (ConnectionWakeups.isLocalBackendWakeup(next.reason) && !options.loopback) break;
          if (ConnectionWakeups.isFocusWakeup(next.reason)) {
            if (options.ignoreFocus) break;
            if (options.loopback) return true;
            if (options.connectedRecently) {
              const stagger = Math.round((yield* Random.next) * FOCUS_RETRY_STAGGER_MS);
              const now = yield* monotonicMillis;
              const earliest = Math.max(failedAt + FOCUS_RETRY_FLOOR_MS, now);
              if (earliest + stagger < deadline) {
                deadline = earliest + stagger;
                yield* options.retryAtChanged((yield* Clock.currentTimeMillis) + deadline - now);
              }
            }
            break;
          }
          // A page showing the machine offline asked: try now, on the same rung.
          if (ConnectionWakeups.isRetryRequest(next.reason)) {
            if (options.ignoreFocus) break;
            return false;
          }
          return ConnectionWakeups.resetsRetryBackoff(next.reason);
        }
        case "ConnectRequested":
        case "DisconnectRequested":
        case "RetryRequested":
        case "NetworkChanged":
          return false;
        case "BetterRouteAvailable":
          break;
      }
    }
  });

  // A better route only matters to a live session, and a retry hint only cuts
  // short a backoff, so idle, offline and blocked states ignore both.
  // A restarted backend on this machine wakes only a loopback connection that
  // it blocked: the refusal may have come from the backend as it stopped or
  // started, and one fresh attempt tells. An idle or offline state ignores it.
  const waitForSignalWith = (localBackendWakes: boolean) =>
    Queue.take(signals).pipe(
      Effect.repeat({
        while: (next) =>
          next._tag === "BetterRouteAvailable" ||
          (next._tag === "Wakeup" &&
            (next.reason === "retry-hint" ||
              ConnectionWakeups.isRetryRequest(next.reason) ||
              (ConnectionWakeups.isLocalBackendWakeup(next.reason) && !localBackendWakes))),
      }),
      Effect.map(
        (next) => next._tag === "Wakeup" && ConnectionWakeups.resetsRetryBackoff(next.reason),
      ),
    );
  const waitForSignal = waitForSignalWith(false);

  const run = Effect.fnUntraced(function* () {
    let failureCount = 0;
    let generation = 0;
    let latestFailure: ConnectionAttemptError | null = null;
    let pendingRetry = Option.none<PendingRetryTrace>();
    const resetRetryLadder = () => {
      failureCount = 0;
      pendingRetry = Option.none();
    };
    // Set after a long resume ends an attempt or a session. The fresh attempt
    // runs even while the network reports offline: the report is often wrong,
    // and the replaced session must not leave the client offline.
    let replacing = false;

    for (;;) {
      if (yield* Ref.getAndSet(resetRetryState, false)) {
        failureCount = 0;
        latestFailure = null;
        pendingRetry = Option.none();
      }
      const currentIntent = yield* Ref.get(intent);
      if (!currentIntent.desired) {
        resetRetryLadder();
        latestFailure = null;
        yield* clearLease;
        yield* setState(availableState(currentIntent, generation));
        yield* waitForSignal;
        continue;
      }
      // A server on this machine needs no network, so an offline report does
      // not park its connection.
      if (currentIntent.network === "offline" && !replacing && !(yield* prefersLoopback)) {
        yield* clearLease;
        yield* setState(offlineState(currentIntent, generation, failureCount + 1, latestFailure));
        const applicationActivated = yield* waitForSignal;
        if (applicationActivated) {
          resetRetryLadder();
        }
        continue;
      }

      const attempt = failureCount + 1;
      const nextGeneration = generation + 1;
      const outcome: AttemptOutcome = yield* Effect.scoped(
        runAttempt(attempt, nextGeneration, latestFailure, pendingRetry, replacing),
      );
      replacing = false;
      // Consumed on every iteration so a stale marker can never leak into a
      // later, unrelated failure.
      const failedProbe = yield* Ref.getAndSet(probeUnanswered, false);
      if (outcome.established) {
        generation = nextGeneration;
        if (outcome.stable) {
          resetRetryLadder();
          latestFailure = null;
        }
      }
      if (outcome._tag === "Interrupted") {
        if (outcome.resetRetry) {
          resetRetryLadder();
          replacing = true;
        }
        continue;
      }

      const attemptSpan: Option.Option<Tracer.Span> = outcome.failure.attemptSpan;
      const error: ConnectionAttemptError = outcome.failure.error;
      latestFailure = error;
      if (error._tag === "ConnectionBlockedError") {
        const blockedIntent = yield* Ref.get(intent);
        yield* setState({
          desired: blockedIntent.desired,
          network: blockedIntent.network,
          phase: "blocked",
          stage: null,
          attempt,
          generation,
          lastFailure: error,
          retryAt: null,
        });
        const applicationActivated = yield* waitForSignalWith(yield* prefersLoopback);
        if (applicationActivated) {
          resetRetryLadder();
        }
        continue;
      }

      if (failedProbe) {
        // A probe found a dead transport, or the transport closed while a probe
        // waited for an answer (the user returned to the app, asked to retry,
        // or the network changed), so reconnect immediately instead
        // of sleeping the first backoff rung. Only this first attempt skips the
        // ladder; if it fails too, normal backoff resumes.
        resetRetryLadder();
        yield* setState(connectingState(yield* Ref.get(intent), generation, 1, error));
        continue;
      }

      failureCount += 1;
      const lastConnectedAt = (yield* Ref.get(reach)).lastConnectedAt ?? rememberedLastConnectedAt;
      // A device waiting for approval asks again on a steady beat, so it gets
      // in within seconds of the owner typing its code (1327).
      const waitingForApproval =
        error._tag === "ConnectionTransientError" && error.deviceApprovalCode !== undefined;
      const delayMs = waitingForApproval
        ? retryAfterFloorMs(error)
        : Math.max(
            retryDelayMs(
              failureCount - 1,
              yield* Random.next,
              retryMaxDelayMs(
                yield* prefersLoopback,
                error,
                lastConnectedAt === null
                  ? null
                  : (yield* Clock.currentTimeMillis) - lastConnectedAt,
              ),
            ),
            retryAfterFloorMs(error),
          );
      pendingRetry = Option.map(attemptSpan, (previousAttempt) => ({
        previousAttempt,
        failureCount,
        delayMs,
        reason: error.reason,
      }));
      const failedIntent = yield* Ref.get(intent);
      const failedAt = yield* Clock.currentTimeMillis;
      const backoffState = {
        desired: failedIntent.desired,
        network: failedIntent.network,
        phase: "backoff",
        stage: null,
        attempt,
        generation,
        lastFailure: error,
        retryAt: failedAt + delayMs,
      } as const;
      yield* setState(backoffState);
      const applicationActivated = yield* waitForRetrySignal(delayMs, {
        ignoreFocus: retryAfterFloorMs(error) > 0,
        loopback: yield* prefersLoopback,
        connectedRecently:
          lastConnectedAt !== null && failedAt - lastConnectedAt < RECENT_CONNECTION_WINDOW_MS,
        retryAtChanged: (retryAt) => setState({ ...backoffState, retryAt }),
      });
      if (applicationActivated) {
        resetRetryLadder();
      }
    }
  });

  yield* connectivity.changes.pipe(
    Stream.runForEach((network) =>
      Ref.modify(intent, (current) =>
        current.network === network ? [false, current] : ([true, { ...current, network }] as const),
      ).pipe(
        Effect.flatMap((changed) =>
          changed
            ? (network === "offline" ? Effect.void : forgetSilentRoutes).pipe(
                Effect.andThen(signal({ _tag: "NetworkChanged", network })),
              )
            : Effect.void,
        ),
      ),
    ),
    Effect.forkScoped,
  );
  yield* wakeups.changes.pipe(
    Stream.runForEach((reason) =>
      // A long suspension can hide a network change the platform never reported.
      (reason === "network-changed" || reason === "application-active-reconnect"
        ? forgetSilentRoutes
        : Effect.void
      ).pipe(Effect.andThen(signal({ _tag: "Wakeup", reason }))),
    ),
    Effect.forkScoped,
  );
  yield* Queue.take(betterRouteChecks).pipe(
    Effect.flatMap(checkBetterRoutes),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* run().pipe(Effect.forkScoped);

  const connect = Ref.update(intent, (current) => ({
    ...current,
    desired: true,
  })).pipe(
    Effect.andThen(signal({ _tag: "ConnectRequested" })),
    Effect.withSpan("EnvironmentSupervisor.connect"),
  );

  const disconnect = Ref.update(intent, (current) => ({
    ...current,
    desired: false,
  })).pipe(
    Effect.andThen(signal({ _tag: "DisconnectRequested" })),
    Effect.withSpan("EnvironmentSupervisor.disconnect"),
  );

  const retryNow = Ref.set(resetRetryState, true).pipe(
    Effect.andThen(signal({ _tag: "RetryRequested" })),
    Effect.withSpan("EnvironmentSupervisor.retryNow"),
  );

  yield* Effect.addFinalizer(() => Queue.shutdown(signals).pipe(Effect.andThen(clearLease)));

  return EnvironmentSupervisor.of({
    target,
    thisMachine: initiallyLoopback,
    state,
    session,
    prepared,
    connect,
    disconnect,
    retryNow,
  });
});
