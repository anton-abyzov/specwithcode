import type { RelayPublicClientId } from "@specweave-studio/contracts/relay";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import * as PhoneRemovals from "../agentActivity/PhoneRemovals.ts";
import * as ClerkSessions from "../auth/ClerkSessions.ts";
import * as ClientKeyRevocations from "../environments/ClientKeyRevocations.ts";
import * as EnvironmentLinks from "../environments/EnvironmentLinks.ts";

/**
 * Removes the user's phone: records the removal and stops its pushes, ends
 * the Clerk sessions it used (so only an interactive sign-in brings it back)
 * and tells the user's linked environments to end its sessions.
 */
export const removePhone = Effect.fn("relay.phone_removal.remove")(function* (
  input: PhoneRemovals.PhoneSelector & {
    readonly onlyPhones?: boolean | undefined;
    readonly exceptEnvironmentId?: string | undefined;
  },
) {
  const removals = yield* PhoneRemovals.PhoneRemovals;
  const sessions = yield* ClerkSessions.ClerkSessions;
  const revocations = yield* ClientKeyRevocations.ClientKeyRevocations;
  const result = yield* removals.remove(input);
  yield* Effect.annotateCurrentSpan({
    "relay.phone_removal.removed": result.removed,
    "relay.phone_removal.sessions": result.clerkSessionIds.length,
    "relay.phone_removal.keys": result.proofKeyThumbprints.length,
  });
  yield* Effect.all(
    [
      Effect.forEach(result.clerkSessionIds, (sessionId) => sessions.revoke(sessionId), {
        concurrency: "unbounded",
        discard: true,
      }),
      revocations.notify({
        userId: input.userId,
        proofKeyThumbprints: result.proofKeyThumbprints,
        exceptEnvironmentId: input.exceptEnvironmentId,
      }),
    ],
    { concurrency: 2, discard: true },
  );
  return result;
});

/**
 * The first time a removed phone shows a device id, key or Clerk session its
 * removal lacks (a registration made before keys were recorded, or a phone
 * removed by key alone), records it and ends it: Clerk signs that session
 * out and linked environments drop that key. Best effort.
 */
const backfillRemoval = Effect.fnUntraced(function* (
  removal: PhoneRemovals.PhoneRemovalRecord,
  presented: PhoneRemovals.PhoneRequestSelector,
) {
  const deviceId = removal.deviceId === null ? presented.deviceId : undefined;
  const proofKeyThumbprint =
    removal.proofKeyThumbprint === null ? presented.proofKeyThumbprint : undefined;
  const clerkSessionId = removal.clerkSessionId === null ? presented.clerkSessionId : undefined;
  if (!deviceId && !proofKeyThumbprint && !clerkSessionId) return;
  const removals = yield* PhoneRemovals.PhoneRemovals;
  const sessions = yield* ClerkSessions.ClerkSessions;
  const revocations = yield* ClientKeyRevocations.ClientKeyRevocations;
  yield* Effect.annotateCurrentSpan({ "relay.phone_removal.backfilled": true });
  yield* removals
    .backfill({
      userId: presented.userId,
      removalId: removal.id,
      deviceId,
      proofKeyThumbprint,
      clerkSessionId,
    })
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not complete a phone removal", { stage: error.stage }),
      ),
    );
  yield* Effect.all(
    [
      clerkSessionId ? sessions.revoke(clerkSessionId) : Effect.void,
      proofKeyThumbprint
        ? revocations.notify({
            userId: presented.userId,
            proofKeyThumbprints: [proofKeyThumbprint],
          })
        : Effect.void,
    ],
    { concurrency: 2, discard: true },
  );
});

/**
 * Settles a request from a phone a removal blocks. A removed phone is let
 * back in only with a Clerk session created after its removal: a fresh
 * interactive sign-in, since the removal ended the session it had. Admission
 * clears the removal (by everything the request presented, its device id
 * included) and returns true. Otherwise the removal takes what the request
 * presented; its Clerk session is ended only when it is known to predate the
 * removal, since an unknown or unreadable session might be a fresh sign-in.
 */
const settleBlockedPhone = Effect.fnUntraced(function* (
  blocking: PhoneRemovals.PhoneRemovalRecord,
  presented: PhoneRemovals.PhoneRequestSelector,
) {
  const sessionId = presented.clerkSessionId;
  let createdAt: number | null = null;
  if (sessionId && sessionId !== blocking.clerkSessionId) {
    const sessions = yield* ClerkSessions.ClerkSessions;
    createdAt = yield* sessions.getCreatedAt(sessionId).pipe(
      Effect.tapError((error) =>
        Effect.logWarning("Clerk session lookup failed for a removed phone", {
          errorTag: error._tag,
        }),
      ),
      Effect.orElseSucceed(() => null),
    );
  }
  const removedAt = Date.parse(blocking.removedAt);
  if (createdAt === null || !Number.isFinite(removedAt) || createdAt <= removedAt) {
    yield* backfillRemoval(blocking, {
      userId: presented.userId,
      deviceId: presented.deviceId,
      proofKeyThumbprint: presented.proofKeyThumbprint,
      clerkSessionId: createdAt === null ? undefined : sessionId,
    });
    return false;
  }
  const removals = yield* PhoneRemovals.PhoneRemovals;
  yield* removals.clear(presented);
  yield* Effect.annotateCurrentSpan({ "relay.phone_removal.cleared": true });
  return true;
});

