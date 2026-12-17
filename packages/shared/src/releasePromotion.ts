import { compareSemverVersions, parseSemver } from "./semver.ts";

/**
 * Which GitHub releases an updater may take (docs/studio/release-train.md).
 *
 * From 1.1.0 every build is published as a plain `vX.Y.Z` release flagged
 * `prerelease`, and the release train turns the same release into Latest once
 * its macOS files are complete, with Windows and Linux pending until theirs
 * are attached. A build the train has not promoted yet, or holds or passes
 * over, stays a pre-release. A machine takes such a build early only with
 * "Include pre-releases" on (the per-machine server setting
 * `includePrereleases`). The desktop feeds, `specweave-studio update` and the
 * mobile lookup all decide here; `scripts/studio-fleet/update_agent_recovery.py`
 * mirrors it for the service agent.
 */

/** The first version of the release train: below it the version alone decides. */
export const RELEASE_TRAIN_SINCE = "1.1.0";

/**
 * `plain` is `X.Y.Z`. `prerelease` carries a semver pre-release tag (`-rc.1`,
 * `-beta.2`). `developer` is a `-nightly`, `-preview` or `-dev` build cut by
 * hand, which no setting offers to a released build.
 */
export type ReleaseVersionKind = "plain" | "prerelease" | "developer";

const DEVELOPER_IDENTIFIERS = new Set(["nightly", "preview", "dev"]);

export function releaseVersionKind(version: string): ReleaseVersionKind | null {
  const parsed = parseSemver(version);
  if (parsed === null) return null;
  const [first] = parsed.prerelease;
  if (first === undefined) return "plain";
  return DEVELOPER_IDENTIFIERS.has(first.toLowerCase()) ? "developer" : "prerelease";
}

/**
 * The release train's hold marker, written at the top of a pre-release's
 * notes by `release_train.py hold`. A held build is taken by nobody.
 */
const HOLD_MARKER = /^<!-- release-train: hold: .*-->/m;

export function isHeldRelease(body: string | null | undefined): boolean {
  return typeof body === "string" && HOLD_MARKER.test(body);
}

export interface PromotionSubject {
  /** The version the tag names, without the leading `v`. */
  readonly version: string;
  readonly draft?: boolean | undefined;
  readonly prerelease?: boolean | undefined;
  readonly body?: string | null | undefined;
}

/**
 * True for a build that is not out for everyone yet: a plain version from
 * 1.1.0 on that GitHub flags as a prerelease, or any `-rc`/`-beta` version.
 * The 0.2.x alphas were published as prereleases and a plain `0.2.1` is a
 * released version, so below 1.1.0 the flag is ignored.
 */
export function isPrereleaseBuild(subject: PromotionSubject): boolean {
  const kind = releaseVersionKind(subject.version);
  if (kind === null || kind === "developer") return false;
  if (kind === "prerelease") return true;
  return (
    subject.prerelease === true && compareSemverVersions(subject.version, RELEASE_TRAIN_SINCE) >= 0
  );
}

export interface PromotionPolicy {
  /** This machine's "Include pre-releases" setting. */
  readonly includePrereleases: boolean;
  /**
   * A `-nightly` developer build follows its own suffixed builds. It still
   * passes an unpromoted plain build by unless `includePrereleases` is on.
   */
  readonly developerBuilds?: boolean | undefined;
}

/**
 * Whether an updater with this policy may take the release, before it looks
 * at versions or files. Never true for a draft or an unreadable version.
 */
export function mayTakeRelease(subject: PromotionSubject, policy: PromotionPolicy): boolean {
  if (subject.draft === true) return false;
  const kind = releaseVersionKind(subject.version);
  if (kind === null) return false;
  if (kind === "developer") return policy.developerBuilds === true;
  if (!isPrereleaseBuild(subject)) return true;
  if (kind === "prerelease" && policy.developerBuilds === true) return true;
  return policy.includePrereleases && !isHeldRelease(subject.body);
}

/**
 * The versions in a release list that are pre-releases right now, for telling
 * a person what their machine runs or has downloaded. Drafts and developer
 * builds are left out.
 */
export function prereleaseVersionsIn(
  subjects: ReadonlyArray<PromotionSubject>,
): ReadonlyArray<string> {
  const versions: string[] = [];
  for (const subject of subjects) {
    if (subject.draft === true || !isPrereleaseBuild(subject)) continue;
    if (!versions.includes(subject.version)) versions.push(subject.version);
  }
  return versions;
}

/**
 * Reads `includePrereleases` from the text of a machine's server settings
 * file. Only a literal `true` turns it on: a missing file, broken JSON or any
 * other value is Stable only.
 */
export function includePrereleasesFromSettingsText(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  try {
    const parsed: unknown = JSON.parse(text);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as Record<string, unknown>).includePrereleases === true
    );
  } catch {
    return false;
  }
}
