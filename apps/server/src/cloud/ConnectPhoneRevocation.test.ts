// @effect-diagnostics-next-line nodeBuiltinImport:off - real Ed25519 keys for the relay's mint key.
import * as NodeCrypto from "node:crypto";
import { EnvironmentId } from "@specweave-studio/contracts";
import {
  RELAY_REVOKE_CLIENT_KEYS_REQUEST_TYP,
  RELAY_MINT_REQUEST_TYP,
  signRelayJwt,
} from "@specweave-studio/shared/relayJwt";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse, type HttpClientRequest } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import {
  EMPTY_VOICE_SPEND,
  encodeVoiceSpend,
  nodeVoiceSpendFile,
  voiceSpendPath,
} from "../voice/live/VoiceSpend.ts";
import {
  CLOUD_LINKED_USER_ID,
  CLOUD_MINT_PUBLIC_KEY,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_ISSUER_SECRET,
  RELAY_URL_SECRET,
} from "./config.ts";
import * as ConnectPhoneRevocation from "./ConnectPhoneRevocation.ts";

const environmentId = EnvironmentId.make("env-revoke-test");
const relayUrl = "https://relay.spec-weave.com";
const linkedUserId = "user_owner";

const mintKeys = NodeCrypto.generateKeyPairSync("ed25519");
const mintPrivateKey = mintKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const mintPublicKey = mintKeys.publicKey.export({ type: "spki", format: "pem" }).toString();

const alreadyExists = (name: string) =>
  new ServerSecretStore.SecretStorePersistError({
    resource: name,
    cause: PlatformError.systemError({
      _tag: "AlreadyExists",
      module: "FileSystem",
      method: "open",
      pathOrDescriptor: `${name}.bin`,
    }),
  });

/** Secrets that cannot be read, and whether writes fail, for now: a passing store fault. */
interface StoreFaults {
  readonly unreadable: Set<string>;
  writesFail: boolean;
}

function makeMemorySecretStore(
  initial: ReadonlyArray<readonly [string, string]>,
  faults: StoreFaults = { unreadable: new Set(), writesFail: false },
) {
  const values = new Map<string, Uint8Array>(
    initial.map(([name, value]) => [name, new TextEncoder().encode(value)] as const),
  );
  const store: ServerSecretStore.ServerSecretStore["Service"] = {
    get: (name) =>
      faults.unreadable.has(name)
        ? Effect.fail(new ServerSecretStore.SecretStoreReadError({ resource: name, cause: "busy" }))
        : Effect.sync(() => Option.fromNullishOr(values.get(name))),
    set: (name, value) =>
      faults.writesFail
        ? Effect.fail(
            new ServerSecretStore.SecretStorePersistError({ resource: name, cause: "full" }),
          )
        : Effect.sync(() => void values.set(name, value)),
    create: (name, value) =>
      values.has(name)
        ? Effect.fail(alreadyExists(name))
        : Effect.sync(() => void values.set(name, value)),
    getOrCreateRandom: () => Effect.die("unused"),
    remove: (name) => Effect.sync(() => void values.delete(name)),
  };
  return { store, values };
}

const linkedSecrets = [
  [CLOUD_MINT_PUBLIC_KEY, mintPublicKey],
  [RELAY_ISSUER_SECRET, relayUrl],
  [RELAY_URL_SECRET, relayUrl],
  [RELAY_ENVIRONMENT_CREDENTIAL_SECRET, "environment-credential"],
  [CLOUD_LINKED_USER_ID, linkedUserId],
] as const;

interface Harness {
  readonly secrets?: ReadonlyArray<readonly [string, string]>;
  readonly respond?: (request: HttpClientRequest.HttpClientRequest) => Response;
}

const makeHarness = (input: Harness = {}) => {
  const faults: StoreFaults = { unreadable: new Set(), writesFail: false };
  const { store, values } = makeMemorySecretStore(input.secrets ?? linkedSecrets, faults);
  const revokedKeys: Array<ReadonlyArray<string>> = [];
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const layer = ConnectPhoneRevocation.layer.pipe(
    Layer.provide(Layer.succeed(ServerSecretStore.ServerSecretStore, store)),
    Layer.provide(
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(environmentId),
      }),
    ),
    Layer.provide(
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({
        revokeSessionsByProofKeyThumbprints: (proofKeyThumbprints) =>
          Effect.sync(() => {
            revokedKeys.push(proofKeyThumbprints);
            return proofKeyThumbprints.length;
          }),
      }),
    ),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            requests.push(request);
            const response = input.respond?.(request) ?? Response.json({}, { status: 500 });
            return HttpClientResponse.fromWeb(request, response);
          }),
        ),
      ),
    ),
  );
  return { layer, revokedKeys, requests, values, faults };
};

