import { describe, expect, it } from "vite-plus/test";

import { createReleaseFeedCache, type GitHubRelease } from "./githubReleaseFeed.ts";
import { createReleaseRepositoryCache } from "./releaseRepository.ts";
import {
  listedLatestPromotedVersion,
  platformManifestName,
  resolveUpdateFeed,
  selectFeedRelease,
} from "./platformFeed.ts";

const release = (
  tagName: string,
  assets: string[],
  options: { draft?: boolean; prerelease?: boolean } = {},
): GitHubRelease => ({
  tagName,
  draft: options.draft ?? false,
  prerelease: options.prerelease ?? false,
  body: null,
  publishedAt: null,
  assets: assets.map((name, index) => ({ id: index + 1, name, size: 1 })),
});

const apiRelease = (tag: string, assets: string[], prerelease = false) => ({
  tag_name: tag,
  draft: false,
  prerelease,
  assets: assets.map((name, index) => ({ id: index + 1, name, size: 1 })),
});

const answering = (status: number, body: unknown) => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init ? { init } : {}) });
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
};

describe("platformManifestName", () => {
  it("names electron-builder's manifest on each platform", () => {
    expect(platformManifestName("linux", "x64", "latest")).toBe("latest-linux.yml");
    expect(platformManifestName("linux", "arm64", "latest")).toBe("latest-linux-arm64.yml");
    expect(platformManifestName("win32", "x64", "latest")).toBe("latest.yml");
    expect(platformManifestName("darwin", "arm64", "latest")).toBe("latest-mac.yml");
    expect(platformManifestName("freebsd", "x64", "latest")).toBeNull();
  });
});

describe("selectFeedRelease", () => {
  it("leaves the github provider alone when the newest release has the feed", () => {
    const releases = [
      release("v1.0.116", ["latest-mac.yml", "latest-linux.yml"]),
      release("v1.0.107", ["latest-mac.yml", "latest-linux.yml"]),
    ];
    expect(selectFeedRelease(releases, "latest-linux.yml")).toBeNull();
  });

  it("picks the newest release with the feed when the newest has none", () => {
    const releases = [
      release("v1.0.116", ["latest-mac.yml"]),
      release("v1.0.92", ["latest-mac.yml", "latest-linux.yml"]),
      release("v1.0.107", ["latest-mac.yml", "latest-linux.yml"]),
    ];
    expect(selectFeedRelease(releases, "latest-linux.yml")).toEqual({
      tagName: "v1.0.107",
      version: "1.0.107",
    });
  });

  it("skips drafts and prereleases on both sides", () => {
    const releases = [
      release("v1.0.120", ["latest-linux.yml"], { draft: true }),
      release("v1.0.119-nightly.1", ["latest-linux.yml"]),
      release("v1.0.118", ["latest-linux.yml"], { prerelease: true }),
      release("v1.0.116", ["latest-mac.yml"]),
      release("v1.0.107", ["latest-linux.yml"]),
    ];
    expect(selectFeedRelease(releases, "latest-linux.yml")?.tagName).toBe("v1.0.107");
  });

  it("returns null when no release has the feed", () => {
    expect(selectFeedRelease([release("v1.0.116", ["latest-mac.yml"])], "latest.yml")).toBeNull();
  });
});

