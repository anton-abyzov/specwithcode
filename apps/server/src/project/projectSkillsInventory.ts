// @effect-diagnostics nodeBuiltinImport:off - pure helpers: hashing and path math with no I/O.
/**
 * Pure join behind the project Skills view: providers' own skill discovery,
 * vskill lockfiles, on-disk content digests and optional `vskill doctor`
 * findings become one row per skill: presences of the same SKILL.md (after
 * resolving links) join first, then rows with the same name. No I/O happens
 * here; the gatherer
 * in `projectSkillsScan.ts` supplies every fact.
 *
 * @module project/projectSkillsInventory
 */
import * as NodeCrypto from "node:crypto";
import { isBuiltInAgentSkill } from "@specweave-studio/contracts";
import * as NodePath from "node:path";

import type {
  ProjectSkillDrift,
  ProjectSkillLock,
  ProjectSkillPresence,
  ProjectSkillRow,
  ProjectSkillStatus,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProviderSkill,
} from "@specweave-studio/contracts";

import {
  CLAUDE_ONLY_INSTALL_ISSUE,
  CLAUDE_ONLY_KEYS,
  installedForClaudeOnly,
  lockVersionAgrees,
  lockVersionMismatchIssue,
  stripTopLevelKeys,
  versionNotDeclaredIssue,
} from "./projectSkillsVersionRules.ts";

export interface ProviderSkillSource {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly label: string;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  /**
   * The app scanned this agent's skill folders itself and could not read all of
   * them, so a skill missing from `skills` may still be installed.
   */
  readonly scanIncomplete?: boolean;
  /** The app scanned this agent's skill folders for this folder itself. */
  readonly folderScanned?: boolean;
}

/** The subset of a `vskill.lock` entry the view uses. */
export interface VskillLockEntry {
  readonly version: string | null;
  readonly sha: string | null;
  readonly tier: string | null;
  readonly source: string | null;
  readonly installedAt: string | null;
  readonly installedPath: string | null;
  readonly files: ReadonlyArray<string> | null;
  readonly pluginDir: boolean;
  /** The key the lock files the entry under. */
  readonly name?: string;
  readonly pinnedVersion?: string | null;
  readonly sourceRepoUrl?: string | null;
  readonly sourceSkillPath?: string | null;
  readonly sourceBranch?: string | null;
  readonly sourceCommitSha?: string | null;
  /** The scope vskill recorded for this entry, when it records one. */
  readonly scope?: "user" | "project" | null;
  /** vskill agent ids the entry was installed for, when vskill records them. */
  readonly agents?: ReadonlyArray<string> | null;
  /** False when vskill filled in the version because the skill declares none. */
  readonly versionDeclared?: boolean | null;
}

/** As the fleet's StudioFleetSkillName: owner, repository and skill segments. */
const REGISTRY_OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REGISTRY_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * The registry id `owner/repo/name` vskill resolves a lock entry to: a
 * `github:` or `marketplace:` source's repository plus the lock key, as
 * `vskill pin` does. Null for any other source.
 */