const requestJson = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.sync(() => {
    const body = request.body;
    return body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(body.body)) : null;
  });

// Proofs are dated by the Effect clock, which the service checks them against.
const nowSeconds = Clock.currentTimeMillis.pipe(Effect.map((millis) => Math.floor(millis / 1_000)));

const signRevokeOrder = (
  overrides: (now: number) => Record<string, unknown> = () => ({}),
  typ?: string,
) =>
  Effect.gen(function* () {
    const now = yield* nowSeconds;
    return yield* signRelayJwt({
      privateKey: mintPrivateKey,
      typ: typ ?? RELAY_REVOKE_CLIENT_KEYS_REQUEST_TYP,
      payload: {
        iss: relayUrl,
        aud: `studio-env:${environmentId}`,
        sub: linkedUserId,
        jti: NodeCrypto.randomUUID(),
        iat: now,
        exp: now + 120,
        environmentId,
        proofKeyThumbprints: ["phone-key-1", "phone-key-2"],
        nonce: NodeCrypto.randomUUID(),
        scope: ["environment:revoke-client"],
        ...overrides(now),
      },
    });
  });

/** A device list that records which approvals were forgotten (1690). */
const recordingTrust = () => {
  const removed: Array<string> = [];
  const trust = {
    remove: (key: string) =>
      Effect.sync(() => {
        removed.push(key);
        return null;
      }),
  } as unknown as ConnectDeviceTrust.ConnectDeviceTrustShape;
  return { trust, removed };
};

describe("a removed phone's approval (1690)", () => {
  it.effect("is forgotten with its sessions when the relay orders the removal", () => {
    const harness = makeHarness();
    const { trust, removed } = recordingTrust();
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      yield* revocation.revokeClientKeys({ proof: yield* signRevokeOrder() });
      expect(removed).toEqual([
        ConnectDeviceTrust.deviceKeyOfThumbprint("phone-key-1"),
        ConnectDeviceTrust.deviceKeyOfThumbprint("phone-key-2"),
      ]);
    }).pipe(
      Effect.provide(harness.layer),
      Effect.provideService(ConnectDeviceTrust.ConnectDeviceTrust, trust),
    );
  });

  it.effect("is forgotten by the catch-up when the relay's order was missed", () => {
    const harness = makeHarness({
      respond: () => Response.json({ proofKeyThumbprints: ["phone-key-3"] }),
    });
    const { trust, removed } = recordingTrust();
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      expect(yield* revocation.syncRemovedClientKeys()).toBe(1);
      expect(harness.revokedKeys).toEqual([["phone-key-3"]]);
      expect(removed).toEqual([ConnectDeviceTrust.deviceKeyOfThumbprint("phone-key-3")]);
    }).pipe(
      Effect.provide(harness.layer),
      Effect.provideService(ConnectDeviceTrust.ConnectDeviceTrust, trust),
    );
  });

  it.effect("still ends the sessions when the device list cannot be written", () => {
    const harness = makeHarness();
    const failing = {
      remove: () => Effect.fail(new ConnectDeviceTrust.DeviceTrustError({ reason: "damaged" })),
    } as unknown as ConnectDeviceTrust.ConnectDeviceTrustShape;
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      expect(yield* revocation.revokeClientKeys({ proof: yield* signRevokeOrder() })).toEqual({
        revoked: 2,
      });
    }).pipe(
      Effect.provide(harness.layer),
      Effect.provideService(ConnectDeviceTrust.ConnectDeviceTrust, failing),
    );
  });
});

