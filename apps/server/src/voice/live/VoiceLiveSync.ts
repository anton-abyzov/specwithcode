// @effect-diagnostics nodeBuiltinImport:off - a small private JSON file in the state folder, as VoiceSpend.ts; Effect's Crypto has no SHA-256 digest here.
/**
 * Keeps live voice the same on every paired machine (1719): the OpenAI key and
 * the live preferences. The phone and the Watch reach live voice only through
 * the machine that hosts Persi, so a key saved in another machine's Settings
 * must reach that one. The rules are in `voiceLiveSyncCore.ts`.
 *
 * Same peers, tokens and route as the shared model setup
 * (`fleet/SharedModelSetupSync.ts`): Connect, else the tailnet, with each
 * peer's management token. The receiving route answers only a fleet machine's
 * management session holding settings write, and returns the key only sealed
 * to the one-use public key in that request (`fleet/fileTransfer/seal.ts`).
 *
 * Edits made on this machine are found by print (`detectLocalEdits`), every
 * few seconds and before anything a peer sent is applied, so the voice RPCs
 * need no hook here and a fresh edit always outranks an older peer's.
 *
 * @module VoiceLiveSync
 */
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import { AuthSettingsWriteScope } from "@specweave-studio/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as FleetTargets from "../../fleet/FleetTargets.ts";
import { newReceivingKey, seal, unseal } from "../../fleet/fileTransfer/seal.ts";
import { type FleetLink, fleetRequest, toFleetLink } from "../../fleet/fleetTransport.ts";
import { type FleetFetch, type FleetTarget, readBoundedJson } from "../../studioFleet.ts";
import {
  DEFAULT_VOICE_LIVE_PREFERENCES,
  VoiceLiveBudget,
  type VoiceLivePreferences,
} from "./liveBudget.ts";
import { VoiceBridge } from "./VoiceBridge.ts";
import { VoiceKeyStore, type VoiceKeyStoreShape } from "./VoiceKeyStore.ts";
import {
  nodeVoiceSpendFile,
  parseVoiceSpend,
  type VoiceSpendFile,
  voiceSpendPath,
} from "./VoiceSpend.ts";
import {
  detectLocalEdits,
  localState,
  NO_KEY,
  preferencesPrint,
  shouldSendKey,
  takesFrom,
  VoiceSyncAnswer,
  VoiceSyncRequest,
  VoiceSyncStamps,
  type VoiceSyncState,
} from "./voiceLiveSyncCore.ts";

export const VOICE_LIVE_SYNC_PATH = "/api/studio/voice-live-sync";
export const VOICE_LIVE_SYNC_FILE = "voice-live-sync.json";
const MAX_BODY_BYTES = 16_384;
/** How often local edits are looked for; every fourth look also asks the peers. */
const LOOK_INTERVAL = Duration.seconds(15);
const LOOKS_PER_ROUND = 4;
/** Binds a sealed key to this use, apart from file transfers. */
const SEAL_INFO = new TextEncoder().encode("specwithcode voice live key v1");

const StampsJson = Schema.fromJsonString(VoiceSyncStamps);
const decodeStamps = Schema.decodeUnknownOption(StampsJson);
const encodeStamps = Schema.encodeSync(StampsJson);
const decodeRequest = Schema.decodeUnknownOption(VoiceSyncRequest);
const decodeAnswer = Schema.decodeUnknownOption(VoiceSyncAnswer);

/**
 * A paired machine this one can ask, as `fleet/MachineNicknameSync.ts` names
 * it. Not imported from there: reaching the settings module through the voice
 * layer tips the server's layer graph past what TypeScript checks.
 */
export type VoiceSyncPeer = Pick<FleetTarget, "id" | "url" | "connectUrl" | "environmentId"> & {
  readonly managementToken: string;
};

/** The paired machines with a management token. */
export const voicePeersFrom = (
  machines: ReadonlyArray<FleetTarget> | undefined,
): ReadonlyArray<VoiceSyncPeer> =>
  (machines ?? []).flatMap((machine) =>
    machine.managementToken
      ? [
          {
            id: machine.id,
            url: machine.url,
            ...(machine.connectUrl === undefined ? {} : { connectUrl: machine.connectUrl }),
            environmentId: machine.environmentId,
            managementToken: machine.managementToken,
          },
        ]
      : [],
  );

export const voiceLiveSyncPath = (stateDir: string) =>
  NodePath.join(stateDir, VOICE_LIVE_SYNC_FILE);

