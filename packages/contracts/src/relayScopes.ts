import * as Schema from "effect/Schema";

/** Scopes a relay DPoP access token may carry; `relay.ts` re-exports them. */
export const RelayEnvironmentConnectScope = "environment:connect" as const;
export const RelayEnvironmentStatusScope = "environment:status" as const;
export const RelayMobileRegistrationScope = "mobile:registration" as const;
/**
 * Mints only voice:converse machine credentials (1690 AC-02): a phone keeps a
 * token with this scope alone for the locked phone. Web clients never get it.
 */
export const RelayVoiceConverseScope = "voice:converse" as const;
export const RelayDpopAccessTokenScope = Schema.Literals([
  RelayEnvironmentConnectScope,
  RelayEnvironmentStatusScope,
  RelayMobileRegistrationScope,
  RelayVoiceConverseScope,
]);
export type RelayDpopAccessTokenScope = typeof RelayDpopAccessTokenScope.Type;
