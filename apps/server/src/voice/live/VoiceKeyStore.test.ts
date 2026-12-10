import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import type * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { makeKeychainToken, type KeychainToken } from "../../cloudEnvironments/keychainToken.ts";
import { makeVoiceKeyStore, VOICE_KEY_SECRET } from "./VoiceKeyStore.ts";

const KEY = "sk-test-voice-0000000000000000000000";

const memorySecrets = () => {
  const values = new Map<string, Uint8Array>();
  const store = {
    get: (name: string) => Effect.sync(() => Option.fromNullishOr(values.get(name))),
    set: (name: string, value: Uint8Array) => Effect.sync(() => void values.set(name, value)),
    create: (name: string, value: Uint8Array) => Effect.sync(() => void values.set(name, value)),
    getOrCreateRandom: () => Effect.die("unused"),
    remove: (name: string) => Effect.sync(() => void values.delete(name)),
  } as unknown as ServerSecretStore.ServerSecretStore["Service"];
  const read = (name: string) => {
    const bytes = values.get(name);
    return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
  };
  return { store, read };
};

describe("the voice OpenAI key store (1690)", () => {
  it.effect("keeps the key in the private file store off macOS", () =>
    Effect.gen(function* () {
      const secrets = memorySecrets();
      const keys = makeVoiceKeyStore(makeKeychainToken("/state", "linux"), secrets.store);
      expect(yield* keys.get).toBeNull();
      yield* keys.set(KEY);
      const saved = yield* keys.get;
      expect(saved === null ? null : Redacted.value(saved)).toBe(KEY);
      // Logging the key never prints it.
      expect(String(saved)).not.toContain(KEY);
      yield* keys.clear;
      expect(yield* keys.get).toBeNull();
      expect(secrets.read(VOICE_KEY_SECRET)).toBeUndefined();
    }),
  );

  it.effect("masks a Keychain copy that could not be removed, so it never comes back", () =>
    Effect.gen(function* () {
      const secrets = memorySecrets();
      const inKeychain: string | null = KEY;
      const lockedKeychain: KeychainToken = {
        available: true,
        get: Effect.sync(() => inKeychain),
        lookup: Effect.sync(() =>
          inKeychain === null
            ? { type: "missing" as const }
            : { type: "found" as const, value: inKeychain },
        ),
        set: () => Effect.succeed(false),
        clear: Effect.succeed(false),
      };
      const keys = makeVoiceKeyStore(lockedKeychain, secrets.store);
      expect((yield* keys.get) === null).toBe(false);
      yield* keys.clear;
      expect(secrets.read(VOICE_KEY_SECRET)).toBe("cleared");
      expect(yield* keys.get).toBeNull();
    }),
  );

  it.effect("never hands a key with spaces or quotes to `security -i`", () =>
    Effect.gen(function* () {
      const keychain = makeKeychainToken("/state", "darwin", "SpecWithCode voice OpenAI key");
      expect(yield* keychain.set('sk-test" -w x; delete-keychain login')).toBe(false);
    }),
  );
});
