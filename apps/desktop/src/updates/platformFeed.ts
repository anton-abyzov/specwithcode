import {
  prereleaseVersionsIn,
  releaseVersionKind,
} from "@specweave-studio/shared/releasePromotion";
import { compareSemverVersions } from "@specweave-studio/shared/semver";

import {
  fetchReleases,
  type GitHubFeed,
  type GitHubRelease,
  isUnpromotedRelease,
  MAC_UPDATE_MANIFEST,
  macUpdateManifestName,
  promotionSubject,
  type ReleaseFeedCache,
  selectNewestRelease,
  versionFromTag,
} from "./githubReleaseFeed.ts";
import {
  isProductReleaseRepository,
  resolveReleaseRepository,
  type ReleaseRepositoryCache,
} from "./releaseRepository.ts";
import type { ElectronUpdaterFeedUrl } from "../electron/ElectronUpdater.ts";

/**
 * Windows and Linux apps are attached to a release after release.sh has published it (it dispatches
 * release-windows-linux.yml, which also runs a daily catch-up), so GitHub's Latest release often
 * has no latest.yml or latest-linux.yml yet. electron-updater's github provider reads only the
 * Latest release, so every check then fails ("Cannot find latest-linux.yml") and the app stays
 * where it is until a release that has its feed is Latest again. This finds the newest release that
 * does carry this platform's manifest and points the updater at that release instead.
 */

/** electron-builder's manifest for a channel on Windows or Linux; null on macOS. */
export function platformManifestName(
  platform: string,
  arch: string,
  channel: string,
): string | null {
  const base = channel.trim() === "" ? "latest" : channel;
  if (platform === "win32") return `${base}.yml`;
  if (platform === "linux")
    return arch === "arm64" ? `${base}-linux-arm64.yml` : `${base}-linux.yml`;
  return null;
}

/**
 * The release to read when the newest stable release lacks `manifestName`: the newest stable one
 * that has it. Null when the newest has it (the github provider reads it already) or none does.
 */
export function selectFeedRelease(
  releases: ReadonlyArray<GitHubRelease>,
  manifestName: string,
): { readonly tagName: string; readonly version: string } | null {
  let newest: {
    readonly tagName: string;
    readonly version: string;
    readonly hasFeed: boolean;
  } | null = null;
  let newestWithFeed: { readonly tagName: string; readonly version: string } | null = null;
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const version = versionFromTag(release.tagName);
    if (version === null || version.includes("-")) continue;
    const hasFeed = release.assets.some((asset) => asset.name === manifestName);
    if (newest === null || compareSemverVersions(version, newest.version) > 0) {
      newest = { tagName: release.tagName, version, hasFeed };
    }
    if (
      hasFeed &&
      (newestWithFeed === null || compareSemverVersions(version, newestWithFeed.version) > 0)
    ) {
      newestWithFeed = { tagName: release.tagName, version };
    }
  }
  if (newest === null || newest.hasFeed) return null;
  return newestWithFeed;
}

/**
 * With "Include pre-releases" on: the pre-release to pin the updater to, when the highest version
 * this machine may take that carries this platform's complete manifest is a pre-release above the
 * running one. Null when that version is promoted, so the stable path decides as before.
 */
export function selectPrereleaseFeed(
  releases: ReadonlyArray<GitHubRelease>,
  manifestName: string,
  currentVersion: string,
): { readonly tagName: string; readonly version: string } | null {
  const selected = selectNewestRelease({
    releases,
    currentVersion,
    allowPrerelease: false,
    includePrereleases: true,
    manifestName,
  });
  if (selected === null || !isUnpromotedRelease(selected.release, selected.version)) return null;
  return { tagName: selected.release.tagName, version: selected.version };
}

/** The versions the list names as published but not promoted yet (releasePromotion.ts). */
export function listedPrereleaseVersions(
  releases: ReadonlyArray<GitHubRelease>,
): ReadonlyArray<string> {
  return prereleaseVersionsIn(
    releases.flatMap((release) => {
      const version = versionFromTag(release.tagName);
      return version === null ? [] : [promotionSubject(release, version)];
    }),
  );
}

/**
 * The newest version the list names as promoted: not a draft, not a pre-release build
 * (isPrereleaseBuild) and a plain version. Null when the list names none. Another machine that
 * takes promoted releases only is offered this one, even while this app runs a pre-release.
 */
