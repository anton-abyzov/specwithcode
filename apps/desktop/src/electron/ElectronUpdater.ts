import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { app as electronApp, autoUpdater as nativeUpdater } from "electron";
import { autoUpdater } from "electron-updater";

import {
  pathExists,
  readRunningExecutableLink,
  relaunchIntoReplacedInstall,
} from "../updates/replacedInstall.ts";
import { startUpdateRelaunchGuard } from "../updates/macUpdateRelaunchGuard.ts";
import { downloadVersion } from "../updates/pendingAppUpdate.ts";
import {
  type DebUpdaterInstall,
  isDebInstall,
  unattendedDebInstallReadiness,
  useSignedDebInstall,
} from "../updates/signedDebInstall.ts";

type AutoUpdater = typeof autoUpdater;

export type ElectronUpdaterFeedUrl = Parameters<AutoUpdater["setFeedURL"]>[0];

export class ElectronUpdaterCheckForUpdatesError extends Schema.TaggedError<ElectronUpdaterCheckForUpdatesError>()(
  "ElectronUpdaterCheckForUpdatesError",
  {
    channel: Schema.NullOr(Schema.String),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Electron updater failed to check for updates on channel ${this.channel ?? "default"}.`;
  }
}

export class ElectronUpdaterDownloadUpdateError extends Schema.TaggedError<ElectronUpdaterDownloadUpdateError>()(
  "ElectronUpdaterDownloadUpdateError",
  {
    channel: Schema.NullOr(Schema.String),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Electron updater failed to download the update on channel ${this.channel ?? "default"}.`;
  }
}

