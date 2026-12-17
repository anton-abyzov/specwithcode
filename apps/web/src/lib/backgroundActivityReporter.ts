import { EnvironmentRegistry } from "@specweave-studio/client-runtime/connection";
import {
  EnvironmentRpcSubscriptionObserver,
  request,
  type EnvironmentRpcSubscriptionObservation,
} from "@specweave-studio/client-runtime/rpc";
import {
  type BackgroundScope,
  type ClientActivityReportInput,
  type EnvironmentId,
  ProviderInstanceId,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { isArtifactAppWindow, isProjectWindow, isScreenViewerWindow } from "./projectWindow";
import { randomUUID } from "./utils";

const CLIENT_ID_STORAGE_KEY = "specweave-studio.backgroundActivity.clientId";
const WINDOW_ID_STORAGE_KEY = "specweave-studio.backgroundActivity.windowId";
// The server rejects a longer client id.
const CLIENT_ID_MAX_LENGTH = 128;
export const REPORT_INTERVAL_MS = 25_000;
const LEASE_TTL_MS = 45_000;
const RECENT_INTERACTION_WINDOW_MS = LEASE_TTL_MS;
const BASELINE_SCOPES: ReadonlyArray<BackgroundScope> = [{ type: "provider-status" }];

interface RetainedScope {
  readonly environmentId: EnvironmentId;
  readonly scope: BackgroundScope;
  refCount: number;
}

const retainedScopes = new Map<string, RetainedScope>();
const retainedScopeListeners = new Set<() => void>();

function notifyRetainedScopesChanged(): void {
  for (const listener of retainedScopeListeners) {
    try {
      listener();
    } catch {
      // A failing observer must not corrupt retained-scope lifetime.
    }
  }
}

function stableScopeKey(environmentId: EnvironmentId, scope: BackgroundScope): string {
  switch (scope.type) {
    case "server-config":
    case "diagnostics":
      return JSON.stringify([environmentId, scope.type]);
    case "provider-status":
      return JSON.stringify([environmentId, scope.type, scope.instanceId ?? null]);
    case "vcs-status":
    case "git-refs":
      return JSON.stringify([environmentId, scope.type, scope.cwd]);
    case "thread":
      return JSON.stringify([environmentId, scope.type, scope.threadId]);
  }
}

function getStoredClientId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing) return existing;
    const next = randomUUID();
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return "ephemeral-browser-client";
  }
}

let fallbackWindowId: string | undefined;

/** Session storage keeps the id across a reload of the same window. */
function getWindowId(): string {
  try {
    const existing = window.sessionStorage.getItem(WINDOW_ID_STORAGE_KEY);
    if (existing) return existing;
    const next = randomUUID();
    window.sessionStorage.setItem(WINDOW_ID_STORAGE_KEY, next);
    return next;
  } catch {
    fallbackWindowId ??= randomUUID();
    return fallbackWindowId;
  }
}

/**
 * Desktop windows share local storage, so they share the stored client id. A
 * project window or installed-page window adds its own suffix so its background report can never stand
 * in for the focused main window's. The main window and the browser keep the
 * stored id unchanged.
 */
export function backgroundActivityClientId(): string {
  const storedClientId = getStoredClientId();
  if (!isProjectWindow() && !isArtifactAppWindow() && !isScreenViewerWindow())
    return storedClientId;
  const suffix = `:${getWindowId()}`.slice(0, CLIENT_ID_MAX_LENGTH - 1);
  return `${storedClientId.slice(0, CLIENT_ID_MAX_LENGTH - suffix.length)}${suffix}`;
}

/**
 * The app a client id belongs to: a project window's id without its window
 * suffix, so any window of one app counts as that app.
 */
export function appClientId(clientId: string): string {
  const separator = clientId.indexOf(":");
  return separator === -1 ? clientId : clientId.slice(0, separator);
}

function resolveClientKind(): ClientActivityReportInput["clientKind"] {
  return window.desktopBridge ? "desktop-renderer" : "web";
}

export function wasRecentlyInteracted(lastInteractionAtMs: number, observedAtMs: number): boolean {
  return (
    lastInteractionAtMs <= observedAtMs &&
    observedAtMs - lastInteractionAtMs <= RECENT_INTERACTION_WINDOW_MS
  );
}

/** The last real pointer, key, wheel or touch event in this window; null before the first one. */
let lastRealInteractionAtMs: number | null = null;

/** Records real input in this window. Passing null forgets it. */
export function noteRealInteraction(atMs: number | null): void {
  lastRealInteractionAtMs = atMs;
}

