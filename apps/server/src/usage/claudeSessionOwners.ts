// @effect-diagnostics nodeBuiltinImport:off -- Hash the owner id; never persist it raw.
import { createHash } from "node:crypto";
/**
 * Which Claude account ran each session, from the session file itself.
 *
 * Claude Code (2.1.322 and later) opens every session file with a line
 * `{"type":"session-owner","accountUuid":…,"sessionId":…}`. That names the
 * account of every record in the session at any age, where sign-in spans and
 * limit readings only reach back to when Persi started watching.
 *
 * The owner is an opaque account id. Which account key it is gets learned two
 * ways: from the `oauthAccount` of the signed-in home (`.claude.json`), when
 * its email matches the instance's sign-in, and from sessions a sign-in span
 * or a nearby limit reading named. An id nothing names stays unnamed: its
 * records keep the time-based rules.
 *
 * Pure: `UsageMachineReport` reads the files and keeps the state.
 *
 * @module usage/claudeSessionOwners
 */

export const CLAUDE_SESSION_OWNERS_FILE = "usage-claude-session-owners.json";

/** The owner line is the first line; a few more lines of slack cost nothing. */
export const SESSION_HEAD_BYTES = 4096;

/** A short hash of the account id, which is all that is kept. */
export function ownerHash(accountUuid: string): string {
  return createHash("sha256")
    .update(accountUuid.trim().toLowerCase(), "utf8")
    .digest("hex")
    .slice(0, 32);
}

export interface SessionOwnerLine {
  readonly sessionId: string;
  /** Hashed, see {@link ownerHash}. */
  readonly owner: string;
}

/**
 * The owner line among the first lines of a session file. Null when the head
 * has a complete first line that is not one (an older Claude Code), and
 * undefined when the head is too short to say (a file still being written).
 */
export function parseSessionOwner(head: string): SessionOwnerLine | null | undefined {
  // The piece after the last newline may be cut mid-line, so it is never read.
  const complete = head.split("\n").slice(0, -1);
  if (complete.length === 0) return undefined;
  for (const line of complete.slice(0, 4)) {
    if (!line.includes('"session-owner"')) continue;
    try {
      const parsed = JSON.parse(line) as {
        readonly type?: unknown;
        readonly accountUuid?: unknown;
        readonly sessionId?: unknown;
      };
      if (
        parsed.type === "session-owner" &&
        typeof parsed.accountUuid === "string" &&
        parsed.accountUuid.trim() !== "" &&
        typeof parsed.sessionId === "string" &&
        parsed.sessionId !== ""
      ) {
        return { sessionId: parsed.sessionId, owner: ownerHash(parsed.accountUuid) };
      }
    } catch {
      // A damaged line names nobody.
    }
  }
  return null;
}

/** How an owner id was tied to an account key; a sign-in beats sessions. */
export type OwnerSource = "signedIn" | "sessions";

export interface OwnerAccount {
  readonly accountKey: string;
  readonly source: OwnerSource;
}

export interface SessionOwnerState {
  /** Session file path to its owner hash, or null for a file that has no owner line. */
  readonly files: Map<string, string | null>;
  /** Owner hash to the account it is. */
  readonly owners: Map<string, OwnerAccount>;
}

export function emptySessionOwnerState(): SessionOwnerState {
  return { files: new Map(), owners: new Map() };
}

/** Ties an owner to the account signed in on its home now. Returns whether anything changed. */
export function learnSignedInOwner(
  state: SessionOwnerState,
  owner: string,
  accountKey: string,
): boolean {
  const known = state.owners.get(owner);
  if (known?.source === "signedIn" && known.accountKey === accountKey) return false;
  state.owners.set(owner, { accountKey, source: "signedIn" });
  return true;
}

/**
 * Ties each owner to the account most of its strongly named requests went
 * to, when that account has more than half of them. An owner tied by a
 * sign-in keeps it. Returns whether anything changed.
 */
export function learnOwnersFromVotes(
  state: SessionOwnerState,
  votes: ReadonlyMap<string, ReadonlyMap<string, number>>,
): boolean {
  let changed = false;
  for (const [owner, byAccount] of votes) {
    if (state.owners.get(owner)?.source === "signedIn") continue;
    let total = 0;
    let best: { accountKey: string; count: number } | null = null;
    for (const [accountKey, count] of byAccount) {
      total += count;
      if (best === null || count > best.count) best = { accountKey, count };
    }
    if (best === null || best.count * 2 <= total) continue;
    if (state.owners.get(owner)?.accountKey === best.accountKey) continue;
    state.owners.set(owner, { accountKey: best.accountKey, source: "sessions" });
    changed = true;
  }
  return changed;
}

/** The account a session's owner is, when one is known. */
export function ownerAccountOf(state: SessionOwnerState, owner: string | null | undefined) {
  if (owner === null || owner === undefined) return null;
  return state.owners.get(owner)?.accountKey ?? null;
}

/**
 * Who the signed-in `.claude.json` says the account is: its id and email.
 * Null when it names none.
 */
export function signedInOwnerOf(raw: string): { owner: string; email: string } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const account = (parsed as { readonly oauthAccount?: unknown }).oauthAccount;
  if (typeof account !== "object" || account === null) return null;
  const { accountUuid, emailAddress } = account as {
    readonly accountUuid?: unknown;
    readonly emailAddress?: unknown;
  };
  if (typeof accountUuid !== "string" || accountUuid.trim() === "") return null;
  if (typeof emailAddress !== "string" || emailAddress.trim() === "") return null;
  return { owner: ownerHash(accountUuid), email: emailAddress.trim().toLowerCase() };
}

/** A stale home during a sign-in switch must not bind the new account to the old owner. */
export function observeSignedInOwner(
  state: SessionOwnerState,
  account: ReturnType<typeof signedInOwnerOf>,
  email: string | undefined,
  accountKey: string,
): boolean {
  if (account === null || account.email !== email?.trim().toLowerCase()) return false;
  return learnSignedInOwner(state, account.owner, accountKey);
}

const FILE_VERSION = 1;

export function encodeSessionOwnersFile(state: SessionOwnerState): string {
  return `${JSON.stringify({
    version: FILE_VERSION,
    files: Object.fromEntries(state.files),
    owners: Object.fromEntries(
      [...state.owners].map(([owner, account]) => [owner, [account.accountKey, account.source]]),
    ),
  })}\n`;
}

/** A missing, damaged or newer file reads as empty: it is rebuilt from the session files. */
export function decodeSessionOwnersFile(raw: string): SessionOwnerState {
  const state = emptySessionOwnerState();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return state;
  }
  if (typeof parsed !== "object" || parsed === null) return state;
  const file = parsed as {
    readonly version?: unknown;
    readonly files?: unknown;
    readonly owners?: unknown;
  };
  if (file.version !== FILE_VERSION) return state;
  if (typeof file.files === "object" && file.files !== null) {
    for (const [path, owner] of Object.entries(file.files)) {
      if (owner === null || (typeof owner === "string" && owner !== "")) {
        state.files.set(path, owner);
      }
    }
  }
  if (typeof file.owners === "object" && file.owners !== null) {
    for (const [owner, entry] of Object.entries(file.owners)) {
      if (!Array.isArray(entry)) continue;
      const [accountKey, source] = entry as readonly unknown[];
      if (typeof accountKey !== "string" || accountKey.trim() === "") continue;
      if (source !== "signedIn" && source !== "sessions") continue;
      state.owners.set(owner, { accountKey, source });
    }
  }
  return state;
}
