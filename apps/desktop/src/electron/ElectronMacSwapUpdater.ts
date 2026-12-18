import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EventEmitter } from "node:events";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Electron updater events consume Node filesystem and stream handles for atomic bundle staging.
import * as FS from "node:fs";
import * as OS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Electron updater events consume Node filesystem and stream handles for atomic bundle staging.
import * as Path from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Electron updater events consume Node filesystem and stream handles for atomic bundle staging.
import { Readable, Transform } from "node:stream";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Electron updater events consume Node filesystem and stream handles for atomic bundle staging.
import { pipeline } from "node:stream/promises";

import {
  fetchReleases,
  GitHubFeedError,
  hasReleaseAtOrBelow,
  isPlainAssetName,
  macUpdateManifestName,
  openReleaseAsset,
  parseUpdateManifest,
  isUnpromotedRelease,
  selectMacZip,
  selectReleaseCandidates,
  type GitHubFeed,
  type GitHubReleaseAsset,
  type SelectedRelease,
  type UpdateManifestFile,
} from "../updates/githubReleaseFeed.ts";
import {
  assertReplaceable,
  readBundleIdentity,
  removeTree,
  resolveRunningAppBundle,
  sha512Base64,
  startDetachedSwap,
  unpackAppZip,
} from "../updates/macSwapInstall.ts";
import { resolveSwapTarget } from "../updates/macBundleName.ts";
import { isProductReleaseRepository } from "../updates/releaseRepository.ts";
import { retainedRunAppVersion } from "../updates/runFollowUp.ts";
import { updateTokenResolver } from "../updates/updateToken.ts";
import {
  ElectronUpdater,
  ElectronUpdaterCheckForUpdatesError,
  ElectronUpdaterDownloadUpdateError,
  ElectronUpdaterQuitAndInstallError,
  type ElectronUpdaterFeedUrl,
} from "./ElectronUpdater.ts";

/**
 * Whether this build installs updates with the bundle swap instead of
 * Squirrel.Mac. The build stamps `studioBuild.signed` into the app's
 * package.json; anything not stamped as signed is treated as unsigned.
 */
export function shouldUseMacSwapUpdater(
  platform: NodeJS.Platform = process.platform,
  readAppPackageJson: () => string | null = () => {
    try {
      return FS.readFileSync(Path.join(Electron.app.getAppPath(), "package.json"), "utf8");
    } catch {
      return null;
    }
  },
): boolean {
  if (platform !== "darwin") return false;
  const raw = readAppPackageJson();
  if (raw === null) return true;
  try {
    const parsed = JSON.parse(raw) as { studioBuild?: { signed?: unknown } };
    return parsed.studioBuild?.signed !== true;
  } catch {
    return true;
  }
}

interface Candidate {
  readonly version: string;
  readonly releaseNotes: string | null;
  readonly zip: UpdateManifestFile;
  readonly zipAsset: GitHubReleaseAsset;
  /** The repository that listed the release; its asset ids mean nothing in another one. */
  readonly feedBase: FeedBase;
}

/**
 * Written into staged.noindex only after a download unpacked and passed its
 * identity checks. A staged copy without it (an unpack cut short by a quit or
 * a crash) is never adopted after a restart.
 */
export const STAGED_COMPLETE_FILE = ".complete";

