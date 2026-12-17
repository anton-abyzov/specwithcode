import { compareSemverVersions } from "@specweave-studio/shared/semver";

import {
  fetchReleases,
  type GitHubFeed,
  type GitHubRelease,
  macUpdateManifestName,
  type ReleaseFeedCache,
  versionFromTag,
} from "./githubReleaseFeed.ts";
import {
  isProductReleaseRepository,
  resolveReleaseRepository,
  type ReleaseRepositoryCache,
} from "./releaseRepository.ts";
import type { ElectronUpdaterFeedUrl } from "../electron/ElectronUpdater.ts";

/**
 * Each platform is released on its own (docs/studio/release-train.md): a build becomes GitHub's
 * Latest release once its macOS files are complete, and the Windows and Linux apps are attached
 * 20 to 60 minutes later, or never when that attach fails. electron-updater's github provider reads
 * only the Latest release, so a check there would fail ("Cannot find latest-linux.yml") while this
 * platform is pending. This finds the newest stable release that does carry this platform's
 * manifest and points the updater at that release instead. The same holds on macOS, for a Latest
 * release that lacks latest-mac.yml.
 */

/** electron-builder's manifest for a channel on this platform; null on an unknown one. */
export function platformManifestName(
  platform: string,
  arch: string,
  channel: string,
): string | null {
  const base = channel.trim() === "" ? "latest" : channel;
  if (platform === "win32") return `${base}.yml`;
  if (platform === "linux")
    return arch === "arm64" ? `${base}-linux-arm64.yml` : `${base}-linux.yml`;
  if (platform === "darwin") return macUpdateManifestName(base);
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

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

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
  readonly fetchImpl?: FetchLike;
  readonly cache?: ReleaseFeedCache;
  readonly repositoryCache?: ReleaseRepositoryCache;
  readonly now?: () => number;
}): Promise<{ readonly feed: ElectronUpdaterFeedUrl; readonly fallbackTag: string | null }> {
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
  // There is one channel: electron-builder's `latest` manifests on a release that is not a
  // prerelease. A build stays a prerelease until its macOS files are complete
  // (docs/studio/release-train.md), and selectFeedRelease never picks one. On macOS the generic
  // feed also suits the swap updater, which reads the owner and repository back from its URL.
  const manifestName = platformManifestName(input.platform, input.arch, "latest");
  if (manifestName === null) return github;
  const anonymous: GitHubFeed = { owner, repo, token: null };
  const releases = await fetchReleases(anonymous, input.fetchImpl, {
    ...(input.cache ? { cache: input.cache } : {}),
    ...(input.now ? { now: input.now } : {}),
  }).catch(() => null);
  const selected = releases === null ? null : selectFeedRelease(releases, manifestName);
  if (selected === null) return github;
  return {
    feed: {
      provider: "generic",
      url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/download/${encodeURIComponent(selected.tagName)}`,
      // GitHub's asset storage answers multi-range requests with 501; the github provider turns
      // them off too, so differential downloads use one range per request.
      useMultipleRangeRequest: false,
    } as ElectronUpdaterFeedUrl,
    fallbackTag: selected.tagName,
  };
}
