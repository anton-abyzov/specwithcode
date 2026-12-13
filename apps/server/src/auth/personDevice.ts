/**
 * "A person's own approved device", for features only the owner may use from
 * afar (screen sharing, 1490). No scope says this: every session defaults to a
 * device principal, and `deviceApprover` also admits the startup link and dev
 * tokens. So the session is named by how it began and what it holds:
 *
 * - it began as a Connect sign-in or a phone link (never a pairing code, the
 *   local command line, a management key or an MCP client);
 * - it proved a key of its own (`jkt:`), and that key is on this machine's
 *   approved list (1327);
 * - it acts for no one else: no coordinator principal, no device binding from
 *   a credential another session minted, and it is not a bot;
 * - it is not a locked phone's voice:converse credential (1690): that is the
 *   device, but not a person at it who may share a screen or answer a card.
 *
 * The app on this machine is told apart the other way round (`isOwnApp`): the
 * desktop proof, straight from this machine, never over Connect.
 */
import { AuthAccessWriteScope, AuthVoiceConverseScope } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import {
  isValidScreenShareHostProof,
  screenShareHostProofEnd,
} from "@specweave-studio/shared/desktopBootstrapToken";

import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import {
  arrivedFromThisMachine,
  DESKTOP_OWNER_SUBJECT,
  desktopOwnerProofMatches,
} from "./deviceApprover.ts";

export interface PersonDeviceSession extends ConnectDeviceTrust.DeviceSessionFacts {
  readonly principal?: { readonly kind: string } | undefined;
  readonly deviceKey?: string | undefined;
  /** Required, so no caller can leave it out and pass a narrow session as a person. */
  readonly scopes: ReadonlyArray<string> | ReadonlySet<string>;
}

export interface PersonDevice {
  /** The approved-list key, `jkt:<thumbprint>`. */
  readonly key: string;
  /** The RFC 7638 thumbprint of the device's proof key. */
  readonly thumbprint: string;
  readonly kind: ConnectDeviceTrust.DeviceKind;
  /**
   * The name to show a person. From `personDeviceOf` it is the name on this
   * machine's approved list, which the owner saw when approving: a device
   * cannot change it by signing in under another name.
   */
  readonly label: string;
  /** What the device calls itself in this sign-in, when that differs from the list. */
  readonly claimedLabel?: string;
  readonly shortId: string;
  /**
   * The environment id of the owner's machine this device was linked to on the
   * approved list. How that machine is named is this machine's own business.
   */
  readonly linkedMachine?: string;
  readonly standIn?: true;
}

/** What the approved list holds for a key: its name, and the machine it was linked to. */
export interface ApprovedDevice {
  readonly name: string;
  readonly standIn?: true;
  readonly machine?: string | undefined;
}

/** Why a session is not a person's device, for logs and tests; never shown to the caller. */
export type PersonDeviceRefusal =
  | "coordinator"
  | "not_a_device_sign_in"
  | "no_device_key"
  | "acts_for_another"
  | "bot"
  | "voice_only"
  | "not_approved";

const JKT_PREFIX = "jkt:";

/** The device behind a session before the approved list is asked, or why there is none. */
export const personDeviceCandidate = (
  session: PersonDeviceSession,
): { readonly device: PersonDevice } | { readonly refusal: PersonDeviceRefusal } => {
  if (session.principal?.kind === "coordinator") return { refusal: "coordinator" };
  const gated = ConnectDeviceTrust.gatedDevice(session);
  if (gated === null) return { refusal: "not_a_device_sign_in" };
  if (gated.key === null || !gated.key.startsWith(JKT_PREFIX)) return { refusal: "no_device_key" };
  if (session.boundDevice !== undefined) return { refusal: "acts_for_another" };
  if (session.deviceKey !== undefined && session.deviceKey !== gated.key)
    return { refusal: "acts_for_another" };
  if (session.clientDeviceType === "bot") return { refusal: "bot" };
  const scopes = session.scopes;
  const voice =
    "has" in scopes ? scopes.has(AuthVoiceConverseScope) : scopes.includes(AuthVoiceConverseScope);
  if (voice) return { refusal: "voice_only" };
  return {
    device: {
      key: gated.key,
      thumbprint: gated.key.slice(JKT_PREFIX.length),
      kind: gated.kind,
      label: gated.label,
      shortId: ConnectDeviceTrust.deviceShortIdOfKey(gated.key),
    },
  };
};

/**
 * The approved device a session belongs to, or the reason it is not one.
 * `approvedName` answers what the approved list stores for a key (its name,
 * or the name with the machine it was linked to), or null when the key is not
 * on it.
 */
export const personDeviceOf = (
  session: PersonDeviceSession,
  approvedName: (key: string) => Effect.Effect<ApprovedDevice | string | null>,
): Effect.Effect<{ readonly device: PersonDevice } | { readonly refusal: PersonDeviceRefusal }> =>
  Effect.gen(function* () {
    const candidate = personDeviceCandidate(session);
    if ("refusal" in candidate) return candidate;
    const approved = yield* approvedName(candidate.device.key);
    if (approved === null) return { refusal: "not_approved" };
    const { name, machine } = typeof approved === "string" ? { name: approved } : approved;
    const { label: claimed, ...device } = candidate.device;
    // A blank stored name would leave the prompt with nothing a person can read.
    const label = name.trim().length > 0 ? name : `Device ${device.shortId}`;
    return {
      device: {
        ...device,
        label,
        ...(typeof approved === "object" && approved.standIn ? { standIn: true as const } : {}),
        ...(claimed === label ? {} : { claimedLabel: claimed }),
        ...(machine === undefined ? {} : { linkedMachine: machine }),
      },
    };
  });

