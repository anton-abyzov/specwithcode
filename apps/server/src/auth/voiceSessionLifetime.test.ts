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
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { mintPairingOf } from "../cloud/voiceMint.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import { dpopSessionTtl, DPOP_SESSION_TTL, VOICE_SESSION_TTL } from "./EnvironmentAuthPolicy.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";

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

/** The relay mint's pairing link for this phone's key, redeemed with DPoP. */
const redeem = (proofScopes: ReadonlyArray<string>, proofKeyThumbprint = PHONE_KEY) =>
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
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
