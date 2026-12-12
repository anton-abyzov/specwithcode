/**
 * Keeps the shared model setup (1711, 1808) the same across all or a selected
 * subset of paired machines, over the route and tokens the machine nicknames
 * use: Connect, else the tailnet, with each peer's management token, which
 * must hold settings write there. Each machine writes only its own settings:
 * it publishes its own edits into its shared copy, and merges what a peer sent
 * (`@specweave-studio/shared/sharedModelSetup`).
 *
 * @module SharedModelSetupSync
 */
import {
  AuthSettingsWriteScope,
  SharedModelSetupExchange,
  type SharedModelSetup,
  type SharedModelSetupExchange as SharedModelSetupExchangeType,
} from "@specweave-studio/contracts";
import {
  exchangeOf,
  isTargetMember,
  mergeSharedModelSetup,
  publishLocalEdits,
  sameSetupValues,
  targetNoticeOf,
  type SetupClock,
  type SetupMachine,
} from "@specweave-studio/shared/sharedModelSetup";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { thisMachineLabel } from "../environment/thisMachineLabel.ts";
import * as ServerSettings from "../serverSettings.ts";
import { type FleetFetch, readBoundedJson } from "../studioFleet.ts";
import * as FleetTargets from "./FleetTargets.ts";
import { type NicknamePeer, peersFrom } from "./MachineNicknameSync.ts";
import { type FleetLink, fleetRequest, toFleetLink } from "./fleetTransport.ts";

export const SHARED_MODEL_SETUP_PATH = "/api/studio/shared-model-setup";
const MAX_BODY_BYTES = 262_144;
const EXCHANGE_INTERVAL = Duration.minutes(1);
const PEER_CONCURRENCY = 8;

const decodeExchange = Schema.decodeUnknownOption(SharedModelSetupExchange);

/**
 * One read-merge-write at a time per settings service, so a peer's merge and
 * this machine's own publish never write over each other, while separate
 * servers in the same process do not serialize on one another.
 */
const locks = new WeakMap<ServerSettings.ServerSettingsService["Service"], Semaphore.Semaphore>();
const lockFor = (
  settings: ServerSettings.ServerSettingsService["Service"],
): Semaphore.Semaphore => {
  let lock = locks.get(settings);
  if (lock === undefined) {
    lock = Semaphore.makeUnsafe(1);
    locks.set(settings, lock);
  }
  return lock;
};

/** The shared logic stamps with ISO times; the clock is Effect's. */
const dateAt = (millis: number): SetupClock => ({
  toISOString: () => DateTime.formatIso(DateTime.makeUnsafe(millis)),
});

/** Compares exchange state without sender identity (`fromEnvironmentId`). */
const exchangeContent = (exchange: SharedModelSetupExchangeType) => {
  const { fromEnvironmentId: _from, ...rest } = exchange;
  return rest;
};

export interface SetupStore {
  /** What this machine sends: its shared copy, with its own edits published first. */
  readonly outgoing: Effect.Effect<SharedModelSetupExchangeType>;
  /** Merges a peer's copy; a no-op merge must not write. */
  readonly merge: (incoming: SharedModelSetupExchangeType) => Effect.Effect<void>;
}

/** This machine as a stamp names it. */
const thisMachine = Effect.gen(function* () {
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const environmentId = Option.isSome(environment)
    ? yield* environment.value.getEnvironmentId
    : "local";
  const label = (yield* thisMachineLabel) ?? environmentId;
  return { environmentId, label } satisfies SetupMachine;
});

