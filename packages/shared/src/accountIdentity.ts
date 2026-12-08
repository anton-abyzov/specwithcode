/**
 * Which account a usage line means, said the same way on every surface: the
 * name the person gave it, then the signed-in email masked like Settings >
 * Providers shows it ("Work · an••••ov@gmail.com"). With no email it falls back
 * to the sign-in login, then the credential's short id ("key #a1b2"), then the
 * machine ("account on win"). The full email is kept apart, for the desktop
 * app's tooltip only: no text this returns ever holds it.
 *
 * @module accountIdentity
 */
import { maskEmail } from "./maskEmail.ts";

export interface AccountIdentityInput {
  /** The instance's name as the person set it ("Claude Work"); a default name is passed as null. */
  readonly name?: string | null | undefined;
  /** The provider's own name ("Claude"), so "Claude Work" reads "Work" and "Claude" reads nothing. */
  readonly provider?: string | null | undefined;
  readonly email?: string | null | undefined;
  /** The account name the provider's CLI reports, such as a GitHub login. */
  readonly login?: string | null | undefined;
  /** The server's hash of the credential, never the credential itself. */
  readonly credentialFingerprint?: string | null | undefined;
  /** The machines it is signed in on, for the last fallback. */
  readonly machines?: readonly string[] | undefined;
}

export type AccountIdentityKind = "email" | "login" | "key" | "name" | "machine" | "none";

export interface AccountIdentity {
  /** What to print: "Work · an••••ov@gmail.com"; null when nothing at all is known. */
  readonly text: string | null;
  /** What `text` ends with; "name" when only the person's name is known. */
  readonly kind: AccountIdentityKind;
  /** The person's own name for it, already shortened ("Work"), or null. */
  readonly name: string | null;
  /** The unmasked email, for a tooltip on the owner's own device only. Never log or print it. */
  readonly fullEmail: string | null;
  /** The lowercased email, to tell one account read through two drivers; null without one. */
  readonly matchKey: string | null;
}

const KEY_ID_LENGTH = 4;

/** The person's own part of an instance name: "Claude Work" under "Claude" is "Work". */
export function ownAccountName(
  name: string | null | undefined,
  provider: string | null | undefined,
): string | null {
  const trimmed = name?.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  // A name that is an email would print the address in full.
  if (trimmed.includes("@")) return maskEmail(trimmed);
  const base = provider?.trim().toLowerCase() ?? "";
  const lower = trimmed.toLowerCase();
  if (base !== "" && lower === base) return null;
  const rest =
    base !== "" && lower.startsWith(`${base} `) ? trimmed.slice(base.length + 1).trim() : trimmed;
  // "Claude (Work)" and "Claude - Work" read "Work".
  const bare = rest.replace(/^[\s(\-–·:]+|[\s)]+$/g, "").trim();
  return bare === "" ? null : bare;
}

/** "m4, m5 and mini"; past `max` names, "m4, m5 and 2 more". */
export function machineList(machines: readonly string[], max = 3): string {
  const names = [...new Set(machines.map((machine) => machine.trim()).filter(Boolean))];
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= max) return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const shown = Math.max(1, max - 1);
  return `${names.slice(0, shown).join(", ")} and ${names.length - shown} more`;
}

export function accountIdentity(input: AccountIdentityInput): AccountIdentity {
  const name = ownAccountName(input.name, input.provider);
  const email = input.email?.trim() || null;
  const masked = maskEmail(email);
  const login = input.login?.trim() || null;
  const fingerprint = input.credentialFingerprint?.trim().replace(/[^a-z0-9]/gi, "") || null;
  const machines = (input.machines ?? []).map((machine) => machine.trim()).filter(Boolean);
  const withName = (account: string) =>
    name !== null && name.toLowerCase() !== account.toLowerCase()
      ? `${name} · ${account}`
      : account;
  const base = { name, fullEmail: masked === null ? null : email, matchKey: null };
  if (masked !== null) {
    return {
      ...base,
      text: withName(masked),
      kind: "email",
      matchKey: email?.toLowerCase() ?? null,
    };
  }
  // A login is a public handle (a GitHub name). An email-shaped login is never printed:
  // the email field, when it holds the address, has already named the account above.
  const handle = login !== null && !login.includes("@") ? login : null;
  if (handle !== null) return { ...base, text: withName(handle), kind: "login" };
  if (fingerprint !== null && fingerprint.length >= KEY_ID_LENGTH) {
    return {
      ...base,
      text: withName(`key #${fingerprint.slice(-KEY_ID_LENGTH).toLowerCase()}`),
      kind: "key",
    };
  }
  if (name !== null) return { ...base, text: name, kind: "name" };
  if (machines.length > 0) {
    return { ...base, text: `account on ${machineList(machines)}`, kind: "machine" };
  }
  return { ...base, text: null, kind: "none" };
}

/**
 * One reported account value made safe to print: an email masked, a plain handle (a
 * GitHub login, a plan) as it is, and anything email-shaped that does not parse as one
 * hidden. For the sites that used to print `maskEmail(value) ?? value`.
 */
export function maskedAccountText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return maskEmail(trimmed) ?? (trimmed.includes("@") ? null : trimmed);
}
