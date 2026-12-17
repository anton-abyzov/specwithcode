import { describe, expect, it } from "vite-plus/test";

import type { ElectronUpdaterFeedUrl } from "../electron/ElectronUpdater.ts";
import { buildUpdateFeed, type UpdateFeedSourceShape } from "./updateFeedSource.ts";

// The swap updater on an unsigned Mac reads only GitHub feeds, so a pinned generic feed there
// breaks every check, and a signed Mac told it has none is never pinned to a pre-release.
describe("buildUpdateFeed", () => {
  const source = (usesSquirrelMac?: (platform: string) => boolean) => {
    const asked: Array<boolean | undefined> = [];
    const shape: UpdateFeedSourceShape = {
      resolveToken: async () => null,
      rejectToken: () => undefined,
      resolveFeed: async (input) => {
        asked.push(input.usesSquirrelMac);
        return {
          feed: {
            provider: "github",
            owner: input.owner,
            repo: input.repo,
          } as ElectronUpdaterFeedUrl,
          fallbackTag: null,
        };
      },
      ...(usesSquirrelMac ? { usesSquirrelMac } : {}),
    };
    return { asked, shape };
  };
  const build = (shape: UpdateFeedSourceShape, platform: string) =>
    buildUpdateFeed({
      source: shape,
      owner: "anton-abyzov",
      repo: "persi",
      platform,
      arch: "arm64",
      isDebPackage: false,
      anonymous: false,
      includePrereleases: true,
      currentVersion: "1.2.4",
    });

  it("tells the feed whether Squirrel.Mac installs, only on macOS", async () => {
    const signed = source(() => true);
    await build(signed.shape, "darwin");
    await build(signed.shape, "linux");
    expect(signed.asked).toEqual([true, false]);

    const unsigned = source(() => false);
    await build(unsigned.shape, "darwin");
    expect(unsigned.asked).toEqual([false]);

    const unknown = source();
    await build(unknown.shape, "darwin");
    expect(unknown.asked).toEqual([false]);
  });

  it("reports an unknown pre-release list when the source says nothing", async () => {
    const result = await build(source().shape, "win32");
    expect(result.prereleaseVersions).toBeNull();
  });
});