/** A store over this server's settings. */
export const settingsStore = (
  settings: ServerSettings.ServerSettingsService["Service"],
  machine: Effect.Effect<SetupMachine> = thisMachine,
): SetupStore => {
  const lock = lockFor(settings);
  const publish = Effect.gen(function* () {
    // Machine and time first: the read and the write then run with no wait between them.
    const self = yield* machine;
    const now = dateAt(yield* Clock.currentTimeMillis);
    const current = yield* settings.getSettings;
    const next = publishLocalEdits(current, self, now);
    const setup =
      next === null
        ? current.sharedModelSetup
        : (yield* settings.updateSettings({ sharedModelSetup: next })).sharedModelSetup;
    return exchangeOf(setup, self.environmentId);
  });
  return {
    outgoing: lock.withPermits(1)(publish).pipe(Effect.orDie),
    merge: (incoming) =>
      lock
        .withPermits(1)(
          // No publish first: an edit not sent yet must meet the peer's newer one as unsent, so it is kept as replaced.
          Effect.gen(function* () {
            const self = yield* machine;
            const now = dateAt(yield* Clock.currentTimeMillis);
            const current = yield* settings.getSettings;
            const patch = mergeSharedModelSetup(current, incoming, self, now);
            if (patch !== null) yield* settings.updateSettings(patch);
          }),
        )
        .pipe(Effect.orDie),
  };
};

/**
 * Sends this machine's copy to one peer, which merges it and answers with its
 * own. Null when the peer is offline, refuses (no settings write for this
 * machine's token) or is too old to know the route; the next round retries.
 * The exchange is a pure newest-stamp merge, so address failover is safe.
 */