/**
 * Whether this window had real input a moment ago, so the person is at it now.
 * A window that is only focused says nothing: an app left in front on a
 * computer nobody is at is focused too.
 */
export function interactedRecentlyHere(nowMs: number = Date.now()): boolean {
  return lastRealInteractionAtMs !== null && wasRecentlyInteracted(lastRealInteractionAtMs, nowMs);
}

/** This app's own machine: the primary entry, when the catalog has one. */
export function hostEnvironmentIdOf(
  entries: ReadonlyMap<EnvironmentId, { readonly target: { readonly _tag: string } }>,
): EnvironmentId | null {
  for (const [environmentId, entry] of entries) {
    if (entry.target._tag === "PrimaryConnectionTarget") return environmentId;
  }
  return null;
}

export function createActivityReport(
  environmentId: EnvironmentId,
  lastInteractionAtMs: number,
  observedAtMs: number,
  presence: {
    /** The last real pointer, key, wheel or touch event; null before the first one. */
    readonly lastUserInteractionAtMs: number | null;
    readonly hostEnvironmentId: EnvironmentId | null;
  } = { lastUserInteractionAtMs: null, hostEnvironmentId: null },
): ClientActivityReportInput {
  const scopes = [...BASELINE_SCOPES];
  for (const entry of retainedScopes.values()) {
    if (entry.environmentId === environmentId) {
      scopes.push(entry.scope);
    }
  }
  return {
    environmentId,
    clientId: backgroundActivityClientId(),
    clientKind: resolveClientKind(),
    visible: document.visibilityState === "visible",
    focused: document.hasFocus(),
    recentlyInteracted: wasRecentlyInteracted(lastInteractionAtMs, observedAtMs),
    appState: document.visibilityState === "visible" ? "active" : "background",
    scopes,
    ttlMs: LEASE_TTL_MS,
    observedAt: DateTime.makeUnsafe(observedAtMs),
    ...(presence.lastUserInteractionAtMs === null
      ? {}
      : { lastInteractionAt: DateTime.makeUnsafe(presence.lastUserInteractionAtMs) }),
    ...(presence.hostEnvironmentId === null
      ? {}
      : { hostEnvironmentId: presence.hostEnvironmentId }),
  };
}

/**
 * How long a report identical to the last one sent to a machine is not sent
 * again. Well under the 25 s renewal tick, so the tick always renews the
 * 45 s lease; it only drops repeats from a burst (a window losing and
 * regaining focus, a scope dropped and taken again) (1902).
 */
export const ACTIVITY_REPORT_REPEAT_MS = 10_000;
/** The longest a report waits for the page to go idle after a focus change. */
export const ACTIVITY_REPORT_IDLE_TIMEOUT_MS = 1_000;

/**
 * Everything a report says except when it was made. The last input time moves
 * on every pointer move and key, so only whether there was any counts: a
 * newer time goes out with the next report that is sent anyway (1902).
 */
export function activityReportFingerprint(report: ClientActivityReportInput): string {
  const { observedAt: _observedAt, lastInteractionAt, ...said } = report;
  return JSON.stringify({ ...said, interacted: lastInteractionAt !== undefined });
}

/**
 * Remembers what each machine last accepted, so an identical report can wait for the tick.
 *
 * Event reports and renewal ticks run on separate fibers, so two sends to one
 * machine can be in flight together. `begin` numbers each send; only the
 * latest one started may record its outcome, so a slower older send can never
 * overwrite what a newer one said (1902).
 */
export function createActivityReportDeduper(repeatMs: number = ACTIVITY_REPORT_REPEAT_MS) {
  const accepted = new Map<
    EnvironmentId,
    { readonly fingerprint: string; readonly atMs: number }
  >();
  const latestSend = new Map<EnvironmentId, number>();
  let sends = 0;
  return {
    shouldSend(
      environmentId: EnvironmentId,
      report: ClientActivityReportInput,
      nowMs: number,
    ): boolean {
      const last = accepted.get(environmentId);
      return (
        last === undefined ||
        nowMs - last.atMs >= repeatMs ||
        nowMs < last.atMs ||
        last.fingerprint !== activityReportFingerprint(report)
      );
    },
    /** Starts a send; pass the returned number to `accepted` or `forget`. */
    begin(environmentId: EnvironmentId): number {
      sends += 1;
      // A blur may still be in flight when focus returns. The previously
      // accepted focus no longer tells us what the server will see.
      accepted.delete(environmentId);
      latestSend.set(environmentId, sends);
      return sends;
    },
    accepted(
      environmentId: EnvironmentId,
      report: ClientActivityReportInput,
      nowMs: number,
      send: number,
    ): void {
      if (latestSend.get(environmentId) !== send) return;
      accepted.set(environmentId, {
        fingerprint: activityReportFingerprint(report),
        atMs: nowMs,
      });
    },
    forget(environmentId: EnvironmentId, send: number): void {
      if (latestSend.get(environmentId) !== send) return;
      accepted.delete(environmentId);
    },
  };
}

