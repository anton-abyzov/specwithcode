import * as Schema from "effect/Schema";

import { RuntimeRequestId } from "./baseSchemas.ts";
import { CardAnswerProvenance } from "./cardAnswerProvenance.ts";

/**
 * When a thread last entered Full access, and who raised it (1550 AC-10).
 *
 * Full access accepts a waiting tool approval or yes-only form as the app
 * itself only when the card arrived during Full access, or when a person raised
 * the thread (`by.presence === "person"`). A card that waited from before a
 * raise by code stays with the person. `by` is absent when the raise came from
 * creation or from a caller that named no one, which counts as unknown.
 *
 * `pendingAtRaise` lists the cards that were waiting on the thread, and on the
 * provider's own subagents that ask under it, when the raise was applied. It
 * is persisted order, not wall time: a card in it waited from before the
 * raise, and any other card arrived after it, whatever the clock said. A
 * creation raise records an empty list. A record without it, from before the
 * list existed, counts only cards created strictly after `at`.
 *
 * Optional on the thread, so readers on any version decode it and older
 * readers ignore it (1550 AC-08). No client sets it: the server writes it when
 * it decides a mode change.
 */
export const OrchestrationV2FullAccessRaise = Schema.Struct({
  at: Schema.DateTimeUtc,
  by: Schema.optional(CardAnswerProvenance),
  pendingAtRaise: Schema.optional(Schema.Array(RuntimeRequestId)),
});
export type OrchestrationV2FullAccessRaise = typeof OrchestrationV2FullAccessRaise.Type;

/** The same record as stored in a thread's JSON payload. */
export const OrchestrationV2FullAccessRaiseJson = Schema.Struct({
  at: Schema.DateTimeUtcFromString,
  by: Schema.optional(CardAnswerProvenance),
  pendingAtRaise: Schema.optional(Schema.Array(RuntimeRequestId)),
});
