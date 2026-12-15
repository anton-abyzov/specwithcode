import {
  AuthVoiceConverseScope,
  type EnvironmentId,
  type PersonalContinuationPlan,
  type PersonalContinuationPrepareInput,
  type PersonalContinuationPreview,
  type PersonalContinuationPreviewInput,
  type PersonalContinuationResult,
  type PersonalContinuationSendInput,
  PersonalLinkError,
  type Project,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { personDeviceOf, type PersonDeviceSession } from "../auth/personDevice.ts";
import type { ReceiverCaller } from "../handoff/HandoffReceiver.ts";
import type {
  PersonalContinuationRequest,
  PersonalContinuationResponse,
} from "../handoff/personalContinuationWire.ts";
import { randomBytes, sha256 } from "../nodeCrypto.ts";
import type { PeerApproval } from "./personalContinuationPeer.ts";
import { personalLinkIdForAccount } from "./personalLinkId.ts";

export const refused = (message: string, code: PersonalLinkError["code"] = "invalid") =>
  new PersonalLinkError({ code, message });

/** Absolute end of this approval, measured by this server's clock. */
export type OwnerCheck = Effect.Effect<number, PersonalLinkError>;

export const remainingApproval = (deadline: number) =>
  Effect.gen(function* () {
    const remaining = deadline - (yield* Clock.currentTimeMillis);
    if (!Number.isSafeInteger(remaining) || remaining <= 0)
      return yield* refused("The copy confirmation expired. Confirm it again.", "stale_plan");
    return remaining;
  });

/** The approved list is read on every use, including the final commit. */
export const continuationOwner = (
  session: PersonDeviceSession,
  ownAppHere: boolean,
  approved: Parameters<typeof personDeviceOf>[1],
): Effect.Effect<void, PersonalLinkError> =>
  Effect.gen(function* () {
    const scopes = session.scopes;
    const voiceOnly =
      "has" in scopes
        ? scopes.has(AuthVoiceConverseScope)
        : scopes.includes(AuthVoiceConverseScope);
    if (ownAppHere && !voiceOnly) return;
    const checked = yield* personDeviceOf(session, approved);
    if ("refusal" in checked) {
      return yield* refused(
        "Use the app on this machine or open both machines through Persi Connect on an approved personal device.",
        "approval_required",
      );
    }
  });

export const LINK_REQUIRED =
  "Turn on Persi on both machines in Settings > Persi and wait for them to link to the same account.";
export const GRANT_REQUIRED =
  "Continuing a chat needs access in both directions. Check each machine’s access in Settings > Machines.";

/** Read from the current, canonical assistant. A link entry for an old project is insufficient. */
export const continuationSeat = (input: {
  self: EnvironmentId;
  peer: EnvironmentId;
  assistant: Project | undefined;
  enabled: boolean;
  account: string | null;
  ownership: PeerApproval;
}) =>
  Effect.gen(function* () {
    const { self, peer, assistant, enabled, account, ownership } = input;
    const link = assistant?.workspaceSettings?.logicalProject;
    if (
      !enabled ||
      !account?.trim() ||
      !assistant ||
      assistant.workspaceSettings?.kind !== "personal" ||
      assistant.deletedAt ||
      self === peer ||
      !link ||
      link.id !== personalLinkIdForAccount(account)
    ) {
      return yield* refused(LINK_REQUIRED, "not_linked");
    }
    const local = link.members.filter((m) => m.environmentId === self);
    const remote = link.members.filter((m) => m.environmentId === peer);
    const other = remote[0];
    if (
      local.length !== 1 ||
      local[0]?.projectId !== assistant.id ||
      remote.length !== 1 ||
      !other
    ) {
      return yield* refused(LINK_REQUIRED, "not_linked");
    }
    yield* remainingApproval(ownership.expires);
    return { assistant, self, other, linkId: link.id, account, ownership };
  });

export type ContinuationSeat = Effect.Success<ReturnType<typeof continuationSeat>>;

export const matchesSeat = (
  seat: ContinuationSeat,
  plan: PersonalContinuationPlan,
  target: boolean,
) =>
  plan.linkId === seat.linkId &&
  (target ? plan.targetEnvironmentId : plan.sourceEnvironmentId) === seat.self &&
  (target ? plan.targetProjectId : plan.sourceProjectId) === seat.assistant.id &&
  (target ? plan.sourceEnvironmentId : plan.targetEnvironmentId) === seat.other.environmentId &&
  (target ? plan.sourceProjectId : plan.targetProjectId) === seat.other.projectId;

/** Stable even when another client encodes the fields in a different order. */
export function operationDigest({ plan, requestId }: PersonalContinuationPrepareInput) {
  return sha256(
    [
      JSON.stringify([
        plan.sourceEnvironmentId,
        plan.sourceProjectId,
        plan.threadId,
        plan.targetEnvironmentId,
        plan.targetProjectId,
        plan.linkId,
        plan.digest,
        requestId,
      ]),
    ],
    "hex",
  );
}

/** Include the unsent draft only in the permission. Retrying an existing
 * conversation with another draft must never redirect it to a new topic. */
export const confirmationDigest = (input: PersonalContinuationPrepareInput) =>
  sha256([operationDigest(input), ":", input.draftDigest ?? ""], "hex");

/** A peer credential alone can never mint a permit. A retry may acquire
 * another for the same operation without changing its durable receipt. */
export const makeContinuationPermits = () => {
  const entries = new Map<
    string,
    { digest: string; expires: number; owner: OwnerCheck; ownership: string; worker?: string }
  >();
  const issue = (
    input: PersonalContinuationPrepareInput,
    owner: OwnerCheck,
    ownership: PeerApproval,
  ) =>
    Effect.gen(function* () {
      const ownerExpires = Math.min(yield* owner, ownership.expires);
      yield* remainingApproval(ownerExpires);
      const now = yield* Clock.currentTimeMillis;
      for (const [id, entry] of entries) if (entry.expires <= now) entries.delete(id);
      if (entries.size >= 128)
        return yield* refused("Too many pending copies. Try again in a few minutes.");
      const permit = randomBytes(32).toString("hex");
      entries.set(permit, {
        digest: confirmationDigest(input),
        ownership: ownership.stamp,
        expires: Math.min(ownerExpires, now + 3 * 60_000),
        owner,
      });
      return { permit, ...(input.draftDigest ? { draftDigest: input.draftDigest } : {}) };
    });
  const verify = (
    input: PersonalContinuationSendInput,
    ownership: PeerApproval,
    worker: PeerApproval,
  ) =>
    Effect.gen(function* () {
      const entry = entries.get(input.permit);
      if (!entry || entry.digest !== confirmationDigest(input)) {
        return yield* refused(
          "The confirmation for this conversation expired or changed. Confirm it again.",
          "stale_plan",
        );
      }
      const ownerEnds = yield* entry.owner;
      // Pin the original paired worker on preflight. A different session,
      // reapproval or replacement management pairing requires a new permit.
      if (
        entry.ownership !== ownership.stamp ||
        (entry.worker !== undefined && entry.worker !== worker.stamp)
      )
        return yield* refused(GRANT_REQUIRED, "approval_required");
      entry.worker = worker.stamp;
      entry.expires = Math.min(entry.expires, ownerEnds, ownership.expires, worker.expires);
      yield* remainingApproval(entry.expires);
      return entry.expires;
    });
  return { issue, verify };
};

export class PersonalContinuation extends Context.Service<
  PersonalContinuation,
  {
    readonly preview: (
      input: PersonalContinuationPreviewInput,
      owner: OwnerCheck,
    ) => Effect.Effect<PersonalContinuationPreview, PersonalLinkError>;
    readonly prepare: (
      input: PersonalContinuationPrepareInput,
      owner: OwnerCheck,
    ) => Effect.Effect<{ permit: string; draftDigest?: string }, PersonalLinkError>;
    readonly send: (
      input: PersonalContinuationSendInput,
      owner: OwnerCheck,
    ) => Effect.Effect<PersonalContinuationResult, PersonalLinkError>;
    readonly receive: (
      caller: ReceiverCaller,
      request: PersonalContinuationRequest,
    ) => Effect.Effect<PersonalContinuationResponse, PersonalLinkError>;
  }
>()("specweave-studio/project/personalContinuationAccess/PersonalContinuation") {}