export function lockSkillId(source: string | null, name: string): string | null {
  const match =
    /^(?:github|github-plugin|marketplace):([^/#\s]+)\/([^/#\s]+?)(?:\.git)?(?:#.*)?$/.exec(
      source ?? "",
    );
  if (!match) return null;
  const [, owner, repo] = match;
  return REGISTRY_OWNER.test(owner!) && REGISTRY_SEGMENT.test(repo!) && REGISTRY_SEGMENT.test(name)
    ? `${owner}/${repo}/${name}`
    : null;
}

export interface VskillLockSource {
  readonly path: string;
  /** Directory the lockfile sits in; project-scope copies live under it. */
  readonly root: string;
  readonly scope: "project" | "user";
  readonly entries: ReadonlyMap<string, VskillLockEntry>;
}

/** What the gatherer learned about one SKILL.md a provider reported. */
export interface SkillFileFact {
  readonly realPath: string;
  /** vskill's single-file digest of the content, or null when unreadable. */
  readonly digest: string | null;
  /**
   * Digest of the content with Claude-only frontmatter dropped, the way
   * `vskill doctor` compares copies; falls back to {@link digest}.
   */
  readonly comparableDigest?: string | null;
  /** `name` from the frontmatter. */
  readonly frontmatterName?: string | null;
  /** `version` from the frontmatter (top level or under `metadata`). */
  readonly fileVersion?: string | null;
  /** Every version the frontmatter declares, when it declares both keys. */
  readonly declaredVersions?: ReadonlyArray<string>;
  /** `version` from the manifest of the plugin this file sits in. */
  readonly pluginVersion?: string | null;
  /** When the file was last written, in milliseconds since the epoch; null when unknown. */
  readonly modifiedAtMs?: number | null;
}

/** One `vskill doctor --json` finding, keyed to its skill. */
export interface VskillDoctorFinding {
  readonly skill: string;
  readonly kind: string | null;
  readonly message: string;
  /** Agent ids (`claude-code`, `cursor`, ...) the finding is about; empty when not stated. */
  readonly agents: ReadonlyArray<string>;
  readonly paths: ReadonlyArray<string>;
}

export interface ProjectSkillsJoinInput {
  readonly readIncomplete?: boolean;
  readonly cwd: string;
  readonly providers: ReadonlyArray<ProviderSkillSource>;
  readonly locks: ReadonlyArray<VskillLockSource>;
  /** Keyed by the path a provider reported. */
  readonly files: ReadonlyMap<string, SkillFileFact>;
  /** Findings from `vskill doctor --json`. */
  readonly doctor: ReadonlyArray<VskillDoctorFinding>;
  /**
   * Lock entries with a folder on disk, as {@link lockEntryKey}. When given,
   * a locked skill nothing loads and nothing backs is a stale entry.
   */
  readonly lockOnDisk?: ReadonlySet<string>;
  /**
   * The folder a lock entry names (`installedPath`) after links, by
   * {@link lockEntryKey}. Without it the path is used as written.
   */
  readonly lockFolders?: ReadonlyMap<string, string>;
}

/** Key for {@link ProjectSkillsJoinInput.lockOnDisk}. */
export function lockEntryKey(lockPath: string, name: string): string {
  return `${lockPath}\u0000${name}`;
}

/** vskill's `normalizeContent`: drop a BOM and use LF line endings. */
function normalizeSkillContent(content: string): string {
  return content.replace(/^﻿/, "").replace(/\r\n/g, "\n");
}

/**
 * The digest vskill stores in `vskill.lock` for a single-file skill: SHA-256
 * of the normalized SKILL.md (vskill `src/updater/source-fetcher.ts`,
 * `computeSha(content)`). Some older entries keep only a 12-character prefix.
 */
export function vskillContentSha(content: string): string {
  return NodeCrypto.createHash("sha256").update(normalizeSkillContent(content)).digest("hex");
}

/**
 * The content `vskill doctor` compares when it decides two copies are the
 * same skill: Claude-only frontmatter dropped and a `name` filled in, since
 * vskill installs Claude's copy with those extra fields on purpose.
 */
export function comparableSkillContent(content: string, folderName: string): string {
  const normalized = normalizeSkillContent(content);
  if (!normalized.startsWith("---")) return normalized;
  // The closing marker is a line of its own, as vskill finds it.
  const closing = /\n---[ \t]*(?:\n|$)/.exec(normalized.slice(3));
  if (!closing) return normalized;
  const end = 3 + closing.index + 1;
  let block = normalized.substring(3, end);
  block = stripTopLevelKeys(block, CLAUDE_ONLY_KEYS);
  block = block.replace(/\n{3,}/g, "\n\n");
  if (!/^name:/m.test(block)) block = `\nname: ${folderName}${block}`;
  return `---${block}---${normalized.substring(end + 3)}`;
}

function unquote(value: string): string | null {
  const trimmed = value
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * `name` and `version` from a SKILL.md frontmatter. `metadata.version` wins
 * over a top-level `version`, which is read only when there is no nested one.
 */
export function readSkillFrontmatter(content: string): {
  readonly name: string | null;
  readonly version: string | null;
  /** Every version the file declares, `metadata.version` first; vskill may lock either. */
  readonly declaredVersions: ReadonlyArray<string>;
} {
  const normalized = normalizeSkillContent(content);
  const match = /^---\n([\s\S]*?)\n---/.exec(normalized);
  if (!match) return { name: null, version: null, declaredVersions: [] };
  const lines = match[1]!.split("\n");
  let name: string | null = null;
  let version: string | null = null;
  let nested: string | null = null;
  let inMetadata = false;
  for (const line of lines) {
    const top = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (top) {
      inMetadata = top[1] === "metadata" && top[2]!.trim() === "";
      if (top[1] === "name") name = unquote(top[2]!);
      if (top[1] === "version") version = unquote(top[2]!);
      continue;
    }
    const child = /^\s+version\s*:\s*(.*)$/.exec(line);
    if (inMetadata && child) nested ??= unquote(child[1]!);
  }
  const declaredVersions = [...new Set([nested, version].filter((value) => value !== null))];
  return { name, version: nested ?? version, declaredVersions };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** `version` from a plugin manifest (`plugin.json`), or null. */
export function parsePluginManifestVersion(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null
      ? stringOrNull((parsed as Record<string, unknown>).version)
      : null;
  } catch {
    return null;
  }
}

/** Parse a `vskill.lock` document; malformed entries are skipped, never fatal. */
export function parseVskillLock(text: string): ReadonlyMap<string, VskillLockEntry> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const skills = (parsed as Record<string, unknown>).skills;
  if (typeof skills !== "object" || skills === null) return undefined;
  const entries = new Map<string, VskillLockEntry>();
  for (const [name, raw] of Object.entries(skills as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null || name.trim().length === 0) continue;
    const entry = raw as Record<string, unknown>;
    const files = Array.isArray(entry.files)
      ? entry.files.filter((file): file is string => typeof file === "string")
      : null;
    entries.set(name.trim(), {
      version: stringOrNull(entry.version),
      sha: stringOrNull(entry.sha),
      tier: stringOrNull(entry.tier),
      source: stringOrNull(entry.source),
      installedAt: stringOrNull(entry.installedAt),
      installedPath: stringOrNull(entry.installedPath),
      files,
      pluginDir: entry.pluginDir === true,
      name: name.trim(),
      pinnedVersion: stringOrNull(entry.pinnedVersion),
      sourceRepoUrl: stringOrNull(entry.sourceRepoUrl),
      sourceSkillPath: stringOrNull(entry.sourceSkillPath),
      sourceBranch: stringOrNull(entry.sourceBranch),
      sourceCommitSha: stringOrNull(entry.sourceCommitSha),
      scope: entry.scope === "user" || entry.scope === "project" ? entry.scope : null,
      ...(Array.isArray(entry.agents)
        ? { agents: entry.agents.flatMap((agent) => stringOrNull(agent) ?? []) }
        : {}),
      ...(typeof entry.versionDeclared === "boolean"
        ? { versionDeclared: entry.versionDeclared }
        : {}),
    });
  }
  return entries;
}

/**
 * Findings from `vskill doctor --json`. The report shape is read tolerantly:
 * an array of findings at the top level or under `problems`, `findings`,
 * `issues` or `checks`, each naming its skill by `name`, `skill` or
 * `skillName` (or a path to its folder or SKILL.md) and describing itself
 * with `message`, `detail`, `description` or its kind. `agents` and `paths`
 * are kept so the view can drop findings about agents it does not show.
 * Returns undefined when the output is not such a report.
 */
export function parseVskillDoctorReport(
  stdout: string,
): ReadonlyArray<VskillDoctorFinding> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "object" && parsed !== null
      ? (["problems", "findings", "issues", "checks"]
          .map((key) => (parsed as Record<string, unknown>)[key])
          .find(Array.isArray) as ReadonlyArray<unknown> | undefined)
      : undefined;
  if (!list) return undefined;
  const strings = (value: unknown): Array<string> =>
    Array.isArray(value) ? value.flatMap((item) => stringOrNull(item) ?? []) : [];
  const findings: Array<VskillDoctorFinding> = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const paths = [
      ...new Set([
        ...(stringOrNull(record.path) ? [stringOrNull(record.path)!] : []),
        ...strings(record.paths),
      ]),
    ];
    const pathValue = paths[0] ?? null;
    const skill =
      stringOrNull(record.name) ??
      stringOrNull(record.skill) ??
      stringOrNull(record.skillName) ??
      (pathValue
        ? NodePath.basename(/skill\.md$/i.test(pathValue) ? NodePath.dirname(pathValue) : pathValue)
        : null);
    if (!skill) continue;
    const kind =
      stringOrNull(record.kind) ?? stringOrNull(record.type) ?? stringOrNull(record.code);
    const message =
      stringOrNull(record.message) ??
      stringOrNull(record.detail) ??
      stringOrNull(record.description) ??
      kind;
    if (!message) continue;
    const agents = [
      ...new Set([
        ...strings(record.agents),
        ...(stringOrNull(record.agent) ? [stringOrNull(record.agent)!] : []),
      ]),
    ];
    const key = [skill, message, agents.join(","), paths.join(",")].join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ skill, kind, message, agents, paths });
  }
  return findings;
}

