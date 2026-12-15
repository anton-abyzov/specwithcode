import * as Schema from "effect/Schema";
import { EnvironmentId, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** The owner chooses one conversation. Neither RPC client ever carries its transcript. */
export const PersonalContinuationPlan = Schema.Struct({
  sourceEnvironmentId: EnvironmentId,
  sourceProjectId: ProjectId,
  threadId: ThreadId,
  targetEnvironmentId: EnvironmentId,
  targetProjectId: ProjectId,
  linkId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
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
});
export type PersonalContinuationPrepareInput = typeof PersonalContinuationPrepareInput.Type;

export const PersonalContinuationPermission = Schema.Struct({
  permit: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export const PersonalContinuationSendInput = Schema.Struct({
  ...PersonalContinuationPrepareInput.fields,
  ...PersonalContinuationPermission.fields,
});
export type PersonalContinuationSendInput = typeof PersonalContinuationSendInput.Type;

export const PersonalContinuationResult = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  reused: Schema.Boolean,
});
export type PersonalContinuationResult = typeof PersonalContinuationResult.Type;
