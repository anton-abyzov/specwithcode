import { describe, expect, it } from "vite-plus/test";

import {
  createReleaseFeedCache,
  describeFeedError,
  fetchReleases,
  GitHubFeedError,
  rateLimitDelayMs,
  isPlainAssetName,
  macUpdateManifestName,
  openReleaseAsset,
  parseGitHubReleases,
  parseUpdateManifest,
  selectMacZip,
  selectNewestRelease,
  selectReleaseCandidates,
  versionFromTag,
  type GitHubRelease,
} from "./githubReleaseFeed.ts";

const release = (
  tagName: string,
  options: {
    draft?: boolean;
    prerelease?: boolean;
    assets?: string[];
    body?: string;
    manifestState?: string;
    manifestSize?: number;
  } = {},
): GitHubRelease => ({
  tagName,
  draft: options.draft ?? false,
  prerelease: options.prerelease ?? false,
  body: options.body ?? null,
  publishedAt: null,
  assets: (options.assets ?? ["latest-mac.yml"]).map((name, index) => ({
    id: index + 1,
    name,
    size: name === "latest-mac.yml" ? (options.manifestSize ?? 1) : 1,
    ...(name === "latest-mac.yml" && options.manifestState !== undefined
      ? { state: options.manifestState }
      : {}),
  })),
});

const MANIFEST = `version: 0.2.1
files:
  - url: SpecWeave-Studio-0.2.1-arm64.zip
    sha512: abc==
    size: 120
  - url: SpecWeave-Studio-0.2.1-x64.zip
    sha512: def==
    size: 130
  - url: SpecWeave-Studio-0.2.1-arm64.dmg
    sha512: ghi==
    size: 140
path: SpecWeave-Studio-0.2.1-arm64.zip
sha512: abc==
releaseDate: '2026-10-10T05:00:00.000Z'
`;