export async function exchangeSharedModelSetup(
  fetcher: FleetLink | FleetFetch,
  peer: NicknamePeer,
  local: SharedModelSetupExchangeType,
): Promise<SharedModelSetupExchangeType | null> {
  try {
    const { response } = await fleetRequest(fetcher, peer, SHARED_MODEL_SETUP_PATH, {
      method: "POST",
      token: peer.managementToken,
      idempotent: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ setup: local }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const body = (await readBoundedJson(response, MAX_BODY_BYTES)) as { setup?: unknown };
    return Option.getOrNull(decodeExchange(body?.setup));
  } catch {
    return null;
  }
}

/**
 * Shapes the HTTP response back to a peer: if sharing is off or the caller is
 * explicitly excluded under `merged.target`, send `enabled: false` and empty
 * `sections` with `target` so updated peers disable cleanly and older builds
 * treat the reply as a safe no-op.
 */
function responseForCaller(
  merged: SharedModelSetupExchangeType,
  incoming: SharedModelSetupExchangeType,
): SharedModelSetupExchangeType {
  const callerExcluded =
    merged.target !== undefined &&
    (!merged.enabled ||
      (incoming.fromEnvironmentId !== undefined &&
        !isTargetMember(merged.target, incoming.fromEnvironmentId)));
  if (!callerExcluded) return merged;
  return {
    enabled: false,
    ...(merged.target === undefined ? {} : { target: merged.target }),
    ...(merged.fromEnvironmentId === undefined
      ? {}
      : { fromEnvironmentId: merged.fromEnvironmentId }),
    sections: {},
  };
}

/**
 * One round with every member peer that has a management token, plus any
 * recently excluded peers awaiting one `targetNoticeOf` delivery. Fans out
 * concurrently so an offline peer never delays delivery to online peers, skips
 * peers outside a `selected` target that were never members, and runs one
 * follow-up pass to any member peer whose reply lagged behind a newer edit or
 * expanded target learned during the same round.
 */
export const syncSharedModelSetup = (input: {
  readonly fetcher: FleetLink | FleetFetch;
  readonly peers: ReadonlyArray<NicknamePeer>;
  readonly store: SetupStore;
  /** Environment ids of peers recently removed or disabled that still need a target notice. */
  readonly notifyExcluded?: ReadonlySet<string> | undefined;
  /** Called once a target notice is delivered to a peer in `notifyExcluded`. */
  readonly onTargetNoticeDelivered?: ((environmentId: string) => void) | undefined;
}): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const link = toFleetLink(input.fetcher);
    // Stamp this machine's edits when they are made, even with no peer in reach,
    // so an edit made offline keeps its own time against a peer's.
    const local = yield* input.store.outgoing;
    if (input.peers.length === 0) return [];
    const initialPeers = local.enabled
      ? input.peers.filter((peer) => isTargetMember(local.target, peer.environmentId))
      : [];
    const notice =
      input.notifyExcluded !== undefined && input.notifyExcluded.size > 0
        ? targetNoticeOf(local, local.fromEnvironmentId)
        : null;
    const noticePeers =
      notice === null
        ? []
        : input.peers.filter(
            (peer) =>
              input.notifyExcluded!.has(peer.environmentId) &&
              (!local.enabled || !isTargetMember(local.target, peer.environmentId)),
          );
    if (initialPeers.length === 0 && noticePeers.length === 0) return [];

    type Dispatch =
      | {
          readonly kind: "member";
          readonly peer: NicknamePeer;
          readonly payload: SharedModelSetupExchangeType;
        }
      | {
          readonly kind: "notice";
          readonly peer: NicknamePeer;
          readonly payload: SharedModelSetupExchangeType;
        };
    const dispatches: Array<Dispatch> = [
      ...initialPeers.map((peer) => ({ kind: "member" as const, peer, payload: local })),
      ...(notice === null
        ? []
        : noticePeers.map((peer) => ({ kind: "notice" as const, peer, payload: notice }))),
    ];

    const results = yield* Effect.forEach(
      dispatches,
      (item) =>
        Effect.gen(function* () {
          const reply = yield* Effect.promise(() =>
            exchangeSharedModelSetup(link, item.peer, item.payload),
          );
          if (reply === null) return null;
          yield* input.store.merge({
            ...reply,
            fromEnvironmentId: reply.fromEnvironmentId ?? item.peer.environmentId,
          });
          if (item.kind === "notice") {
            input.onTargetNoticeDelivered?.(item.peer.environmentId);
          }
          return { kind: item.kind, peer: item.peer, reply } as const;
        }),
      { concurrency: PEER_CONCURRENCY },
    );
    const contacted = results.filter((entry) => entry !== null);
    const reachedIds = new Set(contacted.map(({ peer }) => peer.id));
    if (contacted.length > 0) {
      const merged = yield* input.store.outgoing;
      if (merged.enabled && !sameSetupValues(exchangeContent(local), exchangeContent(merged))) {
        const contactedMembersByEnv = new Map(
          contacted
            .filter((entry) => entry.kind === "member")
            .map((entry) => [entry.peer.environmentId, entry] as const),
        );
        const followUpPeers = input.peers.filter((peer) => {
          if (!isTargetMember(merged.target, peer.environmentId)) return false;
          const prior = contactedMembersByEnv.get(peer.environmentId);
          return (
            prior === undefined ||
            !sameSetupValues(exchangeContent(prior.reply), exchangeContent(merged))
          );
        });
        const extra = yield* Effect.forEach(
          followUpPeers,
          (peer) =>
            Effect.gen(function* () {
              const reply = yield* Effect.promise(() =>
                exchangeSharedModelSetup(link, peer, merged),
              );
              if (reply === null) return null;
              yield* input.store.merge({
                ...reply,
                fromEnvironmentId: reply.fromEnvironmentId ?? peer.environmentId,
              });
              return peer.id;
            }),
          { concurrency: PEER_CONCURRENCY },
        );
        for (const id of extra) {
          if (id !== null) reachedIds.add(id);
        }
      }
    }
    return [...reachedIds];
  });

const refusal = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: { "cache-control": "no-store" } });

/** The receiving half: a paired server's management token must hold settings write here. */
export const routeLayer = HttpRouter.add(
  "POST",
  SHARED_MODEL_SETUP_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
    if (Option.isNone(session)) return refusal(401, "unauthorized");
    if (!session.value.scopes.includes(AuthSettingsWriteScope)) return refusal(403, "forbidden");
    const body = yield* request.json.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
      Effect.option,
    );
    const incoming = Option.flatMap(body, (value) =>
      decodeExchange((value as { setup?: unknown } | null)?.setup),
    );
    if (Option.isNone(incoming)) return refusal(400, "invalid_request");
    const store = settingsStore(yield* ServerSettings.ServerSettingsService);
    const merged = yield* store.merge(incoming.value).pipe(
      Effect.flatMap(() => store.outgoing),
      Effect.exit,
    );
    if (merged._tag === "Failure") return refusal(500, "internal_error");
    return HttpServerResponse.jsonUnsafe(
      { setup: responseForCaller(merged.value, incoming.value) },
      { headers: { "cache-control": "no-store" } },
    );
  }),
);