describe("resolveUpdateFeed", () => {
  const base = {
    owner: "example-owner",
    repo: "example-app",
    platform: "linux",
    arch: "x64",
    isDebPackage: false,
  };

  it("points the generic provider at the newest release with this platform's feed", async () => {
    const { calls, fetchImpl } = answering(200, [
      apiRelease("v1.0.116", ["latest-mac.yml"]),
      apiRelease("v1.0.107", ["latest-linux.yml"]),
    ]);
    const result = await resolveUpdateFeed({
      ...base,
      token: "gho_secret",
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(result).toEqual({
      feed: {
        provider: "generic",
        url: "https://github.com/example-owner/example-app/releases/download/v1.0.107",
        useMultipleRangeRequest: false,
      },
      fallbackTag: "v1.0.107",
      prereleaseVersions: [],
      latestPromotedVersion: "1.0.116",
    });
    // The list is read anonymously: the sign-in never goes to this request.
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it("keeps the github provider, with the sign-in, when the newest release has the feed", async () => {
    const { fetchImpl } = answering(200, [apiRelease("v1.0.116", ["latest-linux.yml"])]);
    const result = await resolveUpdateFeed({
      ...base,
      token: "gho_secret",
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(result).toEqual({
      feed: {
        provider: "github",
        owner: "example-owner",
        repo: "example-app",
        private: true,
        token: "gho_secret",
      },
      fallbackTag: null,
      prereleaseVersions: [],
      latestPromotedVersion: "1.0.116",
    });
  });

  it("leaves the sign-in out of a .deb install's feed", async () => {
    const { fetchImpl } = answering(200, [apiRelease("v1.0.116", ["latest-linux.yml"])]);
    const stable = await resolveUpdateFeed({
      ...base,
      token: "gho_secret",
      isDebPackage: true,
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(stable).toEqual({
      feed: { provider: "github", owner: "example-owner", repo: "example-app" },
      fallbackTag: null,
      prereleaseVersions: [],
      latestPromotedVersion: "1.0.116",
    });
  });

  it("never points anyone at a build that is still a prerelease", async () => {
    const { fetchImpl } = answering(200, [
      apiRelease("v1.1.3", ["latest-linux.yml"], true),
      apiRelease("v1.1.0", ["latest-linux.yml"]),
    ]);
    const result = await resolveUpdateFeed({
      ...base,
      token: null,
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(result.feed).toEqual({
      provider: "github",
      owner: "example-owner",
      repo: "example-app",
    });
    expect(result.fallbackTag).toBeNull();
  });

  it("keeps the github provider when the list cannot be read anonymously", async () => {
    const { fetchImpl } = answering(404, { message: "Not Found" });
    const result = await resolveUpdateFeed({
      ...base,
      token: null,
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(result.feed).toEqual({
      provider: "github",
      owner: "example-owner",
      repo: "example-app",
    });
    expect(result.fallbackTag).toBeNull();
  });

  // The list is read on macOS too, anonymously and once, so the update state can tell which
  // versions are pre-releases; the swap updater still picks the release itself.
  it("hands the swap updater the github provider and the listed pre-releases on macOS", async () => {
    const { calls, fetchImpl } = answering(200, [
      apiRelease("v1.2.6", ["latest-mac.yml"], true),
      apiRelease("v1.2.4", ["latest-mac.yml"]),
    ]);
    const result = await resolveUpdateFeed({
      ...base,
      platform: "darwin",
      token: null,
      includePrereleases: true,
      currentVersion: "1.2.4",
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(calls).toHaveLength(1);
    expect(result).toEqual({
      feed: { provider: "github", owner: "example-owner", repo: "example-app" },
      fallbackTag: null,
      prereleaseVersions: ["1.2.6"],
      latestPromotedVersion: "1.2.4",
    });
  });

  it("keeps a Mac on the newest release with latest-mac.yml when Latest has none", async () => {
    const { fetchImpl } = answering(200, [
      apiRelease("v1.3.1", ["latest.yml", "latest-linux.yml"]),
      apiRelease("v1.3.0", ["latest-mac.yml", "latest.yml"]),
    ]);
    const result = await resolveUpdateFeed({
      ...base,
      platform: "darwin",
      arch: "arm64",
      token: null,
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(result).toEqual({
      feed: {
        provider: "generic",
        url: "https://github.com/example-owner/example-app/releases/download/v1.3.0",
        useMultipleRangeRequest: false,
      },
      fallbackTag: "v1.3.0",
      prereleaseVersions: [],
      latestPromotedVersion: "1.3.1",
    });
  });

  it("lets Windows and Linux keep their last build while Latest has macOS only", async () => {
    const releases = [
      apiRelease("v1.3.0", ["latest-mac.yml"]),
      apiRelease("v1.2.4", [
        "latest-mac.yml",
        "latest.yml",
        "latest-linux.yml",
        "latest-linux-arm64.yml",
      ]),
    ];
    for (const [platform, arch] of [
      ["win32", "x64"],
      ["linux", "x64"],
      ["linux", "arm64"],
    ] as const) {
      const { fetchImpl } = answering(200, releases);
      const result = await resolveUpdateFeed({
        ...base,
        platform,
        arch,
        token: null,
        fetchImpl,
        cache: createReleaseFeedCache(),
      });
      expect(result.fallbackTag).toBe("v1.2.4");
    }
  });
});

describe("resolveUpdateFeed with Include pre-releases", () => {
  const base = {
    owner: "example-owner",
    repo: "example-app",
    platform: "win32",
    arch: "x64",
    isDebPackage: false,
    token: null,
    currentVersion: "1.2.4",
  };
  const pinnedTo = (tag: string) => ({
    provider: "generic",
    url: `https://github.com/example-owner/example-app/releases/download/${tag}`,
    useMultipleRangeRequest: false,
  });
  const github = { provider: "github", owner: "example-owner", repo: "example-app" };
  const resolve = (
    releases: ReadonlyArray<unknown>,
    options: { includePrereleases?: boolean; platform?: string; usesSquirrelMac?: boolean } = {},
  ) =>
    resolveUpdateFeed({
      ...base,
      ...options,
      fetchImpl: answering(200, releases).fetchImpl,
      cache: createReleaseFeedCache(),
    });
  // December 17, 2026: v1.2.6 was a pre-release with the macOS files only, Latest was v1.2.4.
  const macOnly = [
    apiRelease("v1.2.6", ["latest-mac.yml"], true),
    apiRelease("v1.2.5", ["latest-mac.yml", "latest.yml"], true),
    apiRelease("v1.2.4", ["latest-mac.yml", "latest.yml"]),
  ];

  it("keeps today's feed with the setting off and lists the pre-releases", async () => {
    const result = await resolve(macOnly);
    expect(result).toEqual({
      feed: github,
      fallbackTag: null,
      prereleaseVersions: ["1.2.6", "1.2.5"],
      latestPromotedVersion: "1.2.4",
    });
  });

  it("pins the newest pre-release that carries this platform's manifest", async () => {
    const result = await resolve(macOnly, { includePrereleases: true });
    expect(result.feed).toEqual(pinnedTo("v1.2.5"));
    expect(result.fallbackTag).toBe("v1.2.5");
  });

  it("pins the newest pre-release once its manifest is attached", async () => {
    const attached = [
      apiRelease("v1.2.6", ["latest-mac.yml", "latest.yml"], true),
      ...macOnly.slice(1),
    ];
    expect((await resolve(attached, { includePrereleases: true })).feed).toEqual(
      pinnedTo("v1.2.6"),
    );
  });

  it("reports up to date through Latest when no pre-release has the manifest yet", async () => {
    const result = await resolve(
      [apiRelease("v1.2.6", ["latest-mac.yml"], true), apiRelease("v1.2.4", ["latest.yml"])],
      { includePrereleases: true },
    );
    expect(result.feed).toEqual(github);
  });

  it("treats a manifest still uploading or empty as not attached", async () => {
    const uploading = {
      ...apiRelease("v1.2.6", [], true),
      assets: [
        { id: 1, name: "latest.yml", size: 400, state: "open" },
        { id: 2, name: "latest-linux.yml", size: 0, state: "uploaded" },
      ],
    };
    const windows = await resolve([uploading, apiRelease("v1.2.4", ["latest.yml"])], {
      includePrereleases: true,
    });
    expect(windows.feed).toEqual(github);
    const linux = await resolve([uploading, apiRelease("v1.2.4", ["latest-linux.yml"])], {
      includePrereleases: true,
      platform: "linux",
    });
    expect(linux.feed).toEqual(github);
  });

  it("never pins a pre-release stranded below Latest or the running version", async () => {
    const stranded = [
      apiRelease("v1.2.5", ["latest.yml"], true),
      apiRelease("v1.2.6", ["latest.yml"]),
    ];
    expect((await resolve(stranded, { includePrereleases: true })).feed).toEqual(github);
    const running = await resolveUpdateFeed({
      ...base,
      currentVersion: "1.2.6",
      includePrereleases: true,
      fetchImpl: answering(200, [
        apiRelease("v1.2.6", ["latest.yml"], true),
        apiRelease("v1.2.4", ["latest.yml"]),
      ]).fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(running.feed).toEqual(github);
  });

  it("orders a release candidate below its release", async () => {
    const rc = [
      apiRelease("v1.3.0-rc.1", ["latest.yml"], true),
      apiRelease("v1.2.4", ["latest.yml"]),
    ];
    expect((await resolve(rc)).feed).toEqual(github);
    expect((await resolve(rc, { includePrereleases: true })).feed).toEqual(pinnedTo("v1.3.0-rc.1"));
    const released = [apiRelease("v1.3.0", ["latest.yml"]), ...rc];
    expect((await resolve(released, { includePrereleases: true })).feed).toEqual(github);
  });

  it("never takes a nightly, preview or held build through the setting", async () => {
    const result = await resolve(
      [
        apiRelease("v1.2.7-nightly.20261217.1", ["latest.yml"], true),
        apiRelease("v1.2.7-preview.1", ["latest.yml"], true),
        {
          ...apiRelease("v1.2.6", ["latest.yml"], true),
          body: "<!-- release-train: hold: attach failed -->",
        },
        apiRelease("v1.2.4", ["latest.yml"]),
      ],
      { includePrereleases: true },
    );
    expect(result.feed).toEqual(github);
  });

  it("pins a signed Mac only with the setting on, through latest-mac.yml", async () => {
    const mac = { platform: "darwin", usesSquirrelMac: true };
    expect((await resolve(macOnly, mac)).feed).toEqual(github);
    expect((await resolve(macOnly, { ...mac, includePrereleases: true })).feed).toEqual(
      pinnedTo("v1.2.6"),
    );
    // The unsigned build's swap updater reads only GitHub feeds and picks the release itself.
    expect((await resolve(macOnly, { platform: "darwin", includePrereleases: true })).feed).toEqual(
      github,
    );
  });

  it("keeps the github provider and an unknown list when the list cannot be read", async () => {
    const result = await resolveUpdateFeed({
      ...base,
      includePrereleases: true,
      fetchImpl: answering(503, {}).fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(result).toEqual({
      feed: github,
      fallbackTag: null,
      prereleaseVersions: null,
      latestPromotedVersion: null,
    });
  });
});

describe("listedLatestPromotedVersion", () => {
  it("names the newest promoted plain version, above any pre-release, draft or developer build", () => {
    expect(
      listedLatestPromotedVersion([
        release("v1.3.0", ["latest-mac.yml"], { draft: true }),
        release("v1.2.7-nightly.3", ["latest-mac.yml"]),
        release("v1.2.7-rc.1", ["latest-mac.yml"]),
        release("v1.2.6", ["latest-mac.yml"], { prerelease: true }),
        release("v1.2.5", ["latest-mac.yml"], { prerelease: true }),
        release("v1.2.4", ["latest-mac.yml", "latest.yml"]),
        release("v1.2.10", ["latest-mac.yml", "latest.yml"]),
      ]),
    ).toBe("1.2.10");
  });

  it("is null when the list names no promoted release", () => {
    expect(
      listedLatestPromotedVersion([release("v1.2.6", ["latest-mac.yml"], { prerelease: true })]),
    ).toBeNull();
    expect(listedLatestPromotedVersion([])).toBeNull();
  });

  it("counts an alpha below the release train as promoted, as the updaters do", () => {
    expect(
      listedLatestPromotedVersion([release("v0.2.1", ["latest-mac.yml"], { prerelease: true })]),
    ).toBe("0.2.1");
  });
});

describe("resolveUpdateFeed across the repository rename", () => {
  const built = {
    owner: "anton-abyzov",
    repo: "specwithcode",
    arch: "x64",
    isDebPackage: false,
    token: null,
  };
  const byRepository = (answers: Record<string, { status: number; body: unknown } | "offline">) => {
    const calls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls.push(url);
      const repo = /\/repos\/([^/]+\/[^/]+)\//.exec(url)?.[1] ?? "";
      const answer = answers[repo];
      if (answer === undefined || answer === "offline") throw new TypeError("fetch failed");
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    };
    return { calls, fetchImpl };
  };
  const caches = () => ({
    cache: createReleaseFeedCache(),
    repositoryCache: createReleaseRepositoryCache(),
  });

  it("reads the new name once it lists this platform's feed", async () => {
    const { fetchImpl } = byRepository({
      "anton-abyzov/persi": { status: 200, body: [apiRelease("v1.2.0", ["latest-linux.yml"])] },
      "anton-abyzov/specwithcode": { status: 404, body: {} },
    });
    const result = await resolveUpdateFeed({ ...built, platform: "linux", fetchImpl, ...caches() });
    expect(result.feed).toEqual({ provider: "github", owner: "anton-abyzov", repo: "persi" });
  });

  it("downloads from the new name when it picks an older release there", async () => {
    const { fetchImpl } = byRepository({
      "anton-abyzov/persi": {
        status: 200,
        body: [
          apiRelease("v1.2.1", ["latest-mac.yml"]),
          apiRelease("v1.2.0", ["latest-linux.yml"]),
        ],
      },
    });
    const result = await resolveUpdateFeed({ ...built, platform: "linux", fetchImpl, ...caches() });
    expect(result.feed).toMatchObject({
      url: "https://github.com/anton-abyzov/persi/releases/download/v1.2.0",
    });
  });

  it("hands the macOS updater the new name too", async () => {
    const { fetchImpl } = byRepository({
      "anton-abyzov/persi": { status: 200, body: [apiRelease("v1.2.0", ["latest-mac.yml"])] },
    });
    const result = await resolveUpdateFeed({
      ...built,
      platform: "darwin",
      arch: "arm64",
      fetchImpl,
      ...caches(),
    });
    expect(result.feed).toEqual({ provider: "github", owner: "anton-abyzov", repo: "persi" });
  });

  it.each([
    ["is not there yet", { status: 404, body: { message: "Not Found" } }],
    ["is an empty placeholder", { status: 200, body: [] }],
    ["has releases of something else", { status: 200, body: [apiRelease("v0.1.0", ["site.zip"])] }],
    [
      "has only a draft",
      { status: 200, body: [{ ...apiRelease("v1.2.0", ["latest-linux.yml"]), draft: true }] },
    ],
    ["is rate limited", { status: 429, body: {} }],
    ["fails", { status: 502, body: {} }],
    ["cannot be reached", "offline" as const],
  ])("keeps the build's repository when the new name %s", async (_label, persi) => {
    const { fetchImpl } = byRepository({
      "anton-abyzov/persi": persi,
      "anton-abyzov/specwithcode": {
        status: 200,
        body: [apiRelease("v1.1.66", ["latest-linux.yml"])],
      },
    });
    const result = await resolveUpdateFeed({ ...built, platform: "linux", fetchImpl, ...caches() });
    expect(result).toEqual({
      feed: { provider: "github", owner: "anton-abyzov", repo: "specwithcode" },
      fallbackTag: null,
      prereleaseVersions: [],
      latestPromotedVersion: "1.1.66",
    });
  });

  it("asks the new name once, not at every check, and again after the recheck time", async () => {
    const { calls, fetchImpl } = byRepository({
      "anton-abyzov/persi": { status: 404, body: {} },
      "anton-abyzov/specwithcode": { status: 200, body: [] },
    });
    const shared = caches();
    let time = 1_000_000;
    const now = () => time;
    const check = () =>
      resolveUpdateFeed({ ...built, platform: "linux", fetchImpl, now, ...shared });
    await check();
    await check();
    const persiCalls = () => calls.filter((url) => url.includes("/anton-abyzov/persi/")).length;
    expect(persiCalls()).toBe(1);
    time += 6 * 60 * 60_000;
    await check();
    expect(persiCalls()).toBe(2);
  });

  it.each([
    [
      "a build GitHub still flags as a prerelease",
      apiRelease("v1.2.0", ["latest-linux.yml"], true),
    ],
    ["a nightly build", apiRelease("v1.2.0-nightly.20261209.1", ["latest-linux.yml"])],
  ])("does not move to the new name for %s", async (_label, only) => {
    const { fetchImpl } = byRepository({
      "anton-abyzov/persi": { status: 200, body: [only] },
      "anton-abyzov/specwithcode": {
        status: 200,
        body: [apiRelease("v1.1.66", ["latest-linux.yml"])],
      },
    });
    const result = await resolveUpdateFeed({ ...built, platform: "linux", fetchImpl, ...caches() });
    expect(result.feed).toMatchObject({ repo: "specwithcode" });
  });

  it("asks again at the next check after a request that failed", async () => {
    const answers: Record<string, { status: number; body: unknown } | "offline"> = {
      "anton-abyzov/persi": "offline",
      "anton-abyzov/specwithcode": "offline",
    };
    const { fetchImpl } = byRepository(answers);
    const shared = caches();
    const check = () => resolveUpdateFeed({ ...built, platform: "linux", fetchImpl, ...shared });
    expect((await check()).feed).toMatchObject({ repo: "specwithcode" });
    // Back online a moment later: the failed request was not kept as an answer.
    answers["anton-abyzov/persi"] = {
      status: 200,
      body: [apiRelease("v1.2.0", ["latest-linux.yml"])],
    };
    expect((await check()).feed).toMatchObject({ repo: "persi" });
  });

  it("stays on the new name when a later request for it fails", async () => {
    const answers: Record<string, { status: number; body: unknown } | "offline"> = {
      "anton-abyzov/persi": { status: 200, body: [apiRelease("v1.2.0", ["latest-linux.yml"])] },
    };
    const { fetchImpl } = byRepository(answers);
    const shared = caches();
    let time = 1_000_000;
    const check = () =>
      resolveUpdateFeed({ ...built, platform: "linux", fetchImpl, now: () => time, ...shared });
    expect((await check()).feed).toMatchObject({ repo: "persi" });
    time += 7 * 60 * 60_000;
    answers["anton-abyzov/persi"] = { status: 502, body: {} };
    expect((await check()).feed).toMatchObject({ repo: "persi" });
    // Gone for real: that is an answer.
    answers["anton-abyzov/persi"] = { status: 404, body: {} };
    answers["anton-abyzov/specwithcode"] = { status: 200, body: [] };
    expect((await check()).feed).toMatchObject({ repo: "specwithcode" });
  });

  it("asks nothing extra once the build itself names the new repository", async () => {
    const { calls, fetchImpl } = byRepository({});
    const result = await resolveUpdateFeed({
      ...built,
      repo: "persi",
      platform: "darwin",
      fetchImpl,
      ...caches(),
    });
    // Only the release list itself, never a probe of another name.
    expect(calls.every((url) => url.includes("/repos/anton-abyzov/persi/releases?"))).toBe(true);
    expect(calls).toHaveLength(1);
    expect(result.feed).toMatchObject({ repo: "persi" });
  });

  it("never points a build of another repository at the new name", async () => {
    const { calls, fetchImpl } = byRepository({
      "anton-abyzov/persi": { status: 200, body: [apiRelease("v9.0.0", ["latest-linux.yml"])] },
      "someone/fork": { status: 200, body: [apiRelease("v1.0.0", ["latest-linux.yml"])] },
    });
    const result = await resolveUpdateFeed({
      ...built,
      owner: "someone",
      repo: "fork",
      platform: "linux",
      fetchImpl,
      ...caches(),
    });
    expect(result.feed).toMatchObject({ owner: "someone", repo: "fork" });
    expect(calls.some((url) => url.includes("persi"))).toBe(false);
  });
});

describe("resolveUpdateFeed with a revoked gh sign-in", () => {
  // The product's release repository is public: GitHub answers it without a sign-in and with
  // 401 to a revoked one, so the feed must never carry the token on any platform.
  const product = { owner: "anton-abyzov", repo: "specwithcode", isDebPackage: false };
  const revoked = "gho_revoked_token_value_000";
  const listing = (manifest: string) =>
    answering(200, [apiRelease("v1.1.86", ["latest-mac.yml", manifest])]);

  it.each([
    ["win32", "x64", "latest.yml"],
    ["linux", "x64", "latest-linux.yml"],
    ["linux", "arm64", "latest-linux-arm64.yml"],
    ["darwin", "arm64", "latest-mac.yml"],
  ])("leaves the token out of the product's feed on %s %s", async (platform, arch, manifest) => {
    const { calls, fetchImpl } = listing(manifest);
    const result = await resolveUpdateFeed({
      ...product,
      platform,
      arch,
      token: revoked,
      fetchImpl,
      cache: createReleaseFeedCache(),
      repositoryCache: createReleaseRepositoryCache(),
    });
    expect(result.feed).not.toHaveProperty("token");
    expect(result.feed).not.toHaveProperty("private");
    for (const call of calls) {
      const headers = (call.init?.headers ?? {}) as Record<string, string>;
      expect(headers.Authorization).toBeUndefined();
    }
  });

  it("leaves the token out after the rename too", async () => {
    const { fetchImpl } = listing("latest.yml");
    const result = await resolveUpdateFeed({
      owner: "anton-abyzov",
      repo: "persi",
      isDebPackage: false,
      platform: "win32",
      arch: "x64",
      token: revoked,
      fetchImpl,
      cache: createReleaseFeedCache(),
    });
    expect(result.feed).toEqual({ provider: "github", owner: "anton-abyzov", repo: "persi" });
  });

  it("builds the same feed with no token as before", async () => {
    const { fetchImpl } = listing("latest.yml");
    const result = await resolveUpdateFeed({
      ...product,
      platform: "win32",
      arch: "x64",
      token: null,
      fetchImpl,
      cache: createReleaseFeedCache(),
      repositoryCache: createReleaseRepositoryCache(),
    });
    expect(result.feed).toEqual({
      provider: "github",
      owner: "anton-abyzov",
      repo: "persi",
    });
  });
});

describe("resolveUpdateFeed pagination on manifest miss", () => {
  it("follows same-origin Link pagination for signed Mac when the first page lacks latest-mac.yml", async () => {
    const page1 = Array.from({ length: 30 }, (_, i) =>
      apiRelease(`v1.4.${30 - i}`, ["latest.yml"]),
    );
    const page2 = [apiRelease("v1.3.1", ["latest-mac.yml", "latest.yml"])];
    const page2Url =
      "https://api.github.com/repos/anton-abyzov/persi/releases?per_page=30&page=2";
    const seen: string[] = [];
    const fetchImpl = async (url: string) => {
      seen.push(url);
      if (url === page2Url) {
        return new Response(JSON.stringify(page2), { status: 200 });
      }
      return new Response(JSON.stringify(page1), {
        status: 200,
        headers: { Link: `<${page2Url}>; rel="next"` },
      });
    };
    const result = await resolveUpdateFeed({
      owner: "anton-abyzov",
      repo: "persi",
      platform: "darwin",
      arch: "arm64",
      usesSquirrelMac: true,
      isDebPackage: false,
      token: null,
      fetchImpl,
      cache: createReleaseFeedCache(),
      repositoryCache: createReleaseRepositoryCache(),
    });
    expect(seen).toEqual([
      "https://api.github.com/repos/anton-abyzov/persi/releases?per_page=30",
      page2Url,
    ]);
    expect(result.fallbackTag).toBe("v1.3.1");
    expect(result.feed).toEqual({
      provider: "generic",
      url: "https://github.com/anton-abyzov/persi/releases/download/v1.3.1",
      useMultipleRangeRequest: false,
    });
  });

  it("ignores off-origin Link headers and keeps the single-page result", async () => {
    const page1 = Array.from({ length: 30 }, (_, i) =>
      apiRelease(`v1.4.${30 - i}`, ["latest.yml"]),
    );
    const seen: string[] = [];
    const fetchImpl = async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify(page1), {
        status: 200,
        headers: {
          Link: '<https://evil.example/repos/anton-abyzov/persi/releases?page=2>; rel="next"',
        },
      });
    };
    const result = await resolveUpdateFeed({
      owner: "anton-abyzov",
      repo: "persi",
      platform: "darwin",
      arch: "arm64",
      usesSquirrelMac: true,
      isDebPackage: false,
      token: null,
      fetchImpl,
      cache: createReleaseFeedCache(),
      repositoryCache: createReleaseRepositoryCache(),
    });
    expect(seen).toHaveLength(1);
    expect(result.fallbackTag).toBeNull();
    expect(result.feed).toEqual({ provider: "github", owner: "anton-abyzov", repo: "persi" });
  });
});
