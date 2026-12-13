import type {
  ProjectSkillPresence,
  ProjectSkillRow,
  ProjectSkillsSnapshot,
  ProjectSkillStatus,
} from "@specweave-studio/contracts";
import { normalizeSearchText } from "~/lib/utils";

export interface ProjectSkillsFilter {
  readonly query: string;
  readonly problemsOnly: boolean;
  /** Agent instance IDs; a row matches when any of them loads it. Empty matches all. */
  readonly providers?: ReadonlyArray<string>;
  /** Levels from {@link projectSkillLevel}; empty matches all. */
  readonly levels?: ReadonlyArray<string>;
  /** Keys from {@link projectSkillTierKey}; empty matches all. */
  readonly tiers?: ReadonlyArray<string>;
}

/**
 * Providers name the same level differently (Codex says `repo`, and lists a
 * plugin cache copy as `user`); fold them together, using the path when it
 * shows a plugin install.
 */
export function projectSkillLevel(scope: string | null, path?: string | null): string {
  if (path && /[\\/]plugins[\\/]cache[\\/]/.test(path)) return "plugin";
  const normalized = (scope ?? "").trim().toLowerCase();
  if (normalized === "") return "other";
  if (normalized === "repo" || normalized === "workspace" || normalized === "local")
    return "project";
  if (normalized === "global" || normalized === "personal") return "user";
  return normalized;
}

export function presenceLevels(presence: ProjectSkillPresence): string[] {
  return [presence, ...(presence.otherCopies ?? [])].map((copy) =>
    projectSkillLevel(copy.scope, copy.path),
  );
}

/** Every level the row is available at; a lock-only row counts at its lockfile's level. */
export function projectSkillLevels(row: ProjectSkillRow): ReadonlyArray<string> {
  const levels = new Set(row.providers.flatMap(presenceLevels));
  if (levels.size === 0 && row.lock) levels.add(row.lock.lockScope);
  return [...levels];
}

export const UNLOCKED_TIER = "unlocked";

/** `VERIFIED`, another vskill tier, `untiered` for a lock without one, or {@link UNLOCKED_TIER}. */
export function projectSkillTierKey(row: ProjectSkillRow): string {
  if (!row.lock) return UNLOCKED_TIER;
  return row.lock.tier?.trim().toUpperCase() || "untiered";
}

function rowMatchesAgentAndLevel(
  row: ProjectSkillRow,
  providers: ReadonlyArray<string>,
  levels: ReadonlyArray<string>,
): boolean {
  if (providers.length === 0 && levels.length === 0) return true;
  // Agent and level must hold for the same copy: "Claude at user level", not one of each.
  const matched = row.providers.some(
    (presence) =>
      (providers.length === 0 || providers.includes(presence.instanceId)) &&
      (levels.length === 0 || presenceLevels(presence).some((level) => levels.includes(level))),
  );
  if (matched || row.providers.length > 0) return matched;
  return providers.length === 0 && row.lock !== null && levels.includes(row.lock.lockScope);
}