/**
 * The sending half: exchange after every change to the model settings or the
 * shared copy, and once a minute, so a machine that was offline catches up
 * when it is reachable again. Failures wait for the next round.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const targets = yield* FleetTargets.FleetTargets;
    const store = settingsStore(settings);
    const selfId = (yield* thisMachine).environmentId;
    const pendingNotices = new Set<string>();
    let notifyAllNonMembers = false;
    let lastShared: SharedModelSetup | undefined;

    const recordTransition = (next: SharedModelSetup) => {
      const prev = lastShared;
      if (prev !== undefined && prev.enabled) {
        if (!next.enabled || next.target?.mode === "selected") {
          if (prev.target === undefined || prev.target.mode === "all") {
            notifyAllNonMembers = true;
          } else {
            for (const id of prev.target.environmentIds) {
              if (id !== selfId && (!next.enabled || !isTargetMember(next.target, id))) {
                pendingNotices.add(id);
              }
            }
          }
        }
      }
      if (next.enabled) {
        if (next.target === undefined || next.target.mode === "all") {
          notifyAllNonMembers = false;
          pendingNotices.clear();
        } else {
          for (const id of pendingNotices) {
            if (isTargetMember(next.target, id)) pendingNotices.delete(id);
          }
        }
      }
      lastShared = next;
    };

    const round = targets.load.pipe(
      Effect.flatMap((config) => {
        const peers = peersFrom(config?.machines);
        if (notifyAllNonMembers) {
          for (const peer of peers) {
            if (
              lastShared === undefined ||
              !lastShared.enabled ||
              !isTargetMember(lastShared.target, peer.environmentId)
            ) {
              pendingNotices.add(peer.environmentId);
            }
          }
          notifyAllNonMembers = false;
        }
        return syncSharedModelSetup({
          fetcher: FleetTargets.linkOf(targets),
          peers,
          store,
          notifyExcluded: pendingNotices.size > 0 ? new Set(pendingNotices) : undefined,
          onTargetNoticeDelivered: (environmentId) => {
            pendingNotices.delete(environmentId);
          },
        });
      }),
      Effect.catchCause(() => Effect.void),
    );
    yield* round.pipe(Effect.repeat(Schedule.spaced(EXCHANGE_INTERVAL)), Effect.forkScoped);
    const watched = (current: ServerSettingsValue) => [
      current.modelLanes,
      current.defaultModelProviders,
      current.adversarialReview,
      current.advisor,
      current.providerLimitFallbackModels,
      current.providerLimitExcludedModels,
      current.sharedModelSetup,
    ];
    // The change stream starts with the next write, so seed it with today's
    // values and react only when the watched model setup actually differs.
    const initialSettings = yield* settings.getSettings.pipe(Effect.option);
    if (Option.isSome(initialSettings)) {
      lastShared = initialSettings.value.sharedModelSetup;
    }
    const initial = Option.isSome(initialSettings) ? watched(initialSettings.value) : [];
    yield* Stream.concat(
      Stream.succeed(initial),
      settings.streamChanges.pipe(
        Stream.tap((current) => Effect.sync(() => recordTransition(current.sharedModelSetup))),
        Stream.map(watched),
      ),
    ).pipe(
      Stream.changesWith(sameSetupValues),
      Stream.drop(1),
      Stream.debounce(Duration.seconds(1)),
      Stream.runForEach(() => round),
      Effect.forkScoped,
    );
  }),
);

type ServerSettingsValue = Effect.Success<
  ServerSettings.ServerSettingsService["Service"]["getSettings"]
>;
