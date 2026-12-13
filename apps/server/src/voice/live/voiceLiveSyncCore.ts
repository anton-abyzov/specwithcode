/**
 * The rules of live voice sync between paired machines (1719): what one
 * machine tells a peer, and what it takes from the peer's answer. No I/O here;
 * `VoiceLiveSync.ts` reads and writes the files and talks to peers.
 *
 * Two things travel, each stamped with when and where it last changed: the
 * OpenAI key (or its removal) and the live preferences (monthly cap, session
 * limit, locked-phone switch). The newest stamp wins; equal times go to the
 * higher environment id. A key never travels in clear: the asking machine sends
 * a fresh public key, and the answer carries the key sealed to it.
 *
 * Sync is pull-only. A machine applies only what a peer answered, never what a
 * peer sent, so every change goes through this machine's own bridge (a
 * locked-phone switch turned off ends its sessions here too). Every machine
 * runs the same round toward every peer, so a change spreads within a round.
 */
import * as Schema from "effect/Schema";

import { DEFAULT_VOICE_LIVE_PREFERENCES, type VoiceLivePreferences } from "./liveBudget.ts";

/** A key or preferences that existed before stamps did count as made at this time. */
export const UNSTAMPED_AT = "1970-01-01T00:00:00.000Z";

const Iso = Schema.String.check(Schema.isMaxLength(40));
const EnvironmentIdText = Schema.String.check(Schema.isMaxLength(200));

export const VoiceSyncStamp = Schema.Struct({ at: Iso, by: EnvironmentIdText });
export type VoiceSyncStamp = typeof VoiceSyncStamp.Type;

export const VoiceKeyStamp = Schema.Struct({
  at: Iso,
  by: EnvironmentIdText,
  /** The key was removed then. */
  cleared: Schema.Boolean,
});
export type VoiceKeyStamp = typeof VoiceKeyStamp.Type;

const Preferences = Schema.Struct({
  monthlyCapUsd: Schema.Number,
  sessionLimitMinutes: Schema.Number,
  lockedPhoneVoice: Schema.Boolean,
});

export const VoiceSharedPreferences = Schema.Struct({
  stamp: VoiceSyncStamp,
  values: Preferences,
});
export type VoiceSharedPreferences = typeof VoiceSharedPreferences.Type;

/** What one machine holds, as a peer may see it: stamps and preferences, never the key. */
export const VoiceSyncState = Schema.Struct({
  key: Schema.NullOr(VoiceKeyStamp),
  preferences: Schema.NullOr(VoiceSharedPreferences),
});
export type VoiceSyncState = typeof VoiceSyncState.Type;

/** The request: the asker's state and a one-use public key (base64 SPKI, X25519). */
export const VoiceSyncRequest = Schema.Struct({
  state: VoiceSyncState,
  receivingKey: Schema.String.check(Schema.isMaxLength(512)),
});
export type VoiceSyncRequest = typeof VoiceSyncRequest.Type;

/** The answer: the peer's state, and its key sealed to the asker's public key when the peer's is newer. */
export const VoiceSyncAnswer = Schema.Struct({
  state: VoiceSyncState,
  sealedKey: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
});
export type VoiceSyncAnswer = typeof VoiceSyncAnswer.Type;

const Print = Schema.String.check(Schema.isMaxLength(80));

/**
 * The stamp file in the state folder. The prints are what the key and the
 * preferences were when last stamped or taken: a short hash of the key
 * ("none" without one) and the preference values. A print that no longer
 * matches means they were changed on this machine since, and is stamped then.
 */
export const VoiceSyncStamps = Schema.Struct({
  version: Schema.Literal(1),
  key: Schema.optionalKey(VoiceKeyStamp),
  preferences: Schema.optionalKey(VoiceSyncStamp),
  keyPrint: Schema.optionalKey(Print),
  preferencesPrint: Schema.optionalKey(Print),
});
export type VoiceSyncStamps = typeof VoiceSyncStamps.Type;

/** The key print with no key saved. */
export const NO_KEY = "none";

/** The preference values as a print. */
export const preferencesPrint = (values: VoiceLivePreferences): string =>
  `${values.monthlyCapUsd}|${values.sessionLimitMinutes}|${values.lockedPhoneVoice ? 1 : 0}`;

/**
 * What changed on this machine since the prints were taken, and the stamp file
 * after stamping it. Null when nothing did. A file with no prints yet (first
 * run) records them without stamping: a key or preferences from before then
 * count as unstamped.
 */
