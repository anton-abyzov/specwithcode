/**
 * Keeps the shared model setup (1711) the same on every paired machine, over
 * the route and tokens the machine nicknames use: Connect, else the tailnet,
 * with each peer's management token, which must hold settings write there.
 * Each machine writes only its own settings: it publishes its own edits into
 * its shared copy, and merges what a peer sent (`@specweave-studio/shared/sharedModelSetup`).
 *
 * @module SharedModelSetupSync
 */
import {
  AuthSettingsWriteScope,
  SharedModelSetupExchange,
  type SharedModelSetupExchange as SharedModelSetupExchangeType,
} from "@specweave-studio/contracts";
import {
  exchangeOf,
  mergeSharedModelSetup,
  publishLocalEdits,
  sameSetupValues,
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

const decodeExchange = Schema.decodeUnknownOption(SharedModelSetupExchange);

/**
 * One read-merge-write at a time on this server, so a peer's merge and this
 * machine's own publish never write over each other.
 */
const lock = Semaphore.makeUnsafe(1);

/** The shared logic stamps with ISO times; the clock is Effect's. */
const dateAt = (millis: number): SetupClock => ({
  toISOString: () => DateTime.formatIso(DateTime.makeUnsafe(millis)),
});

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
  const publish = Effect.gen(function* () {
    // Machine and time first: the read and the write then run with no wait between them.
    const self = yield* machine;
    const now = dateAt(yield* Clock.currentTimeMillis);
    const current = yield* settings.getSettings;
    const next = publishLocalEdits(current, self, now);
    if (next === null) return current.sharedModelSetup;
    return (yield* settings.updateSettings({ sharedModelSetup: next })).sharedModelSetup;
  });
  return {
    outgoing: lock.withPermits(1)(publish).pipe(Effect.map(exchangeOf), Effect.orDie),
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

/** One round with every peer that has a management token. Returns the peers reached. */
export const syncSharedModelSetup = (input: {
  readonly fetcher: FleetLink | FleetFetch;
  readonly peers: ReadonlyArray<NicknamePeer>;
  readonly store: SetupStore;
}): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const reached: Array<string> = [];
    const link = toFleetLink(input.fetcher);
    // Stamp this machine's edits when they are made, even with no peer in reach,
    // so an edit made offline keeps its own time against a peer's.
    yield* input.store.outgoing;
    for (const peer of input.peers) {
      const local = yield* input.store.outgoing;
      // Nothing to share yet: a peer turned on later sends its copy here instead.
      if (!local.enabled) continue;
      const reply = yield* Effect.promise(() => exchangeSharedModelSetup(link, peer, local));
      if (reply === null) continue;
      reached.push(peer.id);
      yield* input.store.merge(reply);
    }
    return reached;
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
      { setup: merged.value },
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
    const round = targets.load.pipe(
      Effect.flatMap((config) =>
        syncSharedModelSetup({
          fetcher: FleetTargets.linkOf(targets),
          peers: peersFrom(config?.machines),
          store,
        }),
      ),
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
    yield* settings.streamChanges.pipe(
      Stream.map(watched),
      Stream.changesWith(sameSetupValues),
      Stream.debounce(Duration.seconds(1)),
      Stream.runForEach(() => round),
      Effect.forkScoped,
    );
  }),
);

type ServerSettingsValue = Effect.Success<
  ServerSettings.ServerSettingsService["Service"]["getSettings"]
>;
