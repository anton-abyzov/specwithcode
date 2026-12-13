/**
 * A machine vouching for one of its own app windows.
 *
 * A machine that lists an approved device knows it by a key and by the name
 * the device gave at approval, which can be a stand-in ("A Mac"). The window's
 * own machine can say more: it signs, with its fleet proof key, "the window
 * holding key W is mine, said to machine A". The other machine checks that
 * statement against what it already holds about that machine and then names
 * the device from its own records.
 *
 * The statement is a compact ES256 JWS with its own `typ`, so neither it nor a
 * DPoP proof passes for the other. It names a device; it approves nothing.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - Effect's Crypto has no ES256 verify over a JWK.
import * as NodeCrypto from "node:crypto";

import { computeDpopJwkThumbprint, DpopPublicJwk } from "@specweave-studio/shared/dpop";
import * as Schema from "effect/Schema";

import type { FleetProofKey } from "./fleetProofKey.ts";

export const WINDOW_VOUCH_TYP = "specwithcode-window-vouch+jwt";
/** How long a vouch is good for, and the longest one a machine accepts. */
export const WINDOW_VOUCH_TTL_SECONDS = 300;
/** How far the two machines' clocks may differ. */
export const WINDOW_VOUCH_SKEW_SECONDS = 60;
/** The longest vouch worth reading: two short ids, a thumbprint and a public key. */
export const WINDOW_VOUCH_MAX_LENGTH = 2048;

const THUMBPRINT = /^[A-Za-z0-9_-]{43}$/;
const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 150 && value.trim() === value;

/** What a window may ask its machine to sign: its own key and the machine it is for. */
export const windowVouchRequest = (
  body: unknown,
): { readonly window: string; readonly aud: string } | null => {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { window, aud } = body as Record<string, unknown>;
  return typeof window === "string" && THUMBPRINT.test(window) && isId(aud)
    ? { window, aud }
    : null;
};

/** This machine's statement that the window holding `window` is its own, for machine `aud`. */
export const signWindowVouch = (input: {
  readonly key: Pick<FleetProofKey, "signStatement">;
  readonly window: string;
  readonly aud: string;
  readonly iss: string;
  readonly nowEpochSeconds: number;
}): string =>
  input.key.signStatement({
    typ: WINDOW_VOUCH_TYP,
    payload: {
      window: input.window,
      aud: input.aud,
      iss: input.iss,
      iat: input.nowEpochSeconds,
      exp: input.nowEpochSeconds + WINDOW_VOUCH_TTL_SECONDS,
    },
  });

/** Why a vouch does not hold, for logs and tests; never told to the caller. */
export type WindowVouchRefusal =
  | "malformed"
  | "wrong_type"
  | "bad_signature"
  | "wrong_audience"
  | "wrong_window"
  | "self_signed"
  | "stale";

export interface VerifiedWindowVouch {
  /** The machine that signed. Still only its own word until its key is checked. */
  readonly iss: string;
  /** RFC 7638 thumbprint of the key that signed. */
  readonly keyThumbprint: string;
}

const isPublicJwk = Schema.is(DpopPublicJwk);

const jsonPart = (part: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

/**
 * Reads a vouch for this machine about one window key. A pass says only that
 * the holder of `keyThumbprint` made this statement lately: whose key that is
 * the caller decides from its own records.
 */
export const verifyWindowVouch = (input: {
  readonly vouch: unknown;
  /** This machine. */
  readonly environmentId: string;
  /** The thumbprint of the key the presenting session is bound to. */
  readonly window: string;
  readonly nowEpochSeconds: number;
}): VerifiedWindowVouch | { readonly refusal: WindowVouchRefusal } => {
  const { vouch } = input;
  if (typeof vouch !== "string" || vouch.length > WINDOW_VOUCH_MAX_LENGTH)
    return { refusal: "malformed" };
  const parts = vouch.split(".");
  if (parts.length !== 3 || parts.some((part) => part.length === 0))
    return { refusal: "malformed" };
  const [headerText, payloadText, signatureText] = parts as [string, string, string];
  const header = jsonPart(headerText);
  const payload = jsonPart(payloadText);
  if (header === null || payload === null) return { refusal: "malformed" };
  if (header.typ !== WINDOW_VOUCH_TYP || header.alg !== "ES256") return { refusal: "wrong_type" };
  const jwk = header.jwk;
  if (!isPublicJwk(jwk)) return { refusal: "malformed" };
  const { window, aud, iss, iat, exp } = payload;
  if (
    typeof window !== "string" ||
    !isId(aud) ||
    !isId(iss) ||
    !Number.isInteger(iat) ||
    !Number.isInteger(exp)
  )
    return { refusal: "malformed" };
  let signed = false;
  try {
    const signature = Buffer.from(signatureText, "base64url");
    signed =
      signature.length === 64 &&
      NodeCrypto.verify(
        "sha256",
        Buffer.from(`${headerText}.${payloadText}`),
        {
          key: NodeCrypto.createPublicKey({
            key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
            format: "jwk",
          }),
          dsaEncoding: "ieee-p1363",
        },
        signature,
      );
  } catch {
    signed = false;
  }
  if (!signed) return { refusal: "bad_signature" };
  if (aud !== input.environmentId) return { refusal: "wrong_audience" };
  if (window !== input.window) return { refusal: "wrong_window" };
  const keyThumbprint = computeDpopJwkThumbprint(jwk);
  // A window's own key says nothing about which machine it is on.
  if (keyThumbprint === window) return { refusal: "self_signed" };
  const issued = iat as number;
  const expires = exp as number;
  if (
    expires <= issued ||
    expires - issued > WINDOW_VOUCH_TTL_SECONDS ||
    issued > input.nowEpochSeconds + WINDOW_VOUCH_SKEW_SECONDS ||
    expires <= input.nowEpochSeconds - WINDOW_VOUCH_SKEW_SECONDS
  )
    return { refusal: "stale" };
  return { iss, keyThumbprint };
};

/**
 * Whether one of this machine's sessions shows that `keyThumbprint` is the key
 * of machine `iss`: the worker grant that machine holds here, bound to that
 * key and not revoked.
 *
 * The label is the client's own choice, so it proves nothing alone. What says
 * whose grant it is is the session's principal, which this machine set when it
 * issued the grant to that machine. A session without it (a grant from before
 * principals, or any MCP client that merely took the name) vouches for no one.
 * Revoking that machine's work here revokes the principal, and so every
 * session of it, including one issued afterwards.
 */
export const workerSessionVouchesFor = (
  session: {
    readonly subject: string;
    readonly label: string | null | undefined;
    readonly proofKeyThumbprint: string | null | undefined;
    readonly principal?:
      | { readonly kind: string; readonly environmentId?: string | undefined }
      | null
      | undefined;
    /** The session, or the principal it was issued to, was revoked here. */
    readonly revoked: boolean;
  },
  expected: {
    readonly workerSubject: string;
    readonly workerLabel: string;
    readonly iss: string;
    readonly keyThumbprint: string;
  },
): boolean =>
  !session.revoked &&
  session.subject === expected.workerSubject &&
  session.label === expected.workerLabel &&
  typeof session.proofKeyThumbprint === "string" &&
  session.proofKeyThumbprint === expected.keyThumbprint &&
  session.principal?.kind === "coordinator" &&
  session.principal.environmentId === expected.iss;
