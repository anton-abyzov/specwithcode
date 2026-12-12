import {
  fetchReleases,
  GitHubFeedError,
  versionFromTag,
  type GitHubFeed,
  type GitHubRelease,
  type ReleaseFeedCache,
} from "./githubReleaseFeed.ts";

/**
 * Which GitHub repository this install reads its releases from.
 *
 * The release repository is being renamed from `specwithcode` to `persi`. A build names the
 * repository it was built from (app-update.yml), so every build made before the rename asks for
 * the old name and afterwards depends on GitHub's redirect, which stops the day anything else
 * takes the old name. So a build of this product asks the new name first and uses it once it
 * lists a release this platform can install. Any other answer (not found, an empty or unrelated
 * repository, offline, a rate limit, a server error) keeps the repository the build names, with
 * no error shown: that name works before the rename and, through the redirect, after it.
 *
 * A build from any other repository (a fork, a company feed) reads only the one it names.
 */

export interface ReleaseRepository {
  readonly owner: string;
  readonly repo: string;
}

/** The name after the rename. */
export const CANONICAL_RELEASE_REPOSITORY: ReleaseRepository = {
  owner: "anton-abyzov",
  repo: "persi",
};

/** Every name the product's release repository has had or will have. */
const PRODUCT_RELEASE_REPOSITORIES: ReadonlyArray<ReleaseRepository> = [
  CANONICAL_RELEASE_REPOSITORY,
  { owner: "anton-abyzov", repo: "specwithcode" },
];

/** The answer for the new name is kept this long, so a check does not ask twice every time. */
export const RELEASE_REPOSITORY_RECHECK_MS = 6 * 60 * 60_000;

const sameRepository = (left: ReleaseRepository, right: ReleaseRepository): boolean =>
  left.owner.toLowerCase() === right.owner.toLowerCase() &&
  left.repo.toLowerCase() === right.repo.toLowerCase();

/** True when `repository` is one of the product's own names, so the new name may stand in. */
export function isProductReleaseRepository(repository: ReleaseRepository): boolean {
  return PRODUCT_RELEASE_REPOSITORIES.some((known) => sameRepository(known, repository));
}

/**
 * A stable, published release that carries `manifestName`: not a draft, not a build GitHub still
 * flags as a prerelease, and not a suffixed version. Those are the releases every updater here
 * installs from, so a repository with only nightly or unpromoted builds does not count.
 */
export function hasInstallableRelease(
  releases: ReadonlyArray<GitHubRelease>,
  manifestName: string,
): boolean {
  return releases.some((release) => {
    if (release.draft || release.prerelease) return false;
    const version = versionFromTag(release.tagName);
    if (version === null || version.includes("-")) return false;
    return release.assets.some((asset) => asset.name === manifestName);
  });
}

export interface ReleaseRepositoryCache {
  /** Keyed by the build's repository and the manifest; `canonical` is whether the new name won. */
  readonly answers: Map<string, { readonly canonical: boolean; readonly checkedAt: number }>;
}

export function createReleaseRepositoryCache(): ReleaseRepositoryCache {
  return { answers: new Map() };
}

const defaultReleaseRepositoryCache = createReleaseRepositoryCache();

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The repository to read: the new name when it lists an installable release, otherwise the one
 * the build names. Never rejects. The new name is asked without the sign-in, as the release list
 * is in platformFeed. An answer (it serves releases, it does not, or it does not exist) is kept
 * for RELEASE_REPOSITORY_RECHECK_MS; a failed request is not an answer and is not kept.
 */
export async function resolveReleaseRepository(input: {
  readonly built: ReleaseRepository;
  /** The manifest an install on this platform needs, for example `latest-mac.yml`. */
  readonly manifestName: string;
  readonly apiUrl?: string;
  readonly fetchImpl?: FetchLike;
  readonly feedCache?: ReleaseFeedCache;
  readonly cache?: ReleaseRepositoryCache;
  readonly now?: () => number;
}): Promise<ReleaseRepository> {
  const { built } = input;
  if (!isProductReleaseRepository(built) || sameRepository(built, CANONICAL_RELEASE_REPOSITORY)) {
    return built;
  }
  const cache = input.cache ?? defaultReleaseRepositoryCache;
  const now = input.now ?? Date.now;
  const key =
    `${input.apiUrl ?? ""}|${built.owner}/${built.repo}|${input.manifestName}`.toLowerCase();
  const cached = cache.answers.get(key);
  if (cached !== undefined) {
    const age = now() - cached.checkedAt;
    if (age >= 0 && age < RELEASE_REPOSITORY_RECHECK_MS) {
      return cached.canonical ? CANONICAL_RELEASE_REPOSITORY : built;
    }
  }
  const feed: GitHubFeed = {
    ...CANONICAL_RELEASE_REPOSITORY,
    token: null,
    ...(input.apiUrl ? { apiUrl: input.apiUrl } : {}),
  };
  let canonical: boolean;
  try {
    const releases = await fetchReleases(feed, input.fetchImpl, {
      ...(input.feedCache ? { cache: input.feedCache } : {}),
      now,
    });
    canonical = hasInstallableRelease(releases, input.manifestName);
  } catch (error) {
    // Only "there is no such repository" is an answer. Offline, a rate limit or a server error
    // says nothing about the name, so the last answer stands (the build's repository when there
    // is none) and the next check asks again. githubReleaseFeed holds back after a rate limit.
    if (!(error instanceof GitHubFeedError) || error.status !== 404) {
      return cached?.canonical ? CANONICAL_RELEASE_REPOSITORY : built;
    }
    canonical = false;
  }
  cache.answers.set(key, { canonical, checkedAt: now() });
  return canonical ? CANONICAL_RELEASE_REPOSITORY : built;
}
