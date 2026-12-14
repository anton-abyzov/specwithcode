import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { type KeychainStoreShape, makeKeychainSecretStorage } from "./keychainSecrets.ts";

/**
 * A Keychain and a secret store held in memory. No `security` call is made:
 * these tests cover only which copy wins and which copy is left behind.
 */
const fixture = () => {
  const items = new Map<string, string>();
  const files = new Map<string, Uint8Array>();
  /** The login Keychain is there but locked: it refuses writes and removals. */
  const state = { locked: false, fileRemoveFails: false, fileWriteFails: false };
  const keychain: KeychainStoreShape = {
    available: true,
    get: (key) => Effect.sync(() => (state.locked ? null : (items.get(key) ?? null))),
    set: (key, value) =>
      Effect.sync(() => {
        if (state.locked) return false;
        items.set(key, value);
        return true;
      }),
    remove: (key) =>
      Effect.sync(() => {
        if (state.locked) return false;
        items.delete(key);
        return true;
      }),
  };
  const secrets = {
    get: (name: string) => Effect.sync(() => Option.fromNullishOr(files.get(name))),
    set: (name: string, value: Uint8Array) =>
      state.fileWriteFails
        ? Effect.fail(
            new ServerSecretStore.SecretStorePersistError({
              resource: "token",
              cause: "disk full",
            }),
          )
        : Effect.sync(() => void files.set(name, value)),
    create: () => Effect.die("unused"),
    remove: (name: string) =>
      state.fileRemoveFails
        ? Effect.fail(
            new ServerSecretStore.SecretStorePersistError({
              resource: "token",
              cause: "cannot unlink",
            }),
          )
        : Effect.sync(() => void files.delete(name)),
    getOrCreateRandom: () => Effect.die("unused"),
  } as unknown as ServerSecretStore.ServerSecretStore["Service"];
  const fileText = (name: string) => {
    const bytes = files.get(name);
    return bytes === undefined ? null : new TextDecoder().decode(bytes);
  };
  return {
    items,
    files,
    state,
    fileText,
    storage: makeKeychainSecretStorage({ keychain, secrets }),
  };
};

it.effect("keeps one copy in the Keychain when it accepts the write", () => {
  const f = fixture();
  return Effect.gen(function* () {
    assert.strictEqual(yield* f.storage.write("token", "v1"), "keychain");
    assert.strictEqual(f.items.get("token"), "v1");
    assert.isNull(f.fileText("token"));
    assert.deepStrictEqual(yield* f.storage.read("token"), Option.some("v1"));
  });
});

it.effect("a value the locked Keychain refused wins over the older one it still holds", () => {
  const f = fixture();
  return Effect.gen(function* () {
    yield* f.storage.write("token", "v1");
    f.state.locked = true;
    // The rotated token goes to the file; the Keychain cannot be written or cleared.
    assert.strictEqual(yield* f.storage.write("token", "v2"), "file");
    assert.strictEqual(f.items.get("token"), "v1");
    assert.strictEqual(f.fileText("token"), "v2");
    assert.deepStrictEqual(yield* f.storage.read("token"), Option.some("v2"));
    assert.strictEqual(f.fileText("token"), "v2");

    // After a restart with the Keychain unlocked, the newer value is read and moved in.
    f.state.locked = false;
    assert.deepStrictEqual(yield* f.storage.read("token"), Option.some("v2"));
    assert.strictEqual(f.items.get("token"), "v2");
    assert.isNull(f.fileText("token"));
    assert.deepStrictEqual(yield* f.storage.read("token"), Option.some("v2"));
  });
});

it.effect("a refused write drops the Keychain's older copy when it can", () => {
  const f = fixture();
  const refusing = makeKeychainSecretStorage({
    keychain: {
      available: true,
      get: (key) => Effect.sync(() => f.items.get(key) ?? null),
      set: () => Effect.succeed(false),
      remove: (key) => Effect.sync(() => f.items.delete(key) || true),
    },
    secrets: {
      get: (name: string) => Effect.sync(() => Option.fromNullishOr(f.files.get(name))),
      set: (name: string, value: Uint8Array) => Effect.sync(() => void f.files.set(name, value)),
      remove: (name: string) => Effect.sync(() => void f.files.delete(name)),
    } as unknown as ServerSecretStore.ServerSecretStore["Service"],
  });
  return Effect.gen(function* () {
    f.items.set("token", "v1");
    assert.strictEqual(yield* refusing.write("token", "v2"), "file");
    assert.isFalse(f.items.has("token"));
    assert.deepStrictEqual(yield* refusing.read("token"), Option.some("v2"));
  });
});

it.effect("moves an older install's file copy into the Keychain on read", () => {
  const f = fixture();
  return Effect.gen(function* () {
    f.files.set("token", new TextEncoder().encode("legacy"));
    assert.deepStrictEqual(yield* f.storage.read("token"), Option.some("legacy"));
    assert.strictEqual(f.items.get("token"), "legacy");
    assert.isNull(f.fileText("token"));
  });
});

it.effect("remove clears both copies, and a missing secret reads as none", () => {
  const f = fixture();
  return Effect.gen(function* () {
    f.items.set("token", "v1");
    f.files.set("token", new TextEncoder().encode("v2"));
    yield* f.storage.remove("token");
    assert.isFalse(f.items.has("token"));
    assert.isNull(f.fileText("token"));
    assert.deepStrictEqual(yield* f.storage.read("token"), Option.none());
  });
});

it.effect(
  "a refused write keeps the Keychain's copy when the file cannot be written either",
  () => {
    const f = fixture();
    const refusing = makeKeychainSecretStorage({
      keychain: {
        available: true,
        get: (key) => Effect.sync(() => f.items.get(key) ?? null),
        set: () => Effect.succeed(false),
        remove: (key) => Effect.sync(() => f.items.delete(key) || true),
      },
      secrets: {
        get: (name: string) => Effect.sync(() => Option.fromNullishOr(f.files.get(name))),
        set: () =>
          Effect.fail(
            new ServerSecretStore.SecretStorePersistError({
              resource: "token",
              cause: "disk full",
            }),
          ),
        remove: (name: string) => Effect.sync(() => void f.files.delete(name)),
      } as unknown as ServerSecretStore.ServerSecretStore["Service"],
    });
    return Effect.gen(function* () {
      f.items.set("token", "v1");
      // The caller rolls back to v1, so v1 must still be there after a restart.
      yield* Effect.flip(refusing.write("token", "v2"));
      assert.strictEqual(f.items.get("token"), "v1");
      assert.deepStrictEqual(yield* refusing.read("token"), Option.some("v1"));
    });
  },
);

it.effect("a file that cannot be removed after a Keychain write takes the new value", () => {
  const f = fixture();
  return Effect.gen(function* () {
    f.files.set("token", new TextEncoder().encode("v1"));
    f.state.fileRemoveFails = true;
    assert.strictEqual(yield* f.storage.write("token", "v2"), "file");
    assert.strictEqual(f.fileText("token"), "v2");
    // The file is read first: it must not bring v1 back over the Keychain's v2.
    assert.deepStrictEqual(yield* f.storage.read("token"), Option.some("v2"));
    assert.strictEqual(f.items.get("token"), "v2");
  });
});
