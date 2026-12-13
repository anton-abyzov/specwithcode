/**
 * The owner's OpenAI key for live voice (1690, D-06): its own key, saved on
 * this machine only, never the Codex or ChatGPT sign-in and never
 * `OPENAI_API_KEY`. The macOS login Keychain first (item "SpecWithCode voice
 * OpenAI key"), the server's private secret store elsewhere or when the
 * Keychain refuses, in the same order as the Hetzner token
 * (`cloudEnvironments/CloudEnvironments.ts`). No call returns the key; only the
 * bridge reads it, to talk to OpenAI.
 */
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { makeKeychainToken, type KeychainToken } from "../../cloudEnvironments/keychainToken.ts";
import * as ServerConfig from "../../config.ts";

export const VOICE_KEY_SECRET = "voice-openai-api-key";
const KEYCHAIN_SERVICE = "SpecWithCode voice OpenAI key";
/** In the file store: the key was removed while the Keychain copy could not be. */
const CLEARED = "cleared";

export interface VoiceKeyStoreShape {
  readonly get: Effect.Effect<Redacted.Redacted<string> | null>;
  /** Like `get`, but `unknown` when a store could not be read (1719): never a removal. */
  readonly lookup: Effect.Effect<Redacted.Redacted<string> | null | "unknown">;
  readonly set: (key: string) => Effect.Effect<void>;
  readonly clear: Effect.Effect<void>;
}

export class VoiceKeyStore extends Context.Service<VoiceKeyStore, VoiceKeyStoreShape>()(
  "specweave-studio/voice/live/VoiceKeyStore",
) {}

export const makeVoiceKeyStore = (
  keychain: KeychainToken,
  secrets: ServerSecretStore.ServerSecretStore["Service"],
): VoiceKeyStoreShape => {
  const file = {
    get: secrets.get(VOICE_KEY_SECRET).pipe(
      Effect.map(
        Option.match({ onNone: () => null, onSome: (bytes) => new TextDecoder().decode(bytes) }),
      ),
      Effect.orElseSucceed(() => null),
    ),
    set: (value: string) =>
      secrets.set(VOICE_KEY_SECRET, new TextEncoder().encode(value)).pipe(Effect.orDie),
    clear: secrets.remove(VOICE_KEY_SECRET).pipe(Effect.ignore),
  };
  const fileLookup = secrets.get(VOICE_KEY_SECRET).pipe(
    Effect.map(
      Option.match({
        onNone: () => null as string | null | "unknown",
        onSome: (bytes) => new TextDecoder().decode(bytes),
      }),
    ),
    Effect.orElseSucceed((): "unknown" => "unknown"),
  );
  return {
    lookup: Effect.flatMap(fileLookup, (fromFile) => {
      if (fromFile === "unknown") return Effect.succeed("unknown" as const);
      if (fromFile === CLEARED) return Effect.succeed(null);
      if (fromFile !== null && fromFile !== "") return Effect.succeed(Redacted.make(fromFile));
      return Effect.map(keychain.lookup, (found) =>
        found.type === "found"
          ? found.value === ""
            ? null
            : Redacted.make(found.value)
          : found.type === "missing"
            ? null
            : ("unknown" as const),
      );
    }),
    // The file holds a key only when the Keychain refused the last save, so it
    // is read first: a stale Keychain copy never shadows a newer key.
    get: Effect.flatMap(file.get, (fromFile) =>
      fromFile === CLEARED
        ? Effect.succeed(null)
        : fromFile !== null
          ? Effect.succeed(fromFile)
          : keychain.get,
    ).pipe(Effect.map((key) => (key === null || key === "" ? null : Redacted.make(key)))),
    set: (key) =>
      Effect.flatMap(keychain.set(key), (inKeychain) =>
        inKeychain ? file.clear : Effect.andThen(keychain.clear, file.set(key)),
      ),
    // A Keychain copy that could not be removed (locked) is masked by a marker.
    clear: Effect.flatMap(keychain.clear, (cleared) => (cleared ? file.clear : file.set(CLEARED))),
  };
};

export const layer = Layer.effect(
  VoiceKeyStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const platform = yield* HostProcessPlatform;
    return makeVoiceKeyStore(
      makeKeychainToken(config.stateDir, platform, KEYCHAIN_SERVICE),
      secrets,
    );
  }),
);
