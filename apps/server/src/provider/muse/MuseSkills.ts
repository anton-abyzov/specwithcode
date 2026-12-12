/**
 * MuseSkills: the skills Muse Code lists for a folder, from
 * `muse skills list --workspace <folder> --json`.
 *
 * The CLI reports its own catalog (user, project, bundled and plugin skills),
 * so the app asks it instead of scanning folders. A user skill's path starts
 * with `$HOME`, a project skill's path is relative to the folder, and bundled
 * and plugin skills carry a `bundled://` or `plugin://` locator. When the
 * folder is not trusted, Muse skips its project skills and says so with the
 * diagnostic `project-skills-untrusted`; the app reports that. It passes
 * `--trust-workspace` only for folders the person listed in the Muse setting
 * "Folders Muse may trust" (see `MuseWorkspaceTrust.ts`), and never writes
 * Muse's own trust file.
 *
 * The driver runs the command (see `MuseDriver.ts`); this module builds the
 * arguments and reads the answer. A missing program, a non-zero exit, a
 * timeout, too much output or bad JSON give an empty list and no error.
 *
 * @module provider/muse/MuseSkills
 */
import type { ServerProviderSkill } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

export const MUSE_SKILLS_TIMEOUT_MS = 8_000;
export const MUSE_SKILLS_MAX_OUTPUT_BYTES = 4_000_000;
/** Muse's diagnostic for project skills it skipped because the folder is untrusted. */
export const MUSE_PROJECT_SKILLS_UNTRUSTED = "project-skills-untrusted";

/**
 * `--trust-workspace` only when `trusted`: the folder is one the person listed
 * in "Folders Muse may trust". The app never writes Muse's trust file.
 */
export const museSkillsListArgs = (cwd: string, trusted = false): ReadonlyArray<string> => [
  "skills",
  "list",
  "--workspace",
  cwd,
  "--json",
  ...(trusted ? ["--trust-workspace"] : []),
];

export interface MuseSkillsCommandOutput {
  readonly exitCode: number;
  readonly stdout: string;
  /** Stdout was longer than {@link MUSE_SKILLS_MAX_OUTPUT_BYTES} and was cut. */
  readonly truncated?: boolean;
}

/** Runs `muse` with these arguments. The driver owns the process. */
export type MuseSkillsCommandRunner = (
  args: ReadonlyArray<string>,
) => Effect.Effect<MuseSkillsCommandOutput, PlatformError.PlatformError>;

export interface MuseSkillsListing {
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  /** Muse skipped the folder's project skills because the folder is not trusted. */
  readonly projectSkillsUntrusted: boolean;
}

const EMPTY_LISTING: MuseSkillsListing = { skills: [], projectSkillsUntrusted: false };

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const asRecord = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** A skill path as a file path: `$HOME` and `~` expanded, relative to the folder. */
function skillPath(raw: string, cwd: string, home: string | undefined, path: Path.Path) {
  // `bundled://`, `plugin://` and other locators stay as Muse wrote them.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return raw;
  for (const prefix of ["$HOME", "${HOME}", "~"]) {
    if (raw === prefix || raw.startsWith(`${prefix}/`) || raw.startsWith(`${prefix}\\`)) {
      return home ? path.join(home, raw.slice(prefix.length)) : undefined;
    }
  }
  return path.resolve(cwd, raw);
}

/**
 * Map `muse skills list --json` output onto provider skills; undefined when
 * the output is not that shape. `activation: "off"` is listed as not
 * enabled, and `user-invocable-only` as a skill only the person can start.
 */
export function parseMuseSkillsList(
  stdout: string,
  input: { readonly cwd: string; readonly home: string | undefined; readonly path: Path.Path },
): MuseSkillsListing | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const root = asRecord(parsed);
  if (!root || !Array.isArray(root.skills)) return undefined;
  // Keyed by name, the first entry winning: the picker and the stamp match by name.
  const skillsByName = new Map<string, ServerProviderSkill>();
  for (const entry of root.skills) {
    const record = asRecord(entry);
    if (!record) continue;
    const name = text(record.name) || text(record.id);
    const rawPath = text(record.path) || text(asRecord(record.source)?.path);
    const path = rawPath ? skillPath(rawPath, input.cwd, input.home, input.path) : undefined;
    if (!name || !path) continue;
    if (skillsByName.has(name)) continue;
    const activation = text(record.activation);
    const scope = text(record.scope) || text(asRecord(record.source)?.type);
    const description = text(record.description);
    const shortDescription = text(record.short_description);
    const displayName = text(record.display_name);
    skillsByName.set(name, {
      name,
      path,
      enabled: activation !== "off" && record.enabled !== false && record.disabled !== true,
      ...(activation === "user-invocable-only" ? { userInvocationOnly: true } : {}),
      ...(scope ? { scope } : {}),
      ...(description ? { description } : {}),
      ...(shortDescription ? { shortDescription } : {}),
      ...(displayName && displayName !== name ? { displayName } : {}),
    });
  }
  const diagnostics = Array.isArray(root.diagnostics) ? root.diagnostics : [];
  return {
    skills: [...skillsByName.values()].sort((left, right) => left.name.localeCompare(right.name)),
    projectSkillsUntrusted: diagnostics.some(
      (diagnostic) => text(asRecord(diagnostic)?.code) === MUSE_PROJECT_SKILLS_UNTRUSTED,
    ),
  };
}

/** The home Muse writes as `$HOME`, from the instance's environment. */
export const museSkillsHome = (environment: NodeJS.ProcessEnv): string | undefined =>
  environment.HOME?.trim() || environment.USERPROFILE?.trim() || undefined;

/** Ask Muse for the folder's skills. Never fails: any failure is an empty list. */
export const listMuseSkills = Effect.fn("listMuseSkills")(function* (input: {
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly run: MuseSkillsCommandRunner;
  /** The folder is one the person listed in "Folders Muse may trust". */
  readonly trusted?: boolean;
}): Effect.fn.Return<MuseSkillsListing, never, Path.Path> {
  const path = yield* Path.Path;
  const output = yield* input.run(museSkillsListArgs(input.cwd, input.trusted === true)).pipe(
    Effect.timeoutOption(MUSE_SKILLS_TIMEOUT_MS),
    Effect.map(Option.getOrUndefined),
    // A missing program, a failed spawn or a defect: the list is empty.
    Effect.catchCause(() => Effect.undefined),
  );
  if (!output || output.exitCode !== 0 || output.truncated) return EMPTY_LISTING;
  return (
    parseMuseSkillsList(output.stdout, {
      cwd: input.cwd,
      home: museSkillsHome(input.environment),
      path,
    }) ?? EMPTY_LISTING
  );
});

/** A folder's snapshot: an untrusted folder also marks the list incomplete. */
export function withMuseWorkspaceSkills<P extends object>(
  machine: P,
  listing: MuseSkillsListing,
): P & {
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly skillsIncomplete?: true;
  readonly projectSkillsUntrusted?: true;
} {
  return {
    ...machine,
    skills: listing.skills,
    ...(listing.projectSkillsUntrusted
      ? { skillsIncomplete: true as const, projectSkillsUntrusted: true as const }
      : {}),
  };
}

/** The machine-wide list leaves out project skills, which belong to one folder. */
export const museMachineSkills = (listing: MuseSkillsListing) =>
  listing.skills.filter((skill) => skill.scope !== "project");
