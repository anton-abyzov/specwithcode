import { AuthStandardClientScopes, AuthVoiceConverseScope } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import {
  nodeVoiceSpendFile,
  readLockedPhoneVoice,
  voiceSpendPath,
} from "../voice/live/VoiceSpend.ts";
import { hasExactScope } from "./linkChecks.ts";

type MintGrant = "standard" | "voice";

/**
 * What a relay mint proof may yield here, or null to refuse it. The proof asks
 * for exactly one scope; a voice credential only while locked-phone voice is on.
 */
export const mintGrantOf = (
  proofScopes: ReadonlyArray<string>,
  lockedPhoneVoice: boolean,
): MintGrant | null => {
  if (hasExactScope({ scopes: proofScopes, expected: "environment:connect" })) return "standard";
  if (hasExactScope({ scopes: proofScopes, expected: AuthVoiceConverseScope }))
    return lockedPhoneVoice ? "voice" : null;
  return null;
};

/**
 * The owner's locked-phone switch (1690 AC-02, AC-08), read from the voice
 * spend file on every mint. Missing or unreadable means off, so a relay that
 * asks for a voice credential is refused by default.
 */
export const lockedPhoneVoiceAt = (stateDir: string): Effect.Effect<boolean> =>
  readLockedPhoneVoice(nodeVoiceSpendFile(voiceSpendPath(stateDir)));

/** Whether to answer a mint proof at all; the switch is read only for a voice proof. */
export const mintAllowed = (
  proofScopes: ReadonlyArray<string>,
  lockedPhoneVoice: Effect.Effect<boolean>,
): Effect.Effect<boolean> =>
  hasExactScope({ scopes: proofScopes, expected: AuthVoiceConverseScope })
    ? Effect.map(lockedPhoneVoice, (on) => mintGrantOf(proofScopes, on) !== null)
    : Effect.succeed(mintGrantOf(proofScopes, false) !== null);

/**
 * The pairing link an allowed proof mints. Both keep the Connect subject, so
 * the phone stays the same device.
 */
export const mintPairingOf = (proofScopes: ReadonlyArray<string>) =>
  hasExactScope({ scopes: proofScopes, expected: AuthVoiceConverseScope })
    ? { scopes: [AuthVoiceConverseScope], label: "SpecWithCode Connect voice" }
    : { scopes: AuthStandardClientScopes, label: "SpecWithCode Connect connect" };
