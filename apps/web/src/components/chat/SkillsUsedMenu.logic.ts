/**
 * The thread header's "Skills used" menu and the board's skills line (1781):
 * group, sort and label the rows `projects.threadSkillUsesRead` returns. Pure,
 * so the views and the headless fixture draw the same words.
 */
import type { ThreadSkillUse } from "@specweave-studio/contracts";

/** Shown as the short hash: the first characters of the content hash. */
export const SHORT_DIGEST_LENGTH = 7;

export const SKILLS_USED_READ_NOTE =
  "The agent read the skill file. Some agents give no other signal.";
export const SKILLS_USED_EMPTY_TITLE = "No skill use recorded";
export const SKILLS_USED_EMPTY_NOTE = "Some agents give no signal when they load a skill.";
export const SKILLS_USED_PARTIAL_NOTE = "Showing the most recent uses.";
export const SKILLS_USED_ERROR = "Could not read skill use.";

/** What a skill row shows. */
export interface SkillsUsedRow {
  readonly id: string;
  readonly name: string;
  readonly key: string;
  /** "v3.1.1", "no version" or "version not recorded". */
  readonly versionLabel: string;
  /** The first characters of the content hash, or null. */
  readonly shortDigest: string | null;
  /** "This thread", "Subagent: <title>" or "Worker: <title>". */
  readonly usedByLabel: string;
  readonly providerLabel: string;
  /** "Once", "3 times". */
  readonly countLabel: string;
  readonly lastUsedAt: string;
  /** "2 versions" on every row of a skill that ran at more than one version; else null. */
  readonly versionsFlag: string | null;
  readonly path: string | null;
}

export interface SkillsUsedGroups {
  /** Certain uses: a skill tool, an activation or a read-skill call. */
  readonly used: ReadonlyArray<SkillsUsedRow>;
  /** Reads of a `SKILL.md`, which are not proof the agent followed it. */
  readonly read: ReadonlyArray<SkillsUsedRow>;
}

/** The provider's name for a row, given the provider instance or driver id. */
export type ProviderNamer = (provider: string) => string;

const defaultProviderName: ProviderNamer = (provider) => provider;

/**
 * "v3.1.1" for a recorded version, "no version" when the file named none,
 * "version not recorded" for older items and for a stamp that found no file
 * (path, version and hash all null).
 */
export function skillVersionLabel(
  use: Pick<ThreadSkillUse, "version" | "versionRecorded"> &
    Partial<Pick<ThreadSkillUse, "path" | "digest">>,
): string {
  if (!use.versionRecorded) return "version not recorded";
  if (use.version === null && use.path === null && use.digest === null) {
    return "version not recorded";
  }
  const version = use.version?.trim();
  if (!version) return "no version";
  return /^v\d/i.test(version) ? `v${version.slice(1)}` : `v${version}`;
}

/** Whether a version label names a real version, not "no version" or "version not recorded". */
export function isKnownVersionLabel(label: string): boolean {
  return /^v\d/i.test(label);
}

/** The first seven characters of the hash, without an algorithm prefix; null when none. */
export function shortSkillDigest(digest: string | null): string | null {
  const bare = digest
    ?.trim()
    .replace(/^sha\d*[:-]/i, "")
    .trim();
  return bare ? bare.slice(0, SHORT_DIGEST_LENGTH) : null;
}

export function skillUsedByLabel(use: Pick<ThreadSkillUse, "usedBy" | "sourceTitle">): string {
  if (use.usedBy === "thread") return "This thread";
  const title = use.sourceTitle?.trim();
  const who = use.usedBy === "subagent" ? "Subagent" : "Worker";
  return title ? `${who}: ${title}` : who;
}

export function skillCountLabel(count: number): string {
  return count === 1 ? "Once" : `${count} times`;
}