/**
 * The longest one machine's report may take. A machine whose connection
 * stalls must not hold the others' renewals past their 45 s lease (1902).
 */
export const ACTIVITY_REPORT_SEND_TIMEOUT_MS = 10_000;

/**
 * Sends the activity reports. `renewal` is the lease tick: it always sends,
 * so a skipped repeat can never stretch the gap between accepted reports past
 * the tick. Each machine's send is bounded on its own, and `renewals` ticks
 * every 25 s whatever the sends are doing.
 */
export function makeActivityReports<E>(options: {
  /** The reports to send now, one per machine. */
  readonly reports: (
    observedAtMs: number,
  ) => Effect.Effect<ReadonlyArray<readonly [EnvironmentId, ClientActivityReportInput]>>;
  readonly send: (
    environmentId: EnvironmentId,
    report: ClientActivityReportInput,
  ) => Effect.Effect<unknown, E>;
  /** Waits before a report reads the page state. */
  readonly beforeReport?: Effect.Effect<void>;
}) {
  const deduper = createActivityReportDeduper();
  const report = (renewal: boolean) =>
    Effect.gen(function* () {
      if (options.beforeReport !== undefined) yield* options.beforeReport;
      const observedAtMs = yield* Clock.currentTimeMillis;
      const inputs = yield* options.reports(observedAtMs);
      yield* Effect.forEach(
        inputs,
        ([environmentId, input]) => {
          if (!renewal && !deduper.shouldSend(environmentId, input, observedAtMs))
            return Effect.void;
          const send = deduper.begin(environmentId);
          return options.send(environmentId, input).pipe(
            Effect.timeout(ACTIVITY_REPORT_SEND_TIMEOUT_MS),
            // Only a report the machine took counts; a failed one goes again next time.
            Effect.tap(() =>
              Effect.sync(() => deduper.accepted(environmentId, input, observedAtMs, send)),
            ),
            Effect.tapError(() => Effect.sync(() => deduper.forget(environmentId, send))),
            Effect.ignore,
          );
        },
        { concurrency: "unbounded", discard: true },
      );
    }).pipe(Effect.withSpan("web.backgroundActivity.report"));
  // Each tick starts its report and moves on: no send, however slow, pushes
  // the next tick back, and the timeout keeps ticks from piling up.
  const renewals = Effect.forkChild(report(true)).pipe(
    Effect.repeat(Schedule.spaced(`${REPORT_INTERVAL_MS} millis`)),
  );
  return { report, renewals };
}

/**
 * Resumes once the page has a free moment, or after `timeoutMs`, so a report
 * does not take the main thread in the frames a window comes back.
 */
function untilIdle(timeoutMs: number): Effect.Effect<void> {
  if (typeof requestIdleCallback !== "function") return Effect.yieldNow;
  return Effect.callback<void>((resume) => {
    const handle = requestIdleCallback(() => resume(Effect.void), { timeout: timeoutMs });
    return Effect.sync(() => cancelIdleCallback(handle));
  });
}

function scopeForSubscription(
  observation: EnvironmentRpcSubscriptionObservation,
): BackgroundScope | null {
  if (observation.method === WS_METHODS.subscribeResourceTelemetry) {
    return { type: "diagnostics" };
  }
  if (observation.method === WS_METHODS.providerAuthSubscribe) {
    // An agent's sign-in state is on screen: its machine may look again sooner.
    const instanceId = (observation.input as { readonly instanceId?: unknown }).instanceId;
    if (typeof instanceId !== "string" || instanceId.trim().length === 0) return null;
    try {
      return { type: "provider-status", instanceId: ProviderInstanceId.make(instanceId) };
    } catch {
      // Not an agent id this app can name: nothing to hold a scope for.
      return null;
    }
  }
  if (observation.method !== WS_METHODS.subscribeVcsStatus) {
    return null;
  }
  const input = observation.input as { readonly cwd?: unknown; readonly includeRemote?: unknown };
  if (input.includeRemote === false) return null;
  return typeof input.cwd === "string" ? { type: "vcs-status", cwd: input.cwd } : null;
}

