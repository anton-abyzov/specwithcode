import { AuthOrchestrationOperateScope, AuthVoiceConverseScope } from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import { personDeviceCandidate } from "../auth/personDevice.ts";
import type { ConnectDeviceTrustShape } from "../fleet/ConnectDeviceTrust.ts";
import type { AuthSessionRepository } from "../persistence/AuthSessions.ts";
import { continuationOwner, refused, type OwnerCheck } from "./personalContinuationAccess.ts";

const signInAgain = () =>
  refused(
    "This session or its approval changed. Reopen Persi on an approved device and confirm the copy again.",
    "approval_required",
  );

/**
 * Pin the approval at socket authentication. The peer request uses this
 * check after that socket may have closed, so a one-time WebSocket check
 * cannot authorize the transfer. A new approval for the same key does not
 * revive a captured confirmation.
 */
export function bindContinuationSession(
  session: AuthenticatedSession,
  ownAppHere: boolean,
  sessions: Pick<AuthSessionRepository["Service"], "getById">,
  trust: Pick<ConnectDeviceTrustShape, "bindingFor" | "checkBinding">,
  approved: Parameters<typeof continuationOwner>[2],
) {
  return Effect.gen(function* () {
    const candidate = personDeviceCandidate(session);
    const binding =
      !ownAppHere && "device" in candidate ? yield* trust.bindingFor(candidate.device.key) : null;
    const check: OwnerCheck = Effect.gen(function* () {
      yield* continuationOwner(session, ownAppHere, approved);
      if (!ownAppHere) {
        if (!binding || (yield* trust.checkBinding(binding))._tag !== "allowed")
          return yield* signInAgain();
      }
      const current = yield* sessions
        .getById({ sessionId: session.sessionId })
        .pipe(Effect.mapError(signInAgain));
      if (Option.isNone(current)) return yield* signInAgain();
      const row = current.value;
      const now = yield* Clock.currentTimeMillis;
      if (
        row.revokedAt !== null ||
        row.sessionId !== session.sessionId ||
        row.subject !== session.subject ||
        row.principal?.kind === "coordinator" ||
        (row.proofKeyThumbprint ?? null) !== (session.proofKeyThumbprint ?? null) ||
        row.expiresAt.epochMilliseconds <= now ||
        (session.expiresAt !== undefined && session.expiresAt.epochMilliseconds <= now) ||
        !row.scopes.includes(AuthOrchestrationOperateScope) ||
        row.scopes.includes(AuthVoiceConverseScope)
      ) {
        return yield* signInAgain();
      }
      return Math.min(
        row.expiresAt.epochMilliseconds,
        session.expiresAt?.epochMilliseconds ?? row.expiresAt.epochMilliseconds,
      );
    });
    return { check };
  });
}