async function readStagedComplete(stagedDir: string): Promise<string | null> {
  try {
    const raw: unknown = JSON.parse(
      await FS.promises.readFile(Path.join(stagedDir, STAGED_COMPLETE_FILE), "utf8"),
    );
    const version = (raw as { version?: unknown } | null)?.version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

interface Pending {
  readonly version: string;
  readonly stagedBundle: string;
  readonly releaseNotes: string | null;
}

type FeedBase = Omit<GitHubFeed, "token"> & {
  readonly token: string | null | undefined;
};

// platformFeed.ts points a check at one release's downloads when GitHub's Latest release lacks
// this platform's manifest. The swap updater lists the releases itself and picks the newest with
// latest-mac.yml, so only the repository matters.
const RELEASE_DOWNLOAD_URL =
  /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/[^/]+\/?$/;

function readFeed(options: ElectronUpdaterFeedUrl): FeedBase {
  const record = options as unknown as Record<string, unknown>;
  const download =
    record.provider === "generic" && typeof record.url === "string"
      ? RELEASE_DOWNLOAD_URL.exec(record.url)
      : null;
  if (download?.[1] !== undefined && download[2] !== undefined) {
    return {
      owner: decodeURIComponent(download[1]),
      repo: decodeURIComponent(download[2]),
      token: null,
    };
  }
  if (
    record.provider !== "github" ||
    typeof record.owner !== "string" ||
    typeof record.repo !== "string"
  ) {
    throw new Error("The macOS update installer only reads GitHub release feeds.");
  }
  return {
    owner: record.owner,
    repo: record.repo,
    token: typeof record.token === "string" ? record.token : undefined,
    ...(typeof record.apiUrl === "string" ? { apiUrl: record.apiUrl } : {}),
  };
}

export function makeMacSwapUpdater(
  deps: {
    readonly app?: Pick<Electron.App, "getPath" | "getVersion" | "quit" | "on">;
    readonly fetch?: typeof fetch;
    readonly resolveToken?: () => Promise<string | null>;
    readonly arch?: string;
    readonly execPath?: string;
    readonly pid?: number;
    /**
     * The app release an Update now run is installing (updates/run-app.json),
     * whose staged copy survives a restart instead of being cleared as a
     * leftover. Null when no run names one.
     */
    readonly retainedVersion?: () => string | null;
  } = {},
): ElectronUpdater["Service"] {
  const app = deps.app ?? Electron.app;
  const fetchImpl = deps.fetch ?? fetch;
  const resolveToken = deps.resolveToken ?? updateTokenResolver.resolve;
  const arch = deps.arch ?? process.arch;
  const execPath = deps.execPath ?? process.execPath;
  const pid = deps.pid ?? process.pid;
  const events = new EventEmitter();
  // An updater error with no listener would throw from emit.
  events.on("error", () => undefined);

  let feedBase: ReturnType<typeof readFeed> | null = null;
  let channel = "latest";
  let allowPrerelease = false;
  let allowDowngrade = false;
  let includePrereleases = false;
  let autoInstallOnAppQuit = false;
  let candidate: Candidate | null = null;
  // The manifest of a release never changes, so it is read once per asset. Several are kept: a
  // check that passes a broken pre-release by reads that one's again otherwise.
  const manifestCache = new Map<number, string>();
  let pending: Pending | null = null;
  let installStarted = false;

  const workDir = () => Path.join(app.getPath("userData"), "pending-update");

  // A staged copy of the release an update run is installing is kept, when it
  // is this app and that release; it becomes the pending update.
  const keepRetained = async (): Promise<boolean> => {
    const version = deps.retainedVersion?.() ?? null;
    if (version === null) return false;
    const stagedDir = Path.join(workDir(), "staged.noindex");
    if ((await readStagedComplete(stagedDir)) !== version) return false;
    const apps = (await FS.promises.readdir(stagedDir)).filter((name) => name.endsWith(".app"));
    if (apps.length !== 1 || apps[0] === undefined) return false;
    const stagedBundle = Path.join(stagedDir, apps[0]);
    const current = resolveRunningAppBundle(execPath);
    const [staged, running] = await Promise.all([
      readBundleIdentity(stagedBundle),
      current === null ? Promise.resolve(null) : readBundleIdentity(current),
    ]);
    if (staged.version !== version) return false;
    if (running !== null && staged.bundleId !== running.bundleId) return false;
    for (const name of await FS.promises.readdir(workDir())) {
      if (name !== "staged.noindex") await removeTree(Path.join(workDir(), name));
    }
    pending = { version, stagedBundle, releaseNotes: null };
    return true;
  };

  // Leftovers from an earlier run belong to an update that either installed
  // or was abandoned; the in-memory state is the only source of truth, except
  // for a copy an update run keeps. Downloads wait for it so the cleanup
  // cannot delete a fresh download.
  const leftoversRemoved = keepRetained()
    .catch(() => false)
    .then((kept) => (kept ? undefined : removeTree(workDir())))
    .catch(() => undefined);

  const feedFor = async (base: FeedBase | null): Promise<GitHubFeed> => {
    if (base === null) throw new Error("No update feed is configured.");
    // The product's own release repository is public: no token, so a revoked `gh` login that
    // `gh auth token` still prints cannot fail the check with 401.
    if (isProductReleaseRepository(base)) return { ...base, token: null };
    // null means the feed was built to send no token (platformFeed.ts reads the list anonymously);
    // only a feed that never said asks the `gh` login.
    const token = base.token === undefined ? await resolveToken() : base.token;
    return { ...base, token: token ?? null };
  };

  const startSwap = (relaunch: boolean) => {
    if (pending === null) throw new Error("No downloaded update is ready to install.");
    const current = resolveRunningAppBundle(execPath);
    if (current === null) throw new Error("Persi is not running from an app bundle.");
    assertReplaceable(current);
    FS.mkdirSync(workDir(), { recursive: true, mode: 0o700 });
    startDetachedSwap({
      scriptPath: Path.join(workDir(), "swap.sh"),
      pid,
      currentBundle: current,
      stagedBundle: pending.stagedBundle,
      relaunch,
      // An install still named after an earlier release moves to the new name.
      targetBundle: resolveSwapTarget(current, pending.stagedBundle),
    });
    installStarted = true;
  };

  app.on("will-quit", () => {
    if (!autoInstallOnAppQuit || pending === null || installStarted) return;
    try {
      startSwap(false);
    } catch (error) {
      // @effect-diagnostics-next-line globalConsole:off -- will-quit logging must complete synchronously after the Effect runtime shuts down.
      console.warn("[desktop-updater] could not install the update on quit", error);
    }
  });

  // The build this Mac takes from `selected`, or why it has none.
  const readCandidate = async (
    feed: GitHubFeed,
    selected: SelectedRelease,
    checkedFeedBase: FeedBase,
  ): Promise<Candidate | string> => {
    const manifestId = selected.manifestAsset.id;
    let text = manifestCache.get(manifestId);
    if (text === undefined) {
      const manifestResponse = await openReleaseAsset(feed, manifestId, fetchImpl);
      text = await manifestResponse.text();
      manifestCache.set(manifestId, text);
    }
    const manifest = parseUpdateManifest(text);
    if (manifest === null || manifest.version !== selected.version) {
      return `Release ${selected.release.tagName} has an unreadable ${selected.manifestAsset.name}.`;
    }
    const zip = selectMacZip(manifest, arch);
    const zipAsset =
      zip === null ? undefined : selected.release.assets.find((asset) => asset.name === zip.url);
    // A pre-release's zip may still be uploading; the check tries the next release then.
    const uploading =
      zipAsset !== undefined &&
      (zipAsset.state ?? "uploaded") !== "uploaded" &&
      isUnpromotedRelease(selected.release, selected.version);
    if (zip === null || zipAsset === undefined || uploading || !isPlainAssetName(zip.url)) {
      return `Release ${selected.release.tagName} has no app build for this Mac (${arch}).`;
    }
    return {
      version: selected.version,
      releaseNotes: selected.release.body,
      zip,
      zipAsset,
      feedBase: checkedFeedBase,
    };
  };

  const check = async () => {
    events.emit("checking-for-update");
    const checkedFeedBase = feedBase;
    const feed = await feedFor(checkedFeedBase);
    const manifestName = macUpdateManifestName(channel);
    const currentVersion = app.getVersion();
    const releases = await fetchReleases(feed, fetchImpl, {
      stopWhen: (list) =>
        selectReleaseCandidates({
          releases: list,
          currentVersion,
          allowPrerelease,
          includePrereleases,
          manifestName,
        }).length > 0 || hasReleaseAtOrBelow(list, currentVersion),
    });
    const candidates = selectReleaseCandidates({
      releases,
      currentVersion,
      allowPrerelease,
      includePrereleases,
      manifestName,
    });
    // Only the manifests this check may still read stay cached.
    const listed = new Set(candidates.map((selected) => selected.manifestAsset.id));
    for (const id of manifestCache.keys()) if (!listed.has(id)) manifestCache.delete(id);
    for (const selected of candidates) {
      const found = await readCandidate(feed, selected, checkedFeedBase as FeedBase);
      if (typeof found === "string") {
        // A pre-release gets its files one at a time and may never get them all: the next
        // release is tried. A promoted release is complete, so a broken one is an error.
        if (isUnpromotedRelease(selected.release, selected.version)) continue;
        throw new Error(found);
      }
      candidate = found;
      events.emit("update-available", {
        version: found.version,
        releaseNotes: found.releaseNotes ?? undefined,
      });
      return;
    }
    candidate = null;
    events.emit("update-not-available");
  };

  const download = async () => {
    const target = candidate;
    if (target === null) throw new Error("Check for updates before downloading.");
    await leftoversRemoved;
    if (pending?.version === target.version) {
      events.emit("update-downloaded", {
        version: target.version,
        releaseNotes: target.releaseNotes ?? undefined,
      });
      return;
    }
    // The staged folder is about to be replaced, so an earlier download no
    // longer exists to install, even if this one fails.
    pending = null;
    const feed = await feedFor(target.feedBase);
    const dir = workDir();
    await FS.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const partPath = Path.join(dir, `${target.zip.url}.part`);
    const response = await openReleaseAsset(feed, target.zipAsset.id, fetchImpl);
    if (response.body === null) throw new Error("The update download was empty.");
    const total =
      Number.parseInt(response.headers.get("content-length") ?? "", 10) ||
      target.zip.size ||
      target.zipAsset.size ||
      0;
    let received = 0;
    let lastPercent = -1;
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (total > 0) {
          const percent = Math.min(100, (received / total) * 100);
          if (Math.floor(percent) !== lastPercent) {
            lastPercent = Math.floor(percent);
            events.emit("download-progress", { percent, transferred: received, total });
          }
        }
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body as unknown as import("node:stream/web").ReadableStream),
      progress,
      FS.createWriteStream(partPath, { mode: 0o600 }),
    );
    const digest = await sha512Base64(partPath);
    if (digest !== target.zip.sha512) {
      await FS.promises.rm(partPath, { force: true });
      throw new Error(
        "The downloaded update does not match the release checksum, so it was discarded.",
      );
    }
    // `.noindex` keeps Spotlight and Launch Services from listing the staged
    // copy as another installed app while it waits for the restart.
    const stagedBundle = await unpackAppZip(partPath, Path.join(dir, "staged.noindex"));
    await FS.promises.rm(partPath, { force: true });
    const current = resolveRunningAppBundle(execPath);
    const [staged, running] = await Promise.all([
      readBundleIdentity(stagedBundle),
      current === null ? Promise.resolve(null) : readBundleIdentity(current),
    ]);
    if (running !== null && staged.bundleId !== running.bundleId) {
      throw new Error("The downloaded app is not this app, so it was discarded.");
    }
    if (staged.version !== target.version) {
      throw new Error(
        `The downloaded app reports version ${staged.version ?? "unknown"}, not ${target.version}.`,
      );
    }
    await FS.promises.writeFile(
      Path.join(dir, "staged.noindex", STAGED_COMPLETE_FILE),
      `${JSON.stringify({ version: target.version, sha512: target.zip.sha512 })}\n`,
      { mode: 0o600 },
    );
    pending = { version: target.version, stagedBundle, releaseNotes: target.releaseNotes };
    events.emit("update-downloaded", {
      version: target.version,
      releaseNotes: target.releaseNotes ?? undefined,
    });
  };

  const fail = (error: unknown) => {
    events.emit("error", error instanceof Error ? error : new Error(String(error)));
    if (error instanceof GitHubFeedError && error.status === 401) {
      // A stale gh token: the next check asks gh again.
      void updateTokenResolver.invalidate();
    }
    throw error;
  };

  return ElectronUpdater.of({
    setFeedURL: (options) =>
      Effect.sync(() => {
        feedBase = readFeed(options);
      }),
    setAutoDownload: () => Effect.void,
    setAutoInstallOnAppQuit: (value) =>
      Effect.sync(() => {
        autoInstallOnAppQuit = value;
      }),
    setChannel: (value) =>
      Effect.sync(() => {
        channel = value;
      }),
    setAllowPrerelease: (value) =>
      Effect.sync(() => {
        allowPrerelease = value;
      }),
    allowDowngrade: Effect.sync(() => allowDowngrade),
    setAllowDowngrade: (value) =>
      Effect.sync(() => {
        allowDowngrade = value;
      }),
    setFullChangelog: () => Effect.void,
    setDisableDifferentialDownload: () => Effect.void,
    setIncludePrereleases: (value) =>
      Effect.sync(() => {
        // A release found under the other setting is not offered again without a check.
        if (value !== includePrereleases) candidate = null;
        includePrereleases = value;
      }),
    discardDownload: (version) =>
      Effect.promise(async () => {
        if (candidate?.version === version) candidate = null;
        if (installStarted || pending?.version !== version) return;
        pending = null;
        await leftoversRemoved;
        await removeTree(workDir()).catch(() => undefined);
      }),
    // The swap reads install-on-quit and its staged copy at quit, so nothing is committed before.
    installsOnAnyQuit: () => Effect.succeed(false),
    checkForUpdates: Effect.tryPromise({
      try: () => check().catch(fail),
      catch: (cause) => new ElectronUpdaterCheckForUpdatesError({ channel, cause }),
    }),
    downloadUpdate: Effect.tryPromise({
      try: () => download().catch(fail),
      catch: (cause) => new ElectronUpdaterDownloadUpdateError({ channel, cause }),
    }),
    // The swap installs from its own staged copy, and refuses loudly without one.
    installReady: Effect.succeed(true),
    silentInstallReady: Effect.succeed(false),
    quitAndInstall: ({ isSilent, isForceRunAfter }) =>
      Effect.try({
        try: () => {
          startSwap(true);
          app.quit();
        },
        catch: (cause) =>
          new ElectronUpdaterQuitAndInstallError({ channel, isSilent, isForceRunAfter, cause }),
      }),
    on: (eventName, listener) => {
      const untyped = listener as unknown as (...args: Array<unknown>) => void;
      return Effect.acquireRelease(
        Effect.sync(() => {
          events.on(eventName, untyped);
        }),
        () =>
          Effect.sync(() => {
            events.removeListener(eventName, untyped);
          }),
      ).pipe(Effect.asVoid);
    },
  });
}

export const layer = Layer.sync(ElectronUpdater, () =>
  makeMacSwapUpdater({
    retainedVersion: () =>
      retainedRunAppVersion(OS.homedir(), Electron.app.getVersion(), (path) => {
        try {
          return FS.readFileSync(path, "utf8");
        } catch {
          return null;
        }
      }),
  }),
);