function retainBackgroundScope(environmentId: EnvironmentId, scope: BackgroundScope): () => void {
  const key = stableScopeKey(environmentId, scope);
  const existing = retainedScopes.get(key);
  if (existing) {
    existing.refCount += 1;
  } else {
    retainedScopes.set(key, { environmentId, scope, refCount: 1 });
    notifyRetainedScopesChanged();
  }

  return () => {
    const current = retainedScopes.get(key);
    if (!current) return;
    current.refCount -= 1;
    if (current.refCount <= 0) {
      retainedScopes.delete(key);
      notifyRetainedScopesChanged();
    }
  };
}

export function observeBackgroundActivitySubscription(
  observation: EnvironmentRpcSubscriptionObservation,
): Effect.Effect<Effect.Effect<void>> {
  const scope = scopeForSubscription(observation);
  if (scope === null) {
    return Effect.succeed(Effect.void);
  }
  return Effect.sync(() => {
    const release = retainBackgroundScope(observation.environmentId as EnvironmentId, scope);
    return Effect.sync(release);
  });
}

export function retainedBackgroundScopes(
  environmentId: EnvironmentId,
): ReadonlyArray<BackgroundScope> {
  return Array.from(retainedScopes.values(), (entry) =>
    entry.environmentId === environmentId ? entry.scope : null,
  ).filter((scope): scope is BackgroundScope => scope !== null);
}

export const layerObserver = Layer.succeed(
  EnvironmentRpcSubscriptionObserver,
  EnvironmentRpcSubscriptionObserver.of({
    observe: observeBackgroundActivitySubscription,
  }),
);

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const clock = yield* Clock.Clock;
    const reportRequests = yield* Queue.sliding<void>(1);
    const requestReport = () => Queue.offerUnsafe(reportRequests, undefined);
    let lastInteractionAtMs = clock.currentTimeMillisUnsafe();
    // Opening the app is not an interaction: the server elects the notification
    // device from real input only.
    let lastUserInteractionAtMs: number | null = null;
    const recordInteraction = () => {
      const observedAtMs = clock.currentTimeMillisUnsafe();
      const wasRecent = wasRecentlyInteracted(lastInteractionAtMs, observedAtMs);
      lastInteractionAtMs = observedAtMs;
      lastUserInteractionAtMs = observedAtMs;
      noteRealInteraction(observedAtMs);
      if (!wasRecent) {
        requestReport();
      }
    };
    const passiveListenerOptions = { passive: true } as const;

    const { report, renewals } = makeActivityReports({
      // A hidden window has no frames to protect, and its idle callbacks may be throttled.
      beforeReport: Effect.suspend(() =>
        document.visibilityState === "visible"
          ? untilIdle(ACTIVITY_REPORT_IDLE_TIMEOUT_MS)
          : Effect.void,
      ),
      reports: (observedAtMs) =>
        SubscriptionRef.get(registry.entries).pipe(
          Effect.map((entries) => {
            const hostEnvironmentId = hostEnvironmentIdOf(entries);
            return Array.from(
              entries.keys(),
              (environmentId) =>
                [
                  environmentId,
                  createActivityReport(environmentId, lastInteractionAtMs, observedAtMs, {
                    lastUserInteractionAtMs,
                    hostEnvironmentId,
                  }),
                ] as const,
            );
          }),
        ),
      send: (environmentId, input) =>
        registry.run(environmentId, request(WS_METHODS.serverReportClientActivity, input)),
    });

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        retainedScopeListeners.add(requestReport);
        document.addEventListener("visibilitychange", requestReport);
        window.addEventListener("focus", requestReport);
        window.addEventListener("blur", requestReport);
        window.addEventListener("online", requestReport);
        window.addEventListener("pointermove", recordInteraction);
        window.addEventListener("keydown", recordInteraction);
        window.addEventListener("wheel", recordInteraction, passiveListenerOptions);
        window.addEventListener("touchstart", recordInteraction, passiveListenerOptions);
      }),
      () =>
        Effect.sync(() => {
          retainedScopeListeners.delete(requestReport);
          document.removeEventListener("visibilitychange", requestReport);
          window.removeEventListener("focus", requestReport);
          window.removeEventListener("blur", requestReport);
          window.removeEventListener("online", requestReport);
          window.removeEventListener("pointermove", recordInteraction);
          window.removeEventListener("keydown", recordInteraction);
          window.removeEventListener("wheel", recordInteraction);
          window.removeEventListener("touchstart", recordInteraction);
        }),
    );

    yield* SubscriptionRef.changes(registry.entries).pipe(
      Stream.runForEach(() => Effect.sync(requestReport)),
      Effect.forkScoped,
    );
    yield* Stream.fromQueue(reportRequests).pipe(
      Stream.debounce("250 millis"),
      Stream.runForEach(() => report(false)),
      Effect.forkScoped,
    );
    yield* Effect.forkScoped(renewals);
  }),
);
