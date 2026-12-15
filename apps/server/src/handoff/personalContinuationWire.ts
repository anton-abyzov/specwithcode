/**
 * Owner-confirmed conversation copy. The peer can only check a permit or
 * deliver the exact snapshot it names. It can neither read a chat nor run it.
 */
import {
  PERSONAL_CONTINUATION_DRAFT_MAX_BYTES,
  PersonalContinuationResult,
  type PersonalLinkError,
  PersonalContinuationSendInput,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";

export function continuationRefusalCode(code: PersonalLinkError["code"]) {
  if (code === "not_found") return "not_found";
  if (code === "not_connected") return "unreachable";
  return "invalid";
}

export const CONTINUATION_MAX_BYTES = 24 * 1024 * 1024;
export const CONTINUATION_CONTROL_BYTES = 4096;
export const CONTINUATION_DELIVERY_HEADER = "x-persi-continuation-delivery";
export const CONTINUATION_DELIVERY_BYTES =
  CONTINUATION_MAX_BYTES + PERSONAL_CONTINUATION_DRAFT_MAX_BYTES;
const challenge = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export const CONTINUATION_MAX_MESSAGES = 4000;
export const CONTINUATION_MAX_ATTACHMENTS = 64;

const Attachment = Schema.Struct({
  type: Schema.Literals(["image", "file"]),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
  mimeType: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  data: Schema.String.check(Schema.isMaxLength(CONTINUATION_MAX_BYTES)),
});

export const ConversationSnapshot = Schema.Struct({
  title: Schema.String.check(Schema.isMaxLength(512)),
  revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  messages: Schema.Array(
    Schema.Struct({
      role: Schema.Literals(["user", "assistant"]),
      text: Schema.String,
      createdAt: Schema.String.check(Schema.isMaxLength(40)),
      attachments: Schema.Array(Attachment).check(Schema.isMaxLength(CONTINUATION_MAX_ATTACHMENTS)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(CONTINUATION_MAX_MESSAGES)),
});
export type ConversationSnapshot = typeof ConversationSnapshot.Type;

export const PersonalContinuationRequest = Schema.Struct({
  ...PersonalContinuationSendInput.fields,
  /** Absent for the authorization check that must succeed before any history is sent. */
  snapshot: Schema.optional(ConversationSnapshot),
  /** A preflight and its delivery share a per-send challenge. A reverse
   * check echoes only this and the request header, never chat or draft data. */
  challenge: Schema.optionalKey(challenge),
  confirmSource: Schema.optionalKey(Schema.Literal(true)),
});
export type PersonalContinuationRequest = typeof PersonalContinuationRequest.Type;

export const PersonalContinuationResponse = Schema.Struct({
  /** Preflight must acknowledge this protocol before the source sends bytes. */
  checksSource: Schema.optionalKey(Schema.Literal(true)),
  confirmed: Schema.optionalKey(challenge),
  /** Generated only by the authenticated return call. Preflight echoes it. */
  reverseProof: Schema.optionalKey(challenge),
  /** Durations are portable across clocks. The receiver subtracts the full RTT. */
  remainingMs: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  /** Preflight names the reserved topic. A replay can recover an earlier result. */
  result: Schema.optional(PersonalContinuationResult),
});
export type PersonalContinuationResponse = typeof PersonalContinuationResponse.Type;
