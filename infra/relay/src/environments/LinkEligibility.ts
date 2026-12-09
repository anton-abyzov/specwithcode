/**
 * Who may take a new managed link (1649 AC-05).
 *
 * Free links are per Clerk account, so the relay asks for two things before a
 * machine takes a new managed slot:
 *
 * - the account has a verified email address (read from Clerk; an outage lets
 *   the link through and logs it, so Clerk being down never blocks a link);
 * - no other free account already has a live managed link from the same
 *   install. The machine sends its install identity, not salted per account,
 *   and the relay stores only a hash of it peppered with a relay-only secret.
 *   Until `installGuardEnforceAfter` this only logs; after it, it refuses.
 *   An account with an override or an extra-links entitlement is not free and
 *   is never refused here. A machine on an older build sends no install
 *   identity and is not checked.
 *
 * Machines that already hold a managed link are never checked again.
 *
 * @module environments/LinkEligibility
 */
import { createClerkClient } from "@clerk/backend";
import { and, eq, gt, isNull, ne, or } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import {
  relayConnectEntitlements,
  relayEnvironmentLinks,
  relayManagedTunnelLimits,
} from "../persistence/schema.ts";
import type { ManagedTunnelLimitDetail } from "./ManagedTunnelLimits.ts";

const CLERK_TIMEOUT = Duration.seconds(3);

export class ClerkEmails extends Context.Service<
  ClerkEmails,
  {
    /** True or false from Clerk; null when Clerk could not be asked. */
    readonly hasVerifiedEmail: (userId: string) => Effect.Effect<boolean | null>;
  }
>()("studio-relay/environments/LinkEligibility/ClerkEmails") {}

interface ClerkUserEmails {
  readonly emailAddresses?: ReadonlyArray<{
    readonly verification?: { readonly status?: string | null } | null;
  }> | null;
}

export function hasVerifiedEmailAddress(user: ClerkUserEmails): boolean {
  return (user.emailAddresses ?? []).some((entry) => entry.verification?.status === "verified");
}

export const layerClerkEmails = Layer.effect(
  ClerkEmails,
  Effect.gen(function* () {
    const config = yield* RelayConfiguration.RelayConfiguration;
    return ClerkEmails.of({
      hasVerifiedEmail: (userId) =>
        Effect.tryPromise(() =>
          createClerkClient({
            secretKey: Redacted.value(config.clerkSecretKey),
            publishableKey: config.clerkPublishableKey,
          }).users.getUser(userId),
        ).pipe(
          Effect.timeout(CLERK_TIMEOUT),
          Effect.map(hasVerifiedEmailAddress),
          Effect.catch((error) =>
            Effect.logWarning("Could not read the account's email from Clerk; link allowed", {
              errorTag: (error as { _tag?: string })._tag ?? "error",
            }).pipe(Effect.as(null)),
          ),
        ),
    });
  }),
);

export type LinkEligibilityRefusal = Extract<
  ManagedTunnelLimitDetail,
  "email_unverified" | "second_free_account"
>;

export class LinkEligibility extends Context.Service<
  LinkEligibility,
  {
    /** The peppered install hash to store on the link; null without an identity or pepper. */
    readonly installHash: (installIdentity: string | undefined) => Effect.Effect<string | null>;
    /** Null when the account may take a new managed link here; else why not. */
    readonly check: (input: {
      readonly userId: string;
      readonly environmentId: string;
      readonly installHash: string | null;
    }) => Effect.Effect<LinkEligibilityRefusal | null>;
  }
>()("studio-relay/environments/LinkEligibility") {}

export const make = Effect.gen(function* () {
  const config = yield* RelayConfiguration.RelayConfiguration;
  const db = yield* RelayDb.RelayDb;
  const crypto = yield* Crypto.Crypto;
  const emails = yield* ClerkEmails;

  const installHash = (installIdentity: string | undefined) =>
    Effect.gen(function* () {
      if (installIdentity === undefined || config.installIdentityPepper === undefined) return null;
      const digest = yield* crypto.digest(
        "SHA-256",
        new TextEncoder().encode(
          `specwithcode-connect-install-v1\n${Redacted.value(config.installIdentityPepper)}\n${installIdentity}`,
        ),
      );
      return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    }).pipe(Effect.orElseSucceed(() => null));

  const isPaidOrGranted = (userId: string, now: string) =>
    Effect.gen(function* () {
      const overrides = yield* db
        .select({ userId: relayManagedTunnelLimits.userId })
        .from(relayManagedTunnelLimits)
        .where(eq(relayManagedTunnelLimits.userId, userId))
        .limit(1);
      if (overrides.length > 0) return true;
      const entitlements = yield* db
        .select({ id: relayConnectEntitlements.id })
        .from(relayConnectEntitlements)
        .where(
          and(
            eq(relayConnectEntitlements.userId, userId),
            or(
              isNull(relayConnectEntitlements.periodEnd),
              gt(relayConnectEntitlements.periodEnd, now),
            ),
          ),
        )
        .limit(1);
      return entitlements.length > 0;
    });

  const check = Effect.fn("relay.link_eligibility.check")(
    function* (input: {
      readonly userId: string;
      readonly environmentId: string;
      readonly installHash: string | null;
    }) {
      const verified = yield* emails.hasVerifiedEmail(input.userId);
      if (verified === false) {
        yield* Effect.logInfo("Refused a managed link: no verified email", {
          environmentId: input.environmentId,
        });
        return "email_unverified" as const;
      }
      if (input.installHash === null) return null;
      const nowDateTime = yield* DateTime.now;
      const now = DateTime.formatIso(nowDateTime);
      const others = yield* db
        .select({ userId: relayEnvironmentLinks.userId })
        .from(relayEnvironmentLinks)
        .where(
          and(
            eq(relayEnvironmentLinks.installHash, input.installHash),
            isNull(relayEnvironmentLinks.revokedAt),
            eq(relayEnvironmentLinks.managedTunnelsEnabled, true),
            ne(relayEnvironmentLinks.userId, input.userId),
          ),
        )
        .limit(1);
      if (others.length === 0) return null;
      if (yield* isPaidOrGranted(input.userId, now)) return null;
      const enforcing =
        now >=
        (config.installGuardEnforceAfter ?? RelayConfiguration.DEFAULT_INSTALL_GUARD_ENFORCE_AFTER);
      yield* Effect.logWarning(
        enforcing
          ? "Refused a second free account's managed link from one install"
          : "A second free account linked a managed machine from one install (warning only)",
        { environmentId: input.environmentId, enforcing },
      );
      return enforcing ? ("second_free_account" as const) : null;
    },
    (effect) =>
      // A failed read lets the link through: the caps still hold, and the
      // provision that follows would fail on the same database anyway.
      effect.pipe(
        Effect.catchTags({
          EffectDrizzleQueryError: (error) =>
            Effect.logWarning("Could not check managed link eligibility; link allowed", {
              errorTag: error._tag,
            }).pipe(Effect.as(null)),
        }),
      ),
  );

  return LinkEligibility.of({ installHash, check });
});

export const layer = Layer.effect(LinkEligibility, make);

/** Lets every link through and stores no install hash; for tests and stages without Clerk. */
export const layerAllowAll = Layer.succeed(
  LinkEligibility,
  LinkEligibility.of({
    installHash: () => Effect.succeed(null),
    check: () => Effect.succeed(null),
  }),
);