export function listedLatestPromotedVersion(releases: ReadonlyArray<GitHubRelease>): string | null {
  let newest: string | null = null;
  for (const release of releases) {
    const version = versionFromTag(release.tagName);
    if (version === null || release.draft === true) continue;
    if (releaseVersionKind(version) !== "plain" || isUnpromotedRelease(release, version)) continue;
    if (newest === null || compareSemverVersions(version, newest) > 0) newest = version;
  }
  return newest;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const genericFeed = (owner: string, repo: string, tagName: string): ElectronUpdaterFeedUrl =>
  ({
    provider: "generic",
    url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/download/${encodeURIComponent(tagName)}`,
    // GitHub's asset storage answers multi-range requests with 501; the github provider turns
    // them off too, so differential downloads use one range per request.
    useMultipleRangeRequest: false,
  }) as ElectronUpdaterFeedUrl;

/**
 * The feed for the next check. The release list is read without the sign-in: a repository that
 * answers anonymously serves its downloads anonymously too, which the generic provider needs. Any
 * failure (offline, rate limited, a private repository) keeps the github provider as before.
 */
export async function resolveUpdateFeed(input: {
  readonly owner: string;
  readonly repo: string;
  readonly token: string | null;
  readonly platform: string;
  readonly arch: string;
  /**
   * electron-updater's private provider serves files as /releases/assets/<id>, with no extension,
   * so DebUpdater finds no .deb, takes the AppImage and dpkg refuses it. A .deb reads without the
   * sign-in. A private repository then fails at the check instead of installing the wrong file.
   */
  readonly isDebPackage: boolean;
  /** This machine's "Include pre-releases" setting; off when absent. */
  readonly includePrereleases?: boolean;
  /** The running app's version: a pinned pre-release is always above it. */
  readonly currentVersion?: string;
  /**
   * True when the real electron-updater installs through Squirrel.Mac (a signed Mac build). The
   * unsigned build's swap updater reads only GitHub feeds and picks the release itself.
   */
  readonly usesSquirrelMac?: boolean;
  readonly fetchImpl?: FetchLike;
  readonly cache?: ReleaseFeedCache;
  readonly repositoryCache?: ReleaseRepositoryCache;
  readonly now?: () => number;
}): Promise<{
  readonly feed: ElectronUpdaterFeedUrl;
  readonly fallbackTag: string | null;
  /**
   * The versions the release list names as pre-releases, for the update state; null when the
   * list could not be read.
   */
  readonly prereleaseVersions?: ReadonlyArray<string> | null;
  /**
   * The newest promoted version the release list names (listedLatestPromotedVersion); null when
   * it names none or the list could not be read.
   */
  readonly latestPromotedVersion?: string | null;
}> {
  // Before any feed is built: the repository's new name when it already serves this platform,
  // otherwise the one this build names (releaseRepository.ts). The list, the manifest and the
  // download then all come from that one repository.
  const { owner, repo } = await resolveReleaseRepository({
    built: { owner: input.owner, repo: input.repo },
    manifestName:
      platformManifestName(input.platform, input.arch, "latest") ?? macUpdateManifestName("latest"),
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.cache ? { feedCache: input.cache } : {}),
    ...(input.repositoryCache ? { cache: input.repositoryCache } : {}),
    ...(input.now ? { now: input.now } : {}),
  });
  // The product's own release repository is public. A token there only adds a way to fail: `gh`
  // keeps printing a revoked token, and the private provider then gets 401 on every check.
  const token =
    input.isDebPackage || isProductReleaseRepository({ owner, repo }) ? null : input.token;
  const github = {
    feed: {
      provider: "github",
      owner,
      repo,
      ...(token ? { private: true, token } : {}),
    } as ElectronUpdaterFeedUrl,
    fallbackTag: null,
  };
  // The list is read on every platform (an unchanged one answers 304 and costs no rate limit), so
  // the update state can say which versions are not promoted yet.
  const anonymous: GitHubFeed = { owner, repo, token: null };
  const releases = await fetchReleases(anonymous, input.fetchImpl, {
    ...(input.cache ? { cache: input.cache } : {}),
    ...(input.now ? { now: input.now } : {}),
  }).catch(() => null);
  const prereleaseVersions = releases === null ? null : listedPrereleaseVersions(releases);
  const latestPromotedVersion = releases === null ? null : listedLatestPromotedVersion(releases);
  const keepGitHub = { ...github, prereleaseVersions, latestPromotedVersion };
  if (releases === null) return keepGitHub;
  // electron-builder's `latest` manifests. A build stays a prerelease until every platform's
  // files are attached (docs/studio/release-train.md); only "Include pre-releases" takes one.
  // electron-updater's github provider reads only Latest, so a pre-release is reached through a
  // generic feed pinned to its tag. On a signed Mac that is the only change the setting makes.
  const includePrereleases = input.includePrereleases === true;
  const squirrelMac = input.platform === "darwin" && input.usesSquirrelMac === true;
  const manifestName =
    platformManifestName(input.platform, input.arch, "latest") ??
    (squirrelMac && includePrereleases ? MAC_UPDATE_MANIFEST : null);
  if (manifestName === null) return keepGitHub;
  const pinned =
    includePrereleases && input.currentVersion !== undefined
      ? selectPrereleaseFeed(releases, manifestName, input.currentVersion)
      : null;
  if (pinned !== null) {
    return {
      feed: genericFeed(owner, repo, pinned.tagName),
      fallbackTag: pinned.tagName,
      prereleaseVersions,
      latestPromotedVersion,
    };
  }
  if (input.platform === "darwin") return keepGitHub;
  const selected = selectFeedRelease(releases, manifestName);
  if (selected === null) return keepGitHub;
  return {
    feed: genericFeed(owner, repo, selected.tagName),
    fallbackTag: selected.tagName,
    prereleaseVersions,
    latestPromotedVersion,
  };
}
