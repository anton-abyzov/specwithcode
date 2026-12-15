import {
  PERSONAL_CONTINUATION_DRAFT_MAX_BYTES,
  PersonalContinuationDraft,
  personalContinuationDraftDigestInput,
  type PersonalContinuationSendInput,
  type PersonalLinkError,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ReceiverCaller } from "../handoff/HandoffReceiver.ts";
import type {
  PersonalContinuationRequest,
  PersonalContinuationResponse,
} from "../handoff/personalContinuationWire.ts";
import { randomBytes, sha256 } from "../nodeCrypto.ts";
import {
  confirmationDigest,
  refused,
  remainingApproval,
  type OwnerCheck,
} from "./personalContinuationAccess.ts";
import type { PeerApproval } from "./personalContinuationPeer.ts";
import { changed } from "./personalContinuationSnapshot.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(PersonalContinuationDraft));
export const checkCopyDraft = (
  request: PersonalContinuationSendInput,
  validate: (draft: PersonalContinuationDraft) => Effect.Effect<void, PersonalLinkError>,
) =>
  Effect.gen(function* () {
    const { draft, draftDigest } = request;
    if (!draft) {
      if (draftDigest) return yield* changed();
      return;
    }
    const json = yield* encode(draft).pipe(Effect.mapError(changed));
    if (Buffer.byteLength(json) > PERSONAL_CONTINUATION_DRAFT_MAX_BYTES)
      return yield* refused(
        "The draft is larger than 40 MiB encoded. Shorten it or remove attachments and try again.",
      );
    if (sha256([personalContinuationDraftDigestInput(draft)], "hex") !== draftDigest)
      return yield* changed();
    yield* validate(draft);
  });

/** Only metadata goes in either preflight or the acknowledgement request. */
export const controlOf = ({
  plan,
  requestId,
  permit,
  draftDigest,
}: PersonalContinuationSendInput) => ({
  plan,
  requestId,
  permit,
  ...(draftDigest ? { draftDigest } : {}),
});

export const proofWindowMs = 10_000;
export const incompatiblePeer = () =>
  refused(
    "The other machine could not confirm the copy. Update Persi on both machines and retry.",
    "version_skew",
  );

/** Never compare timestamps across machines. Start the remote duration on
 * our clock *before* the request, charging it for the entire round trip. */
export const proofDeadline = (started: number, remainingMs: number | undefined) =>
  Effect.gen(function* () {
    if (!remainingMs || !Number.isSafeInteger(remainingMs) || remainingMs < 1)
      return yield* incompatiblePeer();
    const deadline = started + Math.min(proofWindowMs, remainingMs);
    yield* remainingApproval(deadline);
    return deadline;
  });

/** Only the original in-flight send can attest the snapshot. No request can
 * fetch the owner's conversation, mint permission or resume a stopped send. */
export const makeSourceChecks = () => {
  const pending = new Map<
    string,
    {
      digest: string;
      permit: string;
      expires: number;
      check: OwnerCheck;
      reverseProof?: string;
      reverse?: { stamp: string; check: Effect.Effect<PeerApproval, PersonalLinkError> };
    }
  >();
  const begin = (input: PersonalContinuationSendInput, check: OwnerCheck) =>
    Effect.gen(function* () {
      const ownerExpires = yield* check;
      yield* remainingApproval(ownerExpires);
      if (pending.size >= 64)
        return yield* refused("Too many copies are in progress. Try again shortly.");
      const challenge = randomBytes(32).toString("hex");
      const expires = Math.min(ownerExpires, (yield* Clock.currentTimeMillis) + 120_000);
      pending.set(challenge, {
        expires,
        digest: confirmationDigest(input),
        permit: input.permit,
        check,
      });
      return challenge;
    });
  const finish = (challenge: string) =>
    Effect.sync(() => {
      pending.delete(challenge);
    });
  const confirm = (
    caller: ReceiverCaller,
    input: PersonalContinuationRequest,
    peer: Effect.Effect<PeerApproval, PersonalLinkError>,
  ) =>
    Effect.gen(function* () {
      const { challenge } = input;
      if (
        !challenge ||
        input.snapshot ||
        input.draft ||
        caller.sourceEnvironmentId !== input.plan.targetEnvironmentId
      )
        return yield* changed();
      const entry = pending.get(challenge);
      if (!entry || entry.permit !== input.permit || entry.digest !== confirmationDigest(input))
        return yield* changed();
      const ownerEnds = yield* entry.check;
      const worker = yield* peer;
      if (pending.get(challenge) !== entry) return yield* changed();
      if (entry.reverse && entry.reverse.stamp !== worker.stamp) return yield* changed();
      entry.reverse ??= { stamp: worker.stamp, check: peer };
      entry.expires = Math.min(entry.expires, ownerEnds, worker.expires);
      const remainingMs = yield* remainingApproval(entry.expires);
      // This is minted only on the return route. Echoing a visible challenge
      // or the previous protocol's checksSource bit cannot release any data.
      const reverseProof = randomBytes(32).toString("hex");
      entry.reverseProof = reverseProof;
      return { confirmed: challenge, remainingMs, reverseProof };
    });
  const checkPreflight = (
    challenge: string,
    proof: PersonalContinuationResponse,
    started: number,
  ) =>
    Effect.gen(function* () {
      const entry = pending.get(challenge);
      if (
        !entry?.reverse ||
        !entry.reverseProof ||
        entry.reverseProof !== proof.reverseProof ||
        proof.confirmed !== challenge
      )
        return yield* incompatiblePeer();
      const remoteEnds = yield* proofDeadline(started, proof.remainingMs);
      const ownerEnds = yield* entry.check;
      // Re-read the exact reverse session accepted during preflight after
      // discovery and immediately before handing any content to transport.
      const worker = yield* entry.reverse.check;
      if (worker.stamp !== entry.reverse.stamp || entry.reverseProof !== proof.reverseProof)
        return yield* changed();
      entry.expires = Math.min(entry.expires, ownerEnds, worker.expires);
      const deadline = Math.min(entry.expires, remoteEnds);
      yield* remainingApproval(deadline);
      return deadline;
    });
  return { begin, finish, confirm, checkPreflight };
};
