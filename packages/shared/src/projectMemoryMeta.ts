/**
 * Project memory has two tiers. `CORE.md` holds the standing rules and is the
 * only memory text every thread receives; every other file is a topic that is
 * found by search. A topic file may open with a small frontmatter block that
 * says what it is and whether it still holds:
 *
 *     ---
 *     kind: decision
 *     status: superseded
 *     superseded_by: decision_one_release_channel.md
 *     expires_at: 2026-12-12
 *     tags: [releases, desktop]
 *     ---
 *
 * All of it is optional. A file without it is an active note whose kind comes
 * from its name. The block is plain text in the file, so it syncs between
 * machines with the file and needs no schema of its own.
 */

/** The always-delivered file of standing rules. */
export const PROJECT_MEMORY_CORE_NAME = "CORE.md";
/** The older hand-kept index; delivered, trimmed, only while a project has no CORE.md. */
export const PROJECT_MEMORY_INDEX_NAME = "MEMORY.md";
/** Most memory text a thread is sent with every snapshot. */
export const PROJECT_MEMORY_CORE_CHARACTER_LIMIT = 4_500;

export const PROJECT_MEMORY_KINDS = [
  "feedback",
  "decision",
  "project",
  "reference",
  "user",
  "other",
] as const;
export type ProjectMemoryKind = (typeof PROJECT_MEMORY_KINDS)[number];

/** `archived` is read as hidden for notes other tools wrote; new marks are superseded or expired. */
export const PROJECT_MEMORY_STATUSES = ["active", "superseded", "expired", "archived"] as const;
export type ProjectMemoryStatus = (typeof PROJECT_MEMORY_STATUSES)[number];

export interface ProjectMemoryMeta {
  readonly kind: ProjectMemoryKind;
  readonly status: ProjectMemoryStatus;
  /** Files this note replaces. */
  readonly supersedes: readonly string[];
  /** The file that replaced this note, when it names one. */
  readonly supersededBy: string | null;
  /** The last day the note holds, as YYYY-MM-DD. */
  readonly expiresAt: string | null;
  readonly tags: readonly string[];
}

const FRONTMATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const FRONTMATTER_MAX_CHARACTERS = 4_000;
const LIST_MAX = 16;
const VALUE_MAX = 200;

const isKind = (value: string): value is ProjectMemoryKind =>
  (PROJECT_MEMORY_KINDS as readonly string[]).includes(value);
const isStatus = (value: string): value is ProjectMemoryStatus =>
  (PROJECT_MEMORY_STATUSES as readonly string[]).includes(value);