export const detectLocalEdits = (input: {
  readonly stamps: VoiceSyncStamps | null;
  /** Null when the key could not be read: no key edit is found then. */
  readonly keyPrint: string | null;
  /** Null when the preferences could not be read. */
  readonly preferencesPrint: string | null;
  readonly stamp: VoiceSyncStamp;
}): VoiceSyncStamps | null => {
  const current: VoiceSyncStamps = input.stamps ?? { version: 1 };
  let next: VoiceSyncStamps = current;
  if (input.keyPrint !== null && current.keyPrint !== input.keyPrint) {
    next = { ...next, keyPrint: input.keyPrint };
    if (current.keyPrint !== undefined)
      next = { ...next, key: { ...input.stamp, cleared: input.keyPrint === NO_KEY } };
  }
  if (input.preferencesPrint !== null && current.preferencesPrint !== input.preferencesPrint) {
    next = { ...next, preferencesPrint: input.preferencesPrint };
    if (current.preferencesPrint !== undefined) next = { ...next, preferences: input.stamp };
  }
  return next === current ? null : next;
};

/** Whether `a` is newer than `b`. Nothing is older than anything. */
export const isNewer = (
  a: VoiceSyncStamp | null | undefined,
  b: VoiceSyncStamp | null | undefined,
): boolean => {
  if (!a) return false;
  if (!b) return true;
  if (a.at !== b.at) return a.at > b.at;
  return a.by > b.by;
};

const samePreferences = (a: VoiceLivePreferences, b: VoiceLivePreferences) =>
  a.monthlyCapUsd === b.monthlyCapUsd &&
  a.sessionLimitMinutes === b.sessionLimitMinutes &&
  a.lockedPhoneVoice === b.lockedPhoneVoice;

/**
 * This machine's state from its stamp file and what it holds. A key or
 * preferences changed before stamps existed count as made at the epoch, so
 * they reach machines that have none but lose to any stamped change.
 * Untouched defaults are not shared.
 */
export const localState = (input: {
  readonly stamps: VoiceSyncStamps | null;
  readonly keySaved: boolean;
  readonly preferences: VoiceLivePreferences;
  readonly self: string;
}): VoiceSyncState => {
  const unstamped = { at: UNSTAMPED_AT, by: input.self };
  const key = input.stamps?.key ?? (input.keySaved ? { ...unstamped, cleared: false } : null);
  const preferencesStamp =
    input.stamps?.preferences ??
    (samePreferences(input.preferences, DEFAULT_VOICE_LIVE_PREFERENCES) ? null : unstamped);
  return {
    key,
    preferences: preferencesStamp ? { stamp: preferencesStamp, values: input.preferences } : null,
  };
};

/** Whether the answering machine should send its key, sealed, in this answer. */
export const shouldSendKey = (mine: VoiceSyncState, asker: VoiceSyncState): boolean =>
  mine.key !== null && !mine.key.cleared && isNewer(mine.key, asker.key);

/** What this machine takes from a peer's answer. */
export type VoiceSyncTake =
  | {
      readonly kind: "preferences";
      readonly values: VoiceLivePreferences;
      readonly stamp: VoiceSyncStamp;
    }
  | { readonly kind: "key"; readonly sealedKey: string; readonly stamp: VoiceKeyStamp }
  | { readonly kind: "clear"; readonly stamp: VoiceKeyStamp };

export const takesFrom = (
  mine: VoiceSyncState,
  answer: VoiceSyncAnswer,
): ReadonlyArray<VoiceSyncTake> => {
  const takes: Array<VoiceSyncTake> = [];
  const theirs = answer.state;
  if (theirs.preferences && isNewer(theirs.preferences.stamp, mine.preferences?.stamp)) {
    takes.push({
      kind: "preferences",
      values: theirs.preferences.values,
      stamp: theirs.preferences.stamp,
    });
  }
  if (theirs.key && isNewer(theirs.key, mine.key)) {
    if (theirs.key.cleared) {
      // Nothing to remove when this machine never had a key: just adopt the stamp.
      takes.push({ kind: "clear", stamp: theirs.key });
    } else if (answer.sealedKey !== undefined) {
      takes.push({ kind: "key", sealedKey: answer.sealedKey, stamp: theirs.key });
    }
  }
  return takes;
};
