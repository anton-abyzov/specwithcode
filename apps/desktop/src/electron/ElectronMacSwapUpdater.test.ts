// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native fixtures independently verify Electron and installed operating-system behavior.
import { execFileSync } from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native fixtures independently verify Electron and installed operating-system behavior.
import { createHash } from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native fixtures independently verify Electron and installed operating-system behavior.
import * as FS from "node:fs";
import * as OS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native fixtures independently verify Electron and installed operating-system behavior.
import * as Path from "node:path";

import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { it as effectIt } from "@effect/vitest";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { makeMacSwapUpdater, STAGED_COMPLETE_FILE } from "./ElectronMacSwapUpdater.ts";

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) FS.rmSync(dir, { recursive: true, force: true });
});

// A release zip whose app reports `version`.
const makeZip = (dir: string, name: string, version: string) => {
  const app = Path.join(dir, `build-${name}`, "Studio.app");
  FS.mkdirSync(Path.join(app, "Contents"), { recursive: true });
  FS.writeFileSync(
    Path.join(app, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.specweave.studio</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`,
  );
  const zip = Path.join(dir, name);
  execFileSync("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, zip]);
  const bytes = FS.readFileSync(zip);
  return { bytes, sha512: createHash("sha512").update(bytes).digest("base64") };
};

describe.skipIf(process.platform !== "darwin")("makeMacSwapUpdater", () => {
  it("forgets a staged update once a newer download replaces it and fails", async () => {
    const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "studio-swap-updater-"));
    scratch.push(dir);
    const good = makeZip(dir, "Studio-0.2.9-arm64.zip", "0.2.9");
    // The 0.2.10 release ships an app that reports the wrong version.
    const bad = makeZip(dir, "Studio-0.2.10-arm64.zip", "0.2.99");
    const releases = [
      { tag_name: "v0.2.9", version: "0.2.9", zip: good, base: 10 },
      { tag_name: "v0.2.10", version: "0.2.10", zip: bad, base: 20 },
    ];
    let published = 1;
    const assets = new Map<number, Uint8Array>();
    for (const release of releases) {
      const name = `Studio-${release.version}-arm64.zip`;
      assets.set(
        release.base,
        new TextEncoder().encode(
          `version: ${release.version}\nfiles:\n  - url: ${name}\n    sha512: ${release.zip.sha512}\n    size: ${release.zip.bytes.length}\n`,
        ),
      );
      assets.set(release.base + 1, release.zip.bytes);
    }
    const fetchImpl = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/releases?")) {
        return Response.json(
          releases.slice(0, published).map((release) => ({
            tag_name: release.tag_name,
            assets: [
              { id: release.base, name: "latest-mac.yml", size: 0 },
              {
                id: release.base + 1,
                name: `Studio-${release.version}-arm64.zip`,
                size: release.zip.bytes.length,
              },
            ],
          })),
        );
      }
      const id = Number(url.split("/").at(-1));
      const body = assets.get(id);
      return body === undefined
        ? new Response(null, { status: 404 })
        : new Response(body as unknown as BodyInit);
    }) as typeof fetch;

    const updater = makeMacSwapUpdater({
      app: {
        getPath: () => dir,
        getVersion: () => "0.2.8",
        quit: () => undefined,
        on: () => undefined as never,
      },
      fetch: fetchImpl,
      resolveToken: async () => null,
      arch: "arm64",
      // Not inside an app bundle, so an install attempt can never swap anything.
      execPath: Path.join(dir, "bin", "electron"),
      pid: 999_999,
    });
    await Effect.runPromise(
      updater.setFeedURL({ provider: "github", owner: "o", repo: "r" } as never),
    );

    await Effect.runPromise(updater.checkForUpdates);
    await Effect.runPromise(updater.downloadUpdate);
    const staged = Path.join(dir, "pending-update", "staged.noindex", "Studio.app");
    expect(FS.existsSync(staged)).toBe(true);

    published = 2;
    await Effect.runPromise(updater.checkForUpdates);
    const failed = await Effect.runPromiseExit(updater.downloadUpdate);
    expect(Exit.isFailure(failed)).toBe(true);

    // The 0.2.9 copy is gone; installing must not pick up the rejected bundle.
    const install = await Effect.runPromiseExit(
      updater.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
    );
    const installError = Exit.isFailure(install) ? Cause.squash(install.cause) : null;
    expect((installError as { cause?: Error } | null)?.cause?.message).toBe(
      "No downloaded update is ready to install.",
    );
  });

  it("downloads from the repository that listed the release", async () => {
    const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "studio-swap-updater-"));
    scratch.push(dir);
    const zip = makeZip(dir, "Studio-0.2.9-arm64.zip", "0.2.9");
    const manifest = new TextEncoder().encode(
      `version: 0.2.9\nfiles:\n  - url: Studio-0.2.9-arm64.zip\n    sha512: ${zip.sha512}\n    size: ${zip.bytes.length}\n`,
    );
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      // Only the first repository has the release; its asset ids mean nothing in the second.
      if (!url.includes("/repos/o/first/")) return new Response(null, { status: 404 });
      if (url.includes("/releases?")) {
        return Response.json([
          {
            tag_name: "v0.2.9",
            assets: [
              { id: 10, name: "latest-mac.yml", size: 0 },
              { id: 11, name: "Studio-0.2.9-arm64.zip", size: zip.bytes.length },
            ],
          },
        ]);
      }
      return new Response((url.endsWith("/10") ? manifest : zip.bytes) as unknown as BodyInit);
    }) as typeof fetch;
    const updater = makeMacSwapUpdater({
      app: {
        getPath: () => dir,
        getVersion: () => "0.2.8",
        quit: () => undefined,
        on: () => undefined as never,
      },
      fetch: fetchImpl,
      resolveToken: async () => null,
      arch: "arm64",
      execPath: Path.join(dir, "bin", "electron"),
      pid: 999_999,
    });
    await Effect.runPromise(
      updater.setFeedURL({ provider: "github", owner: "o", repo: "first" } as never),
    );
    await Effect.runPromise(updater.checkForUpdates);
    // The feed moves to another repository between the check and the download.
    await Effect.runPromise(
      updater.setFeedURL({ provider: "github", owner: "o", repo: "second" } as never),
    );
    await Effect.runPromise(updater.downloadUpdate);
    expect(calls.at(-1)).toContain("/repos/o/first/releases/assets/11");
    expect(
      FS.existsSync(Path.join(dir, "pending-update", "staged.noindex", STAGED_COMPLETE_FILE)),
    ).toBe(true);
  });

  it("reads the repository back from a one-release feed and still picks by latest-mac.yml", async () => {
    const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "studio-swap-updater-"));
    scratch.push(dir);
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL) => {
      calls.push(String(input));
      return Response.json([]);
    }) as typeof fetch;
    const updater = makeMacSwapUpdater({
      app: {
        getPath: () => dir,
        getVersion: () => "0.2.8",
        quit: () => undefined,
        on: () => undefined as never,
      },
      fetch: fetchImpl,
      resolveToken: async () => null,
      arch: "arm64",
      execPath: Path.join(dir, "bin", "electron"),
      pid: 999_999,
    });
    await Effect.runPromise(
      updater.setFeedURL({
        provider: "generic",
        url: "https://github.com/o/first/releases/download/v0.2.7",
        useMultipleRangeRequest: false,
      } as never),
    );
    await Effect.runPromise(updater.checkForUpdates);
    expect(calls[0]).toContain("/repos/o/first/releases?");
    await expect(
      Effect.runPromise(
        updater.setFeedURL({ provider: "generic", url: "https://example.com/feed" } as never),
      ),
    ).rejects.toThrow();
  });

  it("keeps the staged release an update run is installing, and only that release", async () => {
    for (const [retained, complete] of [
      ["0.2.9", true],
      [null, true],
      ["0.3.0", true],
      // An unpack cut short by a quit or a crash left no completion record.
      ["0.2.9", false],
    ] as const) {
      const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "studio-swap-updater-"));
      scratch.push(dir);
      const zip = makeZip(dir, "Studio-0.2.9-arm64.zip", "0.2.9");
      // What an earlier launch staged before the app quit for its update.
      const stagedDir = Path.join(dir, "pending-update", "staged.noindex");
      FS.mkdirSync(stagedDir, { recursive: true });
      execFileSync("/usr/bin/ditto", [
        "-x",
        "-k",
        Path.join(dir, "Studio-0.2.9-arm64.zip"),
        stagedDir,
      ]);
      if (complete) {
        FS.writeFileSync(
          Path.join(stagedDir, STAGED_COMPLETE_FILE),
          JSON.stringify({ version: "0.2.9", sha512: zip.sha512 }),
        );
      }
      FS.writeFileSync(Path.join(dir, "pending-update", "swap.sh"), "");
      let zipDownloads = 0;
      const fetchImpl = (async (input: string | URL) => {
        const url = String(input);
        if (url.includes("/releases?")) {
          return Response.json([
            {
              tag_name: "v0.2.9",
              assets: [
                { id: 10, name: "latest-mac.yml", size: 0 },
                { id: 11, name: "Studio-0.2.9-arm64.zip", size: zip.bytes.length },
              ],
            },
          ]);
        }
        if (url.endsWith("/10")) {
          return new Response(
            `version: 0.2.9\nfiles:\n  - url: Studio-0.2.9-arm64.zip\n    sha512: ${zip.sha512}\n    size: ${zip.bytes.length}\n`,
          );
        }
        zipDownloads += 1;
        return new Response(zip.bytes as unknown as BodyInit);
      }) as typeof fetch;
      const updater = makeMacSwapUpdater({
        app: {
          getPath: () => dir,
          getVersion: () => "0.2.8",
          quit: () => undefined,
          on: () => undefined as never,
        },
        fetch: fetchImpl,
        resolveToken: async () => null,
        arch: "arm64",
        execPath: Path.join(dir, "bin", "electron"),
        pid: 999_999,
        retainedVersion: () => retained,
      });
      await Effect.runPromise(
        updater.setFeedURL({ provider: "github", owner: "o", repo: "r" } as never),
      );
      await Effect.runPromise(updater.checkForUpdates);
      await Effect.runPromise(updater.downloadUpdate);
      // The kept copy is the download: nothing is fetched again.
      expect(zipDownloads).toBe(retained === "0.2.9" && complete ? 0 : 1);
      // Every finished download records that it is complete.
      expect(
        JSON.parse(FS.readFileSync(Path.join(stagedDir, STAGED_COMPLETE_FILE), "utf8")).version,
      ).toBe("0.2.9");
      expect(FS.existsSync(Path.join(dir, "pending-update", "swap.sh"))).toBe(false);
      expect(FS.existsSync(Path.join(stagedDir, "Studio.app"))).toBe(true);
    }
  });
});

// GitHub answers 401 to any request that carries the revoked sign-in and the release list without one.
const publicReleasesRefusingSignIn = (owner: string, repo: string) => {
  const authorizations: Array<string | null> = [];
  const manifest =
    "version: 0.3.0\nfiles:\n  - url: Studio-0.3.0-arm64.zip\n    sha512: abc\n    size: 1\n";
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const authorization = headers.Authorization ?? null;
    authorizations.push(authorization);
    if (authorization !== null) {
      return Response.json({ message: "Bad credentials" }, { status: 401 });
    }
    if (!url.includes(`/repos/${owner}/${repo}/`)) return new Response(null, { status: 404 });
    if (url.includes("/releases?")) {
      return Response.json([
        {
          tag_name: "v0.3.0",
          assets: [
            { id: 20, name: "latest-mac.yml", size: manifest.length },
            { id: 21, name: "Studio-0.3.0-arm64.zip", size: 1 },
          ],
        },
      ]);
    }
    return new Response(manifest);
  }) as typeof fetch;
  return { authorizations, fetchImpl };
};

describe("makeMacSwapUpdater with a revoked gh sign-in", () => {
  const swapUpdater = (fetchImpl: typeof fetch, resolveToken: () => Promise<string | null>) => {
    const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "studio-swap-token-"));
    scratch.push(dir);
    return makeMacSwapUpdater({
      app: {
        getPath: () => dir,
        getVersion: () => "0.2.8",
        quit: () => undefined,
        on: () => undefined as never,
      },
      fetch: fetchImpl,
      resolveToken,
      arch: "arm64",
      execPath: Path.join(dir, "bin", "electron"),
      pid: 999_999,
    });
  };

  effectIt.effect("checks the product's public release repository without any token", () => {
    const { authorizations, fetchImpl } = publicReleasesRefusingSignIn(
      "anton-abyzov",
      "specwithcode",
    );
    let asked = 0;
    const updater = swapUpdater(fetchImpl, async () => {
      asked += 1;
      return "gho_revoked_token_value_000";
    });
    const available: unknown[] = [];
    return Effect.scoped(
      Effect.gen(function* () {
        yield* updater.on("update-available", (info: unknown) => {
          available.push(info);
        });
        yield* updater.setFeedURL({
          provider: "github",
          owner: "anton-abyzov",
          repo: "specwithcode",
        } as never);
        yield* updater.checkForUpdates;
        expect(available).toEqual([{ version: "0.3.0" }]);
        expect(asked).toBe(0);
        expect(authorizations.length).toBeGreaterThan(0);
        expect(authorizations.every((value) => value === null)).toBe(true);
      }),
    );
  });

  effectIt.effect("still sends the sign-in to another repository's feed", () => {
    const { authorizations, fetchImpl } = publicReleasesRefusingSignIn("company", "private-app");
    const updater = swapUpdater(fetchImpl, async () => "gho_company_token_value_00");
    return Effect.gen(function* () {
      yield* updater.setFeedURL({
        provider: "github",
        owner: "company",
        repo: "private-app",
      } as never);
      const exit = yield* Effect.exit(updater.checkForUpdates);
      expect(Exit.isFailure(exit)).toBe(true);
      expect(authorizations[0]).toBe("Bearer gho_company_token_value_00");
    });
  });
});

// Release files are attached one platform at a time, and a pre-release may never get them all.
describe("makeMacSwapUpdater with Include pre-releases", () => {
  const manifest = (version: string, zip: string) =>
    `version: ${version}\nfiles:\n  - url: ${zip}\n    sha512: abc\n    size: 1\n`;
  // id 10*n is the manifest, 10*n+1 the arm64 zip.
  const listing = (
    releases: ReadonlyArray<{
      tag: string;
      prerelease: boolean;
      manifest: string;
      zip?: string;
      zipState?: string;
    }>,
  ) => {
    const bodies = new Map<number, string>();
    const json = releases.map((release, index) => {
      const id = (index + 1) * 10;
      bodies.set(id, release.manifest);
      return {
        tag_name: release.tag,
        prerelease: release.prerelease,
        assets: [
          { id, name: "latest-mac.yml", size: release.manifest.length },
          ...(release.zip
            ? [
                {
                  id: id + 1,
                  name: release.zip,
                  size: 1,
                  ...(release.zipState ? { state: release.zipState } : {}),
                },
              ]
            : []),
        ],
      };
    });
    return (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/releases?")) return Response.json(json);
      const body = bodies.get(Number(url.split("/").at(-1)));
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
    }) as typeof fetch;
  };
  const swapUpdater = (fetchImpl: typeof fetch) => {
    const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "studio-swap-prerelease-"));
    scratch.push(dir);
    return makeMacSwapUpdater({
      app: {
        getPath: () => dir,
        getVersion: () => "1.2.3",
        quit: () => undefined,
        on: () => undefined as never,
      },
      fetch: fetchImpl,
      resolveToken: async () => null,
      arch: "arm64",
      execPath: Path.join(dir, "bin", "electron"),
      pid: 999_999,
    });
  };
  const found = (updater: ReturnType<typeof makeMacSwapUpdater>) =>
    Effect.gen(function* () {
      const offered: unknown[] = [];
      yield* updater.on("update-available", (info: { version: string }) => {
        offered.push(info.version);
      });
      yield* updater.on("update-not-available", () => {
        offered.push(null);
      });
      yield* updater.setFeedURL({ provider: "github", owner: "o", repo: "r" } as never);
      yield* updater.checkForUpdates;
      return offered;
    });

  const brokenPrereleases = [
    // The manifest names another version.
    {
      tag: "v1.2.7",
      prerelease: true,
      manifest: manifest("1.2.8", "Persi-1.2.8-arm64.zip"),
      zip: "Persi-1.2.8-arm64.zip",
    },
    // An Intel build only.
    {
      tag: "v1.2.6",
      prerelease: true,
      manifest: manifest("1.2.6", "Persi-1.2.6-x64.zip"),
      zip: "Persi-1.2.6-x64.zip",
    },
  ];

  effectIt.effect("passes broken pre-releases by for the next release this Mac can take", () => {
    const fetchImpl = listing([
      ...brokenPrereleases,
      {
        tag: "v1.2.5",
        prerelease: true,
        manifest: manifest("1.2.5", "Persi-1.2.5-arm64.zip"),
        zip: "Persi-1.2.5-arm64.zip",
      },
      {
        tag: "v1.2.4",
        prerelease: false,
        manifest: manifest("1.2.4", "Persi-1.2.4-arm64.zip"),
        zip: "Persi-1.2.4-arm64.zip",
      },
    ]);
    return Effect.scoped(
      Effect.gen(function* () {
        const off = swapUpdater(fetchImpl);
        expect(yield* found(off)).toEqual(["1.2.4"]);
        const on = swapUpdater(fetchImpl);
        yield* on.setIncludePrereleases(true);
        expect(yield* found(on)).toEqual(["1.2.5"]);
      }),
    );
  });

  effectIt.effect("passes by a pre-release whose zip is still uploading", () => {
    const updater = swapUpdater(
      listing([
        {
          tag: "v1.2.6",
          prerelease: true,
          manifest: manifest("1.2.6", "Persi-1.2.6-arm64.zip"),
          zip: "Persi-1.2.6-arm64.zip",
          zipState: "open",
        },
        {
          tag: "v1.2.5",
          prerelease: true,
          manifest: manifest("1.2.5", "Persi-1.2.5-arm64.zip"),
          zip: "Persi-1.2.5-arm64.zip",
        },
      ]),
    );
    return Effect.scoped(
      Effect.gen(function* () {
        yield* updater.setIncludePrereleases(true);
        expect(yield* found(updater)).toEqual(["1.2.5"]);
      }),
    );
  });

  effectIt.effect("reports up to date when only broken pre-releases are newer", () => {
    const updater = swapUpdater(listing(brokenPrereleases));
    return Effect.scoped(
      Effect.gen(function* () {
        yield* updater.setIncludePrereleases(true);
        expect(yield* found(updater)).toEqual([null]);
      }),
    );
  });

  effectIt.effect(
    "still fails the check for a promoted release without a build for this Mac",
    () => {
      const updater = swapUpdater(
        listing([
          {
            tag: "v1.2.4",
            prerelease: false,
            manifest: manifest("1.2.4", "Persi-1.2.4-x64.zip"),
            zip: "Persi-1.2.4-x64.zip",
          },
        ]),
      );
      return Effect.scoped(
        Effect.gen(function* () {
          yield* updater.setIncludePrereleases(true);
          const exit = yield* Effect.exit(found(updater));
          expect(Exit.isFailure(exit)).toBe(true);
        }),
      );
    },
  );

  effectIt.effect("forgets a found pre-release when the setting changes or it is dropped", () => {
    const fetchImpl = listing([
      {
        tag: "v1.2.5",
        prerelease: true,
        manifest: manifest("1.2.5", "Persi-1.2.5-arm64.zip"),
        zip: "Persi-1.2.5-arm64.zip",
      },
    ]);
    const noCandidate = (updater: ReturnType<typeof makeMacSwapUpdater>) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(updater.downloadUpdate);
        const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null;
        return (error as { cause?: Error } | null)?.cause?.message;
      });
    return Effect.scoped(
      Effect.gen(function* () {
        const switched = swapUpdater(fetchImpl);
        yield* switched.setIncludePrereleases(true);
        expect(yield* found(switched)).toEqual(["1.2.5"]);
        yield* switched.setIncludePrereleases(false);
        expect(yield* noCandidate(switched)).toBe("Check for updates before downloading.");

        const dropped = swapUpdater(fetchImpl);
        yield* dropped.setIncludePrereleases(true);
        expect(yield* found(dropped)).toEqual(["1.2.5"]);
        yield* dropped.discardDownload("1.2.5");
        expect(yield* noCandidate(dropped)).toBe("Check for updates before downloading.");
      }),
    );
  });
});

describe("makeMacSwapUpdater pagination", () => {
  const manifest = (version: string, zip: string) =>
    `version: ${version}\nfiles:\n  - url: ${zip}\n    sha512: abc\n    size: 1\n`;

  const swapUpdater = (fetchImpl: typeof fetch, currentVersion = "1.2.3") => {
    const dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "studio-swap-pagination-"));
    scratch.push(dir);
    return makeMacSwapUpdater({
      app: {
        getPath: () => dir,
        getVersion: () => currentVersion,
        quit: () => undefined,
        on: () => undefined as never,
      },
      fetch: fetchImpl,
      resolveToken: async () => null,
      arch: "arm64",
      execPath: Path.join(dir, "bin", "electron"),
      pid: 999_999,
    });
  };

  effectIt.effect("stops after page one when the newest release is already installed", () => {
    const base = "https://api.github.com/repos/o/up-to-date/releases?per_page=30";
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === base) {
        return new Response(
          JSON.stringify([
            {
              tag_name: "v1.2.3",
              prerelease: false,
              assets: [
                { id: 10, name: "latest-mac.yml", size: 80, state: "uploaded" },
                { id: 11, name: "Persi-1.2.3-arm64.zip", size: 1, state: "uploaded" },
              ],
            },
          ]),
          { status: 200, headers: { link: `<${base}&page=2>; rel="next"` } },
        );
      }
      return new Response(
        JSON.stringify([
          {
            tag_name: "v1.2.2",
            prerelease: false,
            assets: [{ id: 20, name: "latest-mac.yml", size: 80, state: "uploaded" }],
          },
        ]),
        { status: 200, headers: { link: `<${base}&page=3>; rel="next"` } },
      );
    }) as typeof fetch;

    const updater = swapUpdater(fetchImpl, "1.2.3");
    return Effect.scoped(
      Effect.gen(function* () {
        const events: Array<string | null> = [];
        yield* updater.on("update-available", (info: { version: string }) => {
          events.push(info.version);
        });
        yield* updater.on("update-not-available", () => {
          events.push(null);
        });
        yield* updater.setFeedURL({ provider: "github", owner: "o", repo: "up-to-date" } as never);
        yield* updater.checkForUpdates;
        expect(events).toEqual([null]);
        expect(calls).toEqual([base]);
      }),
    );
  });

  effectIt.effect(
    "walks past page one when newer releases lack latest-mac.yml and stops on a candidate",
    () => {
      const base = "https://api.github.com/repos/o/multi-page/releases?per_page=30";
      const page2 = `${base}&page=2`;
      const manifestBody = manifest("1.2.4", "Persi-1.2.4-arm64.zip");
      const releaseCalls: string[] = [];
      const fetchImpl = (async (input: string | URL) => {
        const url = String(input);
        if (url === base) {
          releaseCalls.push(url);
          return new Response(
            JSON.stringify([
              {
                tag_name: "v1.2.5",
                prerelease: false,
                assets: [{ id: 10, name: "latest.yml", size: 80, state: "uploaded" }],
              },
            ]),
            { status: 200, headers: { link: `<${page2}>; rel="next"` } },
          );
        }
        if (url === page2) {
          releaseCalls.push(url);
          return new Response(
            JSON.stringify([
              {
                tag_name: "v1.2.4",
                prerelease: false,
                assets: [
                  { id: 20, name: "latest-mac.yml", size: manifestBody.length, state: "uploaded" },
                  { id: 21, name: "Persi-1.2.4-arm64.zip", size: 1, state: "uploaded" },
                ],
              },
            ]),
            { status: 200, headers: { link: `<${base}&page=3>; rel="next"` } },
          );
        }
        if (url.endsWith("/20")) return new Response(manifestBody, { status: 200 });
        return new Response(null, { status: 404 });
      }) as typeof fetch;

      const updater = swapUpdater(fetchImpl, "1.2.3");
      return Effect.scoped(
        Effect.gen(function* () {
          const events: Array<string | null> = [];
          yield* updater.on("update-available", (info: { version: string }) => {
            events.push(info.version);
          });
          yield* updater.on("update-not-available", () => {
            events.push(null);
          });
          yield* updater.setFeedURL({
            provider: "github",
            owner: "o",
            repo: "multi-page",
          } as never);
          yield* updater.checkForUpdates;
          expect(events).toEqual(["1.2.4"]);
          expect(releaseCalls).toEqual([base, page2]);
        }),
      );
    },
  );
});
