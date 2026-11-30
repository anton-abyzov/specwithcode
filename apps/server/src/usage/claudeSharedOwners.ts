/**
 * Which Claude account an owner id is, as the owner's other machines learned
 * it from their own sign-ins. A machine only ever names the owner ids it saw
 * signed in or voted on itself, so a session run under an account that was
 * signed in on another machine stayed unnamed here; paired machines swap
 * these entries (`ClaudeOwnerSync`) so every machine names it.
 *
 * Only identity travels: the owner hash (never the raw account id) and the
 * account key (driver and email). Never a token or a file.
 *
 * Precedence when naming a session: this machine's own sign-in, then a
 * shared sign-in, then this machine's session votes.
 *
 * Pure: `ClaudeOwnerSync` moves and stores the entries.
 *
 * @module usage/claudeSharedOwners
 */
import {
  usageAccountKeyDriver,
  usageAccountKeyName,
} from "@specweave-studio/shared/usageAccountKey";

import type { SessionOwnerState } from "./claudeSessionOwners.ts";

export const CLAUDE_SHARED_OWNERS_FILE = "usage-claude-shared-owners.json";

/** More owner ids than one person has accounts; a larger map is refused, not truncated. */
export const MAX_SHARED_OWNERS = 256;

export interface SharedOwner {
  readonly accountKey: string;
  /** When the sign-in that named it was asserted, epoch ms; the newer wins a conflict. */
  readonly at: number;
}

export type SharedOwners = ReadonlyMap<string, SharedOwner>;

const OWNER_HASH = /^[0-9a-f]{32}$/;

/** A Claude account key that names an email: the only kind an owner id can be. */
function isClaudeAccountKey(accountKey: string): boolean {
  return (
    usageAccountKeyDriver(accountKey) === "claudeAgent" &&
    (usageAccountKeyName(accountKey)?.includes("@") ?? false)
  );
}

/**
 * Entries from the wire or the file. Null when the value is not a map of
 * owners, or holds more than {@link MAX_SHARED_OWNERS}; malformed entries are
 * skipped.
 */
export function decodeSharedOwners(value: unknown): Map<string, SharedOwner> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_SHARED_OWNERS) return null;
  const owners = new Map<string, SharedOwner>();
  for (const [owner, entry] of entries) {
    if (!OWNER_HASH.test(owner) || !Array.isArray(entry)) continue;
    const [accountKey, at] = entry as readonly unknown[];
    if (typeof accountKey !== "string" || !isClaudeAccountKey(accountKey)) continue;
    if (typeof at !== "number" || !Number.isFinite(at) || at < 0) continue;
    owners.set(owner, { accountKey, at });
  }
  return owners;
}

export function encodeSharedOwners(owners: SharedOwners): Record<string, [string, number]> {
  return Object.fromEntries(
    [...owners].map(([owner, entry]) => [owner, [entry.accountKey, entry.at]] as const),
  );
}

const FILE_VERSION = 1;

export function encodeSharedOwnersFile(owners: SharedOwners): string {
  return `${JSON.stringify({ version: FILE_VERSION, owners: encodeSharedOwners(owners) })}\n`;
}

/** A missing, damaged or newer file reads as empty: the next exchange refills it. */
export function decodeSharedOwnersFile(raw: string): Map<string, SharedOwner> {
  try {
    const parsed = JSON.parse(raw) as { readonly version?: unknown; readonly owners?: unknown };
    if (parsed?.version !== FILE_VERSION) return new Map();
    return decodeSharedOwners(parsed.owners) ?? new Map();
  } catch {
    return new Map();
  }
}

/**
 * Takes what `incoming` adds. A known owner keeps its account unless the
 * incoming one differs and was asserted later, so a re-sent entry never
 * rewrites the file.
 */
export function mergeSharedOwners(
  current: SharedOwners,
  incoming: SharedOwners,
): { readonly owners: Map<string, SharedOwner>; readonly changed: boolean } {
  const owners = new Map(current);
  let changed = false;
  for (const [owner, entry] of incoming) {
    const known = owners.get(owner);
    if (known !== undefined && (known.accountKey === entry.accountKey || known.at >= entry.at)) {
      continue;
    }
    if (known === undefined && owners.size >= MAX_SHARED_OWNERS) continue;
    owners.set(owner, entry);
    changed = true;
  }
  return { owners, changed };
}

/** This machine's own sign-ins, as it asserts them to its peers now. */
export function ownSignedInOwners(state: SessionOwnerState, now: number): Map<string, SharedOwner> {
  const owners = new Map<string, SharedOwner>();
  for (const [owner, account] of state.owners) {
    if (account.source !== "signedIn" || !isClaudeAccountKey(account.accountKey)) continue;
    if (owners.size >= MAX_SHARED_OWNERS) break;
    owners.set(owner, { accountKey: account.accountKey, at: now });
  }
  return owners;
}

/** The account an owner is: own sign-in, then a shared sign-in, then own session votes. */
export function resolveOwnerAccount(
  state: SessionOwnerState,
  shared: SharedOwners,
  owner: string | null | undefined,
): string | null {
  if (owner === null || owner === undefined) return null;
  const own = state.owners.get(owner);
  if (own?.source === "signedIn") return own.accountKey;
  return shared.get(owner)?.accountKey ?? own?.accountKey ?? null;
}
