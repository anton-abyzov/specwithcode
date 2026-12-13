import { AuthSettingsWriteScope } from "@specweave-studio/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { writeFileStringAtomically } from "../atomicWrite.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { type FleetFetch, readBoundedJson } from "../studioFleet.ts";
import {
  CLAUDE_SESSION_OWNERS_FILE,
  decodeSessionOwnersFile,
} from "../usage/claudeSessionOwners.ts";
import {
  CLAUDE_SHARED_OWNERS_FILE,
  type SharedOwners,
  decodeSharedOwners,
  decodeSharedOwnersFile,
  encodeSharedOwners,
  encodeSharedOwnersFile,
  mergeSharedOwners,
  ownSignedInOwners,
} from "../usage/claudeSharedOwners.ts";
import * as FleetTargets from "./FleetTargets.ts";
import { type NicknamePeer, peersFrom } from "./MachineNicknameSync.ts";
import { type FleetLink, fleetRequest, toFleetLink } from "./fleetTransport.ts";

/**
 * Paired servers swap which Claude account each owner id is (1572), so a
 * session run under an account another machine saw signed in is named here
 * too. Same token, scope and transport as the machine nickname exchange.
 */
export const CLAUDE_OWNERS_PATH = "/api/studio/usage-claude-owners";
const MAX_BODY_BYTES = 65_536;
const EXCHANGE_INTERVAL = Duration.minutes(2);

/**
 * Sends this server's entries to one peer, which merges them and answers with
 * its own. Null when the peer is offline, refuses, or is too old to know the
 * route, so the next round retries.
 */
export async function exchangeClaudeOwners(
  fetcher: FleetLink | FleetFetch,
  peer: NicknamePeer,
  local: SharedOwners,
): Promise<SharedOwners | null> {
  try {
    const { response } = await fleetRequest(fetcher, peer, CLAUDE_OWNERS_PATH, {
      method: "POST",
      token: peer.managementToken,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ owners: encodeSharedOwners(local) }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const body = (await readBoundedJson(response, MAX_BODY_BYTES)) as { owners?: unknown };
    return decodeSharedOwners(body?.owners);
  } catch {
    return null;
  }
}

export class ClaudeOwnerStore extends Context.Service<
  ClaudeOwnerStore,
  {
    /** This machine's own sign-ins and what its peers shared, to send. */
    readonly outgoing: Effect.Effect<SharedOwners>;
    /** Keeps what a peer adds; writes only when something changed. */
    readonly merge: (incoming: SharedOwners) => Effect.Effect<void>;
  }
>()("specweave-studio/fleet/ClaudeOwnerSync/ClaudeOwnerStore") {}

/**
 * The store over `<stateDir>`: the report's owner file is read, never written, here.
 * Typed in full, so the server layer that provides it never depends on the checker
 * having inferred it first.
 */
export const storeLayer: Layer.Layer<
  ClaudeOwnerStore,
  never,
  ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
> = Layer.effect(
  ClaudeOwnerStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sharedPath = path.join(config.stateDir, CLAUDE_SHARED_OWNERS_FILE);
    const ownPath = path.join(config.stateDir, CLAUDE_SESSION_OWNERS_FILE);
    const lock = yield* Semaphore.make(1);
    const readText = (file: string) => fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
    const shared = readText(sharedPath).pipe(Effect.map(decodeSharedOwnersFile));
    return ClaudeOwnerStore.of({
      outgoing: Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const own = ownSignedInOwners(decodeSessionOwnersFile(yield* readText(ownPath)), now);
        // Own sign-ins are asserted now, so they win over an older shared entry.
        return mergeSharedOwners(yield* shared, own).owners;
      }),
      merge: (incoming) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const { owners, changed } = mergeSharedOwners(yield* shared, incoming);
            if (!changed) return;
            yield* writeFileStringAtomically({
              filePath: sharedPath,
              contents: encodeSharedOwnersFile(owners),
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, path),
              Effect.catchCause((cause) =>
                Effect.logWarning("could not save shared Claude owners", { cause }),
              ),
            );
          }),
        ),
    });
  }),
);

/** One round with every peer that has a management token. Returns the peers reached. */
export const syncClaudeOwners = (input: {
  readonly fetcher: FleetLink | FleetFetch;
  readonly peers: ReadonlyArray<NicknamePeer>;
  readonly store: ClaudeOwnerStore["Service"];
}): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const reached: Array<string> = [];
    const link = toFleetLink(input.fetcher);
    for (const peer of input.peers) {
      const local = yield* input.store.outgoing;
      const reply = yield* Effect.promise(() => exchangeClaudeOwners(link, peer, local));
      if (reply === null) continue;
      reached.push(peer.id);
      yield* input.store.merge(reply);
    }
    return reached;
  });

const refusal = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: { "cache-control": "no-store" } });

/**
 * The receiving half: a paired server's management token holds settings write here.
 * The store is read when the route is built, so it is an ordinary layer requirement
 * the server provides, not a per-request one.
 */
export const routeLayer = Layer.unwrap(
  Effect.gen(function* () {
    const store = yield* ClaudeOwnerStore;
    return HttpRouter.add(
      "POST",
      CLAUDE_OWNERS_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
        if (Option.isNone(session)) return refusal(401, "unauthorized");
        if (!session.value.scopes.includes(AuthSettingsWriteScope))
          return refusal(403, "forbidden");
        const body = yield* request.json.pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
          Effect.option,
        );
        const incoming = Option.flatMap(body, (value) =>
          Option.fromNullishOr(decodeSharedOwners((value as { owners?: unknown } | null)?.owners)),
        );
        if (Option.isNone(incoming)) return refusal(400, "invalid_request");
        yield* store.merge(incoming.value);
        return HttpServerResponse.jsonUnsafe(
          { owners: encodeSharedOwners(yield* store.outgoing) },
          { headers: { "cache-control": "no-store" } },
        );
      }),
    );
  }),
);

/** The sending half: a round every two minutes; a failed peer waits for the next. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const targets = yield* FleetTargets.FleetTargets;
    const store = yield* ClaudeOwnerStore;
    const round = targets.load.pipe(
      Effect.flatMap((config) =>
        syncClaudeOwners({
          fetcher: FleetTargets.linkOf(targets),
          peers: peersFrom(config?.machines),
          store,
        }),
      ),
      Effect.catchCause(() => Effect.void),
    );
    yield* round.pipe(Effect.repeat(Schedule.spaced(EXCHANGE_INTERVAL)), Effect.forkScoped);
  }),
);
