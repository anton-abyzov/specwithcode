import { EnvironmentId } from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ClientCapabilities from "../platform/capabilities.ts";
import {
  type BearerConnectionRegistration,
  type ConnectionCatalogEntry,
  type ConnectionCredential,
  type ConnectionProfile,
  type ConnectionRegistration,
  type ConnectionRoute,
  type PlatformConnectionRegistration,
  type PrimaryConnectionRegistration,
  SshConnectionProfile,
  connectionRegistrationCatalogEntry,
} from "./catalog.ts";
import {
  accountOwnersChanged,
  cancelPendingSave,
  finishPendingSave,
  planAccountOwners,
  settlePendingSaves,
} from "./accountOwners.ts";
import { makeOwnerMemory, makeOwnerSaves, savedFingerprints } from "./registryOwnerSaves.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import * as Connectivity from "./connectivity.ts";
import type {
  ConnectionAttemptError,
  ConnectionTarget,
  NetworkStatus,
  PersistedConnectionTarget,
  SupervisorConnectionState,
} from "./model.ts";
import { ConnectionBlockedError } from "./model.ts";
import * as Persistence from "../platform/persistence.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionDriver from "./driver.ts";
import * as ConnectionWakeups from "./wakeups.ts";
import {
  GitHubRoutingPermissions,
  gitHubRoutingConnectionKey,
} from "./githubRoutingPermissions.ts";
import {
  RELAY_ROUTE_ID,
  connectionRouteId,
  connectionRoutes,
  entryWithRoutes,
  findRouteToSameAddress,
  isLearned,
  mergeLearnedRoutes,
  routesAfterRemoving,
  upsertRoute,
} from "./routes.ts";

const isSshConnectionProfile = Schema.is(SshConnectionProfile);

function unsupportedState(
  entry: ConnectionCatalogEntry,
): Pick<ConnectionCatalogEntry, "unsupportedReason" | "serverUpdateRequired"> {
  return {
    ...(entry.unsupportedReason === undefined
      ? {}
      : { unsupportedReason: entry.unsupportedReason }),
    ...(entry.serverUpdateRequired === true ? { serverUpdateRequired: true } : {}),
  };
}

export class EnvironmentNotRegisteredError extends Schema.TaggedError<EnvironmentNotRegisteredError>()(
  "EnvironmentNotRegisteredError",
  {
    environmentId: EnvironmentId,
  },
) {
  override get message(): string {
    return `Environment ${this.environmentId} is not registered.`;
  }
}

export class PlatformEnvironmentRemovalError extends Schema.TaggedError<PlatformEnvironmentRemovalError>()(
  "PlatformEnvironmentRemovalError",
  {
    environmentId: EnvironmentId,
  },
) {
  override get message(): string {
    return `Platform-managed environment ${this.environmentId} cannot be removed.`;
  }
}