describe("ConnectPhoneRevocation.revokeClientKeys", () => {
  it.effect("ends every session bound to the ordered keys", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      const proof = yield* signRevokeOrder();
      expect(yield* revocation.revokeClientKeys({ proof })).toEqual({ revoked: 2 });
      expect(harness.revokedKeys).toEqual([["phone-key-1", "phone-key-2"]]);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("refuses a replayed order", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      const proof = yield* signRevokeOrder();
      yield* revocation.revokeClientKeys({ proof });
      const replay = yield* Effect.flip(revocation.revokeClientKeys({ proof }));
      expect(replay._tag).toBe("CloudLinkProofReplayedError");
      expect(harness.revokedKeys).toHaveLength(1);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect.each([
    { name: "another account", overrides: () => ({ sub: "user_other" }) },
    { name: "another environment", overrides: () => ({ environmentId: "env-other" }) },
    { name: "another audience", overrides: () => ({ aud: "studio-env:env-other" }) },
    { name: "a wider scope", overrides: () => ({ scope: ["environment:revoke-client", "x"] }) },
    { name: "a different scope", overrides: () => ({ scope: ["environment:connect"] }) },
    { name: "an unbounded lifetime", overrides: (now: number) => ({ exp: now + 3_600 }) },
    { name: "no keys", overrides: () => ({ proofKeyThumbprints: [] }) },
  ])("refuses an order for $name", ({ overrides }) => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      const proof = yield* signRevokeOrder(overrides);
      const error = yield* Effect.flip(revocation.revokeClientKeys({ proof }));
      expect(error._tag).toBe("CloudLinkProofRejectedError");
      expect(error.message).toBe("Invalid cloud revoke request.");
      expect(harness.revokedKeys).toEqual([]);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("refuses a proof of another kind or signed by another key", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      const mintTyped = yield* signRevokeOrder(undefined, RELAY_MINT_REQUEST_TYP);
      const now = yield* nowSeconds;
      const otherKey = NodeCrypto.generateKeyPairSync("ed25519")
        .privateKey.export({ type: "pkcs8", format: "pem" })
        .toString();
      const forged = yield* signRelayJwt({
        privateKey: otherKey,
        typ: RELAY_REVOKE_CLIENT_KEYS_REQUEST_TYP,
        payload: {
          iss: relayUrl,
          aud: `studio-env:${environmentId}`,
          sub: linkedUserId,
          jti: "jti",
          iat: now,
          exp: now + 60,
          environmentId,
          proofKeyThumbprints: ["phone-key-1"],
          nonce: "nonce",
          scope: ["environment:revoke-client"],
        },
      });
      for (const proof of [mintTyped, forged]) {
        const error = yield* Effect.flip(revocation.revokeClientKeys({ proof }));
        expect(error._tag).toBe("CloudLinkProofRejectedError");
      }
      expect(harness.revokedKeys).toEqual([]);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("fails as internal when this environment was never linked", () => {
    const harness = makeHarness({ secrets: [] });
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      const error = yield* Effect.flip(revocation.revokeClientKeys({ proof: "proof" }));
      expect(error._tag).toBe("ServerAuthCloudMintPublicKeyMissingError");
    }).pipe(Effect.provide(harness.layer));
  });
});

describe("ConnectPhoneRevocation relay calls", () => {
  it.effect("removes a revoked phone's key from the account", () => {
    const harness = makeHarness({ respond: () => Response.json({ removed: true }) });
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      expect(yield* revocation.removeAtRelay("phone-key-1")).toBe("removed");
      const [request] = harness.requests;
      expect(request?.method).toBe("POST");
      expect(request?.url).toBe(`${relayUrl}/v1/environments/${environmentId}/client-keys/remove`);
      expect(request?.headers.authorization).toBe("Bearer environment-credential");
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("answers none quietly when the relay finds no phone with the key", () => {
    const harness = makeHarness({ respond: () => Response.json({ removed: false }) });
    const levels: Array<string> = [];
    const logger = Logger.make(({ logLevel }) => void levels.push(logLevel));
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      expect(yield* revocation.removeAtRelay("web-key")).toBe("none");
      expect(harness.requests).toHaveLength(1);
      // A browser's key is not a failure: nothing is logged as a warning or error.
      expect(levels.filter((level) => level === "Warn" || level === "Error")).toEqual([]);
    }).pipe(
      Effect.provide(
        Layer.merge(harness.layer, Logger.layer([logger], { mergeWithExisting: false })),
      ),
    );
  });

  it.effect("never fails a revoke when the relay refuses or is unlinked", () => {
    const failing = makeHarness({ respond: () => new Response("down", { status: 503 }) });
    const unlinked = makeHarness({ secrets: [] });
    return Effect.gen(function* () {
      const fromFailing = yield* ConnectPhoneRevocation.ConnectPhoneRevocation.pipe(
        Effect.flatMap((revocation) => revocation.removeAtRelay("phone-key-1")),
        Effect.provide(failing.layer),
      );
      const fromUnlinked = yield* ConnectPhoneRevocation.ConnectPhoneRevocation.pipe(
        Effect.flatMap((revocation) => revocation.removeAtRelay("phone-key-1")),
        Effect.provide(unlinked.layer),
      );
      expect([fromFailing, fromUnlinked]).toEqual(["pending", "none"]);
      expect(unlinked.requests).toEqual([]);
      // Nothing to retry for a machine that is not linked.
      expect(unlinked.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(false);
    });
  });

  it.effect(
    "keeps a removal the relay missed and sends it again until the relay records it",
    () => {
      let relayUp = false;
      const harness = makeHarness({
        respond: () =>
          relayUp ? Response.json({ removed: true }) : new Response("down", { status: 503 }),
      });
      const pending = () => {
        const raw = harness.values.get(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET);
        return raw === undefined ? null : new TextDecoder().decode(raw);
      };
      return Effect.gen(function* () {
        const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
        expect(yield* revocation.removeAtRelay("phone-key-1")).toBe("pending");
        // Kept in this machine's outbox, which outlives a restart, with its cutoff.
        const kept = JSON.stringify([
          { proofKeyThumbprint: "phone-key-1", requestedAt: "1970-01-01T00:00:00.000Z" },
        ]);
        expect(pending()).toBe(kept);
        // Still down: kept.
        expect(yield* revocation.retryPendingRemovals()).toBe(1);
        expect(pending()).toBe(kept);

        relayUp = true;
        expect(yield* revocation.retryPendingRemovals()).toBe(0);
        expect(pending()).toBeNull();
        const removals = harness.requests.filter((request) =>
          request.url.endsWith("/client-keys/remove"),
        );
        expect(removals.length).toBeGreaterThanOrEqual(3);
        // The first send carries no cutoff: the relay removes the phone as it is,
        // whatever this Mac's clock says.
        expect(yield* requestJson(removals[0]!)).toEqual({ proofKeyThumbprint: "phone-key-1" });
        // Every replay is the same operation, bound to the time of the revoke.
        for (const request of removals.slice(1)) {
          expect(yield* requestJson(request)).toEqual({
            proofKeyThumbprint: "phone-key-1",
            requestedAt: "1970-01-01T00:00:00.000Z",
            operationId: "phone-key-1@1970-01-01T00:00:00.000Z",
          });
        }
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect("a phone revoked again after signing in again is removed by the later revoke", () => {
    const T1 = "1970-01-01T00:00:00.000Z";
    const T3 = "1970-01-01T00:10:00.000Z";
    let relayUp = false;
    const sent: Array<unknown> = [];
    const harness = makeHarness({
      respond: (request) => {
        if (!relayUp) return new Response("down", { status: 503 });
        const body = JSON.parse(
          new TextDecoder().decode((request.body as { body: Uint8Array }).body),
        );
        sent.push(body);
        // The phone signed in again at T2, between the two revokes.
        return Response.json(
          body.requestedAt === T1 ? { removed: false, superseded: true } : { removed: true },
        );
      },
    });
    const pending = () => {
      const raw = harness.values.get(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET);
      return raw === undefined ? null : JSON.parse(new TextDecoder().decode(raw));
    };
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      expect(yield* revocation.removeAtRelay("phone-key-1")).toBe("pending");
      yield* TestClock.adjust("10 minutes");
      expect(yield* revocation.removeAtRelay("phone-key-1")).toBe("pending");
      // The later revoke replaces the earlier one.
      expect(pending()).toEqual([{ proofKeyThumbprint: "phone-key-1", requestedAt: T3 }]);

      relayUp = true;
      expect(yield* revocation.retryPendingRemovals()).toBe(0);
      expect(sent).toEqual([
        { proofKeyThumbprint: "phone-key-1", requestedAt: T3, operationId: `phone-key-1@${T3}` },
      ]);
      expect(pending()).toBeNull();
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("a direct removal drops the earlier queued one, so it never replays later", () => {
    let relayUp = false;
    const sent: Array<unknown> = [];
    const harness = makeHarness({
      respond: (request) => {
        if (!relayUp) return new Response("down", { status: 503 });
        sent.push(
          JSON.parse(new TextDecoder().decode((request.body as { body: Uint8Array }).body)),
        );
        return Response.json({ removed: true });
      },
    });
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      // T0: the relay is down, the removal is queued.
      expect(yield* revocation.removeAtRelay("phone-key-1")).toBe("pending");
      expect(harness.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(true);
      // T0 + 30 s: the relay is back and a second revoke removes the phone directly.
      yield* TestClock.adjust("30 seconds");
      relayUp = true;
      expect(yield* revocation.removeAtRelay("phone-key-1")).toBe("removed");
      // The T0 entry it fulfilled is gone.
      expect(harness.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(false);
      // T0 + 60 s: the phone signs in again; a retry runs and sends nothing.
      yield* TestClock.adjust("30 seconds");
      expect(yield* revocation.retryPendingRemovals()).toBe(0);
      yield* TestClock.adjust("10 minutes");
      expect(sent).toEqual([{ proofKeyThumbprint: "phone-key-1" }]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("a revoke queued while an older one is in flight is never dropped with it", () => {
    const T1 = "1970-01-01T00:00:00.000Z";
    const T3 = "1970-01-01T00:10:00.000Z";
    const later = JSON.stringify([{ proofKeyThumbprint: "phone-key-1", requestedAt: T3 }]);
    const sent: Array<string> = [];
    let harness: ReturnType<typeof makeHarness>;
    harness = makeHarness({
      secrets: [
        ...linkedSecrets,
        [
          ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET,
          JSON.stringify([{ proofKeyThumbprint: "phone-key-1", requestedAt: T1 }]),
        ],
      ],
      respond: (request) => {
        const body = JSON.parse(
          new TextDecoder().decode((request.body as { body: Uint8Array }).body),
        );
        sent.push(body.requestedAt);
        if (body.requestedAt !== T1) return Response.json({ removed: true });
        // The owner revokes the phone again while the T1 replay is on the wire.
        harness.values.set(
          ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET,
          new TextEncoder().encode(later),
        );
        return Response.json({ removed: false, superseded: true });
      },
    });
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      expect(yield* revocation.retryPendingRemovals()).toBe(0);
      // The T1 answer removed only the T1 entry; the T3 one is still kept.
      expect(
        new TextDecoder().decode(
          harness.values.get(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET),
        ),
      ).toBe(later);
      expect(yield* revocation.retryPendingRemovals()).toBe(0);
      expect(sent).toEqual([T1, T3]);
      expect(harness.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(false);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("keeps a removal while the relay link cannot be read, never as not linked", () => {
    const harness = makeHarness({ respond: () => Response.json({ removed: true }) });
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      // The credential read fails for a moment: not the same as not linked.
      harness.faults.unreadable.add(RELAY_ENVIRONMENT_CREDENTIAL_SECRET);
      expect(yield* revocation.removeAtRelay("phone-key-1")).toBe("pending");
      expect(yield* revocation.retryPendingRemovals()).toBe(1);
      expect(harness.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(true);
      expect(harness.requests).toHaveLength(0);

      harness.faults.unreadable.clear();
      expect(yield* revocation.retryPendingRemovals()).toBe(0);
      expect(harness.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(false);
      expect(harness.requests.map((request) => request.url)).toEqual([
        `${relayUrl}/v1/environments/${environmentId}/client-keys/remove`,
      ]);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("fails as not recorded when the removal can be neither sent nor kept", () => {
    const harness = makeHarness({ respond: () => new Response("down", { status: 503 }) });
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      harness.faults.writesFail = true;
      const error = yield* Effect.flip(revocation.removeAtRelay("phone-key-1"));
      expect(error._tag).toBe("PhoneRemovalNotRecordedError");
      expect(harness.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(false);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("sends the kept removals at startup", () => {
    const harness = makeHarness({
      secrets: [
        ...linkedSecrets,
        [
          ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET,
          JSON.stringify([
            { proofKeyThumbprint: "phone-key-1", requestedAt: "2026-12-06T10:00:00.000Z" },
          ]),
        ],
      ],
      respond: (request) =>
        request.url.endsWith("/client-keys/remove")
          ? Response.json({ removed: true })
          : Response.json({ proofKeyThumbprints: [] }),
    });
    return Effect.gen(function* () {
      yield* Layer.build(ConnectPhoneRevocation.layerStartupSync);
      yield* Effect.sleep("200 millis").pipe(TestClock.withLive);
      expect(harness.values.has(ConnectPhoneRevocation.PENDING_PHONE_REMOVALS_SECRET)).toBe(false);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("ends the sessions of keys removed while this computer was offline", () => {
    const harness = makeHarness({
      respond: () => Response.json({ proofKeyThumbprints: ["phone-key-3"] }),
    });
    return Effect.gen(function* () {
      const revocation = yield* ConnectPhoneRevocation.ConnectPhoneRevocation;
      expect(yield* revocation.syncRemovedClientKeys()).toBe(1);
      expect(harness.revokedKeys).toEqual([["phone-key-3"]]);
      expect(harness.requests.map((request) => [request.method, request.url])).toEqual([
        ["GET", `${relayUrl}/v1/environments/${environmentId}/client-keys/removed`],
      ]);
    }).pipe(Effect.provide(harness.layer));
  });

  it.effect("checks at startup and again every catch-up interval", () => {
    const harness = makeHarness({
      respond: () => Response.json({ proofKeyThumbprints: ["phone-key-3"] }),
    });
    const checks = () =>
      harness.requests.filter((request) => request.url.endsWith("/client-keys/removed")).length;
    return Effect.gen(function* () {
      yield* Layer.build(ConnectPhoneRevocation.layerStartupSync);
      yield* TestClock.adjust("1 second");
      expect(checks()).toBe(1);
      yield* TestClock.adjust("9 minutes");
      expect(checks()).toBe(1);
      yield* TestClock.adjust(ConnectPhoneRevocation.REMOVED_CLIENT_KEYS_CATCH_UP_INTERVAL);
      expect(checks()).toBe(2);
      yield* TestClock.adjust(ConnectPhoneRevocation.REMOVED_CLIENT_KEYS_CATCH_UP_INTERVAL);
      expect(checks()).toBe(3);
      expect(harness.revokedKeys).toEqual([["phone-key-3"], ["phone-key-3"], ["phone-key-3"]]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("checks every 2 minutes while locked-phone voice is on (1690)", () => {
    const harness = makeHarness({
      respond: () => Response.json({ proofKeyThumbprints: ["phone-key-3"] }),
    });
    const checks = () =>
      harness.requests.filter((request) => request.url.endsWith("/client-keys/removed")).length;
    return Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const spendFile = nodeVoiceSpendFile(voiceSpendPath(config.stateDir));
      yield* spendFile.write(
        encodeVoiceSpend({
          ...EMPTY_VOICE_SPEND,
          preferences: { ...EMPTY_VOICE_SPEND.preferences, lockedPhoneVoice: true },
        }),
      );
      yield* Layer.build(ConnectPhoneRevocation.layerStartupSync);
      yield* TestClock.adjust("1 second");
      expect(checks()).toBe(1);
      // The switch is read from the real file: let that read finish before counting.
      const fileRead = Effect.sleep("200 millis").pipe(TestClock.withLive);
      yield* TestClock.adjust(ConnectPhoneRevocation.VOICE_REMOVED_CLIENT_KEYS_CATCH_UP_INTERVAL);
      yield* fileRead;
      expect(checks()).toBe(2);
      yield* TestClock.adjust(ConnectPhoneRevocation.VOICE_REMOVED_CLIENT_KEYS_CATCH_UP_INTERVAL);
      yield* fileRead;
      expect(checks()).toBe(3);
    }).pipe(
      Effect.provide(
        Layer.merge(
          harness.layer,
          ServerConfig.layerTest(process.cwd(), { prefix: "studio-revoke-voice-" }).pipe(
            Layer.provide(NodeServices.layer),
          ),
        ),
      ),
      Effect.scoped,
    );
  });

  it.effect("keeps checking after a check fails", () => {
    let calls = 0;
    const harness = makeHarness({
      respond: () =>
        (calls += 1) <= 4
          ? new Response("down", { status: 503 })
          : Response.json({ proofKeyThumbprints: ["phone-key-4"] }),
    });
    return Effect.gen(function* () {
      yield* Layer.build(ConnectPhoneRevocation.layerStartupSync);
      // The first check and its three retries fail; it gives up quietly.
      yield* TestClock.adjust("1 minute");
      expect(calls).toBe(4);
      expect(harness.revokedKeys).toEqual([]);
      yield* TestClock.adjust(ConnectPhoneRevocation.REMOVED_CLIENT_KEYS_CATCH_UP_INTERVAL);
      expect(harness.revokedKeys).toEqual([["phone-key-4"]]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("revokes nothing when no phone was removed or the environment is unlinked", () => {
    const empty = makeHarness({ respond: () => Response.json({ proofKeyThumbprints: [] }) });
    const unlinked = makeHarness({ secrets: [] });
    return Effect.gen(function* () {
      for (const harness of [empty, unlinked]) {
        const revoked = yield* ConnectPhoneRevocation.ConnectPhoneRevocation.pipe(
          Effect.flatMap((revocation) => revocation.syncRemovedClientKeys()),
          Effect.provide(harness.layer),
        );
        expect(revoked).toBe(0);
        expect(harness.revokedKeys).toEqual([]);
      }
      expect(unlinked.requests).toEqual([]);
    });
  });
});
