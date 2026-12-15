/**
 * Owner-confirmed conversation copy. The peer can only check a permit or
 * deliver the exact snapshot it names. It can neither read a chat nor run it.
 */
import {
  PersonalContinuationResult,
  PersonalContinuationSendInput,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";

export const CONTINUATION_MAX_BYTES = 24 * 1024 * 1024;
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
});
export type PersonalContinuationRequest = typeof PersonalContinuationRequest.Type;

export const PersonalContinuationResponse = Schema.Struct({
  /** Absent until committed. Repeated checks may recover the original result. */
  result: Schema.optional(PersonalContinuationResult),
});
export type PersonalContinuationResponse = typeof PersonalContinuationResponse.Type;