/** The in-app deletion stays reachable for a deleting account, so a client can retry it. */
const isAccountDeletionRequest = Effect.serviceOption(HttpServerRequest.HttpServerRequest).pipe(
  Effect.map(
    (request) =>
      Option.isSome(request) &&
      request.value.method === "DELETE" &&
      request.value.url.split("?")[0] === "/v1/client/account",
  ),
);

/**
 * Why a DPoP call is refused, or false: the account was deleted (its token
 * outlived it), or the phone presenting this device id, DPoP key or Clerk
 * session was removed and has not signed in again since. A removal is
 * completed with what the phone presented.
 */
export const isRemovedPhone = Effect.fn("relay.phone_removal.is_removed")(function* (
  input: PhoneRemovals.PhoneRequestSelector,
) {
  const removals = yield* PhoneRemovals.PhoneRemovals;
  if (yield* removals.isAccountDeleted({ userId: input.userId })) return "invalid_bearer" as const;
  const blocking = yield* removals.findBlocking(input);
  if (!blocking) return false;
  yield* Effect.annotateCurrentSpan({ "relay.phone_removal.blocked": true });
  return (yield* settleBlockedPhone(blocking, input)) ? false : ("device_removed" as const);
});

/**
 * Whether a Clerk bearer is refused: "deleted" for a deleted account (except
 * to retry its deletion), "removed" for a removed phone's session,
 * "unavailable" when the relay could not tell.
 */
export const clerkSessionStatus = Effect.fn("relay.phone_removal.clerk_session_status")(
  function* (input: { readonly userId: string; readonly clerkSessionId?: string | undefined }) {
    const removals = yield* PhoneRemovals.PhoneRemovals;
    return yield* Effect.gen(function* () {
      if (
        (yield* removals.isAccountDeleted({ userId: input.userId })) &&
        !(yield* isAccountDeletionRequest)
      ) {
        return "deleted" as const;
      }
      if (!input.clerkSessionId) return "allowed" as const;
      const blocking = yield* removals.findBlocking({
        ...input,
        clerkSessionId: input.clerkSessionId,
      });
      return blocking ? ("removed" as const) : ("allowed" as const);
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Phone removal check failed", { stage: error.stage }).pipe(
          Effect.as("unavailable" as const),
        ),
      ),
    );
  },
);

/** Whether the phone holding this DPoP key was removed, from any account. */
export const removalStatus = Effect.fn("relay.phone_removal.removal_status")(function* (
  proofKeyThumbprint: string,
) {
  const removals = yield* PhoneRemovals.PhoneRemovals;
  return { removed: yield* removals.isKeyRemoved({ proofKeyThumbprint }) };
});

/**
 * Decides whether a token exchange from a possibly removed phone may proceed.
 * A removed phone is let back in only with a Clerk session created after its
 * removal: a fresh interactive sign-in, since the removal ended the session
 * it had. A refreshed token from the same session, or any doubt (no session
 * id, a failed Clerk lookup), keeps it refused (see settleBlockedPhone). An
 * admitted exchange (null) records which client, device and session the key
 * is for; a refused one returns the reason.
 */
export const admitTokenExchange = Effect.fn("relay.phone_removal.admit_token_exchange")(
  function* (input: {
    readonly userId: string;
    readonly clientId: RelayPublicClientId;
    readonly deviceId?: string | undefined;
    readonly proofKeyThumbprint: string;
    readonly clerkSessionId?: string | undefined;
  }) {
    const removals = yield* PhoneRemovals.PhoneRemovals;
    // A deleted account gets no new token and no client key row.
    if (yield* removals.isAccountDeleted({ userId: input.userId }))
      return "invalid_bearer" as const;
    const blocking = yield* removals.findBlocking(input);
    if (blocking) {
      yield* Effect.annotateCurrentSpan({ "relay.phone_removal.blocked": true });
      if (!(yield* settleBlockedPhone(blocking, input))) return "device_removed" as const;
    }
    const recorded = yield* removals.recordClientKey({
      userId: input.userId,
      proofKeyThumbprint: input.proofKeyThumbprint,
      clientId: input.clientId,
      deviceId: input.deviceId,
      clerkSessionId: input.clerkSessionId,
    });
    // Not written: the deletion committed after the check above.
    return recorded ? null : ("invalid_bearer" as const);
  },
);