/** This machine's environment id, as stamps name it. */
const thisMachine = Effect.gen(function* () {
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  return Option.isSome(environment) ? String(yield* environment.value.getEnvironmentId) : "local";
});

const nowIso = Effect.map(Clock.currentTimeMillis, (millis) =>
  DateTime.formatIso(DateTime.makeUnsafe(millis)),
);

/** A short hash of the key, never the key: enough to see that it changed. */
const keyPrintOf = (key: Redacted.Redacted<string> | null) =>
  key === null
    ? NO_KEY
    : NodeCrypto.createHash("sha256")
        .update(`specwithcode voice key print\0${Redacted.value(key)}`)
        .digest("hex")
        .slice(0, 16);

/** What a machine holds for sync, read from its files and its key store. */
export interface VoiceSyncSource {
  readonly stampFile: VoiceSpendFile;
  readonly keys: VoiceKeyStoreShape;
  /** Null when they could not be read: then they are neither shared nor stamped. */
  readonly preferences: Effect.Effect<VoiceLivePreferences | null>;
  readonly self: Effect.Effect<string>;
}

const readStamps = (file: VoiceSpendFile) =>
  Effect.map(file.read, (read) =>
    read.type === "text" ? Option.getOrNull(decodeStamps(read.text)) : null,
  );

const writeStamps = (file: VoiceSpendFile, stamps: VoiceSyncStamps) =>
  Effect.asVoid(file.write(`${encodeStamps(stamps)}\n`));

/**
 * What this machine holds now. The key is `unknown` when its store could not
 * be read (a locked Keychain, a timeout): that is never taken as a removal.
 */
const readNow = (source: VoiceSyncSource) =>
  Effect.gen(function* () {
    const stamps = yield* readStamps(source.stampFile);
    const key = yield* source.keys.lookup;
    const preferences = yield* source.preferences;
    return {
      stamps,
      key,
      keyPrint: key === "unknown" ? null : keyPrintOf(key),
      preferences,
      preferencesPrint: preferences === null ? null : preferencesPrint(preferences),
    };
  });

/**
 * This machine's state as a peer may see it. An item that could not be read,
 * or that changed here and is not stamped yet, is withheld: it is not offered
 * under an older stamp.
 */
export const stateOf = (source: VoiceSyncSource): Effect.Effect<VoiceSyncState> =>
  Effect.gen(function* () {
    const now = yield* readNow(source);
    const state = localState({
      stamps: now.stamps,
      keySaved: now.key !== null && now.key !== "unknown",
      preferences: now.preferences ?? DEFAULT_VOICE_LIVE_PREFERENCES,
      self: yield* source.self,
    });
    const printed = now.stamps;
    const keyHeld =
      now.keyPrint === null ||
      (printed?.keyPrint !== undefined && printed.keyPrint !== now.keyPrint);
    const preferencesHeld =
      now.preferencesPrint === null ||
      (printed?.preferencesPrint !== undefined &&
        printed.preferencesPrint !== now.preferencesPrint);
    return {
      key: keyHeld ? null : state.key,
      preferences: preferencesHeld ? null : state.preferences,
    };
  });

/** The answer to a peer's request: this machine's state, and its key sealed when newer. */
export const answerFor = (
  source: VoiceSyncSource,
  request: VoiceSyncRequest,
): Effect.Effect<VoiceSyncAnswer> =>
  Effect.gen(function* () {
    const state = yield* stateOf(source);
    if (!shouldSendKey(state, request.state)) return { state };
    const key = yield* source.keys.lookup;
    if (key === null || key === "unknown") return { state };
    const sealedKey = yield* Effect.try(() =>
      seal(new TextEncoder().encode(Redacted.value(key)), request.receivingKey, SEAL_INFO),
    ).pipe(Effect.option);
    return Option.isSome(sealedKey) ? { state, sealedKey: sealedKey.value } : { state };
  });

/** What a round may change on this machine; each change goes through this machine's own bridge. */
export interface VoiceSyncTarget extends VoiceSyncSource {
  readonly setKey: (key: string) => Effect.Effect<void>;
  readonly clearKey: Effect.Effect<void>;
  /** False when this machine refused them; nothing is stamped then. */
  readonly setPreferences: (values: VoiceLivePreferences) => Effect.Effect<boolean>;
  /** Serializes looks and incoming changes, so neither writes over the other. */
  readonly lock: Semaphore.Semaphore;
}

