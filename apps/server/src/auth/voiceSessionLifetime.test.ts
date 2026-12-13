/**
 * A locked phone's voice login (1690 D-09): a session that holds only
 * `voice:converse` lasts 7 days; every other phone session still lasts 1
 * hour; removing the phone ends the voice session at once.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  AuthStandardClientScopes,
  AuthVoiceConverseScope,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { mintPairingOf } from "../cloud/voiceMint.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import * as DpopReplayStore from "./DpopReplayStore.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as EnvironmentAuthPolicy from "./EnvironmentAuthPolicy.ts";
import * as PairingGrantStore from "./PairingGrantStore.ts";
import * as SessionStore from "./SessionStore.ts";
import { dpopSessionTtl, DPOP_SESSION_TTL, VOICE_SESSION_TTL } from "./EnvironmentAuthPolicy.ts";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import { makeTestDpopKey } from "./dpopProof.testkit.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import { approveConnectPhone } from "./voicePhoneApproval.testkit.ts";

// The scope vocabulary of clients released before granular permissions, frozen
// as in `packages/contracts/src/auth.test.ts`: an old client decodes `scopes` with it.
const decodeOldScopes = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Literals([
      "orchestration:read",
      "orchestration:operate",
      "terminal:operate",
      "review:write",
      "access:read",
      "access:write",
      "relay:read",
      "relay:write",
    ]),
  ),
);

const HOUR = 60 * 60;
const WEEK = 7 * 24 * HOUR;
const PHONE_KEY = "phone-key";

const layerEnvironmentAuth = EnvironmentAuth.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-voice-lifetime-test-" })),
);
const metadata = { deviceType: "mobile" as const, os: "iOS", browser: "App" };

/** The same auth, on a device list whose writes fail (a full or unreadable disk). */
const layerTrustWriteFails = Layer.effect(
  EnvironmentAuth.EnvironmentAuth,
  EnvironmentAuth.make,
).pipe(
  Layer.provideMerge(
    Layer.effect(
      ConnectDeviceTrust.ConnectDeviceTrust,
      Effect.map(ConnectDeviceTrust.ConnectDeviceTrust, (trust) => ({
        ...trust,
        remove: () => Effect.fail(new ConnectDeviceTrust.DeviceTrustError({ reason: "storage" })),
      })),
    ).pipe(Layer.provide(ConnectDeviceTrust.layer)),
  ),
  Layer.provideMerge(DpopReplayStore.layer),
  Layer.provideMerge(PairingGrantStore.layer),
  Layer.provideMerge(SessionStore.layer),
  Layer.provideMerge(EnvironmentAuthPolicy.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(
    ServerConfig.layerTest(process.cwd(), { prefix: "studio-voice-revoke-fail-test-" }),
  ),
);

/** The relay mint's pairing link for this phone's key, redeemed with DPoP. */
const redeem = (proofScopes: ReadonlyArray<string>, proofKeyThumbprint = PHONE_KEY) =>
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    yield* approveConnectPhone(proofKeyThumbprint);
    const link = yield* auth.createPairingLink({
      ...mintPairingOf(proofScopes),
      subject: "cloud-connect",
      ttl: Duration.minutes(2),
      proofKeyThumbprint,
    });
    return yield* auth.exchangeBootstrapCredentialForAccessToken(
      link.credential,
      undefined,
      metadata,
      { proofKeyThumbprint, overConnect: true },
    );
  });

describe("voice session lifetime (D-09)", () => {
  it("is 7 days only for a session that holds voice:converse alone", () => {
    expect(Duration.toSeconds(dpopSessionTtl([AuthVoiceConverseScope]))).toBe(WEEK);
    expect(dpopSessionTtl([AuthVoiceConverseScope])).toBe(VOICE_SESSION_TTL);
    expect(dpopSessionTtl(AuthStandardClientScopes)).toBe(DPOP_SESSION_TTL);
    expect(dpopSessionTtl([AuthVoiceConverseScope, AuthOrchestrationReadScope])).toBe(
      DPOP_SESSION_TTL,
    );
    expect(dpopSessionTtl([])).toBe(DPOP_SESSION_TTL);
  });
});