export class ElectronUpdaterQuitAndInstallError extends Schema.TaggedError<ElectronUpdaterQuitAndInstallError>()(
  "ElectronUpdaterQuitAndInstallError",
  {
    channel: Schema.NullOr(Schema.String),
    isSilent: Schema.Boolean,
    isForceRunAfter: Schema.Boolean,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Electron updater failed to quit and install the update on channel ${this.channel ?? "default"} (silent: ${this.isSilent}, force run after: ${this.isForceRunAfter}).`;
  }
}

export const ElectronUpdaterError = Schema.Union([
  ElectronUpdaterCheckForUpdatesError,
  ElectronUpdaterDownloadUpdateError,
  ElectronUpdaterQuitAndInstallError,
]);
export type ElectronUpdaterError = typeof ElectronUpdaterError.Type;

export class ElectronUpdater extends Context.Service<
  ElectronUpdater,
  {
    readonly setFeedURL: (options: ElectronUpdaterFeedUrl) => Effect.Effect<void>;
    readonly setAutoDownload: (value: boolean) => Effect.Effect<void>;
    readonly setAutoInstallOnAppQuit: (value: boolean) => Effect.Effect<void>;
    readonly setChannel: (channel: string) => Effect.Effect<void>;
    readonly setAllowPrerelease: (value: boolean) => Effect.Effect<void>;
    readonly allowDowngrade: Effect.Effect<boolean>;
    readonly setAllowDowngrade: (value: boolean) => Effect.Effect<void>;
    readonly setFullChangelog: (value: boolean) => Effect.Effect<void>;
    readonly setDisableDifferentialDownload: (value: boolean) => Effect.Effect<void>;
    /**
     * This machine's "Include pre-releases" setting. The unsigned-Mac swap updater picks releases
     * itself and needs it; electron-updater is pointed at a pre-release through its feed
     * (platformFeed.ts) and ignores it.
     */
    readonly setIncludePrereleases: (value: boolean) => Effect.Effect<void>;
    /**
     * Forgets a download of `version` that has not started installing, so neither a quit nor a
     * restart installs it: a pre-release dropped after "Include pre-releases" was turned off.
     * Anything else downloaded stays.
     */
    readonly discardDownload: (version: string) => Effect.Effect<void>;
    /**
     * True on a signed Mac when `version` went to Squirrel.Mac with install-on-quit set: Squirrel
     * staged it, or is staging it, and installs it on any quit. Turning install-on-quit off and
     * discardDownload do not undo that, so such a download cannot be dropped. Always false
     * elsewhere, where the install reads the download and the flag at quit.
     */
    readonly installsOnAnyQuit: (version: string) => Effect.Effect<boolean>;
    readonly checkForUpdates: Effect.Effect<void, ElectronUpdaterCheckForUpdatesError>;
    readonly downloadUpdate: Effect.Effect<void, ElectronUpdaterDownloadUpdateError>;
    /**
     * False while Squirrel.Mac has not staged the latest download (it stages
     * one only when the download finishes with install-on-quit set). Then
     * quitAndInstall does not quit: it leaves a listener that quits whenever
     * a later staging finishes, or only waits when the flag is set.
     */
    readonly installReady: Effect.Effect<boolean>;
    /**
     * True only on a .deb install whose downloaded update can go in through the
     * signed pkexec helper with nobody there to authenticate: the helper is
     * installed, the download has its signature and polkit allows this process
     * the action. Anything else may open a password dialog.
     */
    readonly silentInstallReady: Effect.Effect<boolean>;
    readonly quitAndInstall: (options: {
      readonly isSilent: boolean;
      readonly isForceRunAfter: boolean;
    }) => Effect.Effect<void, ElectronUpdaterQuitAndInstallError>;
    readonly on: <Args extends ReadonlyArray<unknown>>(
      eventName: string,
      listener: (...args: Args) => void,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@specweave-studio/desktop/electron/ElectronUpdater") {}

interface DownloadedUpdateInfo {
  readonly version?: unknown;
}

/**
 * electron-updater reuses a download this process made only when the whole
 * release record from the latest check deep-equals the one it downloaded,
 * and otherwise fetches the file again without looking at its cache. With a
 * token the github provider's record carries every asset's download_count,
 * which that very download raises, so each later download (the restage once
 * the service caught up, the install's own staging) fetched the full bundle
 * again: 6 s on M4 after the service was verified. Dropping the record sends
 * electron-updater to its cache check instead, which accepts the cached file
 * only when its sha512 matches the release's.
 */
export function forgetDownloadRecord(updater: unknown): void {
  const helper = (updater as { downloadedUpdateHelper?: unknown }).downloadedUpdateHelper;
  if (typeof helper === "object" && helper !== null && "versionInfo" in helper) {
    (helper as { versionInfo: unknown }).versionInfo = null;
  }
}

/**
 * Clears electron-updater's record of its download when that download is `version`, which also
 * empties its pending/ folder: its install (on quit or quitAndInstall) then finds no file. True
 * when it cleared one.
 */
export async function discardDownloadedFile(updater: unknown, version: string): Promise<boolean> {
  const helper = (updater as { downloadedUpdateHelper?: unknown }).downloadedUpdateHelper;
  if (typeof helper !== "object" || helper === null) return false;
  const { downloadedFileInfo, file, clear } = helper as {
    readonly downloadedFileInfo?: { readonly fileName?: unknown } | null;
    readonly file?: unknown;
    readonly clear?: unknown;
  };
  const names = [downloadedFileInfo?.fileName, typeof file === "string" ? file : undefined];
  const downloaded = names.some(
    (name) =>
      typeof name === "string" && downloadVersion(name.split(/[\\/]/).at(-1) ?? "") === version,
  );
  if (!downloaded || typeof clear !== "function") return false;
  await (clear as () => Promise<void>).call(helper);
  return true;
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const platform = yield* HostProcessPlatform;
  const debInstall = platform === "linux" && isDebInstall(process.resourcesPath);
  if (debInstall) useSignedDebInstall(autoUpdater as unknown as DebUpdaterInstall);
  // Squirrel.Mac's staging, from public events instead of MacUpdater's
  // private squirrelDownloadedUpdate (set once, never reset, so it stays true
  // for an older bundle): electron-updater's update-downloaded names the
  // version it hands Squirrel, Electron's own update-downloaded says Squirrel
  // staged what it was handed. Other platforms install from the download.
  let downloadedVersion: string | null = null;
  let stagedVersion: string | null = null;
  // The version MacUpdater hands Squirrel: it does so right after this event, in the same tick,
  // when install-on-quit is set (MacUpdater.updateDownloaded), so the flag read here is the one
  // it acts on.
  let handedVersion: string | null = null;
  let tracking = false;
  const trackStaging = () => {
    if (tracking || platform !== "darwin") return;
    tracking = true;
    autoUpdater.on("update-downloaded", (info: DownloadedUpdateInfo) => {
      downloadedVersion = typeof info?.version === "string" ? info.version : null;
      if (autoUpdater.autoInstallOnAppQuit) handedVersion = downloadedVersion;
    });
    nativeUpdater.on("update-downloaded", () => {
      stagedVersion = downloadedVersion;
    });
  };
  return makeService(
    trackStaging,
    () =>
      platform !== "darwin" || (downloadedVersion !== null && stagedVersion === downloadedVersion),
    () => debInstall && silentDebInstallReady(autoUpdater),
    (version) => platform === "darwin" && (stagedVersion === version || handedVersion === version),
  );
});

/** Whether the .deb electron-updater downloaded installs through the helper without a prompt. */
export function silentDebInstallReady(
  updater: unknown,
  readiness: typeof unattendedDebInstallReadiness = unattendedDebInstallReadiness,
): boolean {
  const file = (updater as Partial<DebUpdaterInstall>).downloadedUpdateHelper?.file;
  return typeof file === "string" && readiness(file) === "ready";
}

// Squirrel.Mac cannot relaunch an update that renamed the bundle; a guard
// opens the installed app if it is not back after a grace period. The install
// goes ahead whatever happens to the guard.
const startRelaunchGuard = (isForceRunAfter: boolean): void => {
  try {
    startUpdateRelaunchGuard({
      platform: HostProcessPlatform.defaultValue(),
      isPackaged: electronApp.isPackaged,
      execPath: process.execPath,
      isForceRunAfter,
      pid: process.pid,
      workDir: electronApp.getPath("userData"),
    });
  } catch {
    // Without the guard the install still runs; only a broken relaunch stays unrepaired.
  }
};

const makeService = (
  trackStaging: () => void,
  installReady: () => boolean,
  silentInstallReady: () => boolean,
  installsOnAnyQuit: (version: string) => boolean,
) =>
  ElectronUpdater.of({
    setFeedURL: (options) =>
      Effect.suspend(() => {
        autoUpdater.setFeedURL(options);
        return Effect.void;
      }),
    setAutoDownload: (value) =>
      Effect.suspend(() => {
        autoUpdater.autoDownload = value;
        return Effect.void;
      }),
    setAutoInstallOnAppQuit: (value) =>
      Effect.suspend(() => {
        autoUpdater.autoInstallOnAppQuit = value;
        return Effect.void;
      }),
    setChannel: (channel) =>
      Effect.suspend(() => {
        autoUpdater.channel = channel;
        return Effect.void;
      }),
    setAllowPrerelease: (value) =>
      Effect.suspend(() => {
        autoUpdater.allowPrerelease = value;
        return Effect.void;
      }),
    allowDowngrade: Effect.sync(() => autoUpdater.allowDowngrade),
    setAllowDowngrade: (value) =>
      Effect.suspend(() => {
        autoUpdater.allowDowngrade = value;
        return Effect.void;
      }),
    setFullChangelog: (value) =>
      Effect.suspend(() => {
        autoUpdater.fullChangelog = value;
        return Effect.void;
      }),
    setDisableDifferentialDownload: (value) =>
      Effect.suspend(() => {
        autoUpdater.disableDifferentialDownload = value;
        return Effect.void;
      }),
    // Selection lives in platformFeed.ts, which pins the feed to a pre-release; with a fixed
    // `latest` channel electron-updater's own allowPrerelease would find no release at all.
    setIncludePrereleases: () => Effect.void,
    discardDownload: (version) =>
      Effect.promise(() => discardDownloadedFile(autoUpdater, version).catch(() => false)).pipe(
        Effect.asVoid,
      ),
    installsOnAnyQuit: (version) => Effect.sync(() => installsOnAnyQuit(version)),
    checkForUpdates: Effect.suspend(() => {
      const channel = autoUpdater.channel;
      return Effect.tryPromise({
        try: () => autoUpdater.checkForUpdates(),
        catch: (cause) => new ElectronUpdaterCheckForUpdatesError({ channel, cause }),
      }).pipe(Effect.asVoid);
    }),
    downloadUpdate: Effect.suspend(() => {
      // Every handover to Squirrel follows a download, so tracking starts here.
      trackStaging();
      forgetDownloadRecord(autoUpdater);
      const channel = autoUpdater.channel;
      return Effect.tryPromise({
        try: () => autoUpdater.downloadUpdate(),
        catch: (cause) => new ElectronUpdaterDownloadUpdateError({ channel, cause }),
      }).pipe(Effect.asVoid);
    }),
    installReady: Effect.sync(installReady),
    silentInstallReady: Effect.sync(silentInstallReady),
    quitAndInstall: ({ isSilent, isForceRunAfter }) =>
      Effect.suspend(() => {
        const channel = autoUpdater.channel;
        return Effect.try({
          try: () => {
            const relaunched = relaunchIntoReplacedInstall({
              executableLink: readRunningExecutableLink(),
              execPath: process.execPath,
              fileExists: pathExists,
              relaunch: () => {
                // Without this the quit below would run the updater's install anyway.
                autoUpdater.autoInstallOnAppQuit = false;
                electronApp.relaunch({
                  execPath: process.execPath,
                  args: process.argv.slice(1),
                });
                nativeUpdater.emit("before-quit-for-update");
                electronApp.quit();
              },
            });
            if (!relaunched) {
              autoUpdater.quitAndInstall(isSilent, isForceRunAfter);
              // Only once the install was handed over; it throws before quitting otherwise.
              startRelaunchGuard(isForceRunAfter);
            }
          },
          catch: (cause) =>
            new ElectronUpdaterQuitAndInstallError({
              channel,
              isSilent,
              isForceRunAfter,
              cause,
            }),
        });
      }),
    on: (eventName, listener) => {
      const eventTarget = autoUpdater as unknown as {
        on: (eventName: string, listener: (...args: Array<unknown>) => void) => void;
        removeListener: (eventName: string, listener: (...args: Array<unknown>) => void) => void;
      };
      const untypedListener = listener as unknown as (...args: Array<unknown>) => void;
      return Effect.acquireRelease(
        Effect.sync(() => {
          eventTarget.on(eventName, untypedListener);
        }),
        () =>
          Effect.sync(() => {
            eventTarget.removeListener(eventName, untypedListener);
          }),
      ).pipe(Effect.asVoid);
    },
  });

export const layer = Layer.effect(ElectronUpdater, make);
