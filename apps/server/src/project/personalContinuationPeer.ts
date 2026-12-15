/**
 * Live, local authorization for a single owner-confirmed copy. A work grant
 * is the owner's only for as long as the paired machine still manages this
 * seat. A worker session, a management session and an owner session are
 * separate permissions. None can renew one of the others.
 */
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  FLEET_INVITATION_SUBJECT,
  MCP_CLIENT_SUBJECT,
  type EnvironmentAuth,
} from "../auth/EnvironmentAuth.ts";
import { mcpClientDeviceOf } from "../auth/mcpClientDevice.ts";
import { effectiveGrant, type WorkGrantsShape } from "../fleet/WorkGrants.ts";
import { coordinatorOfPrincipal } from "../fleet/workGrantPolicy.ts";
import type { ReceiverCaller } from "../handoff/HandoffReceiver.ts";
import { currentTeamRules } from "../teamRules/TeamRules.ts";
import { teamRulesSessionRefusal } from "../teamRules/TeamRulesReach.ts";
import { GRANT_REQUIRED, refused, remainingApproval } from "./personalContinuationAccess.ts";

export type PairedAuth = Pick<
  EnvironmentAuth["Service"],
  "listSessions" | "mcpClientDeviceStands" | "mcpClientDeviceListReadable"
>;

export interface PeerApproval {
  /** Local-only identity of this authority. Never goes over the wire. */
  readonly stamp: string;
  readonly expires: number;
}

const denied = () => refused(GRANT_REQUIRED, "approval_required");

// Fixed positions preserve field boundaries. Only an absent string becomes
// null, so neither an empty value nor a literal "null" can stand in for it.
const optionalText = Schema.NullOr(Schema.String);
const encodeManagement = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String, Schema.Number]),
  ),
);
const encodeWorker = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Tuple([
      Schema.String,
      Schema.String,
      Schema.Number,
      Schema.String,
      optionalText,
      optionalText,
      optionalText,
      optionalText,
    ]),
  ),
);

/** Read only the kept policy. Never resolve a new grant or renew a credential. */
export const continuationOwnership = (
  grants: Pick<WorkGrantsShape, "enabled" | "peekPolicy" | "managers">,
  auth: Pick<PairedAuth, "listSessions">,
  peer: EnvironmentId,
) =>
  Effect.gen(function* () {
    if (!grants.enabled || !grants.peekPolicy) return yield* denied();
    const policy = yield* grants.peekPolicy(peer).pipe(Effect.mapError(denied));
    if (!policy || policy.coordinatorEnvironmentId !== peer || policy.principalPending)
      return yield* denied();
    const managers = yield* grants.managers.pipe(Effect.mapError(denied));
    const sessions = yield* auth.listSessions().pipe(Effect.mapError(denied));
    const now = yield* Clock.currentTimeMillis;
    const grant = effectiveGrant(policy, managers, now);
    if (grant.kind !== "own" || grant.revoked || grant.legacy) return yield* denied();
    // listSessions may retain an expired, connected session. Of several
    // independent valid pairings select one deterministically, then pin it.
    const manager = sessions
      .filter(
        (row) =>
          row.subject === FLEET_INVITATION_SUBJECT &&
          row.scopes.includes(AuthAccessWriteScope) &&
          coordinatorOfPrincipal(row.principal) === peer &&
          row.expiresAt.epochMilliseconds > now,
      )
      .toSorted(
        (a, b) =>
          b.expiresAt.epochMilliseconds - a.expiresAt.epochMilliseconds ||
          a.sessionId.localeCompare(b.sessionId),
      )[0];
    if (!manager) return yield* denied();
    const managerEnds = manager.expiresAt.epochMilliseconds;
    const grantEnds = policy.endsAt == null ? managerEnds : Date.parse(policy.endsAt);
    const expires = Math.min(managerEnds, grantEnds);
    yield* remainingApproval(expires);
    return {
      stamp: yield* encodeManagement([
        peer,
        policy.createdAt,
        policy.updatedAt,
        manager.sessionId,
        manager.issuedAt.epochMilliseconds,
      ]).pipe(Effect.mapError(denied)),
      expires,
    } satisfies PeerApproval;
  });

/** Recheck precisely the worker identity and signed device facts accepted by
 * the HTTP route. A new session for the same coordinator is not a substitute. */
export const continuationWorker = (auth: PairedAuth, caller: ReceiverCaller) =>
  Effect.gen(function* () {
    const peer = caller.sourceEnvironmentId;
    const client = caller.continuationClient;
    if (
      !client ||
      client.access === "read-only" ||
      coordinatorOfPrincipal(client.principal) !== peer ||
      !client.device ||
      !auth.mcpClientDeviceStands ||
      client.credentialExpiresAt === undefined ||
      !Number.isSafeInteger(client.credentialExpiresAt)
    )
      return yield* denied();
    const sessions = yield* auth.listSessions().pipe(Effect.mapError(denied));
    const session = sessions.find((row) => row.sessionId === client.sessionId);
    if (
      !session ||
      session.subject !== MCP_CLIENT_SUBJECT ||
      coordinatorOfPrincipal(session.principal) !== peer ||
      !session.scopes.includes(AuthOrchestrationOperateScope)
    )
      return yield* denied();
    const facts = mcpClientDeviceOf(client.device);
    if (session.method !== (facts.proofKeyThumbprint ? "dpop-access-token" : "bearer-access-token"))
      return yield* denied();
    if (facts.proofKeyThumbprint !== undefined && !facts.boundDevice) {
      const readable = auth.mcpClientDeviceListReadable;
      if (!readable || !(yield* readable().pipe(Effect.catchCause(() => Effect.succeed(false)))))
        return yield* denied();
    }
    if (
      !(yield* auth
        .mcpClientDeviceStands(facts)
        .pipe(Effect.catchCause(() => Effect.succeed(false))))
    )
      return yield* denied();
    if (
      teamRulesSessionRefusal(
        yield* currentTeamRules,
        { subject: MCP_CLIENT_SUBJECT, coordinator: true },
        caller.continuationTeamRulesFingerprint,
      ) !== null
    )
      return yield* denied();
    const expires = Math.min(client.credentialExpiresAt, session.expiresAt.epochMilliseconds);
    yield* remainingApproval(expires);
    return {
      stamp: yield* encodeWorker([
        peer,
        client.sessionId,
        session.issuedAt.epochMilliseconds,
        client.access,
        facts.proofKeyThumbprint ?? null,
        facts.boundDevice?.key ?? null,
        facts.boundDevice?.approval ?? null,
        caller.continuationTeamRulesFingerprint ?? null,
      ]).pipe(Effect.mapError(denied)),
      expires,
    } satisfies PeerApproval;
  });