/** Stamps what changed here since the last look. True when something did. Run inside the lock. */
const stampLocalEdits = (source: VoiceSyncSource): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const now = yield* readNow(source);
    const next = detectLocalEdits({
      stamps: now.stamps,
      keyPrint: now.keyPrint,
      preferencesPrint: now.preferencesPrint,
      stamp: { at: yield* nowIso, by: yield* source.self },
    });
    if (next === null) return false;
    yield* writeStamps(source.stampFile, next);
    // Only a stamp is news for the peers; a first print is not.
    return next.key !== now.stamps?.key || next.preferences !== now.stamps?.preferences;
  });

/** Looks for local edits now. True when one was stamped. */
export const lookForLocalEdits = (target: VoiceSyncTarget): Effect.Effect<boolean> =>
  target.lock.withPermits(1)(stampLocalEdits(target));

/**
 * Sends this machine's state and a fresh public key to one peer, and returns
 * its answer. Null when the peer is offline, refuses, or is too old to know
 * the route; the next round retries.
 */
export async function askPeer(
  fetcher: FleetLink | FleetFetch,
  peer: VoiceSyncPeer,
  request: VoiceSyncRequest,
): Promise<VoiceSyncAnswer | null> {
  try {
    const { response } = await fleetRequest(fetcher, peer, VOICE_LIVE_SYNC_PATH, {
      method: "POST",
      token: peer.managementToken,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return Option.getOrNull(decodeAnswer(await readBoundedJson(response, MAX_BODY_BYTES)));
  } catch {
    return null;
  }
}

/**
 * Applies one peer's answer under the lock. Local edits are stamped first, so
 * one made since the request outranks the peer's older change. Prints are of
 * the values applied, never read back, so a Settings edit landing meanwhile is
 * still seen as an edit. Returns what changed.
 */
const applyAnswer = (
  target: VoiceSyncTarget,
  answer: VoiceSyncAnswer,
  receiving: ReturnType<typeof newReceivingKey>,
): Effect.Effect<ReadonlyArray<string>> =>
  target.lock.withPermits(1)(
    Effect.gen(function* () {
      yield* stampLocalEdits(target);
      const mine = yield* stateOf(target);
      // A key this machine cannot read now is left alone, whatever the peer holds.
      const keyUnknown = (yield* target.keys.lookup) === "unknown";
      const changed: Array<string> = [];
      for (const take of takesFrom(mine, answer)) {
        let patch: Partial<VoiceSyncStamps>;
        if (take.kind === "preferences") {
          if (!(yield* target.setPreferences(take.values))) continue;
          patch = { preferences: take.stamp, preferencesPrint: preferencesPrint(take.values) };
        } else if (keyUnknown) {
          continue;
        } else if (take.kind === "clear") {
          yield* target.clearKey;
          patch = { key: take.stamp, keyPrint: NO_KEY };
        } else {
          const opened = yield* Effect.try(() =>
            new TextDecoder().decode(unseal(take.sealedKey, receiving, SEAL_INFO)),
          ).pipe(Effect.option);
          if (Option.isNone(opened) || opened.value === "") continue;
          yield* target.setKey(opened.value);
          patch = { key: take.stamp, keyPrint: keyPrintOf(Redacted.make(opened.value)) };
        }
        changed.push(take.kind);
        const stamps = (yield* readStamps(target.stampFile)) ?? { version: 1 as const };
        yield* writeStamps(target.stampFile, { ...stamps, ...patch, version: 1 });
      }
      return changed;
    }),
  );

/** How a round reaches one peer; null when it could not. */
export type VoiceSyncAsk = (
  peer: VoiceSyncPeer,
  request: VoiceSyncRequest,
) => Effect.Effect<VoiceSyncAnswer | null>;

/** Asks over the fleet link, as the running server does. */
export const askOverFleet =
  (fetcher: FleetLink | FleetFetch): VoiceSyncAsk =>
  (peer, request) => {
    const link = toFleetLink(fetcher);
    return Effect.promise(() => askPeer(link, peer, request));
  };

/** One round: ask every peer, and take whatever it holds that is newer. Returns the peers reached. */
export const syncVoiceLive = (input: {
  readonly ask: VoiceSyncAsk;
  readonly peers: ReadonlyArray<VoiceSyncPeer>;
  readonly target: VoiceSyncTarget;
}): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const reached: Array<string> = [];
    yield* lookForLocalEdits(input.target);
    for (const peer of input.peers) {
      const receiving = newReceivingKey();
      const state = yield* stateOf(input.target);
      const answer = yield* input.ask(peer, { state, receivingKey: receiving.publicKey });
      if (answer === null) continue;
      reached.push(peer.id);
      const changed = yield* applyAnswer(input.target, answer, receiving);
      if (changed.length > 0)
        yield* Effect.logInfo("voice.live-sync.took", { peer: peer.id, changed });
    }
    return reached;
  });

