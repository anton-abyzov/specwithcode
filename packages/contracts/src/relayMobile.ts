import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

// Phone registration and "Your phones" schemas, split from relay.ts to keep
// that file under the line cap. relay.ts re-exports everything here.
export const RelayAgentAwarenessPlatform = Schema.Literals(["ios", "android"]);
export type RelayAgentAwarenessPlatform = typeof RelayAgentAwarenessPlatform.Type;

export const RelayAgentAwarenessPreferences = Schema.Struct({
  liveActivitiesEnabled: Schema.Boolean,
  notificationsEnabled: Schema.Boolean,
  notifyOnApproval: Schema.Boolean,
  notifyOnInput: Schema.Boolean,
  notifyOnCompletion: Schema.Boolean,
  notifyOnFailure: Schema.Boolean,
});
export type RelayAgentAwarenessPreferences = typeof RelayAgentAwarenessPreferences.Type;

export const RelayApnsEnvironment = Schema.Literals(["sandbox", "production"]);
export type RelayApnsEnvironment = typeof RelayApnsEnvironment.Type;

export const RelayDeviceRegistrationRequest = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  platform: RelayAgentAwarenessPlatform,
  iosMajorVersion: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(18))),
  androidApiLevel: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(24))),
  appVersion: Schema.optional(TrimmedNonEmptyString),
  // APNs routing for this install: the topic must match the app's bundle id
  // (dev/preview/prod variants differ) and development-signed builds receive
  // sandbox tokens. Optional so older app builds keep registering; the relay
  // falls back to its configured defaults.
  bundleId: Schema.optional(TrimmedNonEmptyString),
  apsEnvironment: Schema.optional(RelayApnsEnvironment),
  pushToken: Schema.optional(TrimmedNonEmptyString),
  pushToStartToken: Schema.optional(TrimmedNonEmptyString),
  // Human-readable hardware model, e.g. "iPhone 16 Pro". Optional so older
  // app builds keep registering; shown in "Your phones".
  model: Schema.optional(TrimmedNonEmptyString),
  // Opaque per-phone hint (64 lowercase hex) shared by every install on one
  // phone. Groups rows in "Your phones" only; never used for removal, dedupe
  // or auth. Optional so older builds keep registering. Any string or null
  // decodes; the relay ignores a value that is not 64 lowercase hex.
  phoneIdentity: Schema.optional(Schema.NullOr(Schema.String)),
  preferences: RelayAgentAwarenessPreferences,
}).check(
  Schema.makeFilter((device) =>
    device.platform === "ios"
      ? device.iosMajorVersion !== undefined
      : device.androidApiLevel !== undefined &&
        device.iosMajorVersion === undefined &&
        device.apsEnvironment === undefined &&
        device.pushToStartToken === undefined,
  ),
);
export type RelayDeviceRegistrationRequest = typeof RelayDeviceRegistrationRequest.Type;

export const RelayClientDeviceRecord = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  platform: RelayAgentAwarenessPlatform,
  iosMajorVersion: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(18))),
  androidApiLevel: Schema.optional(Schema.NullOr(Schema.Int)),
  appVersion: Schema.NullOr(TrimmedNonEmptyString),
  notifications: Schema.Struct({
    enabled: Schema.Boolean,
    notifyOnApproval: Schema.Boolean,
    notifyOnInput: Schema.Boolean,
    notifyOnCompletion: Schema.Boolean,
    notifyOnFailure: Schema.Boolean,
  }),
  liveActivities: Schema.Struct({
    enabled: Schema.Boolean,
  }),
  updatedAt: TrimmedNonEmptyString,
});
export type RelayClientDeviceRecord = typeof RelayClientDeviceRecord.Type;

export const RelayListDevicesResponse = Schema.Struct({
  devices: Schema.Array(RelayClientDeviceRecord),
});
export type RelayListDevicesResponse = typeof RelayListDevicesResponse.Type;

// Installed clients decode v1 as iOS-only. Keep that response contract frozen.
export const RelayListDevicesResponseV1 = Schema.Struct({
  devices: Schema.Array(
    Schema.Struct({
      ...RelayClientDeviceRecord.fields,
      platform: Schema.Literal("ios"),
      iosMajorVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(18)),
    }),
  ),
});

export const RelayLiveActivityRegistrationRequest = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
  activityPushToken: TrimmedNonEmptyString,
});
export type RelayLiveActivityRegistrationRequest = typeof RelayLiveActivityRegistrationRequest.Type;

export const RelayDeviceUnregistrationParams = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
});
export type RelayDeviceUnregistrationParams = typeof RelayDeviceUnregistrationParams.Type;

/**
 * One phone in "Your phones". `current` is true when the request was made
 * with the Clerk session this phone last used, i.e. from that phone.
 */
export const RelayPhoneRecord = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  platform: RelayAgentAwarenessPlatform,
  model: Schema.NullOr(TrimmedNonEmptyString),
  appVersion: Schema.NullOr(TrimmedNonEmptyString),
  // Optional so a window newer than the relay still reads its answer.
  iosMajorVersion: Schema.optional(Schema.NullOr(Schema.Int)),
  bundleId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  // Equal across installs on one physical phone; null for rows registered
  // before the hint or without it. Optional so a window newer than the relay
  // still reads its answer.
  phoneGroup: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  lastSeenAt: TrimmedNonEmptyString,
  current: Schema.Boolean,
});
export type RelayPhoneRecord = typeof RelayPhoneRecord.Type;

export const RelayListPhonesResponse = Schema.Struct({
  phones: Schema.Array(RelayPhoneRecord),
});
export type RelayListPhonesResponse = typeof RelayListPhonesResponse.Type;

export const RelayRemovePhoneParams = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
});
export type RelayRemovePhoneParams = typeof RelayRemovePhoneParams.Type;

/**
 * `removed` is false only when the account has no such phone. `current` is
 * true when the caller removed the phone it is calling from.
 */
export const RelayRemovePhoneResponse = Schema.Struct({
  removed: Schema.Boolean,
  current: Schema.Boolean,
});
export type RelayRemovePhoneResponse = typeof RelayRemovePhoneResponse.Type;
