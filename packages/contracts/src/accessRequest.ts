import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";
import { personOnlyCardMessage } from "./cardAnswerProvenance.ts";

/**
 * What an access request asks for. Apps and devices are asked for today;
 * folders and other machines share the card once their gates move onto it.
 * A `permission` is a macOS privacy permission (Full Disk Access) that only
 * the user can turn on, in System Settings: its card resolves when the
 * service sees the grant, and the user can only decline it from the card.
 * A `sign-in` is one sign-in the person does themselves in a machine's
 * Chrome (1488): Allow opens the view and is never stored as a grant.
 */
export const AccessRequestSubjectKind = Schema.Literals([
  "app",
  "device",
  "machine",
  "folder",
  "permission",
  "sign-in",
]);
export type AccessRequestSubjectKind = typeof AccessRequestSubjectKind.Type;

/** A small PNG of the subject's own icon (an app's), base64 encoded. */
export const AccessRequestIcon = Schema.Struct({
  mimeType: Schema.Literal("image/png"),
  data: Schema.String.check(Schema.isMaxLength(96_000)),
});
export type AccessRequestIcon = typeof AccessRequestIcon.Type;

/** One thing the agent asks to use, with what it may do with it. */
export const AccessRequestSubject = Schema.Struct({
  kind: AccessRequestSubjectKind,
  /**
   * The grant this subject is recorded under, e.g. `app-bundle:com.apple.activitymonitor`
   * for an app (its bundle id, see `appBundleGrantKey`) or `device:local/<udid>`.
   */
  key: TrimmedNonEmptyString,
  /** Its name, e.g. "Activity Monitor" or "iPhone 17 Pro". */
  label: TrimmedNonEmptyString,
  /** What the agent may do with it, e.g. "See and control its windows". */
  detail: Schema.String,
  /** The machine it is on, when that is worth saying, e.g. "M1". */
  hostLabel: Schema.optional(TrimmedNonEmptyString),
  /** A device's platform, so clients pick the right device glyph. */
  platform: Schema.optional(Schema.Literals(["ios", "android"])),
  icon: Schema.optional(AccessRequestIcon),
});
export type AccessRequestSubject = typeof AccessRequestSubject.Type;

/** How long an Allow lasts: this thread only, or every thread on this machine. */
export const AccessRequestScope = Schema.Literals(["thread", "machine"]);
export type AccessRequestScope = typeof AccessRequestScope.Type;

/** The user's answer to an access request card; one answer covers every subject. */
export const AccessRequestAnswerInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  answer: Schema.Union([
    Schema.Struct({ type: Schema.Literal("allow"), scope: AccessRequestScope }),
    Schema.Struct({ type: Schema.Literal("deny") }),
  ]),
});
export type AccessRequestAnswerInput = typeof AccessRequestAnswerInput.Type;

/** An "Always on this machine" grant, as Settings lists it. */
export const AccessGrant = Schema.Struct({
  kind: AccessRequestSubjectKind,
  key: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  grantedAt: Schema.String,
});
export type AccessGrant = typeof AccessGrant.Type;

export const AccessGrantListResult = Schema.Struct({
  grants: Schema.Array(AccessGrant),
});
export type AccessGrantListResult = typeof AccessGrantListResult.Type;

export const AccessGrantRevokeInput = Schema.Struct({ key: TrimmedNonEmptyString });
export type AccessGrantRevokeInput = typeof AccessGrantRevokeInput.Type;

const ACCESS_REQUEST_FAILURE_MESSAGES = {
  load_failed: "Could not load the access request.",
  not_found: "This access request no longer exists.",
  already_answered: "This access request was already answered.",
  agent_stopped: "The agent that asked has stopped, so there is nothing to allow.",
  grant_failed: "Could not save the access.",
  record_failed: "Saved the access, but could not update the request.",
  system_settings_only:
    "Only System Settings can allow this. Turn it on there; the card closes by itself once it is on.",
} as const;

export const AccessRequestFailureReason = Schema.Literals(
  Object.keys(ACCESS_REQUEST_FAILURE_MESSAGES) as Array<
    keyof typeof ACCESS_REQUEST_FAILURE_MESSAGES
  >,
);
export type AccessRequestFailureReason = typeof AccessRequestFailureReason.Type;

/** Answering a request or changing a grant failed; the message is shown to the user. */
export class AccessRequestError extends Schema.TaggedError<AccessRequestError>()(
  "AccessRequestError",
  {
    reason: AccessRequestFailureReason,
    cause: Schema.optionalKey(Schema.Defect()),
    /**
     * Set when only a person may give this answer (1550 AC-03); `reason` is
     * then `grant_failed`, which 1.0 readers know, so they still decode the refusal.
     * Read through `personOnlyCardMessage`, which names the machine.
     */
    refusal: Schema.optionalKey(Schema.Literal("person_only")),
    /** For a `person_only` refusal: the machine that holds the card, as its owner knows it. */
    machineLabel: Schema.optionalKey(Schema.String),
  },
) {
  /** A refused accept: only a person may answer this card (1550 AC-03). */
  static personOnly(machineLabel: string | undefined): AccessRequestError {
    return new AccessRequestError({
      reason: "grant_failed",
      refusal: "person_only",
      ...(machineLabel === undefined ? {} : { machineLabel }),
    });
  }

  override get message(): string {
    return this.refusal === "person_only"
      ? personOnlyCardMessage(this.machineLabel)
      : ACCESS_REQUEST_FAILURE_MESSAGES[this.reason];
  }
}

/** The grant key of the Full Disk Access permission subject. */
export const FULL_DISK_ACCESS_SUBJECT_KEY = "permission:full-disk-access";

/** Grant keys are case-insensitive, so "Notes" and "notes" are one device or folder. */
export const accessGrantKey = (kind: AccessRequestSubjectKind, id: string): string =>
  `${kind}:${id.trim().toLowerCase()}`;

/**
 * App grants are keyed by bundle id, read from the app's process, under a
 * prefix of their own. Grants from before (1973) were keyed by the app's
 * name (`app:<name>`); a name is whatever a process calls itself, so those
 * keys never match and Settings does not list them.
 */
export const APP_BUNDLE_GRANT_KEY_PREFIX = "app-bundle:";

/** The grant key of an app, `app-bundle:<lowercased bundle id>`; bundle ids ignore case. */
export const appBundleGrantKey = (bundleId: string): string =>
  `${APP_BUNDLE_GRANT_KEY_PREFIX}${bundleId.trim().toLowerCase()}`;

/** The (lowercased) bundle id an app grant key names, or undefined for any other key. */
export const appBundleIdOfGrantKey = (key: string): string | undefined =>
  key.startsWith(APP_BUNDLE_GRANT_KEY_PREFIX) && key.length > APP_BUNDLE_GRANT_KEY_PREFIX.length
    ? key.slice(APP_BUNDLE_GRANT_KEY_PREFIX.length)
    : undefined;