/**
 * The spend file's preferences: the defaults when it is missing, null when it
 * cannot be read or parsed, so defaults are never offered in place of a choice.
 */
const preferencesFrom = (file: VoiceSpendFile) =>
  Effect.map(file.read, (read): VoiceLivePreferences | null =>
    read.type === "missing"
      ? DEFAULT_VOICE_LIVE_PREFERENCES
      : read.type === "text"
        ? (parseVoiceSpend(read.text)?.preferences ?? null)
        : null,
  );

/** The rounds: a look for local edits every 15 seconds, and the peers asked after an edit and once a minute. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const keys = yield* VoiceKeyStore;
    const budget = yield* VoiceLiveBudget;
    const bridge = yield* VoiceBridge;
    const targets = yield* FleetTargets.FleetTargets;
    const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
    const self = Option.isSome(environment)
      ? Effect.map(environment.value.getEnvironmentId, String)
      : Effect.succeed("local");
    const target: VoiceSyncTarget = {
      stampFile: nodeVoiceSpendFile(voiceLiveSyncPath(config.stateDir)),
      keys,
      // An unreadable spend file reads as defaults: never share or stamp those.
      preferences: budget.available
        ? Effect.map(budget.snapshot, (snapshot) => snapshot.preferences)
        : Effect.succeed(null),
      self,
      setKey: (key) => Effect.asVoid(bridge.setLiveKey(key)),
      clearKey: Effect.asVoid(bridge.clearLiveKey),
      // Through the bridge: a locked-phone switch turned off ends sessions here too.
      setPreferences: (values) =>
        bridge.updatePreferences(values).pipe(
          Effect.as(true),
          Effect.catch((error) =>
            Effect.as(
              Effect.logWarning("voice.live-sync.preferences-refused", { reason: error.reason }),
              false,
            ),
          ),
        ),
      lock: Semaphore.makeUnsafe(1),
    };
    const round = targets.load.pipe(
      Effect.flatMap((fleet) =>
        syncVoiceLive({
          ask: askOverFleet(FleetTargets.linkOf(targets)),
          peers: voicePeersFrom(fleet?.machines),
          target,
        }),
      ),
      Effect.catchCause(() => Effect.void),
    );
    let looks = 0;
    const tick = Effect.gen(function* () {
      looks = (looks + 1) % LOOKS_PER_ROUND;
      const edited = yield* lookForLocalEdits(target);
      if (edited || looks === 0) yield* round;
    }).pipe(Effect.catchCause(() => Effect.void));
    yield* tick.pipe(Effect.repeat(Schedule.spaced(LOOK_INTERVAL)), Effect.forkScoped);
  }),
);

const refusal = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: { "cache-control": "no-store" } });

/**
 * The answering half. Only a paired machine's management session with settings
 * write may ask: a window's or a phone's token never reads the key, even sealed.
 * Read-only here; the asking machine applies what it takes on its own side.
 */
export const routeLayer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const source: VoiceSyncSource = {
      stampFile: nodeVoiceSpendFile(voiceLiveSyncPath(config.stateDir)),
      keys: yield* VoiceKeyStore,
      preferences: preferencesFrom(nodeVoiceSpendFile(voiceSpendPath(config.stateDir))),
      self: thisMachine,
    };
    return HttpRouter.add(
      "POST",
      VOICE_LIVE_SYNC_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
        if (Option.isNone(session)) return refusal(401, "unauthorized");
        if (
          session.value.subject !== EnvironmentAuth.FLEET_INVITATION_SUBJECT ||
          !session.value.scopes.includes(AuthSettingsWriteScope)
        )
          return refusal(403, "forbidden");
        const body = yield* request.json.pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
          Effect.option,
        );
        const incoming = Option.flatMap(body, decodeRequest);
        if (Option.isNone(incoming)) return refusal(400, "invalid_request");
        const answer = yield* answerFor(source, incoming.value);
        return HttpServerResponse.jsonUnsafe(answer, { headers: { "cache-control": "no-store" } });
      }),
    );
  }),
);