it.layer(NodeServices.layer)("redeemed phone sessions", (it) => {
  it.effect("a voice-only login lasts 7 days", () =>
    Effect.gen(function* () {
      const voice = yield* redeem(["voice:converse"]);
      expect(voice.scope).toBe("voice:converse");
      expect(voice.token_type).toBe("DPoP");
      expect(voice.expires_in).toBeGreaterThan(WEEK - 60);
      expect(voice.expires_in).toBeLessThanOrEqual(WEEK);
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );

  it.effect("a normal phone session still lasts 1 hour", () =>
    Effect.gen(function* () {
      const normal = yield* redeem(["environment:connect"]);
      expect(normal.scope).not.toContain("voice:converse");
      expect(normal.expires_in).toBeGreaterThan(HOUR - 60);
      expect(normal.expires_in).toBeLessThanOrEqual(HOUR);
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );

  it.effect("removing the phone ends its voice session at once", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      yield* redeem(["voice:converse"]);
      yield* redeem(["environment:connect"]);
      yield* redeem(["voice:converse"], "other-phone-key");
      const before = yield* auth.listSessions();
      expect(before.filter((session) => session.subject === "cloud-connect")).toHaveLength(3);

      // What the relay's removal order and the catch-up pull both call (ConnectPhoneRevocation).
      expect(yield* auth.revokeSessionsByProofKeyThumbprints([PHONE_KEY])).toBe(2);

      const left = (yield* auth.listSessions()).filter(
        (session) => session.subject === "cloud-connect",
      );
      expect(left).toHaveLength(1);
      expect(left[0]!.scopes).toEqual(["voice:converse"]);
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );

  it.effect("an open voice socket ends at the 7-day expiry, a normal one only on revoke", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      yield* redeem(["voice:converse"]);
      yield* redeem(["environment:connect"], "normal-phone-key");
      const listed = (yield* auth.listSessions()).filter(
        (session) => session.subject === "cloud-connect",
      );
      const isVoice = (scopes: ReadonlyArray<string>) => scopes.join() === "voice:converse";
      const watch = (voice: boolean) => {
        const row = listed.find((session) => isVoice(session.scopes) === voice)!;
        return auth.watchSessionEnd({
          sessionId: row.sessionId,
          method: row.method,
          scopes: row.scopes,
          subject: row.subject,
          proofKeyThumbprint: voice ? PHONE_KEY : "normal-phone-key",
          clientDeviceType: "mobile",
          ...(row.expiresAt === undefined ? {} : { expiresAt: row.expiresAt }),
        });
      };
      const voice = yield* Effect.forkChild(yield* watch(true));
      const normal = yield* Effect.forkChild(yield* watch(false));
      const voiceRow = listed.find((session) => isVoice(session.scopes))!;
      const untilExpiry =
        voiceRow.expiresAt!.epochMilliseconds - DateTime.toEpochMillis(yield* DateTime.now);

      yield* TestClock.adjust(Duration.millis(untilExpiry - 60_000));
      expect(voice.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("2 minutes");
      yield* Fiber.join(voice);
      // A normal phone session renews hourly; its socket ends on revoke, not expiry.
      expect(normal.pollUnsafe()).toBeUndefined();
      yield* Fiber.interrupt(normal);
    }).pipe(Effect.provide(layerEnvironmentAuth), Effect.scoped),
  );

  it.effect("a voice login opens its socket with DPoP, without a ticket", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      // DPoP proofs carry wall-clock time.
      // @effect-diagnostics-next-line globalDateInEffect:off
      yield* TestClock.setTime(Date.now());
      const key = makeTestDpopKey();
      const voice = yield* redeem(["voice:converse"], key.thumbprint);
      const host = "prod-0123456789abcdef.spec-weave.com";
      const upgrade = HttpServerRequest.fromWeb(
        new Request("http://127.0.0.1/ws", {
          headers: {
            host,
            "x-forwarded-proto": "https",
            "cf-connecting-ip": "203.0.113.9",
            authorization: `DPoP ${voice.access_token}`,
            dpop: key.proof({
              method: "GET",
              url: `https://${host}/ws`,
              accessToken: voice.access_token,
            }),
          },
        }),
      );
      const session = yield* auth.authenticateWebSocketUpgrade(upgrade);
      expect([...session.scopes]).toEqual(["voice:converse"]);
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );

  it.effect("a pairing credential minted before the phone was removed gets no voice login", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const trust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
      yield* approveConnectPhone(PHONE_KEY);
      // The relay minted this before the removal; the phone has not redeemed it yet.
      const pending = yield* auth.createPairingLink({
        ...mintPairingOf(["voice:converse"]),
        subject: "cloud-connect",
        ttl: Duration.minutes(2),
        proofKeyThumbprint: PHONE_KEY,
      });
      // What ConnectPhoneRevocation does with the relay's removal order.
      yield* auth.revokeSessionsByProofKeyThumbprints([PHONE_KEY]);
      yield* trust.remove(ConnectDeviceTrust.deviceKeyOfThumbprint(PHONE_KEY));

      const refused = yield* auth
        .exchangeBootstrapCredentialForAccessToken(pending.credential, undefined, metadata, {
          proofKeyThumbprint: PHONE_KEY,
          overConnect: true,
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ServerAuthInvalidCredentialError",
        deviceRefusal: "device_not_approved",
      });
      expect(
        (yield* auth.listSessions()).filter((session) => session.subject === "cloud-connect"),
      ).toHaveLength(0);
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );

  it.effect("the owner's revoke forgets the phone here before it answers, with no relay push", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const trust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
      yield* redeem(["voice:converse"]);
      const phoneSession = (yield* auth.listSessions()).find(
        (session) => session.subject === "cloud-connect",
      )!;
      // Minted by the relay before the revoke; the phone has not spent them yet.
      const pending = yield* Effect.forEach(
        [["voice:converse"], ["environment:connect"]],
        (scopes) =>
          auth.createPairingLink({
            ...mintPairingOf(scopes),
            subject: "cloud-connect",
            ttl: Duration.minutes(2),
            proofKeyThumbprint: PHONE_KEY,
          }),
      );
      const owner = yield* auth.issueSession({
        subject: "voice-revoke-owner",
        scopes: AuthStandardClientScopes,
      });

      // Authorized clients > Revoke. The relay never pushes this removal back to this Mac.
      const result = yield* auth.revokeClientSession(owner.sessionId, phoneSession.sessionId);
      expect(result).toEqual({ revoked: true, connectProofKeyThumbprint: PHONE_KEY });
      expect(yield* trust.isApproved(ConnectDeviceTrust.deviceKeyOfThumbprint(PHONE_KEY))).toBe(
        false,
      );

      // Even approved again, the codes minted before the revoke are spent for nothing.
      yield* approveConnectPhone(PHONE_KEY);
      for (const link of pending) {
        const refused = yield* auth
          .exchangeBootstrapCredentialForAccessToken(link.credential, undefined, metadata, {
            proofKeyThumbprint: PHONE_KEY,
            overConnect: true,
          })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ServerAuthInvalidCredentialError");
      }
      expect(
        (yield* auth.listSessions()).filter((session) => session.subject === "cloud-connect"),
      ).toHaveLength(0);
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );

  it.effect("a revoke whose approval write fails changes nothing, so a retry is safe", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const phone = yield* auth.issueSession({
        subject: "cloud-connect",
        scopes: ["voice:converse"],
        proofKeyThumbprint: PHONE_KEY,
      });
      const pending = yield* auth.createPairingLink({
        ...mintPairingOf(["voice:converse"]),
        subject: "cloud-connect",
        ttl: Duration.minutes(2),
        proofKeyThumbprint: PHONE_KEY,
      });
      const owner = yield* auth.issueSession({
        subject: "voice-revoke-owner",
        scopes: AuthStandardClientScopes,
      });

      const failed = yield* auth
        .revokeClientSession(owner.sessionId, phone.sessionId)
        .pipe(Effect.flip);
      expect(failed._tag).toBe("ServerAuthSessionRevocationError");
      // The phone's session and its unspent code are both still there to revoke again.
      expect(
        (yield* auth.listSessions()).filter((session) => session.subject === "cloud-connect"),
      ).toHaveLength(1);
      expect((yield* auth.listPairingLinks()).map((link) => link.id)).toContain(pending.id);
    }).pipe(Effect.provide(layerTrustWriteFails)),
  );

  it.effect("lists voice sessions and pairings in a shape old clients still decode", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      yield* redeem(["voice:converse"]);
      yield* auth.createPairingLink({
        ...mintPairingOf(["voice:converse"]),
        subject: "cloud-connect",
        ttl: Duration.minutes(2),
        proofKeyThumbprint: "unredeemed-phone-key",
      });

      const sessions = (yield* auth.listClientSessions(
        AuthSessionId.make("another-session"),
      )).filter((session) => session.subject === "cloud-connect");
      const links = (yield* auth.listPairingLinks()).filter(
        (link) => link.subject === "cloud-connect",
      );
      expect(sessions).toHaveLength(1);
      expect(links).toHaveLength(1);
      for (const listed of [...sessions, ...links]) {
        // The legacy field never carries the new scope; only `permissions` does.
        expect(listed.scopes).toEqual([]);
        expect(decodeOldScopes(listed.scopes)).toEqual([]);
        expect(listed.permissions).toEqual(["voice:converse"]);
      }
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );
});