/**
 * The ids `vskill doctor` uses for the agents behind each provider driver.
 * A driver not listed matches an agent id equal to its own kind.
 */
const DOCTOR_AGENT_IDS: Readonly<Record<string, ReadonlyArray<string>>> = {
  claudeAgent: ["claude-code"],
  codex: ["codex"],
  grok: ["grok"],
  cursor: ["cursor"],
  antigravity: ["antigravity"],
  opencode: ["opencode"],
  pi: ["pi"],
};

function isInside(root: string, candidate: string): boolean {
  const relative = NodePath.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

/** Folder name of a SKILL.md, the name vskill files a skill under. */
function skillFolderName(skillPath: string): string {
  return NodePath.basename(NodePath.dirname(skillPath));
}

/**
 * Locked digests are full SHA-256 hex or a short prefix of one; a match on
 * the prefix is a match.
 */
function digestMatches(locked: string, digest: string): boolean {
  const normalized = locked.toLowerCase();
  return /^[0-9a-f]{8,64}$/.test(normalized) && digest.startsWith(normalized);
}

/**
 * vskill's lock sha hashes the SKILL.md it downloaded, but it writes a copy
 * with `name:` set to the folder, Claude-only fields dropped for other agents
 * and `version:` synced, and stamps `installedAt` after those writes. A copy
 * last written no later than that stamp (plus filesystem clock slack) is the
 * one vskill wrote, so a different hash there is not drift.
 */
const INSTALL_WRITE_SLACK_MS = 2_000;

function writtenByInstall(entry: VskillLockEntry, fact: SkillFileFact): boolean {
  if (entry.installedAt === null || fact.modifiedAtMs == null) return false;
  const installedAtMs = Date.parse(entry.installedAt);
  return (
    Number.isFinite(installedAtMs) && fact.modifiedAtMs <= installedAtMs + INSTALL_WRITE_SLACK_MS
  );
}

function lockSupportsDrift(entry: VskillLockEntry): boolean {
  if (entry.pluginDir) return false;
  return entry.files === null || (entry.files.length === 1 && entry.files[0] === "SKILL.md");
}

interface PendingPresence {
  readonly presence: ProjectSkillPresence;
  /** The name the provider lists it under. */
  readonly providerName: string;
  readonly realPath: string;
  readonly fact: SkillFileFact | undefined;
  readonly description: string | undefined;
}

interface PendingRow {
  name: string;
  description: string | undefined;
  presences: Array<PendingPresence>;
}

/**
 * The plugin a namespaced skill (`<plugin>:<skill>`) belongs to, the key
 * vskill files a plugin install under.
 */
function pluginNamespace(name: string): string | undefined {
  const separator = name.indexOf(":");
  return separator > 0 ? name.slice(0, separator) : undefined;
}

/**
 * Names vskill could have locked a loaded copy under: its folder and the
 * name its provider lists. A plugin skill (`plugin` scope) is excluded: its
 * folder sits inside the plugin, so a standalone skill locked under the same
 * folder name (`lint` for `frontend:lint`) is a different skill. So is a copy
 * built into the agent (claude.ai sync, Codex system skills): vskill never
 * installed it, and a lock for `pdf` must not attach to `anthropic-skills:pdf`.
 */
function lockableNames(presences: ReadonlyArray<PendingPresence>): Array<string> {
  return presences.flatMap((pending) =>
    pending.presence.scope === "plugin" || isBuiltInAgentSkill(pending.presence)
      ? []
      : [skillFolderName(pending.presence.path), pending.providerName],
  );
}

/**
 * Pick the lock entry for a skill: the project lock when a copy lives in the
 * project. A skill locked under one of its names or folders wins; otherwise
 * a namespaced plugin skill takes its plugin's `pluginDir` entry, since
 * vskill locks a plugin once under the plugin's name.
 */
interface LockCandidate {
  readonly source: VskillLockSource;
  readonly entry: VskillLockEntry;
  readonly key: string;
}

/** The folder a lock entry names for itself, as written and after links; none for most entries. */
function namedLockFolders(
  candidate: LockCandidate,
  lockFolders: ReadonlyMap<string, string> | undefined,
): ReadonlyArray<string> {
  if (!candidate.entry.installedPath || candidate.entry.pluginDir) return [];
  const real = lockFolders?.get(lockEntryKey(candidate.source.path, candidate.key));
  return [
    NodePath.resolve(candidate.source.root, candidate.entry.installedPath),
    ...(real ? [real] : []),
  ];
}

function insideAny(folders: ReadonlyArray<string>, pending: PendingPresence): boolean {
  return folders.some(
    (folder) => isInside(folder, pending.presence.path) || isInside(folder, pending.realPath),
  );
}

function selectLock(
  name: string,
  presences: ReadonlyArray<PendingPresence>,
  locks: ReadonlyArray<VskillLockSource>,
  cwd: string,
  lockFolders?: ReadonlyMap<string, string>,
): {
  readonly selected: LockCandidate | undefined;
  /** Entries of this name that name another folder: not the lock of these copies. */
  readonly elsewhere: ReadonlyArray<LockCandidate>;
} {
  // Nothing vskill installed: a lock under the same name belongs to another skill.
  if (presences.length > 0 && presences.every((pending) => isBuiltInAgentSkill(pending.presence)))
    return { selected: undefined, elsewhere: [] };
  const keys = new Set([name, ...lockableNames(presences)]);
  const direct = locks.flatMap((source) =>
    [...keys].flatMap((key) => {
      const entry = source.entries.get(key);
      return entry ? [{ source, entry, key }] : [];
    }),
  );
  const namespace = pluginNamespace(name);
  const named =
    direct.length > 0 || namespace === undefined
      ? direct
      : locks.flatMap((source) => {
          const entry = source.entries.get(namespace);
          return entry?.pluginDir ? [{ source, entry, key: namespace }] : [];
        });
  // A lock that names its own folder is the lock of the copies in that folder
  // only: a file of the same name elsewhere is not what vskill installed.
  const isElsewhere = (candidate: LockCandidate) => {
    const folders = namedLockFolders(candidate, lockFolders);
    return (
      folders.length > 0 &&
      presences.length > 0 &&
      !presences.some((pending) => insideAny(folders, pending))
    );
  };
  const elsewhere = named.filter(isElsewhere);
  const candidates = named.filter((candidate) => !isElsewhere(candidate));
  if (candidates.length === 0) return { selected: undefined, elsewhere };
  // A skill nothing loads is the project's own declaration first.
  const hasProjectCopy =
    presences.length === 0 || presences.some((pending) => isInside(cwd, pending.presence.path));
  const preferred = candidates.find((candidate) =>
    hasProjectCopy ? candidate.source.scope === "project" : candidate.source.scope === "user",
  );
  return { selected: preferred ?? candidates[0], elsewhere };
}

/**
 * The name a group of presences of one SKILL.md is shown under: the name
 * Claude lists (its folder, or `plugin:skill` for a plugin skill), else
 * the key a vskill lock files it under, else its frontmatter `name`, else the
 * name most providers list.
 */
function displayName(
  group: ReadonlyArray<PendingPresence>,
  locks: ReadonlyArray<VskillLockSource>,
): string {
  const claude = group.find((pending) => pending.presence.driver === "claudeAgent");
  if (claude) return claude.providerName;
  const lockKey = lockableNames(group).find((key) =>
    locks.some((source) => source.entries.has(key)),
  );
  if (lockKey) return lockKey;
  const frontmatter = group.find((pending) => pending.fact?.frontmatterName)?.fact?.frontmatterName;
  // A namespaced listing of the same skill (`sw:do` for `do`) keeps its namespace.
  if (frontmatter) {
    return (
      group.find((pending) => pending.providerName.endsWith(`:${frontmatter}`))?.providerName ??
      frontmatter
    );
  }
  const counts = new Map<string, number>();
  for (const pending of group) {
    counts.set(pending.providerName, (counts.get(pending.providerName) ?? 0) + 1);
  }
  return [...counts.entries()].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  )[0]![0];
}

