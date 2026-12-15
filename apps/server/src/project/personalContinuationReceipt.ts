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
import type { PersonalContinuationRequest } from "../handoff/personalContinuationWire.ts";
import { randomBytes, sha256 } from "../nodeCrypto.ts";
import { confirmationDigest, refused, type OwnerCheck } from "./personalContinuationAccess.ts";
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
    }
  >();
  const begin = (input: PersonalContinuationSendInput, check: OwnerCheck) =>
    Effect.gen(function* () {
      if (pending.size >= 64)
        return yield* refused("Too many copies are in progress. Try again shortly.");
      const challenge = randomBytes(32).toString("hex");
      const expires = (yield* Clock.currentTimeMillis) + 120_000;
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
  const confirm = (caller: ReceiverCaller, input: PersonalContinuationRequest, peer: OwnerCheck) =>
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
      yield* peer;
      yield* entry.check;
      if (pending.get(challenge) !== entry || entry.expires <= (yield* Clock.currentTimeMillis))
        return yield* changed();
      return { confirmed: challenge };
    });
  return { begin, finish, confirm };
};