/** Rows matching the search box, the problems toggle and the agent, level and tier chips. */
export function filterProjectSkillRows(
  rows: ReadonlyArray<ProjectSkillRow>,
  filter: ProjectSkillsFilter,
): ReadonlyArray<ProjectSkillRow> {
  const tokens = normalizeSearchText(filter.query).split(" ").filter(Boolean);
  const providers = filter.providers ?? [];
  const levels = filter.levels ?? [];
  const tiers = filter.tiers ?? [];
  return rows.filter((row) => {
    if (filter.problemsOnly && !row.attention) return false;
    if (tiers.length > 0 && !tiers.includes(projectSkillTierKey(row))) return false;
    if (!rowMatchesAgentAndLevel(row, providers, levels)) return false;
    if (tokens.length === 0) return true;
    const haystack = normalizeSearchText(
      [
        row.name,
        ...(row.aliases ?? []),
        row.description ?? "",
        row.status,
        row.lock?.source ?? "",
        row.lock?.tier ?? "",
        row.lock?.version ?? "",
        row.path ?? "",
        ...row.scopes,
        ...projectSkillScopeChips(row).map((chip) => chip.level),
        ...row.issues,
        ...row.providers.map((presence) => presence.label),
        ...projectSkillVersions(row).files.map((file) => file.version),
      ].join(" "),
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

export interface ProjectSkillFacetOption {
  readonly value: string;
  readonly label: string;
  readonly count: number;
}

const LEVEL_ORDER = ["project", "user", "plugin", "bundled", "system", "other"];
const LEVEL_LABELS: Readonly<Record<string, string>> = {
  project: "Project",
  user: "User",
  plugin: "Plugin",
  bundled: "Bundled",
  system: "System",
  // A product name, not a word to capitalise.
  "claude.ai": "claude.ai",
  other: "Other",
};

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

/** Display label for a level from {@link projectSkillLevel}. */
export function projectSkillLevelLabel(level: string): string {
  return LEVEL_LABELS[level] ?? titleCase(level);
}

export interface ProjectSkillVersions {
  /** The version vskill's lock records, or null. */
  readonly lock: string | null;
  /**
   * The version each agent's copy reports: the plugin manifest for a plugin
   * skill, else the SKILL.md frontmatter. One entry per distinct version.
   */
  readonly files: ReadonlyArray<{
    readonly version: string;
    readonly labels: ReadonlyArray<string>;
  }>;
  /** The lock names a version and some copy on disk reports another. */
  readonly lockOutOfDate: boolean;
  /** Copies report more than one version. */
  readonly differ: boolean;
}

/** Lock version beside the versions the files on disk report. */
export function projectSkillVersions(row: ProjectSkillRow): ProjectSkillVersions {
  const byVersion = new Map<string, Array<string>>();
  for (const presence of row.providers) {
    const version = presence.pluginVersion ?? presence.fileVersion ?? null;
    if (!version) continue;
    const labels = byVersion.get(version) ?? [];
    if (!labels.includes(presence.label)) labels.push(presence.label);
    byVersion.set(version, labels);
  }
  const files = [...byVersion.entries()].map(([version, labels]) => ({ version, labels }));
  const lock = row.lock?.version ?? null;
  return {
    lock,
    files,
    lockOutOfDate: lock !== null && files.some((file) => file.version !== lock),
    differ: files.length > 1,
  };
}

function facet(
  rows: ReadonlyArray<ProjectSkillRow>,
  keysOf: (row: ProjectSkillRow) => Iterable<string>,
  labelOf: (value: string) => string,
  order: (a: string, b: string) => number,
): ReadonlyArray<ProjectSkillFacetOption> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const key of new Set(keysOf(row))) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.keys()]
    .toSorted(order)
    .map((value) => ({ value, label: labelOf(value), count: counts.get(value)! }));
}

function rankOrder(ranked: ReadonlyArray<string>) {
  const rank = (value: string) => {
    const index = ranked.indexOf(value);
    return index === -1 ? ranked.length : index;
  };
  return (a: string, b: string) => rank(a) - rank(b) || a.localeCompare(b);
}

/** Chip options with how many skills each would show on its own. */
export function projectSkillFacets(rows: ReadonlyArray<ProjectSkillRow>): {
  providers: ReadonlyArray<ProjectSkillFacetOption>;
  levels: ReadonlyArray<ProjectSkillFacetOption>;
  tiers: ReadonlyArray<ProjectSkillFacetOption>;
} {
  return {
    providers: facet(
      rows,
      (row) => row.providers.map((presence) => presence.instanceId),
      (value) =>
        rows.flatMap((row) => row.providers).find((presence) => presence.instanceId === value)
          ?.label ?? value,
      (a, b) => a.localeCompare(b),
    ),
    levels: facet(rows, projectSkillLevels, projectSkillLevelLabel, rankOrder(LEVEL_ORDER)),
    tiers: facet(
      rows,
      (row) => [projectSkillTierKey(row)],
      projectSkillTierLabel,
      rankOrder(["VERIFIED", "CERTIFIED", "untiered", UNLOCKED_TIER]),
    ),
  };
}

/** Display label for a key from {@link projectSkillTierKey}. */
export function projectSkillTierLabel(value: string): string {
  return value === UNLOCKED_TIER
    ? "Not from vskill"
    : value === "untiered"
      ? "No tier"
      : titleCase(value);
}

/**
 * The options plus each selected value no row has, as a chip with count 0, so a filter
 * seeded from a link (such as `?agent=claudeAgent` on a Codex-only machine) stays visible
 * and one click clears it.
 */
export function withSelectedFacetOptions(
  options: ReadonlyArray<ProjectSkillFacetOption>,
  selected: ReadonlyArray<string>,
  labelOf: (value: string) => string,
): ReadonlyArray<ProjectSkillFacetOption> {
  const offered = new Set(options.map((option) => option.value));
  const missing = [...new Set(selected)].filter((value) => !offered.has(value));
  if (missing.length === 0) return options;
  return [...options, ...missing.map((value) => ({ value, label: labelOf(value), count: 0 }))];
}

export interface ProjectSkillSourceLinks {
  /** `owner/repo`, plus `#plugin` when the source names one. */
  readonly label: string;
  readonly repoUrl: string | null;
  /** The skill's page on verified-skill.com; only for skills vskill installed with a tier. */
  readonly registryUrl: string | null;
}

const VERIFIED_SKILL_ORIGIN = "https://verified-skill.com";
const REPO_SEGMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * Links for a vskill lock source such as `github:owner/repo`,
 * `github:owner/repo#plugin:name` or `marketplace:owner/repo#plugin`.
 */
export function projectSkillSourceLinks(row: ProjectSkillRow): ProjectSkillSourceLinks | null {
  const source = row.lock?.source?.trim();
  if (!source) return null;
  const match = /^(github|marketplace):([^/#\s]+)\/([^#\s]+?)(?:\.git)?(?:#(.*))?$/.exec(source);
  if (!match || !REPO_SEGMENT.test(match[2]!) || !REPO_SEGMENT.test(match[3]!)) {
    const url = /^https:\/\/\S+$/.test(source) ? source : null;
    return { label: source, repoUrl: url, registryUrl: null };
  }
  const [, kind, owner, repo, fragment] = match;
  const pluginName = fragment?.replace(/^plugin:/, "").trim() || null;
  // A marketplace entry is listed under its plugin; a plugin skill `plugin:skill` under its own name.
  const slug =
    kind === "marketplace" && pluginName ? pluginName : (row.name.split(":").at(-1) ?? row.name);
  return {
    label: `${owner}/${repo}${pluginName ? ` #${pluginName}` : ""}`,
    repoUrl: `https://github.com/${owner}/${repo}`,
    registryUrl: row.lock?.tier
      ? `${VERIFIED_SKILL_ORIGIN}/skills/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}/${encodeURIComponent(slug)}`
      : null,
  };
}

export type ProjectSkillBadgeVariant = "success" | "warning" | "error" | "secondary" | "info";

const STATUS_BADGES: Readonly<
  Record<ProjectSkillStatus, { label: string; variant: ProjectSkillBadgeVariant }>
> = {
  ok: { label: "ok", variant: "success" },
  drift: { label: "drift", variant: "warning" },
  duplicate: { label: "duplicate", variant: "error" },
  missing: { label: "missing", variant: "info" },
  disabled: { label: "disabled", variant: "secondary" },
};

/**
 * Status cell: an `ok` row still flagged by `vskill doctor` reads "check", a
 * duplicate whose copies report different versions reads "different
 * versions", and a lock entry with nothing on disk reads "stale lock entry".
 */
export function projectSkillStatusBadge(row: ProjectSkillRow): {
  label: string;
  variant: ProjectSkillBadgeVariant;
} {
  if (row.staleLock) {
    return row.attention
      ? { label: "stale lock entry", variant: "warning" }
      : { label: "stale lock entry", variant: "secondary" };
  }
  if (row.status === "duplicate" && projectSkillVersions(row).differ) {
    return { label: "different versions", variant: "error" };
  }
  if (row.status === "ok" && row.attention) return { label: "check", variant: "warning" };
  return STATUS_BADGES[row.status];
}

/** One badge per provider, merging instances of the same agent that load the same file. */
export function projectSkillProviderBadges(row: ProjectSkillRow): ReadonlyArray<{
  key: string;
  label: string;
  enabled: boolean;
  /** Every copy is kept out of the agent's slash menu (`user-invocable: false`); not a problem. */
  agentOnly: boolean;
  /**
   * The app found every copy by scanning this agent's folders; the agent did
   * not report them, so its own list is not checked for this folder.
   */
  folderScan: boolean;
  title: string;
  /** The first presence under this label, for its provider mark. */
  presence: ProjectSkillPresence;
}> {
  const byLabel = new Map<string, Array<ProjectSkillPresence>>();
  for (const presence of row.providers) {
    const list = byLabel.get(presence.label) ?? [];
    list.push(presence);
    byLabel.set(presence.label, list);
  }
  return [...byLabel.entries()].map(([label, presences]) => {
    const enabled = presences.some((presence) => presence.enabled);
    const folderScan = presences.every((presence) => presence.discovery === "folder-scan");
    const details = presences.flatMap((presence) => [
      `${projectSkillLevelLabel(projectSkillLevel(presence.scope, presence.path))}: ${presence.path}${
        presence.name ? ` (as ${presence.name})` : ""
      }${presence.enabled ? "" : " (off)"}${
        presence.userInvocable === false ? " (not in its slash menu)" : ""
      }`,
      ...(presence.otherCopies ?? []).map(
        (copy) =>
          `Also found, ${projectSkillLevelLabel(projectSkillLevel(copy.scope, copy.path))}: ${copy.path}`,
      ),
    ]);
    const notes = [
      ...(folderScan
        ? [
            `Found by the app's scan of ${label}'s skill folders. ${label}'s own list is not checked for this folder.`,
          ]
        : []),
      ...(presences.some((presence) => (presence.otherCopies?.length ?? 0) > 0)
        ? [
            `The first file is the one the app's scan order puts first. ${label} does not report which copy it uses.`,
          ]
        : []),
    ];
    return {
      key: `${label}:${presences[0]!.instanceId}`,
      label,
      enabled,
      agentOnly: presences.every((presence) => presence.userInvocable === false),
      folderScan,
      title: [`${label}${enabled ? "" : " (switched off)"}`, ...details, ...notes].join("\n"),
      presence: presences[0]!,
    };
  });
}

export interface ProjectSkillScopeChip {
  /** Level from {@link projectSkillLevel}. */
  readonly level: string;
  readonly label: string;
  /**
   * True when only lower-priority copies sit at this level: the app found a
   * file there, behind the copy its scan lists first.
   */
  readonly alsoFound: boolean;
}

/**
 * Every level a copy of the skill sits at, project first: the levels of the
 * copies each agent lists, then levels only a lower-priority copy has. A
 * lock-only row counts at its lockfile's level.
 */
export function projectSkillScopeChips(row: ProjectSkillRow): ReadonlyArray<ProjectSkillScopeChip> {
  const listed = new Set(
    row.providers.map((presence) => projectSkillLevel(presence.scope, presence.path)),
  );
  if (listed.size === 0 && row.lock) listed.add(row.lock.lockScope);
  const behind = new Set(
    row.providers.flatMap((presence) =>
      (presence.otherCopies ?? []).map((copy) => projectSkillLevel(copy.scope, copy.path)),
    ),
  );
  const order = rankOrder(LEVEL_ORDER);
  return [
    ...[...listed]
      .toSorted(order)
      .map((level) => ({ level, label: projectSkillLevelLabel(level), alsoFound: false })),
    ...[...behind]
      .filter((level) => !listed.has(level))
      .toSorted(order)
      .map((level) => ({ level, label: projectSkillLevelLabel(level), alsoFound: true })),
  ];
}

export interface ProjectSkillReadLine {
  readonly instanceId: string;
  readonly label: string;
  /** `partial`: absence is unknown for this agent. `note`: read, with a limit worth knowing. */
  readonly kind: "partial" | "note";
  readonly text: string;
}

/**
 * One line per agent whose answer needs a caveat, most serious first. An agent
 * that was read in full and reports per folder gets no line. `partial` lines
 * mean a skill missing for that agent may still be installed.
 */
export function projectSkillReadLines(
  snapshot: Pick<ProjectSkillsSnapshot, "providers" | "rows">,
): ReadonlyArray<ProjectSkillReadLine> {
  const scanned = new Set(
    snapshot.rows.flatMap((row) =>
      row.providers
        .filter((presence) => presence.discovery === "folder-scan")
        .map((presence) => presence.instanceId),
    ),
  );
  const unknown = "A skill it does not show here may still be installed.";
  const lines: ProjectSkillReadLine[] = [];
  for (const provider of snapshot.providers) {
    const base = { instanceId: provider.instanceId, label: provider.label };
    if (provider.state === "timeout")
      lines.push({ ...base, kind: "partial", text: `The folder scan did not finish. ${unknown}` });
    else if (provider.state === "error")
      lines.push({
        ...base,
        kind: "partial",
        text: `Could not be read${provider.message ? ` (${provider.message.trim().replace(/\.$/, "")})` : ""}. ${unknown}`,
      });
    else if (provider.incomplete === true)
      lines.push({
        ...base,
        kind: "partial",
        text: `Some of its skill folders could not be opened. ${unknown}`,
      });
    else if (provider.state === "cached")
      lines.push({
        ...base,
        kind: "partial",
        text: "Showing its last scan of this folder; a new one is still running.",
      });
    else if (provider.discovery === "folder-scan" || scanned.has(provider.instanceId))
      lines.push({
        ...base,
        kind: "note",
        text: "Rows are the files the app found in its skill folders. Its own list is one for the whole machine and is not checked for this folder; the composer shows it.",
      });
    else if (provider.state === "unsupported")
      lines.push({
        ...base,
        kind: "note",
        text: "Reports one skill list for the whole machine, not one for this folder.",
      });
  }
  return lines.toSorted(
    (left, right) => Number(right.kind === "partial") - Number(left.kind === "partial"),
  );
}

export function projectSkillAttentionCount(rows: ReadonlyArray<ProjectSkillRow>): number {
  return rows.filter((row) => row.attention).length;
}

export interface SkillsMemberCandidate {
  readonly environmentId: string;
  readonly physicalProjectKey: string;
}

/**
 * Which copy of a project the Skills page reads. A picked machine or checkout
 * narrows the list; among what is left this Mac comes first, then a machine that
 * is connected now, so "All environments" never reads from an offline one when
 * another copy can answer.
 */
export function pickSkillsMember<Member extends SkillsMemberCandidate>(
  members: ReadonlyArray<Member>,
  input: {
    readonly machine: string | null;
    readonly checkout: string | undefined;
    readonly primaryEnvironmentId: string | null;
    readonly isConnected: (environmentId: string) => boolean;
  },
): Member | null {
  const candidates = members.filter(
    (candidate) =>
      (input.machine === null || candidate.environmentId === input.machine) &&
      (input.checkout === undefined || candidate.physicalProjectKey === input.checkout),
  );
  return (
    candidates.find((candidate) => candidate.environmentId === input.primaryEnvironmentId) ??
    candidates.find((candidate) => input.isConnected(candidate.environmentId)) ??
    candidates[0] ??
    null
  );
}
