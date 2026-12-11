/**
 * The relay's form of a phone's grouping hint. Every install on one phone
 * sends the same hash of a seed that never leaves the phone; the relay hashes
 * it again with the account's user id, so the stored value cannot be matched
 * across accounts. It groups rows in "Your phones" only: removal, dedupe,
 * tombstones and token exchange never read it.
 */
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";

const phoneIdentityPattern = /^[0-9a-f]{64}$/;

/**
 * The hint when it is 64 lowercase hex characters, otherwise undefined. A
 * malformed hint is ignored, not rejected, so a bad build keeps its push.
 */
export const normalizePhoneIdentity = (raw: string | null | undefined): string | undefined =>
  typeof raw === "string" && phoneIdentityPattern.test(raw) ? raw : undefined;

export const accountPhoneIdentity = Effect.fn("relay.phone_identity.for_account")(function* (
  userId: string,
  hint: string,
) {
  const crypto = yield* Crypto.Crypto;
  const digest = yield* crypto.digest(
    "SHA-256",
    new TextEncoder().encode(`specwithcode-connect-account-phone-v1\n${userId}\n${hint}`),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
});

/** The short group key "Your phones" uses; null for rows without a hint. */
export const phoneGroupOf = (stored: string | null | undefined): string | null =>
  stored ? stored.slice(0, 16) : null;
