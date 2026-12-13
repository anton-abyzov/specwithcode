import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import { relayConnectEntitlements, relayEnvironmentLinks } from "../persistence/schema.ts";
import { layerSqliteRelayDb } from "../testing/sqliteD1.ts";
import * as LinkEligibility from "./LinkEligibility.ts";

const INSTALL = "a".repeat(64);

const layer = (input: {
  readonly verified?: boolean | null;
  readonly enforceAfter?: string;
  readonly pepper?: boolean;
}) =>
  LinkEligibility.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        layerSqliteRelayDb(),
        NodeServices.layer,
        Layer.succeed(
          LinkEligibility.ClerkEmails,
          LinkEligibility.ClerkEmails.of({
            hasVerifiedEmail: () => Effect.succeed(input.verified ?? true),
          }),
        ),
        RelayConfiguration.layer(
          RelayConfiguration.RelayConfiguration.of({
            relayIssuer: "https://relay.example.test",
            apns: null,
            apnsDeliveryJobSigningSecret: Redacted.make("job-secret"),
            clerkSecretKey: Redacted.make("clerk-secret"),
            clerkPublishableKey: "pk_test_test",
            clerkJwtAudience: "studio-code-relay",
            cloudMintPrivateKey: Redacted.make("private-key"),
            cloudMintPublicKey: "public-key",
            managedEndpointBaseDomain: undefined,
            managedEndpointNamespace: undefined,
            // The test clock starts in 1970.
            installGuardEnforceAfter: input.enforceAfter ?? "2999-01-01T00:00:00.000Z",
            ...(input.pepper === false ? {} : { installIdentityPepper: Redacted.make("pepper") }),
          }),
        ),
      ),
    ),
  );

const linkFrom = (userId: string, installHash: string | null) =>
  Effect.gen(function* () {
    const db = yield* RelayDb.RelayDb;
    yield* db.insert(relayEnvironmentLinks).values({
      userId,
      environmentId: `env-${userId}`,
      environmentPublicKey: `key-${userId}`,
      endpointHttpBaseUrl: "https://env.example.test",
      endpointWsBaseUrl: "wss://env.example.test",
      endpointProviderKind: "cloudflare_tunnel",
      managedTunnelsEnabled: true,
      installHash,
      createdAt: "1970-01-01T00:00:00.000Z",
      updatedAt: "1970-01-01T00:00:00.000Z",
    });
  });

const check = (userId: string, installHash: string | null) =>
  Effect.gen(function* () {
    const eligibility = yield* LinkEligibility.LinkEligibility;
    return yield* eligibility.check({ userId, environmentId: "env-new", installHash });
  });

describe("LinkEligibility", () => {
  it("reads a verified address from Clerk's user shape", () => {
    expect(
      LinkEligibility.hasVerifiedEmailAddress({
        emailAddresses: [
          { verification: { status: "unverified" } },
          { verification: { status: "verified" } },
        ],
      }),
    ).toBe(true);
    expect(LinkEligibility.hasVerifiedEmailAddress({ emailAddresses: [] })).toBe(false);
  });

  it.effect("refuses an account without a verified email, and lets a Clerk outage through", () =>
    Effect.gen(function* () {
      expect(yield* check("user-1", null).pipe(Effect.provide(layer({ verified: false })))).toBe(
        "email_unverified",
      );
      expect(
        yield* check("user-1", null).pipe(Effect.provide(layer({ verified: null }))),
      ).toBeNull();
    }),
  );

  it.effect("hashes the install with the pepper, and stores nothing without one", () =>
    Effect.gen(function* () {
      const hash = yield* LinkEligibility.LinkEligibility.pipe(
        Effect.flatMap((eligibility) => eligibility.installHash(INSTALL)),
        Effect.provide(layer({})),
      );
      expect(hash).toMatch(/^[0-9a-f]{64}$/u);
      expect(hash).not.toBe(INSTALL);
      const none = yield* LinkEligibility.LinkEligibility.pipe(
        Effect.flatMap((eligibility) => eligibility.installHash(INSTALL)),
        Effect.provide(layer({ pepper: false })),
      );
      expect(none).toBeNull();
    }),
  );

  it.effect("only warns about a second free account from one install before the enforce date", () =>
    Effect.gen(function* () {
      yield* linkFrom("first", "install-hash");
      expect(yield* check("second", "install-hash")).toBeNull();
    }).pipe(Effect.provide(layer({}))),
  );

  it.effect("refuses a second free account from one install after the enforce date", () =>
    Effect.gen(function* () {
      yield* linkFrom("first", "install-hash");
      expect(yield* check("second", "install-hash")).toBe("second_free_account");
      // The same account, another install, or no identity at all are fine.
      expect(yield* check("first", "install-hash")).toBeNull();
      expect(yield* check("second", "other-install")).toBeNull();
      expect(yield* check("second", null)).toBeNull();
    }).pipe(Effect.provide(layer({ enforceAfter: "1960-01-01T00:00:00.000Z" }))),
  );

  it.effect("never refuses an account with extra links", () =>
    Effect.gen(function* () {
      yield* linkFrom("first", "install-hash");
      const db = yield* RelayDb.RelayDb;
      yield* db.insert(relayConnectEntitlements).values({
        id: "ent-1",
        userId: "second",
        extraLinks: 1,
        source: "manual",
        createdAt: "1970-01-01T00:00:00.000Z",
        updatedAt: "1970-01-01T00:00:00.000Z",
      });
      expect(yield* check("second", "install-hash")).toBeNull();
    }).pipe(Effect.provide(layer({ enforceAfter: "1960-01-01T00:00:00.000Z" }))),
  );
});