/** "Just now", "5m ago", "3h ago", "2d ago"; "Time unknown" for a bad timestamp. */
export function skillLastUsedLabel(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "Time unknown";
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1_440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1_440)}d ago`;
}

/** What tells one version of a skill from another: its version, hash and whether either was recorded. */
function versionIdentity(use: ThreadSkillUse): string {
  return `${use.versionRecorded ? "r" : "n"}|${use.version ?? ""}|${use.digest ?? ""}`;
}

function time(iso: string): number {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? at : 0;
}

/**
 * One group's rows: each skill's rows stay together, the skill used most
 * recently first, and within a skill the most recent row first. A skill that
 * ran at two versions flags every one of its rows.
 */
function groupRows(
  uses: ReadonlyArray<ThreadSkillUse>,
  providerName: ProviderNamer,
): SkillsUsedRow[] {
  const byKey = new Map<string, ThreadSkillUse[]>();
  for (const use of uses) {
    const rows = byKey.get(use.key);
    if (rows) rows.push(use);
    else byKey.set(use.key, [use]);
  }
  const skills = [...byKey.entries()].map(([key, rows]) => {
    const sorted = rows.toSorted(
      (a, b) => time(b.lastUsedAt) - time(a.lastUsedAt) || a.name.localeCompare(b.name),
    );
    return { key, rows: sorted, newest: time(sorted[0]!.lastUsedAt) };
  });
  skills.sort((a, b) => b.newest - a.newest || a.key.localeCompare(b.key));
  return skills.flatMap(({ rows }) => {
    const versions = new Set(rows.map(versionIdentity)).size;
    const versionsFlag = versions > 1 ? `${versions} versions` : null;
    return rows.map((use, index) => ({
      id: `${use.key}|${versionIdentity(use)}|${use.usedBy}|${use.sourceThreadId}|${use.provider}|${use.kind}|${index}`,
      name: use.name,
      key: use.key,
      versionLabel: skillVersionLabel(use),
      shortDigest: shortSkillDigest(use.digest),
      usedByLabel: skillUsedByLabel(use),
      providerLabel: providerName(use.provider),
      countLabel: skillCountLabel(use.count),
      lastUsedAt: use.lastUsedAt,
      versionsFlag,
      path: use.path,
    }));
  });
}

/** The menu's two groups: certain uses, then reads of a skill file. */
export function groupSkillsUsed(
  uses: ReadonlyArray<ThreadSkillUse>,
  providerName: ProviderNamer = defaultProviderName,
): SkillsUsedGroups {
  return {
    used: groupRows(
      uses.filter((use) => use.certain),
      providerName,
    ),
    read: groupRows(
      uses.filter((use) => !use.certain),
      providerName,
    ),
  };
}

/** The header's count: distinct skills the thread and its children certainly used. */
export function certainSkillCount(uses: ReadonlyArray<ThreadSkillUse>): number {
  return new Set(uses.filter((use) => use.certain).map((use) => use.key)).size;
}

/** The header button's accessible name. */
export function skillsUsedButtonLabel(count: number): string {
  return count === 0 ? "Skills used" : `Skills used: ${count} ${count === 1 ? "skill" : "skills"}`;
}

/** One skill on the board: its versions and how many threads used it. */
export interface BoardSkillSummary {
  readonly key: string;
  readonly name: string;
  /** Each version label once, newest use first, with its short hash when known. */
  readonly versions: ReadonlyArray<{ readonly label: string; readonly shortDigest: string | null }>;
  /** Distinct threads whose turns used the skill, children included. */
  readonly threadCount: number;
  readonly threadCountLabel: string;
  readonly certain: boolean;
  readonly lastUsedAt: string;
}

/**
 * The board's skills line for an increment: every use under its threads, by
 * skill. A thread counts once per skill even when it is on the board and is
 * also a worker under another board thread. A skill with only reads says so.
 */
export function boardSkillSummaries(
  uses: ReadonlyArray<ThreadSkillUse>,
): ReadonlyArray<BoardSkillSummary> {
  const byKey = new Map<string, ThreadSkillUse[]>();
  for (const use of uses) {
    const rows = byKey.get(use.key);
    if (rows) rows.push(use);
    else byKey.set(use.key, [use]);
  }
  const summaries = [...byKey.entries()].map(([key, rows]): BoardSkillSummary => {
    const sorted = rows.toSorted((a, b) => time(b.lastUsedAt) - time(a.lastUsedAt));
    const certain = sorted.some((use) => use.certain);
    const counted = certain ? sorted.filter((use) => use.certain) : sorted;
    const versions = new Map<string, { label: string; shortDigest: string | null }>();
    for (const use of counted) {
      const label = skillVersionLabel(use);
      const shortDigest = shortSkillDigest(use.digest);
      const id = `${label}|${shortDigest ?? ""}`;
      if (!versions.has(id)) versions.set(id, { label, shortDigest });
    }
    const threadCount = new Set(counted.map((use) => use.sourceThreadId)).size;
    return {
      key,
      name: counted[0]!.name,
      versions: [...versions.values()],
      threadCount,
      threadCountLabel: `${threadCount} ${threadCount === 1 ? "thread" : "threads"}`,
      certain,
      lastUsedAt: counted[0]!.lastUsedAt,
    };
  });
  return summaries.toSorted(
    (a, b) =>
      Number(b.certain) - Number(a.certain) ||
      b.threadCount - a.threadCount ||
      time(b.lastUsedAt) - time(a.lastUsedAt) ||
      a.key.localeCompare(b.key),
  );
}

/** Thread ids split into reads of at most `size` ids, sorted and without repeats. */
export function chunkThreadIds<T extends string>(ids: ReadonlyArray<T>, size: number): T[][] {
  const unique = [...new Set(ids)].toSorted();
  const chunks: T[][] = [];
  for (let start = 0; start < unique.length; start += size) {
    chunks.push(unique.slice(start, start + size));
  }
  return chunks;
}