/** The version a presence reports: its plugin's manifest, else its frontmatter. */
function presenceVersion(presence: ProjectSkillPresence): string | null {
  return presence.pluginVersion ?? presence.fileVersion ?? null;
}

/**
 * Whether a doctor finding is about an agent or folder in this snapshot.
 * Findings naming agents count only for agents the snapshot has; findings
 * naming only paths count when a path is one of the row's copies or folders.
 */
function doctorFindingApplies(
  finding: VskillDoctorFinding,
  agents: ReadonlySet<string>,
  presences: ReadonlyArray<PendingPresence>,
): boolean {
  if (finding.agents.length > 0) return finding.agents.some((agent) => agents.has(agent));
  if (finding.paths.length === 0 || presences.length === 0) return true;
  const known = new Set(
    presences.flatMap((pending) => [
      pending.presence.path,
      NodePath.dirname(pending.presence.path),
      pending.realPath,
      NodePath.dirname(pending.realPath),
    ]),
  );
  return finding.paths.some((path) => known.has(path) || known.has(NodePath.resolve(path)));
}

export { isListableSkillPath } from "@specweave-studio/contracts";

/** One row per skill across every provider and lockfile. */
export function buildProjectSkillRows(
  input: ProjectSkillsJoinInput,
): ReadonlyArray<ProjectSkillRow> {
  // 1. Presences of the same file (after links) are one skill, whatever each
  //    provider calls it.
  const byFile = new Map<string, Array<PendingPresence>>();
  for (const provider of input.providers) {
    for (const skill of provider.skills) {
      const fact = input.files.get(skill.path);
      const realPath = fact?.realPath ?? skill.path;
      const group = byFile.get(realPath) ?? [];
      group.push({
        presence: {
          instanceId: provider.instanceId,
          driver: provider.driver,
          label: provider.label,
          path: skill.path,
          scope: skill.scope ?? null,
          enabled: skill.enabled,
          ...(skill.userInvocable === false ? { userInvocable: false } : {}),
          ...(skill.switchFile !== undefined ? { switchFile: skill.switchFile } : {}),
          ...(fact?.fileVersion !== undefined ? { fileVersion: fact.fileVersion } : {}),
          ...(fact?.pluginVersion !== undefined ? { pluginVersion: fact.pluginVersion } : {}),
          // Display only: neither field takes part in any status below.
          ...(skill.discovery !== undefined ? { discovery: skill.discovery } : {}),
          ...(skill.otherCopies !== undefined && skill.otherCopies.length > 0
            ? { otherCopies: skill.otherCopies }
            : {}),
        },
        providerName: skill.name,
        realPath,
        fact,
        description: skill.description,
      });
      byFile.set(realPath, group);
    }
  }

  // 2. Files shown under the same name are one skill in several copies.
  const pending = new Map<string, PendingRow>();
  for (const group of byFile.values()) {
    const name = displayName(group, input.locks);
    const row = pending.get(name) ?? { name, description: undefined, presences: [] };
    for (const entry of group) {
      row.description ??= entry.description;
      row.presences.push(entry);
    }
    pending.set(name, row);
  }

  // A locked skill no agent loads still gets a row, under its lock key,
  // unless a loaded skill already claimed that key through one of its names.
  // Plugin installs (`pluginDir`) are skipped: their skills load under the
  // plugin's namespace, so the lock key never names a skill an agent lists;
  // `selectLock` attaches the entry to those namespaced rows instead.
  const claimedKeys = new Set(
    [...pending.values()].flatMap((row) => [
      row.name,
      ...row.presences.map((entry) => entry.providerName),
      ...lockableNames(row.presences),
    ]),
  );
  // Older clients have no unknown row status. Keep lock summaries and positive
  // matches, but defer lock-only rows until the read can establish absence.
  const readIncomplete = input.readIncomplete || input.providers.some((p) => p.scanIncomplete);
  const staleKeys = new Set<string>();
  for (const source of input.locks) {
    for (const [key, entry] of source.entries) {
      if (readIncomplete || claimedKeys.has(key) || entry.pluginDir) continue;
      claimedKeys.add(key);
      pending.set(key, { name: key, description: undefined, presences: [] });
      if (input.lockOnDisk && !input.lockOnDisk.has(lockEntryKey(source.path, key))) {
        staleKeys.add(key);
      }
    }
  }

  const snapshotAgents = new Set(
    input.providers.flatMap((provider) => [
      provider.driver,
      ...(DOCTOR_AGENT_IDS[provider.driver] ?? []),
    ]),
  );
  const findingsBySkill = new Map<string, Array<VskillDoctorFinding>>();
  for (const finding of input.doctor) {
    const list = findingsBySkill.get(finding.skill) ?? [];
    list.push(finding);
    findingsBySkill.set(finding.skill, list);
  }

  const rows = [...pending.values()].map((row): ProjectSkillRow => {
    const issues: Array<string> = [];
    const presences = row.presences.map((entry) => entry.presence);
    const realPaths = new Set(row.presences.map((entry) => entry.realPath));
    // Copies are the same skill when vskill doctor would call them identical.
    const versionsByContent = new Map<string, Array<ProjectSkillPresence>>();
    for (const entry of row.presences) {
      const comparable = entry.fact?.comparableDigest ?? entry.fact?.digest ?? null;
      if (comparable === null) continue;
      const list = versionsByContent.get(comparable) ?? [];
      list.push(entry.presence);
      versionsByContent.set(comparable, list);
    }
    const divergent = versionsByContent.size > 1;
    if (divergent) {
      const detail = [...versionsByContent.values()]
        .map((list) => {
          const labels = [...new Set(list.map((presence) => presence.label))].join(", ");
          const versions = [
            ...new Set(list.flatMap((presence) => presenceVersion(presence) ?? [])),
          ];
          return versions.length > 0 ? `${labels} ${versions.join("/")}` : labels;
        })
        .join("; ");
      issues.push(
        `Agents load ${versionsByContent.size} different versions of this skill: ${detail}.`,
      );
    } else if (realPaths.size > 1) {
      issues.push(`${realPaths.size} identical copies; a link would keep them in step.`);
    }

    const { selected, elsewhere } = selectLock(
      row.name,
      row.presences,
      input.locks,
      input.cwd,
      input.lockFolders,
    );
    for (const other of elsewhere) {
      issues.push(
        `A vskill lock entry named ${other.key} belongs to another folder (${other.entry.installedPath}); it is not the lock of these copies.`,
      );
    }
    const lockedFolders = selected ? namedLockFolders(selected, input.lockFolders) : [];
    const inLockedFolder = (pending: PendingPresence) => insideAny(lockedFolders, pending);
    let drift: ProjectSkillDrift = "unlocked";
    let lock: ProjectSkillLock | null = null;
    if (selected) {
      const { source, entry } = selected;
      // Which copies the lock is about: those in the folder it names, else, for a
      // project lock, those inside its own project. A copy of the same name in a
      // parent folder or another project is not what this lock installed.
      const inLockProject = row.presences.filter(
        (pending) =>
          isInside(source.root, pending.presence.path) || isInside(source.root, pending.realPath),
      );
      const coveredCopies =
        lockedFolders.length > 0
          ? row.presences.filter(inLockedFolder).map((pending) => pending.presence.path)
          : source.scope === "project" &&
              inLockProject.length > 0 &&
              inLockProject.length < row.presences.length
            ? inLockProject.map((pending) => pending.presence.path)
            : undefined;
      lock = {
        lockPath: source.path,
        lockScope: source.scope,
        version: entry.version,
        tier: entry.tier,
        source: entry.source,
        sha: entry.sha,
        installedAt: entry.installedAt,
        ...(entry.name === undefined
          ? {}
          : {
              name: entry.name,
              pinnedVersion: entry.pinnedVersion ?? null,
              sourceRepoUrl: entry.sourceRepoUrl ?? null,
              sourceSkillPath: entry.sourceSkillPath ?? null,
              sourceBranch: entry.sourceBranch ?? null,
              sourceCommitSha: entry.sourceCommitSha ?? null,
              skillId: lockSkillId(entry.source, entry.name),
            }),
        ...(coveredCopies ? { lockedPaths: coveredCopies } : {}),
        ...(entry.versionDeclared === false ? { versionDeclared: false } : {}),
      };
      // Compare the copies that belong to this lock's scope.
      const facts = row.presences.flatMap((pending) =>
        pending.fact ? [{ pending, presence: pending.presence, fact: pending.fact }] : [],
      );
      const scoped = facts.filter(({ pending, presence }) =>
        lockedFolders.length > 0
          ? inLockedFolder(pending)
          : source.scope === "project"
            ? isInside(source.root, presence.path)
            : !isInside(input.cwd, presence.path),
      );
      const compared = (scoped.length > 0 ? scoped : facts).flatMap(({ fact }) =>
        fact.digest === null ? [] : [{ fact, digest: fact.digest }],
      );
      if (!entry.sha || !lockSupportsDrift(entry)) {
        drift = "unknown";
      } else if (compared.length === 0) {
        drift = "unknown";
      } else {
        // A copy written at install time still has to carry the version the lock records.
        const mismatched = new Set<string>();
        drift = compared.every(({ fact, digest }) => {
          if (digestMatches(entry.sha!, digest)) return true;
          if (!writtenByInstall(entry, fact)) return false;
          if (lockVersionAgrees(entry.version, fact.fileVersion, fact.declaredVersions)) {
            return true;
          }
          mismatched.add(lockVersionMismatchIssue(entry.version!, fact.fileVersion!));
          return false;
        })
          ? "match"
          : "drift";
        issues.push(...mismatched);
      }
      if (drift === "drift") {
        issues.unshift(
          `SKILL.md changed since vskill installed it (locked sha ${entry.sha!.slice(0, 12)}).`,
        );
      }
      if (entry.versionDeclared === false) issues.push(versionNotDeclaredIssue(entry.version));
      // Marked by who loads it, not by the lock's scope: a linked shared folder
      // can hand a Claude-only install to the other agents.
      if (
        installedForClaudeOnly(entry.agents) &&
        row.presences.every((pending) => pending.presence.driver === "claudeAgent")
      ) {
        issues.push(CLAUDE_ONLY_INSTALL_ISSUE);
      }
    }

    const missing = presences.length === 0;
    const staleLock = missing && staleKeys.has(row.name);
    if (staleLock) {
      issues.push(
        "Stale lock entry: a vskill lockfile lists it, but no copy was found in the paths checked.",
      );
    } else if (missing) {
      issues.push("A vskill lockfile lists it, but no agent listed a copy in this read.");
    }
    const enabledCount = presences.filter((presence) => presence.enabled).length;
    const disabled = !missing && enabledCount === 0;
    if (disabled) {
      issues.push("Switched off for every agent that sees it.");
    } else if (!missing && enabledCount < presences.length) {
      issues.push(
        `Switched off for ${[
          ...new Set(
            presences.filter((presence) => !presence.enabled).map((presence) => presence.label),
          ),
        ].join(", ")}.`,
      );
    }

    const aliases = [
      ...new Set(
        row.presences.map((entry) => entry.providerName).filter((name) => name !== row.name),
      ),
    ].sort();
    const doctorKeys = new Set([
      row.name,
      ...aliases,
      ...row.presences.map((entry) => skillFolderName(entry.presence.path)),
    ]);
    const applicable = [...doctorKeys]
      .flatMap((key) => findingsBySkill.get(key) ?? [])
      .filter((finding) => doctorFindingApplies(finding, snapshotAgents, row.presences))
      // A stale entry is already reported above; doctor's lock-missing says the same.
      .filter((finding) => !(staleLock && finding.kind === "lock-missing"));
    const doctor = [...new Set(applicable.map((finding) => finding.message))];
    // Doctor's identical-copy finding names the copy to keep; show it instead of ours.
    if (applicable.some((finding) => finding.kind === "identical-copy")) {
      const own = issues.findIndex((issue) => / identical copies; /.test(issue));
      if (own !== -1) issues.splice(own, 1);
    }

    const status: ProjectSkillStatus =
      drift === "drift"
        ? "drift"
        : divergent
          ? "duplicate"
          : missing
            ? "missing"
            : disabled
              ? "disabled"
              : "ok";

    // The path most providers load, for copying.
    const pathCounts = new Map<string, number>();
    for (const presence of presences) {
      pathCounts.set(presence.path, (pathCounts.get(presence.path) ?? 0) + 1);
    }
    const path =
      [...pathCounts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ??
      (selected?.entry.installedPath
        ? NodePath.join(selected.entry.installedPath, "SKILL.md")
        : null);

    return {
      name: row.name,
      ...(aliases.length > 0 ? { aliases } : {}),
      ...(row.description ? { description: row.description } : {}),
      status,
      attention: (status !== "ok" && !staleLock) || doctor.length > 0,
      issues: [...issues, ...doctor],
      path,
      scopes: [
        ...new Set(presences.flatMap((presence) => (presence.scope ? [presence.scope] : []))),
      ].sort(),
      providers: row.presences
        .map((entry) =>
          entry.providerName === row.name
            ? entry.presence
            : { ...entry.presence, name: entry.providerName },
        )
        .toSorted((left, right) => left.label.localeCompare(right.label)),
      lock,
      drift,
      copies: missing ? 0 : realPaths.size,
      divergent,
      doctor,
      ...(staleLock ? { staleLock: true } : {}),
    };
  });

  return rows.sort((left, right) => left.name.localeCompare(right.name));
}
