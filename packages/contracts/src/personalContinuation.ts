import * as Schema from "effect/Schema";
import { EnvironmentId, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

import {
  COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES,
  COMPOSER_DRAFT_MAX_ATTACHMENTS,
  ComposerDraftAttachmentMeta,
  ComposerDraftPutInput,
} from "./composerDraft.ts";

export const PERSONAL_CONTINUATION_DRAFT_MAX_BYTES = 40 * 1024 * 1024;
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const meta = ComposerDraftAttachmentMeta.fields;
export const PersonalContinuationDraft = Schema.Struct({
  prompt: ComposerDraftPutInput.fields.prompt,
  attachments: Schema.Array(
    Schema.Struct({
      id: meta.id,
      type: meta.type,
      name: meta.name,
      mimeType: meta.mimeType,
      sizeBytes: Schema.Int.check(
        Schema.isGreaterThan(0),
        Schema.isLessThanOrEqualTo(COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES),
      ),
      dataBase64: Schema.String.check(
        Schema.isMaxLength(4 * Math.ceil(COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES / 3)),
      ),
    }),
  ).check(Schema.isMaxLength(COMPOSER_DRAFT_MAX_ATTACHMENTS)),
});
export type PersonalContinuationDraft = typeof PersonalContinuationDraft.Type;

/** The client and both machines hash this exact UTF-8 encoding. */
export function personalContinuationDraftDigestInput(draft: PersonalContinuationDraft) {
  return JSON.stringify([
    draft.prompt,
    draft.attachments.map(({ id, type, name, mimeType, sizeBytes, dataBase64 }) => [
      id,
      type,
      name,
      mimeType,
      sizeBytes,
      dataBase64,
    ]),
  ]);
}

/** The owner chooses one conversation. Neither RPC client ever carries its transcript. */
export const PersonalContinuationPlan = Schema.Struct({
  sourceEnvironmentId: EnvironmentId,
  sourceProjectId: ProjectId,
  threadId: ThreadId,
  targetEnvironmentId: EnvironmentId,
  targetProjectId: ProjectId,
  linkId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  digest,
});
export type PersonalContinuationPlan = typeof PersonalContinuationPlan.Type;

export const PersonalContinuationPreviewInput = Schema.Struct({
  threadId: ThreadId,
  targetEnvironmentId: EnvironmentId,
});
export type PersonalContinuationPreviewInput = typeof PersonalContinuationPreviewInput.Type;

export const PersonalContinuationPreview = Schema.Struct({
  plan: PersonalContinuationPlan,
  messageCount: Schema.Int,
  attachmentCount: Schema.Int,
  skippedCount: Schema.Int,
});
export type PersonalContinuationPreview = typeof PersonalContinuationPreview.Type;

const uuid = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
);

/** Reuse the same request ID on lost replies. Each new confirmation gets a fresh ID. */
export const PersonalContinuationPrepareInput = Schema.Struct({
  plan: PersonalContinuationPlan,
  requestId: uuid,
  draftDigest: Schema.optionalKey(digest),
});
export type PersonalContinuationPrepareInput = typeof PersonalContinuationPrepareInput.Type;

export const PersonalContinuationPermission = Schema.Struct({
  permit: digest,
  draftDigest: Schema.optionalKey(digest),
});
export const PersonalContinuationSendInput = Schema.Struct({
  ...PersonalContinuationPrepareInput.fields,
  ...PersonalContinuationPermission.fields,
  draft: Schema.optionalKey(PersonalContinuationDraft),
});
export type PersonalContinuationSendInput = typeof PersonalContinuationSendInput.Type;

export const PersonalContinuationResult = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  reused: Schema.Boolean,
  draftCopied: Schema.optionalKey(Schema.Boolean),
});
export type PersonalContinuationResult = typeof PersonalContinuationResult.Type;