/** Accounts an environment credential acts for: its active links proven by its key. */
const environmentOwners = Effect.fnUntraced(function* (input: {
  readonly environmentId: string;
  readonly environmentPublicKey: string;
}) {
  const links = yield* EnvironmentLinks.EnvironmentLinks;
  const owned = yield* links.findActiveManagedForEnvironment(input);
  return [...new Set(owned.map((link) => link.userId))];
});

/**
 * A Mac revoking a Connect client it knows only by its DPoP key. Only a
 * phone's key is removed: another browser over Connect is the Mac's alone
 * to revoke.
 */
export const removeClientKeyForEnvironment = Effect.fn(
  "relay.phone_removal.remove_client_key_for_environment",
)(function* (input: {
  readonly environmentId: string;
  readonly environmentPublicKey: string;
  readonly proofKeyThumbprint: string;
  /** When the owner revoked the phone on the Mac; absent from older Macs. */
  readonly requestedAt?: string | undefined;
  readonly operationId?: string | undefined;
}) {
  const requestedAt = input.requestedAt === undefined ? null : Date.parse(input.requestedAt);
  let removed = false;
  let superseded = false;
  for (const userId of yield* environmentOwners(input)) {
    if (requestedAt !== null && Number.isFinite(requestedAt)) {
      const settled = yield* settleReplayedRemoval({
        userId,
        proofKeyThumbprint: input.proofKeyThumbprint,
        requestedAt,
      });
      if (settled === "already-removed") {
        removed = true;
        continue;
      }
      if (settled === "superseded") {
        superseded = true;
        continue;
      }
    }
    const result = yield* removePhone({
      userId,
      proofKeyThumbprint: input.proofKeyThumbprint,
      onlyPhones: true,
      exceptEnvironmentId: input.environmentId,
    });
    removed = removed || result.removed;
  }
  yield* Effect.annotateCurrentSpan({
    "relay.phone_removal.operation": input.operationId ?? "",
    "relay.phone_removal.superseded": superseded,
  });
  return superseded && !removed ? { removed: false, superseded: true } : { removed };
});

/** How far a Mac's clock may be off Clerk's before a replay's cutoff is trusted. */
export const REPLAY_CLOCK_SKEW_MS = 5 * 60_000;

/**
 * A Mac retries a removal until the relay answers, so one can arrive again
 * after the relay recorded it and after the phone signed in afresh (1690).
 * Only a replay carries a cutoff: a Mac's first send removes the phone as is.
 * A removal still in force makes the repeat a no-op: no sessions ended or
 * Macs told twice. A key now used by a Clerk session created after the owner
 * revoked it is a later sign-in, left alone. Otherwise it is removed.
 */
const settleReplayedRemoval = Effect.fnUntraced(function* (input: {
  readonly userId: string;
  readonly proofKeyThumbprint: string;
  readonly requestedAt: number;
}) {
  const removals = yield* PhoneRemovals.PhoneRemovals;
  const blocking = yield* removals.findBlocking({
    userId: input.userId,
    proofKeyThumbprint: input.proofKeyThumbprint,
  });
  if (blocking !== null) return "already-removed" as const;
  const sessionId = yield* removals.findClientKeySession({
    userId: input.userId,
    proofKeyThumbprint: input.proofKeyThumbprint,
  });
  if (sessionId === null) return "remove" as const;
  const sessions = yield* ClerkSessions.ClerkSessions;
  // An unreadable session might be the old one: removing is the safe side.
  const createdAt = yield* sessions.getCreatedAt(sessionId).pipe(Effect.orElseSucceed(() => null));
  // The cutoff is the Mac's clock and `createdAt` Clerk's: only a sign-in well
  // after it counts as later. One within the allowance is removed, the safe side.
  return createdAt !== null && createdAt > input.requestedAt + REPLAY_CLOCK_SKEW_MS
    ? ("superseded" as const)
    : ("remove" as const);
});

export const listRemovedClientKeysForEnvironment = Effect.fn(
  "relay.phone_removal.list_removed_client_keys_for_environment",
)(function* (input: { readonly environmentId: string; readonly environmentPublicKey: string }) {
  const removals = yield* PhoneRemovals.PhoneRemovals;
  const thumbprints = new Set<string>();
  for (const userId of yield* environmentOwners(input)) {
    for (const thumbprint of yield* removals.listRemovedThumbprints({ userId })) {
      thumbprints.add(thumbprint);
    }
  }
  return { proofKeyThumbprints: [...thumbprints].sort() };
});