/** `approvedName` from the approved list: a damaged or unreadable list approves no one. */
export const approvedNameFrom =
  (trust: Pick<ConnectDeviceTrust.ConnectDeviceTrustShape, "snapshot">) =>
  (key: string): Effect.Effect<ApprovedDevice | null> =>
    trust.snapshot.pipe(
      Effect.map((snapshot) => {
        const device =
          snapshot.health === "ok"
            ? snapshot.devices.find((entry) => entry.key === key)
            : undefined;
        return device === undefined
          ? null
          : {
              name: device.label,
              machine: device.machine,
              ...(device.named === false ? { standIn: true as const } : {}),
            };
      }),
      Effect.orElseSucceed(() => null),
    );

export interface OwnAppSession {
  readonly subject: string;
  readonly scopes: ReadonlyArray<string> | ReadonlySet<string>;
  readonly principal?: { readonly kind: string } | undefined;
  readonly clientDeviceType?: string | undefined;
  readonly deviceKey?: string | undefined;
  readonly boundDevice?: unknown;
}

const hasScope = (scopes: OwnAppSession["scopes"], scope: string) =>
  Array.isArray(scopes)
    ? (scopes as ReadonlyArray<string>).includes(scope)
    : (scopes as ReadonlySet<string>).has(scope);

/**
 * What `isOwnApp` asks of the session itself, before the request: the app's
 * subject, no coordinator principal, `access:write`, not a bot, and acting for
 * no device. Callers that judged the request elsewhere (a card answer on an
 * open WebSocket, 1550) pair it with their own `arrivedFromThisMachine`.
 */
export const isOwnAppSession = (session: OwnAppSession): boolean =>
  session.subject === DESKTOP_OWNER_SUBJECT &&
  session.principal?.kind !== "coordinator" &&
  hasScope(session.scopes, AuthAccessWriteScope) &&
  session.clientDeviceType !== "bot" &&
  session.boundDevice === undefined &&
  session.deviceKey === undefined;

/**
 * This machine's own app, on a request that came straight from this machine.
 * The startup link and dev tokens are owners for device approval but are not
 * the app, so they are refused here.
 */
export const isOwnApp = (
  session: OwnAppSession,
  request: HttpServerRequest.HttpServerRequest,
  addresses?: ReadonlyArray<string>,
): boolean => isOwnAppSession(session) && arrivedFromThisMachine(request, addresses);

/** The longest proof worth checking. The owner proof is 43 characters. */
const MAX_OWN_APP_PROOF_LENGTH = 512;

/**
 * Which secret a proof from the app matches, checked on every connection that
 * must be the app and not merely hold its kind of session:
 *
 * - `launch`: the screen sharing host proof of the secret this backend was
 *   started with. Only the app's main process holds that secret. It is not the
 *   bootstrap token, which the app's window holds: a different label derives
 *   it, so the window's token says nothing about it. It lasts minutes, and
 *   the app sends a new one over its open link.
 * - `owner`: the desktop owner proof, against the verifier file. The file can
 *   change later.
 *
 * The proof itself is not kept after this: `ownAppStanding` gives what is
 * needed to check later that it still holds.
 *
 * Null for anything else. A process that rewrites this user's files can make
 * its own proof match the verifier; that is the limit `deviceApprover.ts` names.
 */
export const ownAppProofKind = (input: {
  readonly proof: string;
  readonly launchSecret: string | undefined;
  /** The verifier file's bytes, or null when there is none or it cannot be read. */
  readonly verifier: Uint8Array | null;
  readonly nowMs: number;
}): "launch" | "owner" | null => {
  if (input.proof.length === 0 || input.proof.length > MAX_OWN_APP_PROOF_LENGTH) return null;
  if (
    input.launchSecret !== undefined &&
    isValidScreenShareHostProof(input.launchSecret, input.proof, input.nowMs)
  )
    return "launch";
  return input.verifier !== null && desktopOwnerProofMatches(input.proof, input.verifier)
    ? "owner"
    : null;
};

/**
 * What is kept of an accepted proof, to check later that it still holds. Never
 * the proof: an owner proof can be spent to get the app's kind of session, so
 * the server keeps only what the verifier file held when it matched (a digest
 * it cannot spend), and for a launch proof only the time it runs out.
 */
export type OwnAppStanding =
  | { readonly kind: "owner"; readonly verifier: Uint8Array }
  | { readonly kind: "launch"; readonly untilMs: number };

export const ownAppStanding = (
  input: Parameters<typeof ownAppProofKind>[0],
): OwnAppStanding | null => {
  const kind = ownAppProofKind(input);
  if (kind === null) return null;
  if (kind === "owner") return { kind, verifier: Uint8Array.from(input.verifier ?? []) };
  // The standing ends when the proof itself would stop being accepted, not later.
  const untilMs =
    input.launchSecret === undefined
      ? null
      : screenShareHostProofEnd(input.launchSecret, input.proof, input.nowMs);
  return untilMs === null ? null : { kind, untilMs };
};

/** Whether an accepted proof still holds: the verifier file is unchanged, or the launch proof has not run out. */
export const ownAppStandingHolds = (
  standing: OwnAppStanding,
  now: { readonly verifier: Uint8Array | null; readonly nowMs: number },
): boolean => {
  if (standing.kind === "launch") return now.nowMs < standing.untilMs;
  const { verifier } = now;
  if (verifier === null || verifier.byteLength !== standing.verifier.byteLength) return false;
  let different = 0;
  for (let index = 0; index < verifier.byteLength; index += 1)
    different |= verifier[index]! ^ standing.verifier[index]!;
  return different === 0 && verifier.byteLength > 0;
};
