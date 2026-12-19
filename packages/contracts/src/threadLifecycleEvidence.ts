import * as Schema from "effect/Schema";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

const Text = TrimmedNonEmptyString.check(Schema.isMaxLength(2000));
const Identity = TrimmedNonEmptyString.check(Schema.isMaxLength(500));

export const LIFECYCLE_SUMMARY_MAX_OBLIGATIONS = 3;
export const LIFECYCLE_SUMMARY_MAX_TEXT = 200;
export const LIFECYCLE_SUMMARY_MAX_IDENTITY = 120;

const SummaryText = TrimmedNonEmptyString.check(Schema.isMaxLength(LIFECYCLE_SUMMARY_MAX_TEXT));
const SummaryIdentity = TrimmedNonEmptyString.check(
  Schema.isMaxLength(LIFECYCLE_SUMMARY_MAX_IDENTITY),
);

export const LifecycleRequest = Schema.Struct({
  requestId: Identity,
  runId: Identity,
  acceptanceRevision: Identity,
  requestedAt: IsoDateTime,
});

export const LifecycleObligation = Schema.Struct({
  kind: Schema.Literals([
    "agent_work",
    "resource",
    "network",
    "tool",
    "deployment",
    "review",
    "dependency",
    "user_action",
    "authentication",
    "provider",
    "usage_limit",
    "nested_work",
    "stopped",
    "unknown",
  ]),
  reason: Text,
  owner: Identity,
  nextEvent: Text,
  needsUserOutput: Schema.Boolean,
});

export const LifecycleGate = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("verified"),
    reference: Text,
    observedAt: IsoDateTime,
    scopeRevision: Identity,
  }),
  Schema.Struct({ status: Schema.Literal("not_applicable"), rationale: Text }),
  Schema.Struct({ status: Schema.Literal("pending"), reason: Text }),
]);

/** Required goal work is distinct from the latest worker/turn delivery. */
export const LifecycleGoalObligation = Schema.Struct({
  ...LifecycleObligation.fields,
  id: Identity,
  completion: LifecycleGate,
});
export const LifecycleGoal = Schema.Struct({
  id: Identity,
  scope: Text,
  scopeRevision: Identity,
  obligations: Schema.Array(LifecycleGoalObligation).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(100),
  ),
});
export type LifecycleGoal = typeof LifecycleGoal.Type;

/**
 * A persisted adjudication, not a provider completion signal. Server handlers
 * bind reporting identity and current request before accepting this record.
 * Old threads omit the whole record; never default omitted gates to verified.
 */
/**
 * What an adjudicating thread reports. The server binds the request identity,
 * recording time and reporter, so a caller can never name another request or
 * vouch for itself under a different identity.
 */
export const LifecycleReceiptReport = Schema.Struct({
  kind: Schema.Literals(["code", "no_code"]),
  scope: Text,
  scopeRevision: Identity,
  validUntil: IsoDateTime,
  obligations: Schema.Array(LifecycleObligation).check(Schema.isMaxLength(100)),
  /** Omission inherits the recorded goal; it never discards required work. */
  goal: Schema.optional(LifecycleGoal),
  push: LifecycleGate,
  merge: LifecycleGate,
  deployment: LifecycleGate,
  deliverable: LifecycleGate,
  verification: LifecycleGate,
});
export type LifecycleReceiptReport = typeof LifecycleReceiptReport.Type;

export const LifecycleReceipt = Schema.Struct({
  ...LifecycleRequest.fields,
  ...LifecycleReceiptReport.fields,
  recordedAt: IsoDateTime,
  reportedBy: Identity,
});
export type LifecycleReceipt = typeof LifecycleReceipt.Type;

export const LifecycleGateStatus = Schema.Literals(["verified", "not_applicable", "pending"]);
export type LifecycleGateStatus = typeof LifecycleGateStatus.Type;

export const LifecycleGateName = Schema.Literals([
  "push",
  "merge",
  "deployment",
  "deliverable",
  "verification",
]);
export type LifecycleGateName = typeof LifecycleGateName.Type;

export const ThreadLifecycleObligationSummary = Schema.Struct({
  kind: LifecycleObligation.fields.kind,
  reason: SummaryText,
  owner: SummaryIdentity,
  nextEvent: SummaryText,
  needsUserOutput: Schema.Boolean,
});
export type ThreadLifecycleObligationSummary = typeof ThreadLifecycleObligationSummary.Type;

export const ThreadLifecyclePendingGateSummary = Schema.Struct({
  gate: LifecycleGateName,
  reason: SummaryText,
});
export type ThreadLifecyclePendingGateSummary = typeof ThreadLifecyclePendingGateSummary.Type;

export const ThreadLifecycleGateStatuses = Schema.Struct({
  push: LifecycleGateStatus,
  merge: LifecycleGateStatus,
  deployment: LifecycleGateStatus,
  deliverable: LifecycleGateStatus,
  verification: LifecycleGateStatus,
});
export type ThreadLifecycleGateStatuses = typeof ThreadLifecycleGateStatuses.Type;

/**
 * Bounded projection of a thread's persisted lifecycleReceipt for shell lists
 * and cross-surface status classification. Carries raw currency fields
 * (`runId`, `acceptanceRevision`, `recordedAt`, `validUntil`) so clients
 * evaluate freshness against the current clock and latest run without relying
 * on a stale server boolean.
 */
export const ThreadLifecycleSummary = Schema.Struct({
  runId: Identity,
  acceptanceRevision: Identity,
  requestedAt: IsoDateTime,
  recordedAt: IsoDateTime,
  validUntil: IsoDateTime,
  kind: Schema.Literals(["code", "no_code"]),
  scope: SummaryText,
  reportedBy: SummaryIdentity,
  threadLifecycleRevision: Schema.optional(Identity),
  gates: ThreadLifecycleGateStatuses,
  pendingGates: Schema.Array(ThreadLifecyclePendingGateSummary).check(Schema.isMaxLength(5)),
  obligations: Schema.Array(ThreadLifecycleObligationSummary).check(
    Schema.isMaxLength(LIFECYCLE_SUMMARY_MAX_OBLIGATIONS),
  ),
  obligationCount: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  goalScope: Schema.optional(SummaryText),
  goalObligations: Schema.Array(ThreadLifecycleObligationSummary).check(
    Schema.isMaxLength(LIFECYCLE_SUMMARY_MAX_OBLIGATIONS),
  ),
  goalObligationCount: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  scopedDeploymentExempt: Schema.optional(Schema.Boolean),
});
export type ThreadLifecycleSummary = typeof ThreadLifecycleSummary.Type;