describe("githubReleaseFeed", () => {
  it("names each channel's Mac manifest the way electron-builder does", () => {
    expect(macUpdateManifestName("latest")).toBe("latest-mac.yml");
    expect(macUpdateManifestName("nightly")).toBe("nightly-mac.yml");
  });

  it("reads versions from tags and skips anything else", () => {
    expect(versionFromTag("v0.2.1")).toBe("0.2.1");
    expect(versionFromTag("0.2.1-nightly.20261010.1")).toBe("0.2.1-nightly.20261010.1");
    expect(versionFromTag("nightly")).toBeNull();
    expect(versionFromTag("v1.0")).toBeNull();
  });

  it("parses releases and drops malformed entries and assets", () => {
    const parsed = parseGitHubReleases([
      {
        tag_name: "v0.2.1",
        draft: false,
        prerelease: true,
        body: "notes",
        published_at: "2026-10-10T00:00:00Z",
        assets: [
          { id: 7, name: "latest-mac.yml", size: 400 },
          { id: "x", name: 1 },
        ],
      },
      { name: "no tag" },
      "junk",
    ]);
    expect(parsed).toEqual([
      {
        tagName: "v0.2.1",
        draft: false,
        prerelease: true,
        body: "notes",
        publishedAt: "2026-10-10T00:00:00Z",
        assets: [{ id: 7, name: "latest-mac.yml", size: 400 }],
      },
    ]);
    expect(parseGitHubReleases({ message: "Not Found" })).toEqual([]);
  });

  it("takes the newest plain version even when GitHub flags it as a prerelease", () => {
    const selected = selectNewestRelease({
      releases: [
        release("v0.1.9"),
        release("v0.2.0", { prerelease: true }),
        release("v0.3.0", { draft: true }),
        release("v0.2.5-nightly.20261010.1"),
        release("v0.2.4", { assets: ["notes.txt"] }),
      ],
      currentVersion: "0.1.4",
      allowPrerelease: false,
      manifestName: "latest-mac.yml",
    });
    expect(selected?.version).toBe("0.2.0");
    expect(selected?.manifestAsset.name).toBe("latest-mac.yml");
  });

  it("from 1.1.0 passes by a build that is still a GitHub prerelease, whatever is allowed", () => {
    const releases = [release("v1.1.0"), release("v1.1.4", { prerelease: true })];
    const pick = (allowPrerelease: boolean) =>
      selectNewestRelease({
        releases,
        currentVersion: "1.0.276",
        allowPrerelease,
        manifestName: "latest-mac.yml",
      })?.version;
    expect(pick(false)).toBe("1.1.0");
    expect(pick(true)).toBe("1.1.0");
  });

  it("accepts suffixed versions only when prereleases are allowed", () => {
    const releases = [release("v0.2.0"), release("v0.2.5-nightly.20261010.1")];
    expect(
      selectNewestRelease({
        releases,
        currentVersion: "0.1.4",
        allowPrerelease: true,
        manifestName: "latest-mac.yml",
      })?.version,
    ).toBe("0.2.5-nightly.20261010.1");
  });

  it("offers nothing at or below the running version", () => {
    expect(
      selectNewestRelease({
        releases: [release("v0.2.0"), release("v0.1.4")],
        currentVersion: "0.2.0",
        allowPrerelease: true,
        manifestName: "latest-mac.yml",
      }),
    ).toBeNull();
  });

  describe("with Include pre-releases", () => {
    const pick = (
      releases: ReadonlyArray<GitHubRelease>,
      includePrereleases: boolean,
      currentVersion = "1.2.4",
    ) =>
      selectNewestRelease({
        releases,
        currentVersion,
        allowPrerelease: false,
        includePrereleases,
        manifestName: "latest-mac.yml",
      })?.version ?? null;

    it("takes a plain build GitHub flags as a prerelease only when it is on", () => {
      const releases = [release("v1.2.6", { prerelease: true }), release("v1.2.5")];
      expect(pick(releases, false)).toBe("1.2.5");
      expect(pick(releases, true)).toBe("1.2.6");
    });

    it("orders a release candidate below its release and takes it only when on", () => {
      const candidates = [release("v1.3.0-rc.1", { prerelease: true }), release("v1.2.5")];
      expect(pick(candidates, false)).toBe("1.2.5");
      expect(pick(candidates, true)).toBe("1.3.0-rc.1");
      expect(pick([...candidates, release("v1.3.0")], true)).toBe("1.3.0");
    });

    it("never takes a nightly or preview developer build through the setting", () => {
      const releases = [
        release("v1.2.7-nightly.20261217.1", { prerelease: true }),
        release("v1.2.7-preview.1", { prerelease: true }),
        release("v1.2.5"),
      ];
      expect(pick(releases, true)).toBe("1.2.5");
    });

    it("passes a build the release train holds by", () => {
      const held = release("v1.2.6", {
        prerelease: true,
        body: "<!-- release-train: hold: windows attach failed -->\nNotes",
      });
      expect(pick([held, release("v1.2.5")], true)).toBe("1.2.5");
    });

    it("counts a manifest still uploading or empty as absent on a pre-release", () => {
      const open = release("v1.2.7", { prerelease: true, manifestState: "open" });
      const empty = release("v1.2.6", { prerelease: true, manifestSize: 0 });
      expect(pick([open, empty, release("v1.2.5")], true)).toBe("1.2.5");
      expect(pick([release("v1.2.6", { prerelease: true, manifestState: "uploaded" })], true)).toBe(
        "1.2.6",
      );
    });

    it("never chooses a pre-release stranded below Latest", () => {
      expect(pick([release("v1.2.5", { prerelease: true }), release("v1.2.6")], true)).toBe(
        "1.2.6",
      );
    });

    it("offers nothing at or below the running version, a pre-release included", () => {
      const releases = [release("v1.2.6", { prerelease: true }), release("v1.2.4")];
      expect(pick(releases, true, "1.2.6")).toBeNull();
      expect(pick(releases, true, "1.2.7")).toBeNull();
    });

    it("lists every release this Mac may take, newest first, for a fallback", () => {
      const candidates = selectReleaseCandidates({
        releases: [
          release("v1.2.5"),
          release("v1.2.7", { prerelease: true }),
          release("v1.2.6", { prerelease: true, assets: ["notes.txt"] }),
        ],
        currentVersion: "1.2.4",
        allowPrerelease: false,
        includePrereleases: true,
        manifestName: "latest-mac.yml",
      });
      expect(candidates.map((candidate) => candidate.version)).toEqual(["1.2.7", "1.2.5"]);
    });
  });

  it("keeps the upload state GitHub reports for an asset", () => {
    const [parsed] = parseGitHubReleases([
      {
        tag_name: "v1.2.6",
        prerelease: true,
        assets: [{ id: 1, name: "latest-mac.yml", size: 400, state: "open" }],
      },
    ]);
    expect(parsed?.assets).toEqual([{ id: 1, name: "latest-mac.yml", size: 400, state: "open" }]);
  });

  it("parses electron-builder manifests and picks the zip for this Mac", () => {
    const manifest = parseUpdateManifest(MANIFEST);
    expect(manifest?.version).toBe("0.2.1");
    expect(manifest?.releaseDate).toBe("2026-10-10T05:00:00.000Z");
    expect(manifest?.files).toHaveLength(3);
    expect(selectMacZip(manifest!, "arm64")).toEqual({
      url: "SpecWeave-Studio-0.2.1-arm64.zip",
      sha512: "abc==",
      size: 120,
    });
    expect(selectMacZip(manifest!, "x64")?.url).toBe("SpecWeave-Studio-0.2.1-x64.zip");
  });

  it("rejects manifests it cannot read", () => {
    expect(parseUpdateManifest("version: not-a-version\n")).toBeNull();
    expect(parseUpdateManifest("files:\n  weird line\nversion: 0.2.1\n")).toBeNull();
  });

  it("refuses path-like asset names", () => {
    expect(isPlainAssetName("SpecWeave-Studio-0.2.1-arm64.zip")).toBe(true);
    expect(isPlainAssetName("../evil.zip")).toBe(false);
    expect(isPlainAssetName("dir/evil.zip")).toBe(false);
    expect(isPlainAssetName(".hidden")).toBe(false);
  });

  it("explains private-repo errors in terms of the gh login", () => {
    expect(describeFeedError(404, false)).toContain("gh auth login");
    expect(describeFeedError(401, true)).toContain("gh auth login");
    expect(describeFeedError(403, true)).toContain("rate limiting");
  });

  it("sends the token to the releases API", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const releases = await fetchReleases(
      { owner: "acme", repo: "studio", token: "secret-token" },
      async (url, init) => {
        calls.push({ url, headers: init?.headers as Record<string, string> });
        return new Response(JSON.stringify([{ tag_name: "v0.2.1", assets: [] }]), { status: 200 });
      },
    );
    expect(releases.map((entry) => entry.tagName)).toEqual(["v0.2.1"]);
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/studio/releases?per_page=30");
    expect(calls[0]?.headers.Authorization).toBe("Bearer secret-token");
  });

  it("sends the stored ETag and reuses the last answer on 304", async () => {
    const cache = createReleaseFeedCache();
    const feed = { owner: "acme", repo: "studio", token: null };
    const seen: Array<string | undefined> = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      seen.push(headers["If-None-Match"]);
      if (headers["If-None-Match"] === '"v1"') return new Response(null, { status: 304 });
      return new Response(JSON.stringify([{ tag_name: "v1.0.44", assets: [] }]), {
        status: 200,
        headers: { etag: '"v1"' },
      });
    };
    const first = await fetchReleases(feed, fetchImpl, { cache });
    const second = await fetchReleases(feed, fetchImpl, { cache });
    expect(seen).toEqual([undefined, '"v1"']);
    expect(second).toBe(first);
    expect(second.map((entry) => entry.tagName)).toEqual(["v1.0.44"]);
  });

  it("revalidates page two by its own ETag when page one returns 304", async () => {
    const cache = createReleaseFeedCache();
    const feed = { owner: "acme", repo: "studio", token: null };
    const page1Url = "https://api.github.com/repos/acme/studio/releases?per_page=30";
    const page2Url = "https://api.github.com/repos/acme/studio/releases?per_page=30&page=2";
    const page1 = Array.from({ length: 30 }, (_, idx) => ({
      tag_name: `v1.4.${30 - idx}`,
      assets: [],
    }));
    let page2Updated = false;
    const calls: Array<{ url: string; etag: string | undefined }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const sentEtag = headers["If-None-Match"];
      calls.push({ url, etag: sentEtag });
      if (url === page1Url) {
        if (sentEtag === '"p1"') return new Response(null, { status: 304 });
        return new Response(JSON.stringify(page1), {
          status: 200,
          headers: { etag: '"p1"', link: `<${page2Url}>; rel="next"` },
        });
      }
      if (url === page2Url) {
        if (!page2Updated) {
          if (sentEtag === '"p2-v1"') return new Response(null, { status: 304 });
          return new Response(
            JSON.stringify([
              { tag_name: "v1.3.2", assets: [] },
              {
                tag_name: "v1.3.1",
                assets: [{ id: 1, name: "latest-mac.yml", size: 120, state: "uploaded" }],
              },
            ]),
            { status: 200, headers: { etag: '"p2-v1"' } },
          );
        }
        if (sentEtag === '"p2-v2"') return new Response(null, { status: 304 });
        return new Response(
          JSON.stringify([
            {
              tag_name: "v1.3.2",
              assets: [{ id: 2, name: "latest-mac.yml", size: 120, state: "uploaded" }],
            },
            {
              tag_name: "v1.3.1",
              assets: [{ id: 1, name: "latest-mac.yml", size: 120, state: "uploaded" }],
            },
          ]),
          { status: 200, headers: { etag: '"p2-v2"' } },
        );
      }
      return new Response("[]", { status: 200 });
    };

    const hasManifest = (list: ReadonlyArray<{ assets: ReadonlyArray<{ name: string }> }>) =>
      list.some((release) => release.assets.some((asset) => asset.name === "latest-mac.yml"));

    // Lookup 1: discovers v1.3.1 on page 2 and caches each page with its own ETag.
    const first = await fetchReleases(feed, fetchImpl, { cache, stopWhen: hasManifest });
    expect(first.find((r) => r.assets.some((a) => a.name === "latest-mac.yml"))?.tagName).toBe(
      "v1.3.1",
    );

    // Lookup 2: page 1 returns 304, page 2 now carries latest-mac.yml on v1.3.2.
    page2Updated = true;
    const second = await fetchReleases(feed, fetchImpl, { cache, stopWhen: hasManifest });
    expect(second.find((r) => r.assets.some((a) => a.name === "latest-mac.yml"))?.tagName).toBe(
      "v1.3.2",
    );

    // Lookup 3: both pages return 304 and reuse their cached answers.
    const third = await fetchReleases(feed, fetchImpl, { cache, stopWhen: hasManifest });
    expect(third.find((r) => r.assets.some((a) => a.name === "latest-mac.yml"))?.tagName).toBe(
      "v1.3.2",
    );

    expect(calls).toEqual([
      { url: page1Url, etag: undefined },
      { url: page2Url, etag: undefined },
      { url: page1Url, etag: '"p1"' },
      { url: page2Url, etag: '"p2-v1"' },
      { url: page1Url, etag: '"p1"' },
      { url: page2Url, etag: '"p2-v2"' },
    ]);
  });

  it("caps default pagination at 5 pages, honors maxPages, and stops on Link cycles", async () => {
    const feed = { owner: "acme", repo: "studio", token: null };
    const base = "https://api.github.com/repos/acme/studio/releases?per_page=30";
    const makeFetch = (seen: string[]) => async (url: string) => {
      seen.push(url);
      const page = Number(new URL(url).searchParams.get("page") ?? "1");
      if (page <= 5) {
        const items = Array.from({ length: 30 }, (_, idx) => ({
          tag_name: `v1.${10 - page}.${30 - idx}`,
          assets: [],
        }));
        return new Response(JSON.stringify(items), {
          status: 200,
          headers: { link: `<${base}&page=${page + 1}>; rel="next"` },
        });
      }
      return new Response(
        JSON.stringify([
          {
            tag_name: "v1.0.1",
            assets: [{ id: 151, name: "latest-mac.yml", size: 120, state: "uploaded" }],
          },
        ]),
        { status: 200 },
      );
    };

    const hasManifest = (list: ReadonlyArray<{ assets: ReadonlyArray<{ name: string }> }>) =>
      list.some((release) => release.assets.some((asset) => asset.name === "latest-mac.yml"));

    // Default cap bounds anonymous walks to 5 pages even when stopWhen never matches.
    const defaultSeen: string[] = [];
    const defaultReleases = await fetchReleases(feed, makeFetch(defaultSeen), {
      cache: createReleaseFeedCache(),
      stopWhen: hasManifest,
    });
    expect(defaultSeen).toHaveLength(5);
    expect(defaultReleases).toHaveLength(150);

    // An explicit maxPages override still reaches deeper pages.
    const explicitSeen: string[] = [];
    const explicitReleases = await fetchReleases(feed, makeFetch(explicitSeen), {
      cache: createReleaseFeedCache(),
      maxPages: 6,
      stopWhen: hasManifest,
    });
    expect(explicitSeen).toHaveLength(6);
    expect(explicitReleases).toHaveLength(151);

    // Cyclic next link stops after visiting each URL once.
    const cyclicCache = createReleaseFeedCache();
    const cyclicSeen: string[] = [];
    const page2 = `${base}&page=2`;
    await fetchReleases(
      feed,
      async (url: string) => {
        cyclicSeen.push(url);
        if (url === page2) {
          return new Response(JSON.stringify([{ tag_name: "v1.3.0", assets: [] }]), {
            status: 200,
            headers: { link: `<${base}>; rel="next"` },
          });
        }
        return new Response(JSON.stringify([{ tag_name: "v1.4.0", assets: [] }]), {
          status: 200,
          headers: { link: `<${page2}>; rel="next"` },
        });
      },
      { cache: cyclicCache, stopWhen: () => false },
    );
    expect(cyclicSeen).toEqual([base, page2]);
  });

  it("backs off after a rate limit until Retry-After passes", async () => {
    const cache = createReleaseFeedCache();
    const feed = { owner: "acme", repo: "studio", token: null };
    let clock = 1_000_000;
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("{}", { status: 429, headers: { "retry-after": "120" } });
      }
      return new Response("[]", { status: 200 });
    };
    const options = { cache, now: () => clock };
    const error = await fetchReleases(feed, fetchImpl, options).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(GitHubFeedError);
    expect((error as GitHubFeedError).retryAt).toBe(1_000_000 + 120_000);
    // Still inside the window: no request reaches GitHub.
    clock += 60_000;
    await expect(fetchReleases(feed, fetchImpl, options)).rejects.toThrow("rate limiting");
    expect(calls).toBe(1);
    clock += 61_000;
    await expect(fetchReleases(feed, fetchImpl, options)).resolves.toEqual([]);
    expect(calls).toBe(2);
  });

  it("holds back release checks after an asset download hits the rate limit", async () => {
    const cache = createReleaseFeedCache();
    const feed = { owner: "acme", repo: "studio", token: null };
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return new Response("{}", { status: 429, headers: { "retry-after": "300" } });
    };
    const options = { cache, now: () => 1_000_000 };
    await expect(openReleaseAsset(feed, 7, fetchImpl, options)).rejects.toThrow("rate limiting");
    expect(calls).toBe(1);
    // The same limit covers the releases list and other assets.
    await expect(fetchReleases(feed, fetchImpl, options)).rejects.toThrow("rate limiting");
    await expect(openReleaseAsset(feed, 8, fetchImpl, options)).rejects.toThrow("rate limiting");
    expect(calls).toBe(1);
  });

  it("treats a 403 with no requests left as a rate limit and waits for the reset", async () => {
    const cache = createReleaseFeedCache();
    const now = 1_700_000_000_000;
    const error = await fetchReleases(
      { owner: "acme", repo: "studio", token: null },
      async () =>
        new Response("{}", {
          status: 403,
          headers: {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(now / 1000 + 600),
          },
        }),
      { cache, now: () => now },
    ).catch((cause: unknown) => cause);
    expect((error as GitHubFeedError).retryAt).toBe(now + 600_000);
  });

  it("bounds rate-limit waits between a minute and an hour", () => {
    const now = 0;
    expect(rateLimitDelayMs(new Headers({ "retry-after": "5" }), now, 1)).toBe(60_000);
    expect(rateLimitDelayMs(new Headers({ "retry-after": "99999" }), now, 1)).toBe(3_600_000);
    expect(rateLimitDelayMs(new Headers(), now, 1)).toBe(60_000);
    expect(rateLimitDelayMs(new Headers(), now, 3)).toBe(240_000);
  });

  it("turns a private-repo 404 into the sign-in message", async () => {
    await expect(
      fetchReleases(
        { owner: "acme", repo: "studio", token: null },
        async () => new Response("{}", { status: 404 }),
      ),
    ).rejects.toThrow("gh auth login");
  });

  it("never forwards the token along a download redirect to another host", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const response = await openReleaseAsset(
      { owner: "acme", repo: "studio", token: "secret-token" },
      9,
      async (url, init) => {
        calls.push({ url, headers: init?.headers as Record<string, string> });
        if (calls.length === 1) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://objects.example.com/blob?sig=1" },
          });
        }
        return new Response("payload", { status: 200 });
      },
    );
    expect(await response.text()).toBe("payload");
    expect(calls[0]?.headers.Authorization).toBe("Bearer secret-token");
    expect(calls[1]?.url).toBe("https://objects.example.com/blob?sig=1");
    expect(calls[1]?.headers.Authorization).toBeUndefined();
  });
});
