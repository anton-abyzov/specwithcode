/**
 * A notice an environment asks the relay to show on its owner's phones: an
 * alert that belongs to no thread (a banked full reset about to expire). The
 * relay sends each notice id once per phone, however many of the owner's
 * machines publish it, and the alert only opens the app.
 *
 * @module relayNotice
 */
import * as Schema from "effect/Schema";

import { EnvironmentId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const RELAY_NOTICE_TITLE_MAX = 80;
export const RELAY_NOTICE_BODY_MAX = 240;

export const RelayNoticeKind = Schema.Literals(["full_reset_expiry"]);
export type RelayNoticeKind = typeof RelayNoticeKind.Type;

export const RelayNotice = Schema.Struct({
  /** Stable for one reminder (a hash of account, credit and stage), never an email. */
  noticeId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  kind: RelayNoticeKind,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(RELAY_NOTICE_TITLE_MAX)),
  body: TrimmedNonEmptyString.check(Schema.isMaxLength(RELAY_NOTICE_BODY_MAX)),
});
export type RelayNotice = typeof RelayNotice.Type;

export const RelayNoticeProofPayload = Schema.Struct({
  iss: TrimmedNonEmptyString,
  aud: TrimmedNonEmptyString,
  sub: TrimmedNonEmptyString,
  jti: TrimmedNonEmptyString,
  iat: Schema.Int,
  exp: Schema.Int,
  environmentId: EnvironmentId,
  notice: RelayNotice,
});
export type RelayNoticeProofPayload = typeof RelayNoticeProofPayload.Type;

export const RelayNoticePublishRequest = Schema.Struct({
  notice: RelayNotice,
  proof: TrimmedNonEmptyString.annotate({
    description: "Environment-signed JWT covering this notice.",
  }),
}).annotate({ description: "Publishes a signed owner notice from an environment." });
export type RelayNoticePublishRequest = typeof RelayNoticePublishRequest.Type;

export const RelayNoticePublishResponse = Schema.Struct({
  /** Phones the alert was sent to now; a repeat of a sent notice counts none. */
  sent: Schema.Int,
  /** Phones a transient failure missed; publishing the notice again retries only those. */
  failed: Schema.optional(Schema.Int),
});
export type RelayNoticePublishResponse = typeof RelayNoticePublishResponse.Type;