function unquote(value: string): string {
  const trimmed = value.trim();
  const quoted = /^(["'])(.*)\1$/.exec(trimmed);
  return (quoted ? quoted[2]! : trimmed).trim().slice(0, VALUE_MAX);
}

function listOf(value: string): string[] {
  const inner = /^\[(.*)\]$/.exec(value.trim());
  return (inner ? inner[1]! : value)
    .split(",")
    .map(unquote)
    .filter((entry) => entry !== "");
}

/** The frontmatter's own keys and values; nested keys keep their name, lists are joined. */
function frontmatterFields(content: string): Map<string, { value: string; nested: boolean }> {
  const fields = new Map<string, { value: string; nested: boolean }>();
  const block = FRONTMATTER.exec(content.slice(0, FRONTMATTER_MAX_CHARACTERS))?.[1];
  if (block === undefined) return fields;
  let listKey: string | null = null;
  for (const line of block.split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey !== null) {
      const held = fields.get(listKey)!;
      held.value = held.value === "" ? item[1]! : `${held.value},${item[1]!}`;
      continue;
    }
    const pair = /^(\s*)([A-Za-z][A-Za-z0-9_-]*):(.*)$/.exec(line);
    if (!pair) continue;
    const key = pair[2]!.toLowerCase().replaceAll("-", "_");
    const nested = pair[1] !== "";
    const value = pair[3]!.trim();
    listKey = !nested && value === "" ? key : null;
    // The file's own keys win over a nested one of the same name.
    if (nested && fields.has(key)) continue;
    fields.set(key, { value, nested });
  }
  return fields;
}

/** The kind a file's name says it is, as `decision_install_path.md` does. */
export function memoryKindFromName(name: string): ProjectMemoryKind {
  const prefix = /^([a-z]+)[_-]/.exec(name.toLowerCase())?.[1] ?? "";
  return isKind(prefix) && prefix !== "other" ? prefix : "other";
}

/** A day as YYYY-MM-DD, or null when the text is not a real date. */
export function memoryDay(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  const dayOfMonth = Number(match[3]);
  return dayOfMonth >= 1 && dayOfMonth <= days ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/** What a memory file says about itself. Never throws: a field it cannot read counts as absent. */
export function memoryMetaOf(name: string, content: string): ProjectMemoryMeta {
  const fields = frontmatterFields(content);
  const raw = (key: string) => {
    const field = fields.get(key);
    return field && !field.nested ? field.value : "";
  };
  const top = (key: string) => unquote(raw(key));
  const kind = top("kind").toLowerCase();
  // Files written before this had `type:`, sometimes under `metadata:`.
  const type = unquote(fields.get("type")?.value ?? "").toLowerCase();
  const status = top("status").toLowerCase();
  const supersededBy = top("superseded_by");
  return {
    kind: isKind(kind) ? kind : isKind(type) ? type : memoryKindFromName(name),
    status: isStatus(status) ? status : "active",
    // Lists are split first: each entry has its own quotes and its own length limit.
    supersedes: listOf(raw("supersedes")).slice(0, LIST_MAX),
    supersededBy: supersededBy === "" ? null : supersededBy,
    expiresAt: memoryDay(top("expires_at")),
    tags: listOf(raw("tags"))
      .map((tag) => tag.toLowerCase())
      .slice(0, LIST_MAX),
  };
}

/** Why an agent may not save this text, or undefined when its frontmatter reads cleanly. */
export function memoryMetaProblem(content: string): string | undefined {
  const fields = frontmatterFields(content);
  const top = (key: string) => {
    const field = fields.get(key);
    return field && !field.nested ? unquote(field.value) : "";
  };
  const status = top("status");
  if (status !== "" && !isStatus(status.toLowerCase())) {
    return `status "${status}" is not one of ${PROJECT_MEMORY_STATUSES.join(", ")}.`;
  }
  const expires = top("expires_at");
  if (expires !== "" && memoryDay(expires) === null) {
    return `expires_at "${expires}" is not a date. Write it as YYYY-MM-DD.`;
  }
  return undefined;
}

/** A note's status on a given day (YYYY-MM-DD): an active note past `expires_at` is expired. */
export function memoryStatusOn(
  meta: Pick<ProjectMemoryMeta, "status" | "expiresAt">,
  today: string,
): ProjectMemoryStatus {
  return meta.status === "active" && meta.expiresAt !== null && meta.expiresAt < today
    ? "expired"
    : meta.status;
}

/** Replaced and expired notes stay readable, but no search or context shows them by default. */
export function isMemoryHidden(
  meta: Pick<ProjectMemoryMeta, "status" | "expiresAt">,
  today: string,
): boolean {
  return memoryStatusOn(meta, today) !== "active";
}

/** The memory files a thread receives instead of searching. */
export function isAlwaysDeliveredMemory(name: string): boolean {
  return name === PROJECT_MEMORY_CORE_NAME || name === PROJECT_MEMORY_INDEX_NAME;
}

/** At most `limit` characters, ending on a whole line, and whether anything was left out. */
export function trimToWholeLines(
  text: string,
  limit: number,
): { readonly text: string; readonly trimmed: boolean } {
  if (text.length <= limit) return { text, trimmed: false };
  const cut = text.slice(0, Math.max(0, limit));
  const lineEnd = cut.lastIndexOf("\n");
  // One line longer than the limit is cut inside it, never across a surrogate pair.
  const kept = lineEnd > 0 ? cut.slice(0, lineEnd) : cut.replace(/[\uD800-\uDBFF]$/, "");
  return { text: kept.trimEnd(), trimmed: true };
}
