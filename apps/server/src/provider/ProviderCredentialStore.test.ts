import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ProviderInstanceId } from "@specweave-studio/contracts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ProviderCredentialStore from "./ProviderCredentialStore.ts";

it.effect("isolates provider bindings and preserves opaque credentials", () =>
  Effect.gen(function* () {
    const data = new Map<string, Uint8Array>();
    const secretStore = ServerSecretStore.ServerSecretStore.of({
      get: (name) => Effect.sync(() => Option.fromUndefinedOr(data.get(name))),
      set: (name, value) =>
        Effect.sync(() => {
          data.set(name, value);
        }),
      remove: (name) =>
        Effect.sync(() => {
          data.delete(name);
        }),
      create: () => Effect.die("unused"),
      getOrCreateRandom: () => Effect.die("unused"),
    });
    const a = yield* ProviderCredentialStore.make("cursor", "../../personal").pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
    );
    const b = yield* ProviderCredentialStore.make("cursor", "work").pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
    );
    const c = yield* ProviderCredentialStore.make("other", "../../personal").pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
    );
    const bytes = Uint8Array.from([0, 255, 128, 1]);
    yield* a.set(bytes);
    assert.deepStrictEqual(Option.getOrThrow(yield* a.get), bytes);
    assert.isTrue(Option.isNone(yield* b.get));
    assert.isTrue(Option.isNone(yield* c.get));
    assert.isFalse(a.binding.key.includes("/"));
    // Stored credentials are found by this name, so it must not change between releases.
    assert.strictEqual(
      a.binding.key,
      "provider-auth-db3cc9436c8272847fe0c152ba8b0d4695af90acd916f555649e17ba6efe6094",
    );
    // The default Cursor instance: showing it as Grok Build never moves its sign-in (1639 AC-05).
    const builtIn = yield* ProviderCredentialStore.make("cursor", "cursor").pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
    );
    assert.strictEqual(
      builtIn.binding.key,
      "provider-auth-02a8ae355046b982b21f46e0b092be604758b64fa8ae971800289f628c780a54",
    );
    const long = yield* ProviderCredentialStore.make("a".repeat(64), "b".repeat(64)).pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
    );
    assert.isBelow(long.binding.key.length, 255);
    const delimiter = yield* ProviderCredentialStore.make("cur", "sor../../personal").pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
    );
    assert.notStrictEqual(delimiter.binding.key, a.binding.key);
    yield* a.remove;
    assert.isTrue(Option.isNone(yield* a.get));
  }).pipe(Effect.provide(NodeCrypto.layer)),
);

it.effect("removes no sign-in for drivers named like Object.prototype members", () =>
  Effect.gen(function* () {
    const removed: Array<string> = [];
    const secretStore = ServerSecretStore.ServerSecretStore.of({
      get: () => Effect.succeed(Option.none()),
      set: () => Effect.void,
      remove: (name) =>
        Effect.sync(() => {
          removed.push(name);
        }),
      create: () => Effect.die("unused"),
      getOrCreateRandom: () => Effect.die("unused"),
    });
    for (const driver of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
      yield* ProviderCredentialStore.removeInstanceCredentials(
        driver,
        ProviderInstanceId.make("work"),
      ).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore));
    }
    assert.deepEqual(removed, []);
    yield* ProviderCredentialStore.removeInstanceCredentials(
      "cursor",
      ProviderInstanceId.make("work"),
    ).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore));
    assert.lengthOf(removed, 1);
  }).pipe(Effect.provide(NodeCrypto.layer)),
);
