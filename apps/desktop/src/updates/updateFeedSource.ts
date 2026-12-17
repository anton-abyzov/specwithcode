import * as Context from "effect/Context";

import type { ElectronUpdaterFeedUrl } from "../electron/ElectronUpdater.ts";
import { shouldUseMacSwapUpdater } from "../electron/ElectronMacSwapUpdater.ts";
import { resolveUpdateFeed } from "./platformFeed.ts";
import { isProductReleaseRepository } from "./releaseRepository.ts";
import { updateTokenResolver } from "./updateToken.ts";

/**
 * Where DesktopUpdates gets the GitHub sign-in and the feed for a check. The app uses the `gh`
 * login on this computer and GitHub itself; tests replace both, so no check reaches the network
 * or a real login.
 */
export interface UpdateFeedSourceShape {
  readonly resolveToken: () => Promise<string | null>;
  /** GitHub refused this token: do not hand it out again until it changes. */
  readonly rejectToken: (token: string) => void;
  readonly resolveFeed: typeof resolveUpdateFeed;
  /**
   * Whether the real electron-updater (Squirrel.Mac) runs on this Mac, as main.ts decides with
   * shouldUseMacSwapUpdater. Only asked on macOS; absent means the swap updater.
   */
  readonly usesSquirrelMac?: (platform: string) => boolean;
}

export const UpdateFeedSource = Context.Reference<UpdateFeedSourceShape>(
  "@specweave-studio/desktop/updates/UpdateFeedSource",
  {
    defaultValue: () => ({
      resolveToken: () => updateTokenResolver.resolve(),
      rejectToken: (token) => updateTokenResolver.reject(token),
      resolveFeed: resolveUpdateFeed,
      usesSquirrelMac: (platform) =>
        platform === "darwin" && !shouldUseMacSwapUpdater(platform as NodeJS.Platform),
    }),
  },
);

/**
 * The feed for one check and the token it sends (null when it sends none). The product's own
 * release repository is public and never gets a token, so `gh` is not even asked: `gh auth token`
 * keeps printing a revoked token, and the private provider then fails every check with 401.
 * `anonymous` leaves the token out for any repository: the retry after GitHub refused one.
 */
export async function buildUpdateFeed(input: {
  readonly source: UpdateFeedSourceShape;
  readonly owner: string;
  readonly repo: string;
  readonly platform: string;
  readonly arch: string;
  readonly isDebPackage: boolean;
  readonly anonymous: boolean;
  readonly includePrereleases?: boolean;
  readonly currentVersion?: string;
}): Promise<{
  readonly feed: ElectronUpdaterFeedUrl;
  readonly fallbackTag: string | null;
  /** Null when the release list could not be read (or the source does not say). */
  readonly prereleaseVersions: ReadonlyArray<string> | null;
  /** The newest promoted version the list names; null when it names none or was not read. */
  readonly latestPromotedVersion: string | null;
  readonly sentToken: string | null;
}> {
  const { source, owner, repo, platform, arch, isDebPackage } = input;
  const wantsToken =
    !input.anonymous && !isDebPackage && !isProductReleaseRepository({ owner, repo });
  const token = wantsToken ? await source.resolveToken() : null;
  const { feed, fallbackTag, prereleaseVersions, latestPromotedVersion } = await source.resolveFeed(
    {
      owner,
      repo,
      token,
      platform,
      arch,
      isDebPackage,
      includePrereleases: input.includePrereleases === true,
      ...(input.currentVersion === undefined ? {} : { currentVersion: input.currentVersion }),
      usesSquirrelMac: platform === "darwin" && source.usesSquirrelMac?.(platform) === true,
    },
  );
  const sent = (feed as unknown as Record<string, unknown>).token;
  return {
    feed,
    fallbackTag,
    prereleaseVersions: prereleaseVersions ?? null,
    latestPromotedVersion: latestPromotedVersion ?? null,
    sentToken: typeof sent === "string" && sent !== "" ? sent : null,
  };
}