export class EnvironmentRegistry extends Context.Service<
  EnvironmentRegistry,
  {
    readonly entries: SubscriptionRef.SubscriptionRef<
      ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>
    >;
    readonly networkStatus: SubscriptionRef.SubscriptionRef<NetworkStatus>;
    readonly start: Effect.Effect<void>;
    /**
     * Changes nothing when the environment is platform-managed, since the host owns that entry.
     * With `knownAddressOnly`, it fails like `assertKnownAddress`, checked under the
     * environment's lease.
     */
    readonly register: (
      registration: ConnectionRegistration,
      options?: {
        readonly knownAddressOnly?: boolean;
        /**
         * The Connect account the save was started for (null: signed out).
         * Checked under the lease: once the account has changed, nothing is
         * saved, so a late answer for the account that left is never kept.
         */
        readonly forAccount?: string | null;
      },
    ) => Effect.Effect<void, Persistence.ConnectionPersistenceError | ConnectionBlockedError>;
    /** The settled Connect account (null: signed out; undefined: not known yet). */
    readonly accountScope: SubscriptionRef.SubscriptionRef<string | null | undefined>;
    /**
     * Records the settled Connect account (1434, D-01). Machines saved under
     * the account that left are forgotten on this client only, each under its
     * lease after checking the account again; nothing on the machines changes.
     */
    readonly setAccount: (account: string | null) => Effect.Effect<void>;
    /**
     * Fails when the route would add a new address to a saved user environment. Pairing that does
     * not target an environment checks this, because the server reports its own environment id.
     */
    readonly assertKnownAddress: (
      route: ConnectionRoute,
    ) => Effect.Effect<void, ConnectionBlockedError>;
    readonly registerPlatform: (registration: PrimaryConnectionRegistration) => Effect.Effect<void>;
    readonly reconcilePlatform: (
      registrations: ReadonlyArray<PlatformConnectionRegistration>,
    ) => Effect.Effect<void>;
    /**
     * Forgets a saved environment on this client. `keepRemote` leaves anything
     * running on the other host alone (a managed SSH server keeps running); only
     * this client's saved routes, credentials and cache go.
     */
    readonly remove: (
      environmentId: EnvironmentId,
      options?: { readonly keepRemote?: boolean },
    ) => Effect.Effect<
      void,
      | Persistence.ConnectionPersistenceError
      | ConnectionAttemptError
      | EnvironmentNotRegisteredError
      | PlatformEnvironmentRemovalError
    >;
    /**
     * Drops one route. Removing an environment's last route removes the
     * environment, the same as `remove`.
     */
    readonly removeRoute: (
      environmentId: EnvironmentId,
      routeId: string,
    ) => Effect.Effect<
      void,
      | Persistence.ConnectionPersistenceError
      | ConnectionAttemptError
      | EnvironmentNotRegisteredError
      | PlatformEnvironmentRemovalError
    >;
    /** Reorders an environment's routes; `routeIds` lists every route, preferred first. */
    readonly reorderRoutes: (
      environmentId: EnvironmentId,
      routeIds: ReadonlyArray<string>,
    ) => Effect.Effect<
      void,
      | Persistence.ConnectionPersistenceError
      | EnvironmentNotRegisteredError
      | PlatformEnvironmentRemovalError
      | ConnectionBlockedError
    >;
    /**
     * Drops the Studio Connect route of every environment, after a cloud sign-out
     * or account change. Environments with no other route are removed.
     */
    readonly removeRelayEnvironments: () => Effect.Effect<
      void,
      | Persistence.ConnectionPersistenceError
      | ConnectionAttemptError
      | PlatformEnvironmentRemovalError
    >;
    readonly retryNow: (environmentId: EnvironmentId) => Effect.Effect<void>;
    /**
     * Switches a saved environment on or off. Off drops the socket, stops the
     * retry ladder, and persists so the next launch stays off. Registration,
     * credentials, and cache are untouched.
     */
    readonly setEnabled: (
      environmentId: EnvironmentId,
      enabled: boolean,
    ) => Effect.Effect<
      void,
      | EnvironmentNotRegisteredError
      | Persistence.ConnectionPersistenceError
      | ConnectionBlockedError
    >;
    readonly setCompatibility: (
      environmentId: EnvironmentId,
      error: ConnectionBlockedError | null,
    ) => Effect.Effect<void, Persistence.ConnectionPersistenceError>;
    readonly state: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<SupervisorConnectionState, EnvironmentNotRegisteredError>;
    readonly stateChanges: (
      environmentId: EnvironmentId,
    ) => Stream.Stream<SupervisorConnectionState, EnvironmentNotRegisteredError>;
    readonly run: <A, E, R>(
      environmentId: EnvironmentId,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<
      A,
      E | EnvironmentNotRegisteredError,
      Exclude<R, EnvironmentSupervisor.EnvironmentSupervisor>
    >;
    readonly runStream: <A, E, R>(
      environmentId: EnvironmentId,
      stream: Stream.Stream<A, E, R>,
    ) => Stream.Stream<
      A,
      E | EnvironmentNotRegisteredError,
      Exclude<R, EnvironmentSupervisor.EnvironmentSupervisor>
    >;
    readonly followStream: <A, E, R>(
      environmentId: EnvironmentId,
      stream: Stream.Stream<A, E, R>,
    ) => Stream.Stream<A, E, Exclude<R, EnvironmentSupervisor.EnvironmentSupervisor>>;
  }
>()("@specweave-studio/client-runtime/connection/registry/EnvironmentRegistry") {}

interface EnvironmentServiceScope {
  readonly entry: ConnectionCatalogEntry;
  readonly supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  readonly scope: Scope.Closeable;
}

const PLATFORM_RECONCILE_RETRY_DELAY = Duration.seconds(3);

function isBlockedOnAuthentication(state: SupervisorConnectionState): boolean {
  return (
    state.phase === "blocked" &&
    state.lastFailure?._tag === "ConnectionBlockedError" &&
    state.lastFailure.reason === "authentication"
  );
}

function platformRegistrationsEqual(
  left: ReadonlyArray<PlatformConnectionRegistration>,
  right: ReadonlyArray<PlatformConnectionRegistration>,
): boolean {
  return (
    left.length === right.length &&
    left.every((registration, index) => Equal.equals(registration, right[index]))
  );
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const registryScope = yield* Scope.Scope;
  const storage = yield* Persistence.ConnectionTargetStore;
  const registrations = yield* Persistence.ConnectionRegistrationStore;
  const cache = yield* Persistence.EnvironmentCacheStore;
  const ownedDataCleanup = yield* Persistence.EnvironmentOwnedDataCleanup;
  const profiles = yield* ConnectionProfileStore.ConnectionProfileStore;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const githubRoutingPermissions = yield* GitHubRoutingPermissions;
  const accountOwners = yield* Persistence.AccountOwnersStore;
  const lastConnected = yield* Persistence.LastConnectedStore;
  const connectivity = yield* Connectivity.Connectivity;
  const driver = yield* ConnectionDriver.ConnectionDriver;
  const wakeups = yield* ConnectionWakeups.ConnectionWakeups;
  const ssh = yield* ClientCapabilities.SshEnvironmentGateway;
  const persistedTargets = yield* storage.list;
  const disabledEnvironmentIds = new Set(yield* storage.listDisabled);
  const loadRoute = Effect.fn("EnvironmentRegistry.loadRoute")(function* (
    target: ConnectionTarget,
  ) {
    const profile: Option.Option<ConnectionProfile> =
      target._tag === "BearerConnectionTarget" || target._tag === "SshConnectionTarget"
        ? yield* profiles.get(target.connectionId)
        : Option.none();
    return { target, profile } satisfies ConnectionRoute;
  });
  const persistedRoutesByEnvironment = new Map<EnvironmentId, Array<ConnectionTarget>>();
  for (const target of persistedTargets) {
    const routes = persistedRoutesByEnvironment.get(target.environmentId) ?? [];
    routes.push(target);
    persistedRoutesByEnvironment.set(target.environmentId, routes);
  }
  const initialEntries = new Map(
    yield* Effect.forEach(
      persistedRoutesByEnvironment,
      Effect.fn("EnvironmentRegistry.loadCatalogEntry")(function* ([environmentId, targets]) {
        const loaded = yield* Effect.forEach(targets, loadRoute, { concurrency: "unbounded" });
        // A learned route without its profile has no address to reach; it is
        // learned again on the next connection. A paired route keeps its slot
        // so its missing profile still surfaces as a connection error.
        const seen = new Set<string>();
        const usable = loaded.filter((route) => {
          const id = connectionRouteId(route.target);
          if (seen.has(id)) return false;
          seen.add(id);
          return !(id.startsWith("learned:") && Option.isNone(route.profile));
        });
        const routes = usable.length > 0 ? usable : loaded.slice(0, 1);
        const first = routes[0]!;
        return [
          environmentId,
          entryWithRoutes(
            {
              target: first.target,
              profile: first.profile,
              enabled: !disabledEnvironmentIds.has(environmentId),
            },
            routes,
          ),
        ] as const;
      }),
      { concurrency: "unbounded" },
    ),
  );
  const entries =
    yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(initialEntries);
  const networkStatus = yield* SubscriptionRef.make(yield* connectivity.status);
  const serviceScopes = yield* SubscriptionRef.make<
    ReadonlyMap<EnvironmentId, EnvironmentServiceScope>
  >(new Map());
  const platformEnvironmentIds = yield* Ref.make<ReadonlySet<EnvironmentId>>(new Set());
  const platformBearerRegistrations = yield* Ref.make<
    ReadonlyMap<EnvironmentId, BearerConnectionRegistration>
  >(new Map());
  const desiredPlatformRegistrations =
    yield* Ref.make<ReadonlyArray<PlatformConnectionRegistration> | null>(null);
  const platformReconcileRetryFiber = yield* Ref.make<Fiber.Fiber<void, never> | null>(null);
  const platformReconcileGeneration = yield* Ref.make(0);
  const platformReconcileSemaphore = Semaphore.makeUnsafe(1);
  const lastReconciledPlatformRegistrations =
    yield* Ref.make<ReadonlyArray<PlatformConnectionRegistration> | null>(null);
  // Bumped by every removal of the Connect routes (a sign-out or an account
  // switch). A Connect route save that started before the bump is undone when
  // it finishes, so a late answer for the account that left is never kept.
  const relayRouteEpoch = yield* Ref.make(0);
  // Account ownership (1434). Owners are written only under `accountLock`. A
  // save or a removal takes its lease first and then this lock, and checks the
  // account there; `setAccount` never waits on a lease while holding it.
  const accountScope = yield* SubscriptionRef.make<string | null | undefined>(undefined);
  const accountLock = yield* Semaphore.make(1);
  // Removals that failed for `account` in this session; tried again on the next start.
  const failedRemovals = yield* Ref.make<{
    readonly account: string | null | undefined;
    readonly ids: ReadonlySet<string>;
  }>({ account: undefined, ids: new Set() });
  const persistedEnvironmentIds = yield* Ref.make<ReadonlySet<EnvironmentId>>(
    new Set(persistedRoutesByEnvironment.keys()),
  );
  interface LeaseLock {
    readonly semaphore: Semaphore.Semaphore;
    readonly users: number;
  }

  const leaseLocks = yield* Ref.make<ReadonlyMap<EnvironmentId, LeaseLock>>(new Map());
  const leaseLocksGuard = yield* Semaphore.make(1);
  const started = yield* Ref.make(false);

  const withLeaseLock = <A, E, R>(
    environmentId: EnvironmentId,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    Effect.acquireUseRelease(
      leaseLocksGuard.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* Ref.get(leaseLocks);
          const existing = current.get(environmentId);
          if (existing !== undefined) {
            yield* Ref.set(
              leaseLocks,
              new Map(current).set(environmentId, {
                semaphore: existing.semaphore,
                users: existing.users + 1,
              }),
            );
            return existing.semaphore;
          }
          const semaphore = yield* Semaphore.make(1);
          yield* Ref.set(leaseLocks, new Map(current).set(environmentId, { semaphore, users: 1 }));
          return semaphore;
        }),
      ),
      (semaphore) => semaphore.withPermits(1)(effect),
      (semaphore) =>
        leaseLocksGuard.withPermits(1)(
          Ref.update(leaseLocks, (current) => {
            const existing = current.get(environmentId);
            if (existing === undefined || existing.semaphore !== semaphore) {
              return current;
            }
            const next = new Map(current);
            if (existing.users === 1) {
              next.delete(environmentId);
            } else {
              next.set(environmentId, {
                semaphore,
                users: existing.users - 1,
              });
            }
            return next;
          }),
        ),
    ).pipe(Effect.withSpan("EnvironmentRegistry.withLeaseLock"));

  const getEntry = Effect.fn("EnvironmentRegistry.getEntry")(function* (
    environmentId: EnvironmentId,
  ) {
    const entry = (yield* SubscriptionRef.get(entries)).get(environmentId);
    if (entry === undefined) {
      return yield* new EnvironmentNotRegisteredError({
        environmentId,
      });
    }
    return entry;
  });

  const closeServiceScope = Effect.fn("EnvironmentRegistry.closeServiceScope")(function* (
    environmentId: EnvironmentId,
  ) {
    const current = yield* SubscriptionRef.get(serviceScopes);
    const lease = current.get(environmentId);
    if (lease === undefined) {
      return;
    }
    const next = new Map(current);
    next.delete(environmentId);
    yield* SubscriptionRef.set(serviceScopes, next);
    yield* Scope.close(lease.scope, Exit.void);
  });

  const schedulePlatformReconcileRetryLocked = (generation: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      const retryFiber = yield* Effect.sleep(PLATFORM_RECONCILE_RETRY_DELAY).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const currentGen = yield* Ref.get(platformReconcileGeneration);
            if (currentGen !== generation) return;
            yield* Ref.set(platformReconcileRetryFiber, null);
            const latest = yield* Ref.get(desiredPlatformRegistrations);
            if (latest !== null) {
              yield* reconcilePlatform(latest);
            }
          }),
        ),
        Effect.forkIn(registryScope),
      );
      yield* Ref.set(platformReconcileRetryFiber, retryFiber);
    });

  const schedulePlatformReconcileRetry = Effect.fn(
    "EnvironmentRegistry.schedulePlatformReconcileRetry",
  )(function* () {
    yield* platformReconcileSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const latest = yield* Ref.get(desiredPlatformRegistrations);
        if (latest === null) return;
        yield* Ref.set(lastReconciledPlatformRegistrations, null);
        const pendingRetry = yield* Ref.get(platformReconcileRetryFiber);
        if (pendingRetry !== null) return;
        const generation = yield* Ref.updateAndGet(platformReconcileGeneration, (n) => n + 1);
        yield* schedulePlatformReconcileRetryLocked(generation);
      }),
    );
  });

  const restoreMissingPlatformBearer = Effect.fn(
    "EnvironmentRegistry.restoreMissingPlatformBearer",
  )(function* (
    environmentId: EnvironmentId,
    options?: {
      readonly includeDesired?: boolean;
      readonly triggerRetry?: boolean;
    },
  ) {
    const putFailed = yield* withLeaseLock(
      environmentId,
      Effect.gen(function* () {
        let registration = (yield* Ref.get(platformBearerRegistrations)).get(environmentId);
        if (registration === undefined && options?.includeDesired === true) {
          const desired = yield* Ref.get(desiredPlatformRegistrations);
          registration = desired?.find(
            (candidate): candidate is BearerConnectionRegistration =>
              candidate._tag === "BearerConnectionRegistration" &&
              candidate.target.environmentId === environmentId,
          );
        }
        if (registration === undefined) return false;
        const stored = yield* credentials
          .get(registration.target.connectionId)
          .pipe(Effect.orElseSucceed(() => Option.none<ConnectionCredential>()));
        // If the stored credential already matches the desired platform bearer,
        // the auth failure came from the server rather than a missing catalog
        // row — do not rewrite or loop retries.
        if (Option.isSome(stored) && Equal.equals(stored.value, registration.credential)) {
          return false;
        }
        const putSucceeded = yield* credentials
          .put(registration.target.connectionId, registration.credential)
          .pipe(
            Effect.as(true),
            Effect.catch((error) =>
              Effect.logWarning("Could not restore the platform bearer credential.", {
                environmentId,
                error,
              }).pipe(Effect.as(false)),
            ),
          );
        if (!putSucceeded) return true;
        const restoredRegistration = registration;
        yield* Ref.update(platformBearerRegistrations, (current) => {
          const next = new Map(current);
          next.set(environmentId, restoredRegistration);
          return next;
        });
        if (options?.triggerRetry !== false) {
          const scope = (yield* SubscriptionRef.get(serviceScopes)).get(environmentId);
          if (scope !== undefined) {
            const state = yield* SubscriptionRef.get(scope.supervisor.state);
            if (isBlockedOnAuthentication(state)) {
              yield* scope.supervisor.retryNow;
            }
          }
        }
        return false;
      }),
    );
    if (putFailed) {
      yield* schedulePlatformReconcileRetry();
    }
  });

  const createServiceScope = Effect.fn("EnvironmentRegistry.createServiceScope")(
    (entry: ConnectionCatalogEntry) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const environmentId = entry.target.environmentId;
          const scope = yield* Scope.fork(registryScope);
          const supervisor = yield* EnvironmentSupervisor.make(entry, {
            initiallyDesired: false,
            // The primary environment at a loopback address is the server on
            // this machine for every client: the desktop app and a browser tab
            // opened at http://127.0.0.1 alike. The supervisor applies the
            // policy to the loopback route only.
            thisMachine: entry.target._tag === "PrimaryConnectionTarget",
            learnRoutes: (input) => learnRoutes({ environmentId, ...input }),
            lastConnected: Persistence.lastConnectedFor(lastConnected, environmentId),
          }).pipe(
            Effect.provideService(Connectivity.Connectivity, connectivity),
            Effect.provideService(ConnectionDriver.ConnectionDriver, driver),
            Effect.provideService(ConnectionWakeups.ConnectionWakeups, wakeups),
            Scope.provide(scope),
            Effect.onError(() => Scope.close(scope, Exit.void)),
          );
          if (entry.enabled) {
            yield* supervisor.connect;
          }
          yield* SubscriptionRef.update(serviceScopes, (current) => {
            const next = new Map(current);
            next.set(environmentId, { entry, supervisor, scope });
            return next;
          });
          yield* SubscriptionRef.changes(supervisor.state).pipe(
            Stream.runForEach((state) => {
              if (state.phase === "blocked" && state.lastFailure?.reason === "unsupported") {
                return setCompatibility(environmentId, state.lastFailure).pipe(
                  Effect.catch((error) =>
                    Effect.logWarning("Could not disable an unsupported environment.", {
                      environmentId,
                      error,
                    }),
                  ),
                );
              }
              if (
                entry.target._tag === "BearerConnectionTarget" &&
                isBlockedOnAuthentication(state)
              ) {
                return restoreMissingPlatformBearer(environmentId);
              }
              return Effect.void;
            }),
            Effect.forkIn(scope),
          );
          return supervisor;
        }),
      ),
  );

  const acquireSupervisor = Effect.fn("EnvironmentRegistry.acquireSupervisor")(function* (
    environmentId: EnvironmentId,
  ) {
    return yield* withLeaseLock(
      environmentId,
      Effect.gen(function* () {
        const entry = yield* getEntry(environmentId);
        const existing = (yield* SubscriptionRef.get(serviceScopes)).get(environmentId);
        if (existing !== undefined) {
          if (Equal.equals(existing.entry, entry)) {
            return existing.supervisor;
          }
          yield* closeServiceScope(environmentId);
        }
        return yield* createServiceScope(entry);
      }),
    );
  });

  const run: EnvironmentRegistry["Service"]["run"] = Effect.fn("EnvironmentRegistry.run")(
    function* <A, E, R>(environmentId: EnvironmentId, effect: Effect.Effect<A, E, R>) {
      const supervisor = yield* acquireSupervisor(environmentId);
      return yield* Effect.provideService(
        effect,
        EnvironmentSupervisor.EnvironmentSupervisor,
        supervisor,
      );
    },
  );

  const runStream: EnvironmentRegistry["Service"]["runStream"] = <A, E, R>(
    environmentId: EnvironmentId,
    stream: Stream.Stream<A, E, R>,
  ) =>
    Stream.unwrap(
      acquireSupervisor(environmentId).pipe(
        Effect.map((supervisor) =>
          Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        ),
      ),
    );

  const followStream: EnvironmentRegistry["Service"]["followStream"] = <A, E, R>(
    environmentId: EnvironmentId,
    stream: Stream.Stream<A, E, R>,
  ) =>
    Stream.concat(
      Stream.fromEffect(SubscriptionRef.get(entries)),
      SubscriptionRef.changes(entries),
    ).pipe(
      Stream.map((current) => Option.fromUndefinedOr(current.get(environmentId))),
      // Re-pairing can replace the supervisor while its catalog details stay unchanged.
      Stream.changesWith(
        (previous, current) => Option.getOrNull(previous) === Option.getOrNull(current),
      ),
      Stream.switchMap(
        Option.match({
          onNone: () => Stream.empty,
          onSome: () =>
            Stream.unwrap(
              acquireSupervisor(environmentId).pipe(
                Effect.match({
                  onFailure: () => Stream.empty,
                  onSuccess: (supervisor) =>
                    Stream.provideService(
                      stream,
                      EnvironmentSupervisor.EnvironmentSupervisor,
                      supervisor,
                    ),
                }),
              ),
            ),
        }),
      ),
    );

  const start = Effect.gen(function* () {
    if (yield* Ref.getAndSet(started, true)) {
      return;
    }
    yield* Effect.forEach(
      persistedRoutesByEnvironment.keys(),
      (environmentId) =>
        acquireSupervisor(environmentId).pipe(
          Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }),
        ),
      {
        concurrency: "unbounded",
        discard: true,
      },
    );
  }).pipe(Effect.withSpan("EnvironmentRegistry.start"));

  const installEntryLocked = Effect.fn("EnvironmentRegistry.installEntryLocked")(function* (
    entry: ConnectionCatalogEntry,
    options?: { readonly retainEquivalentRuntime?: boolean },
  ) {
    const target = entry.target;
    const previous = (yield* SubscriptionRef.get(entries)).get(target.environmentId);
    const existingScope = (yield* SubscriptionRef.get(serviceScopes)).get(target.environmentId);
    if (
      options?.retainEquivalentRuntime === true &&
      previous !== undefined &&
      Equal.equals(previous, entry) &&
      existingScope !== undefined &&
      Equal.equals(existingScope.entry, entry)
    ) {
      return;
    }

    yield* closeServiceScope(target.environmentId);
    yield* SubscriptionRef.update(entries, (current) => {
      const next = new Map(current);
      next.set(target.environmentId, entry);
      return next;
    });
    yield* createServiceScope(entry);
  });

  const forgetRoutingTrust = (
    environmentId: EnvironmentId,
    operation: "register-connection" | "set-connection-routes",
  ) =>
    githubRoutingPermissions.forget(environmentId).pipe(
      Effect.mapError(
        (error) =>
          new Persistence.ConnectionPersistenceError({
            operation,
            message: error.message,
          }),
      ),
    );

  const persistedRoutes = (entry: ConnectionCatalogEntry) =>
    connectionRoutes(entry).map((route) => route.target as PersistedConnectionTarget);

  /**
   * The entry after its routes change. GitHub trust and an unsupported
   * verdict both belong to the saved addresses: a changed set may reach a
   * different server, so both are dropped and the next connection decides.
   * Reordering keeps the same addresses, so both stay.
   */
  const withRoutes = (previous: ConnectionCatalogEntry, routes: ReadonlyArray<ConnectionRoute>) => {
    const next = entryWithRoutes(previous, routes);
    if (gitHubRoutingConnectionKey(previous) === gitHubRoutingConnectionKey(next)) {
      return { entry: next, addressesChanged: false };
    }
    const { unsupportedReason: _reason, serverUpdateRequired: _update, ...rest } = next;
    return { entry: rest, addressesChanged: true };
  };

  const assertKnownAddress = Effect.fn("EnvironmentRegistry.assertKnownAddress")(function* (
    route: ConnectionRoute,
  ) {
    const environmentId = route.target.environmentId;
    if ((yield* Ref.get(platformEnvironmentIds)).has(environmentId)) return;
    const saved = (yield* SubscriptionRef.get(entries)).get(environmentId);
    if (
      saved !== undefined &&
      findRouteToSameAddress(connectionRoutes(saved), route) === undefined
    ) {
      return yield* new ConnectionBlockedError({
        reason: "configuration",
        detail: `That address claims to be ${saved.target.label}, which is already saved. Add it as a route from that environment's settings instead.`,
      });
    }
  });

  const register = Effect.fn("EnvironmentRegistry.register")(function* (
    registration: ConnectionRegistration,
    options?: { readonly knownAddressOnly?: boolean; readonly forAccount?: string | null },
  ) {
    const registered = connectionRegistrationCatalogEntry(registration);
    const environmentId = registered.target.environmentId;
    const route: ConnectionRoute = { target: registered.target, profile: registered.profile };
    const isRelay = registration.target._tag === "RelayConnectionTarget";
    const startedInEpoch = yield* Ref.get(relayRouteEpoch);
    const lockedForAccount = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      withLeaseLock(environmentId, accountLock.withPermits(1)(effect));
    yield* lockedForAccount(
      Effect.gen(function* () {
        if ((yield* Ref.get(platformEnvironmentIds)).has(environmentId)) {
          return;
        }
        if (isRelay && (yield* Ref.get(relayRouteEpoch)) !== startedInEpoch) {
          return;
        }
        const scope = yield* SubscriptionRef.get(accountScope);
        if (options?.forAccount !== undefined && scope !== options.forAccount) {
          yield* Effect.logInfo("Not saving a machine paired for a Connect account that left.", {
            environmentId,
          });
          return;
        }
        if (options?.knownAddressOnly === true) {
          yield* assertKnownAddress(route);
        }
        // From here the save runs to its end: an interruption between the
        // catalog write and the owner record would leave a landed save that a
        // later switch in this session could give to the wrong account.
        yield* Effect.uninterruptible(
          Effect.gen(function* () {
            // A machine this account's switch still owes a removal (another
            // account's, whose removal failed or has not run yet) is removed first,
            // as the switch would: its cached projects, chats and drafts and its
            // saved entry go, and this save adds it as a new machine. A save never
            // takes over another account's entry, so recovery never has to tell an
            // unwritten save from a landed one over the same routes.
            if (
              (yield* SubscriptionRef.get(entries)).has(environmentId) &&
              (yield* takesMachineLocked(environmentId, scope))
            ) {
              // Recorded first, as the switch does, so automatic pairing leaves it
              // even if this save then fails.
              yield* accountOwners.forgotten(environmentId);
              yield* dropMachineLocked(environmentId).pipe(
                Effect.mapError((error) =>
                  error._tag === "ConnectionPersistenceError"
                    ? error
                    : new Persistence.ConnectionPersistenceError({
                        operation: "remove-connection",
                        message: `Could not first remove the machine another account saved: ${error._tag}`,
                      }),
                ),
              );
            }
            // A new route joins the environment's saved routes. Registering one it
            // already has (the same id, or a pairing to the same address) replaces
            // it in place. Editing keeps the disabled state.
            const previous = (yield* SubscriptionRef.get(entries)).get(environmentId);
            let entry = registered;
            if (previous !== undefined) {
              const existing = connectionRoutes(previous);
              const sameAddress = findRouteToSameAddress(existing, route);
              const routes = existing.filter(
                (existing) =>
                  existing !== sameAddress ||
                  connectionRouteId(existing.target) === connectionRouteId(route.target),
              );
              const next = withRoutes(previous, upsertRoute(routes, route));
              if (next.addressesChanged) {
                yield* forgetRoutingTrust(environmentId, "register-connection");
              }
              entry = next.entry;
            }
            // The save is noted before the catalog write and its owner recorded
            // after it, so a save that fails or is cut short changes nobody's
            // machine, and one that lands is never left without its owner.
            const begun = yield* beginOwnerSaveLocked(environmentId, scope, persistedRoutes(entry));
            yield* registrations
              .register(registration, persistedRoutes(entry))
              .pipe(
                Effect.tapError(() => endOwnerSaveLocked(environmentId, begun, cancelPendingSave)),
              );
            // The Connect routes were removed while this save was being written:
            // put the saved routes back as they were, still under the lock, so a
            // later save for the new account is never undone by this one.
            if (isRelay && (yield* Ref.get(relayRouteEpoch)) !== startedInEpoch) {
              const restored = yield* (
                previous === undefined
                  ? registrations.remove(environmentId)
                  : registrations.setRoutes(environmentId, persistedRoutes(previous))
              ).pipe(
                Effect.as(true),
                Effect.catch((error) =>
                  Effect.logWarning("Could not undo a Connect route saved after a sign-out.", {
                    environmentId,
                    error,
                  }).pipe(Effect.as(false)),
                ),
              );
              // Either way the machine keeps the owner it had.
              yield* endOwnerSaveLocked(environmentId, begun, cancelPendingSave);
              if (restored) return;
              // The saved route could not be put back. Install what was written and
              // remove the Connect route now, still under this lock, so no later
              // save for this machine can be caught by it.
              yield* Ref.update(persistedEnvironmentIds, (current) =>
                new Set(current).add(environmentId),
              );
              const remaining = routesAfterRemoving(connectionRoutes(entry), RELAY_ROUTE_ID);
              const logRemoveFailure = (error: unknown) =>
                Effect.logWarning("Could not remove a Connect route saved after a sign-out.", {
                  environmentId,
                  error,
                });
              if (remaining.length > 0) {
                const kept = withRoutes(entry, remaining).entry;
                yield* registrations
                  .setRoutes(environmentId, persistedRoutes(kept))
                  .pipe(Effect.catch(logRemoveFailure));
                yield* installEntryLocked(kept);
              } else {
                yield* installEntryLocked(entry);
                yield* removeLocked(environmentId, { keepRemote: true }).pipe(
                  Effect.catch(logRemoveFailure),
                );
              }
              return;
            }
            yield* Ref.update(persistedEnvironmentIds, (current) =>
              new Set(current).add(environmentId),
            );
            yield* installEntryLocked(entry);
            yield* endOwnerSaveLocked(environmentId, begun, finishPendingSave);
          }),
        );
      }),
    );
  });

  /**
   * Removes a machine another account saved. Cached projects and chats go
   * before the saved entry: if the app stops in between, the machine is still
   * saved and still owed, so the next start removes it again. A failed clear
   * stops the removal. Callers hold the machine's lease and `accountLock`.
   */
  const dropMachineLocked = (environmentId: EnvironmentId) =>
    closeServiceScope(environmentId).pipe(
      Effect.andThen(cache.clear(environmentId)),
      Effect.andThen(ownedDataCleanup.clear(environmentId)),
      Effect.andThen(removeLocked(environmentId, { keepRemote: true })),
    );

  const owners = makeOwnerMemory(accountOwners);
  const { beginOwnerSaveLocked, endOwnerSaveLocked, takesMachineLocked } = makeOwnerSaves(owners);

  /** Machines this client saved, never platform-managed ones. */
  const savedMachineIds = Effect.gen(function* () {
    const platform = yield* Ref.get(platformEnvironmentIds);
    return [...(yield* Ref.get(persistedEnvironmentIds))]
      .filter((environmentId) => !platform.has(environmentId))
      .sort();
  });

  let settledSaves = false;

  /** Plans owners for `account`, writes them, and returns the machines to forget. */
  const planOwnersLocked = Effect.fn("EnvironmentRegistry.planOwnersLocked")(function* (
    account: string | null,
  ) {
    const read = yield* owners.read;
    const saved = yield* savedMachineIds;
    // Saves cut short are settled once, by the first plan: only then do the
    // loaded entries match the catalog. A note left later in this session waits
    // for the next start, or is replaced by the next save of that machine.
    const settle = read !== null && !settledSaves;
    settledSaves = true;
    const stored = settle
      ? settlePendingSaves(read, savedFingerprints(yield* SubscriptionRef.get(entries), saved))
      : read;
    const failed = yield* Ref.get(failedRemovals);
    const plan = planAccountOwners({
      stored,
      account,
      savedMachines: saved,
      pending: failed.account === account ? failed.ids : new Set<string>(),
    });
    if (owners.stale() || accountOwnersChanged(read, plan.next)) yield* owners.write(plan.next);
    return plan.drop as ReadonlyArray<EnvironmentId>;
  });

  /** Whether a machine still leaves for `account` now. Callers hold `accountLock`. */
  const stillLeavesLocked = Effect.fn("EnvironmentRegistry.stillLeavesLocked")(function* (
    environmentId: EnvironmentId,
    account: string | null,
  ) {
    const saved = yield* savedMachineIds;
    if (!saved.includes(environmentId)) return false;
    const plan = planAccountOwners({
      stored: yield* owners.read,
      account,
      savedMachines: [environmentId],
    });
    return plan.drop.includes(environmentId);
  });

  const setAccount = Effect.fn("EnvironmentRegistry.setAccount")(function* (
    account: string | null,
  ) {
    // Set at once, not behind the lock: a removal still running for an earlier
    // account sees the change before its next machine and stops.
    yield* SubscriptionRef.set(accountScope, account);
    const drop = yield* accountLock.withPermits(1)(
      Effect.gen(function* () {
        if ((yield* SubscriptionRef.get(accountScope)) !== account) return [];
        yield* Ref.update(failedRemovals, (current) =>
          current.account === account ? current : { account, ids: new Set<string>() },
        );
        return yield* planOwnersLocked(account);
      }),
    );
    if (drop.length === 0) return;
    for (const environmentId of drop) {
      const exit = yield* withLeaseLock(
        environmentId,
        accountLock.withPermits(1)(
          Effect.gen(function* () {
            // Checked under the lease: a removal planned for an account that
            // has since left never runs.
            if ((yield* SubscriptionRef.get(accountScope)) !== account) return;
            // Planned again here: the new account may have saved it since.
            if (!(yield* stillLeavesLocked(environmentId, account))) return;
            yield* accountOwners.forgotten(environmentId);
            yield* dropMachineLocked(environmentId);
          }),
        ),
      ).pipe(Effect.exit);
      if (Exit.isSuccess(exit)) continue;
      yield* Effect.logWarning("Could not forget a machine saved under another Connect account.", {
        environmentId,
        cause: exit.cause,
      });
      yield* Ref.update(failedRemovals, (current) =>
        current.account === account
          ? { account, ids: new Set(current.ids).add(environmentId) }
          : current,
      );
    }
    // Owners again: the account that left stays recorded while any removal is
    // owed, so the next start finishes the switch.
    yield* accountLock.withPermits(1)(
      Effect.gen(function* () {
        if ((yield* SubscriptionRef.get(accountScope)) !== account) return;
        yield* planOwnersLocked(account);
      }),
    );
  });

  /** Writes a new route list for a user-saved environment and restarts its connection. */
  const replaceRoutesLocked = Effect.fn("EnvironmentRegistry.replaceRoutesLocked")(function* (
    previous: ConnectionCatalogEntry,
    routes: ReadonlyArray<ConnectionRoute>,
  ) {
    const environmentId = previous.target.environmentId;
    const next = withRoutes(previous, routes);
    if (next.addressesChanged) {
      yield* forgetRoutingTrust(environmentId, "set-connection-routes");
    }
    yield* registrations.setRoutes(environmentId, persistedRoutes(next.entry));
    yield* installEntryLocked(next.entry);
  });

  const userEntry = Effect.fn("EnvironmentRegistry.userEntry")(function* (
    environmentId: EnvironmentId,
  ) {
    if ((yield* Ref.get(platformEnvironmentIds)).has(environmentId)) {
      return yield* new PlatformEnvironmentRemovalError({ environmentId });
    }
    return yield* getEntry(environmentId);
  });

  const installPlatformRegistration = Effect.fn("EnvironmentRegistry.installPlatformRegistration")(
    function* (registration: PlatformConnectionRegistration) {
      const registered = connectionRegistrationCatalogEntry(registration);
      const target = registered.target;
      return yield* withLeaseLock(
        target.environmentId,
        Effect.gen(function* () {
          const previous = (yield* SubscriptionRef.get(entries)).get(target.environmentId);
          const entry: ConnectionCatalogEntry =
            previous?.unsupportedReason !== undefined &&
            gitHubRoutingConnectionKey(previous) === gitHubRoutingConnectionKey(registered)
              ? { ...registered, enabled: false, ...unsupportedState(previous) }
              : registered;
          const persisted = (yield* Ref.get(persistedEnvironmentIds)).has(target.environmentId);
          if (
            persisted ||
            (previous !== undefined &&
              gitHubRoutingConnectionKey(previous) !== gitHubRoutingConnectionKey(entry))
          ) {
            const revoked = yield* githubRoutingPermissions.forget(target.environmentId).pipe(
              Effect.tapError((error) =>
                Effect.logWarning(
                  "Could not clear GitHub routing permission for a platform environment.",
                  {
                    environmentId: target.environmentId,
                    error,
                  },
                ),
              ),
              Effect.exit,
            );
            if (Exit.isFailure(revoked)) return false;
          }
          yield* Ref.update(platformEnvironmentIds, (current) => {
            const next = new Set(current);
            next.add(target.environmentId);
            return next;
          });

          // Secondary desktop-local backends (e.g. a parallel WSL backend) live
          // on their own loopback origin, so they authenticate with a bearer
          // token instead of the primary's same-origin cookie. Stash it where
          // the resolver's bearer broker looks it up.
          let bearerReplaced = false;
          let bearerRestored = false;
          let bearerWriteFailed = false;
          if (registration._tag === "BearerConnectionRegistration") {
            const stored = yield* credentials
              .get(registration.target.connectionId)
              .pipe(Effect.orElseSucceed(() => Option.none<ConnectionCredential>()));
            const missing = Option.isNone(stored);
            const changed =
              Option.isSome(stored) && !Equal.equals(stored.value, registration.credential);
            // Only a bearer that was actually stored can be retried with; a
            // failed write leaves the rejected one in place.
            const putSucceeded = yield* credentials
              .put(registration.target.connectionId, registration.credential)
              .pipe(
                Effect.as(true),
                Effect.catch((error) =>
                  Effect.logWarning("Could not store the platform bearer credential.", {
                    environmentId: target.environmentId,
                    error,
                  }).pipe(
                    Effect.tap(() =>
                      Effect.sync(() => {
                        bearerWriteFailed = true;
                      }),
                    ),
                    Effect.as(false),
                  ),
                ),
              );
            if (putSucceeded) {
              yield* Ref.update(platformBearerRegistrations, (current) => {
                const next = new Map(current);
                next.set(target.environmentId, registration);
                return next;
              });
            }
            bearerReplaced = putSucceeded && changed;
            bearerRestored = putSucceeded && missing;
          }

          let persistedRemoveFailed = false;
          if (persisted) {
            yield* registrations.remove(target.environmentId).pipe(
              Effect.tap(() =>
                Ref.update(persistedEnvironmentIds, (current) => {
                  const next = new Set(current);
                  next.delete(target.environmentId);
                  return next;
                }),
              ),
              Effect.catch((error) =>
                Effect.logWarning(
                  "Could not remove a persisted registration shadowed by a platform environment.",
                  {
                    environmentId: target.environmentId,
                    error,
                  },
                ).pipe(
                  Effect.tap(() =>
                    Effect.sync(() => {
                      persistedRemoveFailed = true;
                    }),
                  ),
                ),
              ),
            );
          }

          yield* installEntryLocked(entry, { retainEquivalentRuntime: true });

          // The catalog entry carries no credential, so a fresh bearer keeps
          // the equivalent runtime. Anything not yet connected may be using the
          // old bearer: an attempt in flight would fail with it and then wait
          // blocked for a manual retry. Retry with the new one instead. A
          // first-install retry or lost-bearer restore that writes a previously
          // missing token also wakes an authentication-blocked supervisor. A
          // connected session does not keep its socket: when the rotation
          // revokes the old session, the server closes that socket with 4401
          // and the client reconnects with the new bearer.
          if (bearerReplaced || bearerRestored) {
            const scope = (yield* SubscriptionRef.get(serviceScopes)).get(target.environmentId);
            if (scope !== undefined) {
              const state = yield* SubscriptionRef.get(scope.supervisor.state);
              if (
                isBlockedOnAuthentication(state) ||
                (bearerReplaced && (state.phase === "connecting" || state.phase === "backoff"))
              ) {
                yield* scope.supervisor.retryNow;
              }
            }
          }

          return !bearerWriteFailed && !persistedRemoveFailed;
        }),
      );
    },
  );

  // Tear down a platform-managed environment that the host no longer reports
  // (e.g. the user turned the parallel WSL backend off). Platform environments
  // bypass the user-facing `remove` guard since they are reconciled from the
  // bootstrap rather than removed by hand.
  const removePlatformEnvironment = Effect.fn("EnvironmentRegistry.removePlatformEnvironment")(
    function* (environmentId: EnvironmentId) {
      return yield* withLeaseLock(
        environmentId,
        Effect.gen(function* () {
          const entry = (yield* SubscriptionRef.get(entries)).get(environmentId);
          const revoked = yield* githubRoutingPermissions.forget(environmentId).pipe(
            Effect.tapError((error) =>
              Effect.logWarning(
                "Could not clear GitHub routing permission after platform removal.",
                {
                  environmentId,
                  error,
                },
              ),
            ),
            Effect.exit,
          );
          if (Exit.isFailure(revoked)) return false;
          yield* Ref.update(platformEnvironmentIds, (current) => {
            const next = new Set(current);
            next.delete(environmentId);
            return next;
          });
          yield* Ref.update(platformBearerRegistrations, (current) => {
            if (!current.has(environmentId)) return current;
            const next = new Map(current);
            next.delete(environmentId);
            return next;
          });
          yield* closeServiceScope(environmentId);
          yield* SubscriptionRef.update(entries, (current) => {
            const next = new Map(current);
            next.delete(environmentId);
            return next;
          });
          if (entry !== undefined && entry.target._tag === "BearerConnectionTarget") {
            yield* credentials.remove(entry.target.connectionId).pipe(
              Effect.catch((error) =>
                Effect.logWarning("Could not clear the platform bearer credential.", {
                  environmentId,
                  error,
                }),
              ),
            );
          }
          yield* Effect.all(
            [
              cache.clear(environmentId).pipe(
                Effect.catch((error) =>
                  Effect.logWarning("Could not clear cached environment data after removal.", {
                    environmentId,
                    error,
                  }),
                ),
              ),
              ownedDataCleanup.clear(environmentId),
            ],
            { concurrency: "unbounded", discard: true },
          );
          return true;
        }),
      );
    },
  );

  const registerPlatform = Effect.fn("EnvironmentRegistry.registerPlatform")(function* (
    registration: PrimaryConnectionRegistration,
  ) {
    yield* platformReconcileSemaphore.withPermits(1)(
      Effect.gen(function* () {
        yield* Ref.set(lastReconciledPlatformRegistrations, null);
        yield* installPlatformRegistration(registration);
      }),
    );
  });

  const hasMissingPlatformBearer = Effect.fn("EnvironmentRegistry.hasMissingPlatformBearer")(
    function* (platformRegistrations: ReadonlyArray<PlatformConnectionRegistration>) {
      for (const registration of platformRegistrations) {
        if (registration._tag !== "BearerConnectionRegistration") continue;
        const stored = yield* credentials
          .get(registration.target.connectionId)
          .pipe(Effect.orElseSucceed(() => Option.none<ConnectionCredential>()));
        if (Option.isNone(stored) || !Equal.equals(stored.value, registration.credential)) {
          return true;
        }
      }
      return false;
    },
  );

  // Reconcile the full set of platform-managed environments against what the
  // host currently reports: add/refresh the desired ones and tear down any
  // platform environment that disappeared (WSL toggled off, distro switched).
  // Skip redundant passes once the exact same registration set has already been
  // reconciled cleanly and its bearer credentials are still present; any
  // partial/transient failure clears the marker and schedules a retry so
  // deduplicated platform streams still recover cleanly.
  const reconcilePlatform: (
    platformRegistrations: ReadonlyArray<PlatformConnectionRegistration>,
  ) => Effect.Effect<void> = Effect.fn("EnvironmentRegistry.reconcilePlatform")(function* (
    platformRegistrations: ReadonlyArray<PlatformConnectionRegistration>,
  ) {
    yield* platformReconcileSemaphore.withPermits(1)(
      Effect.gen(function* () {
        yield* Ref.set(desiredPlatformRegistrations, platformRegistrations);
        const generation = yield* Ref.updateAndGet(platformReconcileGeneration, (n) => n + 1);
        const pendingRetry = yield* Ref.getAndSet(platformReconcileRetryFiber, null);
        if (pendingRetry !== null) {
          yield* Fiber.interrupt(pendingRetry).pipe(Effect.forkIn(registryScope));
        }

        const previous = yield* Ref.get(lastReconciledPlatformRegistrations);
        if (
          previous !== null &&
          platformRegistrationsEqual(previous, platformRegistrations) &&
          !(yield* hasMissingPlatformBearer(platformRegistrations))
        ) {
          return;
        }
        const desiredIds = new Set(
          platformRegistrations.map((registration) => registration.target.environmentId),
        );
        const currentPlatformIds = yield* Ref.get(platformEnvironmentIds);
        let allSucceeded = true;
        for (const environmentId of currentPlatformIds) {
          if (!desiredIds.has(environmentId)) {
            const removed = yield* removePlatformEnvironment(environmentId);
            if (!removed) allSucceeded = false;
          }
        }
        for (const registration of platformRegistrations) {
          const installed = yield* installPlatformRegistration(registration);
          if (!installed) allSucceeded = false;
        }
        yield* Ref.set(
          lastReconciledPlatformRegistrations,
          allSucceeded ? platformRegistrations : null,
        );
        if (!allSucceeded) {
          yield* schedulePlatformReconcileRetryLocked(generation);
        }
      }),
    );
  });

  /** Forgets a user-saved environment. Callers hold its lease lock. */
  const removeLocked = Effect.fn("EnvironmentRegistry.removeLocked")(function* (
    environmentId: EnvironmentId,
    options?: { readonly keepRemote?: boolean },
  ) {
    if ((yield* Ref.get(platformEnvironmentIds)).has(environmentId)) {
      return yield* new PlatformEnvironmentRemovalError({
        environmentId,
      });
    }
    const entry = yield* getEntry(environmentId);

    yield* githubRoutingPermissions.forget(environmentId);
    yield* registrations.remove(environmentId);
    yield* Ref.update(persistedEnvironmentIds, (current) => {
      const next = new Set(current);
      next.delete(environmentId);
      return next;
    });
    yield* closeServiceScope(environmentId);
    yield* SubscriptionRef.update(entries, (current) => {
      const next = new Map(current);
      next.delete(environmentId);
      return next;
    });
    yield* Effect.all(
      [
        cache.clear(environmentId).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not clear cached environment data after removal.", {
              environmentId,
              error,
            }),
          ),
        ),
        ownedDataCleanup.clear(environmentId),
      ],
      { concurrency: "unbounded", discard: true },
    );

    if (options?.keepRemote === true) return;
    for (const route of connectionRoutes(entry)) {
      const profile = Option.getOrNull(route.profile);
      if (profile !== null && isSshConnectionProfile(profile)) {
        yield* disconnectSsh(environmentId, profile);
      }
    }
  });

  const remove = Effect.fn("EnvironmentRegistry.remove")(function* (
    environmentId: EnvironmentId,
    options?: { readonly keepRemote?: boolean },
  ) {
    return yield* withLeaseLock(environmentId, removeLocked(environmentId, options));
  });

  const disconnectSsh = (environmentId: EnvironmentId, profile: SshConnectionProfile) =>
    ssh.disconnect(profile.target).pipe(
      Effect.tapError((error) =>
        Effect.logWarning("Could not disconnect the managed SSH environment.", {
          environmentId,
          error,
        }),
      ),
      Effect.ignore,
    );

  // Plain HTTP routes are unusable from an HTTPS page, which blocks mixed content.
  const allowInsecureRoutes =
    typeof globalThis.location === "undefined" || globalThis.location.protocol !== "https:";

  /**
   * Saves the direct addresses a connected server reports as learned routes,
   * replacing learned routes it no longer reports. Routes the user saved are
   * never changed. Learned routes reuse the active route's credential, so they
   * do not revoke GitHub routing trust the way a newly paired address does.
   */
  const learnRoutes = Effect.fn("EnvironmentRegistry.learnRoutes")(function* (input: {
    readonly environmentId: EnvironmentId;
    readonly activeRoute: ConnectionRoute;
    readonly reported: ReadonlyArray<{ readonly httpBaseUrl: string }>;
  }) {
    return yield* withLeaseLock(
      input.environmentId,
      Effect.gen(function* () {
        if ((yield* Ref.get(platformEnvironmentIds)).has(input.environmentId)) {
          return Option.none<ConnectionCatalogEntry>();
        }
        const entry = (yield* SubscriptionRef.get(entries)).get(input.environmentId);
        if (entry === undefined) return Option.none<ConnectionCatalogEntry>();
        const routes = mergeLearnedRoutes({
          entry,
          activeRoute: input.activeRoute,
          reported: input.reported,
          allowInsecure: allowInsecureRoutes,
        });
        if (routes === null) return Option.none<ConnectionCatalogEntry>();
        const next = entryWithRoutes(entry, routes);
        // A learned route owns its profile (address and authorization); the
        // credential stays with the route it borrows from.
        const previousIds = new Set(
          connectionRoutes(entry).map((route) => connectionRouteId(route.target)),
        );
        for (const route of routes) {
          if (!isLearned(route) || previousIds.has(connectionRouteId(route.target))) continue;
          const profile = Option.getOrNull(route.profile);
          if (profile !== null) yield* profiles.put(profile);
        }
        yield* registrations.setRoutes(input.environmentId, persistedRoutes(next));
        // Update the lease in place: the live session already works, and
        // `installEntryLocked` would replace it for a route list change.
        const lease = (yield* SubscriptionRef.get(serviceScopes)).get(input.environmentId);
        if (lease !== undefined) {
          yield* SubscriptionRef.update(serviceScopes, (current) =>
            new Map(current).set(input.environmentId, { ...lease, entry: next }),
          );
        }
        yield* SubscriptionRef.update(entries, (current) =>
          new Map(current).set(input.environmentId, next),
        );
        return Option.some(next);
      }),
    ).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not save routes learned from the environment.", {
          environmentId: input.environmentId,
          error,
        }).pipe(Effect.as(Option.none<ConnectionCatalogEntry>())),
      ),
    );
  });

  const removeRoute = Effect.fn("EnvironmentRegistry.removeRoute")(function* (
    environmentId: EnvironmentId,
    routeId: string,
  ) {
    // One lock for the whole decision: a route registered between "this was
    // the last route" and the removal must not be deleted with it.
    yield* withLeaseLock(
      environmentId,
      Effect.gen(function* () {
        const entry = yield* userEntry(environmentId);
        const routes = connectionRoutes(entry);
        const route = routes.find((candidate) => connectionRouteId(candidate.target) === routeId);
        if (route === undefined) return;
        const remaining = routesAfterRemoving(routes, routeId);
        if (remaining.length === 0) return yield* removeLocked(environmentId);
        yield* replaceRoutesLocked(entry, remaining);
        const profile = Option.getOrNull(route.profile);
        if (profile !== null && isSshConnectionProfile(profile)) {
          yield* disconnectSsh(environmentId, profile);
        }
      }),
    );
  });

  const reorderRoutes = Effect.fn("EnvironmentRegistry.reorderRoutes")(function* (
    environmentId: EnvironmentId,
    routeIds: ReadonlyArray<string>,
  ) {
    yield* withLeaseLock(
      environmentId,
      Effect.gen(function* () {
        const entry = yield* userEntry(environmentId);
        const routes = connectionRoutes(entry);
        const byId = new Map(routes.map((route) => [connectionRouteId(route.target), route]));
        const reordered = routeIds.flatMap((id) => byId.get(id) ?? []);
        if (reordered.length !== routes.length || new Set(routeIds).size !== routes.length) {
          return yield* new ConnectionBlockedError({
            reason: "configuration",
            detail: "The route order must list every saved route once.",
          });
        }
        if (reordered.every((route, index) => route === routes[index])) return;
        yield* replaceRoutesLocked(entry, reordered);
      }),
    );
  });

  const removeRelayEnvironments = Effect.fn("EnvironmentRegistry.removeRelayEnvironments")(
    function* () {
      yield* Ref.update(relayRouteEpoch, (epoch) => epoch + 1);
      const relayEnvironmentIds = [...(yield* SubscriptionRef.get(entries)).values()]
        .filter((entry) =>
          connectionRoutes(entry).some((route) => route.target._tag === "RelayConnectionTarget"),
        )
        .map((entry) => entry.target.environmentId);

      // Each machine on its own: one that cannot be removed must not keep the
      // others, and the first failure is still reported once all have run.
      const exits = yield* Effect.forEach(
        relayEnvironmentIds,
        (environmentId) =>
          removeRoute(environmentId, RELAY_ROUTE_ID).pipe(
            Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }),
            Effect.exit,
          ),
        { concurrency: "unbounded" },
      );
      const failure = exits.find(Exit.isFailure);
      if (failure !== undefined) return yield* failure;
    },
  );

  const retryNow = (environmentId: EnvironmentId) =>
    restoreMissingPlatformBearer(environmentId, {
      includeDesired: true,
      triggerRetry: false,
    }).pipe(
      Effect.andThen(acquireSupervisor(environmentId)),
      Effect.flatMap((supervisor) => supervisor.retryNow),
      Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }),
      Effect.withSpan("EnvironmentRegistry.retryNow"),
    );
  const setEnabled = Effect.fn("EnvironmentRegistry.setEnabled")(function* (
    environmentId: EnvironmentId,
    enabled: boolean,
  ) {
    yield* withLeaseLock(
      environmentId,
      Effect.gen(function* () {
        const entry = yield* getEntry(environmentId);
        if (enabled && entry.unsupportedReason !== undefined) {
          return yield* new ConnectionBlockedError({
            reason: "unsupported",
            detail: entry.unsupportedReason,
          });
        }
        if (entry.enabled === enabled) {
          return;
        }
        // Platform-managed environments are reconciled from the host and are
        // never persisted, so only user-saved ones write the flag.
        if (!(yield* Ref.get(platformEnvironmentIds)).has(environmentId)) {
          yield* registrations.setEnabled(environmentId, enabled);
        }
        const next: ConnectionCatalogEntry = { ...entry, enabled };
        // Update the lease in place so the supervisor keeps its generation and
        // durable streams; `installEntryLocked` would tear it down instead.
        const lease = (yield* SubscriptionRef.get(serviceScopes)).get(environmentId);
        if (lease !== undefined) {
          yield* SubscriptionRef.update(serviceScopes, (current) => {
            const nextScopes = new Map(current);
            nextScopes.set(environmentId, { ...lease, entry: next });
            return nextScopes;
          });
        }
        yield* SubscriptionRef.update(entries, (current) => {
          const nextEntries = new Map(current);
          nextEntries.set(environmentId, next);
          return nextEntries;
        });
        if (lease !== undefined) {
          yield* enabled ? lease.supervisor.connect : lease.supervisor.disconnect;
        } else if (enabled) {
          yield* createServiceScope(next);
        }
        // The supervisor only owns the RPC session. A managed SSH backend and
        // its tunnel outlive it, so switching off tears those down as well.
        if (!enabled) {
          for (const route of connectionRoutes(entry)) {
            const profile = Option.getOrNull(route.profile);
            if (profile !== null && isSshConnectionProfile(profile)) {
              yield* disconnectSsh(environmentId, profile);
            }
          }
        }
      }),
    );
  });

  const state = Effect.fn("EnvironmentRegistry.state")(function* (environmentId: EnvironmentId) {
    const supervisor = yield* acquireSupervisor(environmentId);
    return yield* SubscriptionRef.get(supervisor.state);
  });
  const stateChanges = (environmentId: EnvironmentId) =>
    followStream(
      environmentId,
      Stream.unwrap(
        EnvironmentSupervisor.EnvironmentSupervisor.pipe(
          Effect.map((supervisor) => SubscriptionRef.changes(supervisor.state)),
        ),
      ),
    );

  yield* Effect.addFinalizer(() =>
    SubscriptionRef.get(serviceScopes).pipe(
      Effect.flatMap((current) =>
        Effect.forEach(current.values(), (lease) => Scope.close(lease.scope, Exit.void), {
          concurrency: "unbounded",
          discard: true,
        }),
      ),
    ),
  );
  yield* connectivity.changes.pipe(
    Stream.runForEach((status) => SubscriptionRef.set(networkStatus, status)),
    Effect.forkScoped,
  );

  const setCompatibility = Effect.fn("EnvironmentRegistry.setCompatibility")(function* (
    environmentId: EnvironmentId,
    error: ConnectionBlockedError | null,
  ) {
    yield* withLeaseLock(
      environmentId,
      Effect.gen(function* () {
        const entry = (yield* SubscriptionRef.get(entries)).get(environmentId);
        if (
          entry === undefined ||
          (entry.unsupportedReason === (error?.message ?? undefined) &&
            entry.serverUpdateRequired === (error?.serverUpdateRequired ?? undefined))
        )
          return;
        const {
          unsupportedReason: _previousReason,
          serverUpdateRequired: _previousUpdateRequired,
          ...rest
        } = entry;
        const next: ConnectionCatalogEntry =
          error === null
            ? rest
            : {
                ...rest,
                enabled: false,
                unsupportedReason: error.message,
                ...(error.serverUpdateRequired === true ? { serverUpdateRequired: true } : {}),
              };
        if (
          error !== null &&
          entry.enabled &&
          !(yield* Ref.get(platformEnvironmentIds)).has(environmentId)
        ) {
          yield* registrations.setEnabled(environmentId, false);
        }
        const lease = (yield* SubscriptionRef.get(serviceScopes)).get(environmentId);
        if (lease !== undefined) {
          yield* SubscriptionRef.update(serviceScopes, (current) =>
            new Map(current).set(environmentId, { ...lease, entry: next }),
          );
          if (error !== null) yield* lease.supervisor.disconnect;
        }
        yield* SubscriptionRef.update(entries, (current) =>
          new Map(current).set(environmentId, next),
        );
      }),
    );
  });

  return EnvironmentRegistry.of({
    entries,
    networkStatus,
    start,
    register,
    accountScope,
    setAccount,
    assertKnownAddress,
    registerPlatform,
    reconcilePlatform,
    remove,
    removeRoute,
    reorderRoutes,
    removeRelayEnvironments,
    retryNow,
    setEnabled,
    setCompatibility,
    state,
    stateChanges,
    run,
    runStream,
    followStream,
  });
});

export const layer = Layer.effect(EnvironmentRegistry, make);
