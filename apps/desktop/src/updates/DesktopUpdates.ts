import {
  DESKTOP_UPDATE_RESTART_MARKER_FILE,
  type DesktopRuntimeInfo,
  type DesktopUpdateActionResult,
  type DesktopUpdateRefusalReason,
  type DesktopUpdateChannel,
  type DesktopUpdateCheckResult,
  type DesktopUpdateInstallFailure,
  type DesktopUpdateState,
} from "@specweave-studio/contracts";
import {
  diagnoseInstallAttempt,
  INSTALL_ATTEMPT_FILE,
  INSTALL_FAILURE_FILE,
  investigateInstallAttempt,
  parseInstallAttempt,
  parseInstallFailure,
  serializeInstallRecord,
  versionReached,
} from "./installAttempt.ts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopObservability from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { type LocalServiceProbe, makeAppActivationControl } from "./appActivationControl.ts";
import { APP_INSTALL_APPLY_MS } from "./appFollowUp.ts";
import {
  describeUpdaterCause,
  DesktopUpdateActionInProgressError,
  DesktopUpdateChannelPersistenceError,
  type DesktopUpdateConfigureError,
  DesktopUpdateEventHandlingError,
  DesktopUpdatePollerError,
  DesktopUpdaterReportedError,
  isTokenRejection,
  updaterFailureDetail,
  updaterFailureReason,
  type DesktopUpdateSetChannelError,
  DesktopUpdateUnexpectedActionError,
} from "./desktopUpdateErrors.ts";
import {
  isDowngrade,
  isNewerRelease,
  newestRelease,
  readPendingAppDownload,
  removeAppDownloadOf,
  removeInstalledAppDownload,
  updaterCacheDir,
} from "./pendingAppUpdate.ts";
import { readIncludePrereleasesAt } from "./prereleaseSetting.ts";
import { versionFromTag } from "./githubReleaseFeed.ts";
import { teamRulesUpdateFeedReason } from "@specweave-studio/shared/teamRules";
import { readTeamRulesUpdatePolicy } from "./teamRulesUpdates.ts";
import { getAutoUpdateDisabledReason, isUpstreamUpdateFeed } from "./updateFeedGate.ts";
import { normalizeDesktopUpdateReleaseNotes } from "./releaseNotes.ts";
import { runningInstallReplaced } from "./replacedInstall.ts";
import { markRestartStep, markRestartStepFromNow } from "./restartTrace.ts";
import {
  resolveDefaultDesktopUpdateChannel,
  resolveDesktopUpdateChannel,
} from "./updateChannels.ts";
import {
  describeUpdateNotice,
  type DesktopUpdateNotice,
  DesktopUpdateNotifier,
} from "./updateNotices.ts";
import { buildUpdateFeed, UpdateFeedSource } from "./updateFeedSource.ts";
import {
  createInitialDesktopUpdateState,
  reduceDesktopUpdateStateOnCheckFailure,
  reduceDesktopUpdateStateOnCheckStart,
  reduceDesktopUpdateStateOnDownloadComplete,
  reduceDesktopUpdateStateOnDownloadFailure,
  reduceDesktopUpdateStateOnDownloadProgress,
  reduceDesktopUpdateStateOnDownloadStart,
  reduceDesktopUpdateStateOnInstallFailure,
  reduceDesktopUpdateStateOnNoUpdate,
  reduceDesktopUpdateStateOnUpdateAvailable,
} from "./updateMachine.ts";

const AUTO_UPDATE_STARTUP_DELAY = "15 seconds";
// The poller wakes this often and checks once the last successful check is
// older than STALE_CHECK_MIN_AGE_MS. Timers stop while the Mac sleeps, so a
// fixed hourly sleep could leave a new release unseen for hours; comparing
// wall-clock ages catches up on the first tick after a wake.
const AUTO_UPDATE_POLL_TICK = "1 minute";
const PREPARED_INSTALL_CHECK_WAIT = Duration.seconds(90);
// electron-updater's download promise can stay pending after it reported the
// download (seen after an error event at 100%), holding the updater; the
// download is given up after this long so the lock cannot stay taken.
const DOWNLOAD_STALL_LIMIT = Duration.minutes(30);
// Squirrel.Mac unpacks and checks the bundle after electron-updater hands it
// the download; an install waits this long for that before giving up.
const SQUIRREL_STAGE_WAIT_POLLS = 240;
const SQUIRREL_STAGE_POLL = Duration.millis(500);
const INSTALL_NOT_STAGED = "macOS did not prepare the update. Try restarting to update again.";
const INSTALL_DID_NOT_QUIT = "Persi did not restart to install the update.";
// A quitAndInstall that really quits starts the app's quit at once (Electron
// emits before-quit-for-update, then before-quit). No quit begun by then, it
// did nothing, as when Squirrel.Mac lost its staged bundle.
const INSTALL_QUIT_START_POLLS = 50;
const INSTALL_QUIT_START_POLL = Duration.millis(100); // 5 s in all
// A new release shows in the sidebar within this long. Ten minutes keeps a
// machine at six feed requests an hour, far below GitHub's limits, and also
// bounds re-checks on wake, unlock and window focus.
export const STALE_CHECK_MIN_AGE_MS = 10 * 60 * 1000;
// While checks keep failing (offline, feed errors), those re-checks still wait
// this long after the last attempt instead of firing on every focus.
const STALE_RETRY_MIN_AGE_MS = 5 * 60 * 1000;
// Opening Settings > App > General, where the version row is, checks when the last
// check is older than this, so the row never shows an old "Up to date".
export const SETTINGS_CHECK_MIN_AGE_MS = 60 * 1000;

export interface DesktopUpdateStaleCheckOptions {
  /** Check when the last successful check is older than this. */
  readonly minAgeMs?: number;
  /** After a failed check, wait this long after the attempt before trying again. */
  readonly retryMinAgeMs?: number;
}

export {
  describeUpdateNotice,
  type DesktopUpdateNotice,
  type DesktopUpdateNoticePoster,
  DesktopUpdateNotifier,
} from "./updateNotices.ts";
export { UpdateFeedSource, type UpdateFeedSourceShape } from "./updateFeedSource.ts";

type UpdateAction = "check" | "download" | "install" | "install-recovery" | "channel";

interface DesktopPreparedUpdateInstallResult extends DesktopUpdateActionResult {
  readonly failed: boolean;
}

const AppUpdateYmlConfig = Schema.Record(Schema.String, Schema.String);
type AppUpdateYmlConfig = typeof AppUpdateYmlConfig.Type;

const UpdateInfo = Schema.Struct({
  version: Schema.String,
  // Left unvalidated on purpose: a malformed release-notes payload must never
  // fail the decode and block the update state transition. The shape is
  // validated defensively in normalizeDesktopUpdateReleaseNotes.
  releaseNotes: Schema.optional(Schema.Unknown),
});

const DownloadProgressInfo = Schema.Struct({
  percent: Schema.Number,
});
const decodeAppUpdateYmlConfig = Schema.decodeUnknownEffect(AppUpdateYmlConfig);
const decodeUpdateInfo = Schema.decodeUnknownEffect(UpdateInfo);
const decodeDownloadProgressInfo = Schema.decodeUnknownEffect(DownloadProgressInfo);
const AnnouncedNotices = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeAnnouncedNotices = Schema.decodeEffect(AnnouncedNotices);
const encodeAnnouncedNotices = Schema.encodeEffect(AnnouncedNotices);

const currentIsoTimestamp = DateTime.now.pipe(Effect.map(DateTime.formatIso));

// Squirrel.Mac took this pre-release for install-on-quit before the setting went off.
const stagedPrereleaseNote = (version: string) =>
  `Persi ${version} is a pre-release that was already prepared to install, so it installs the next time Persi quits. Turning off pre-releases does not undo that.`;

export * from "./desktopUpdateErrors.ts";

export class DesktopUpdates extends Context.Service<
  DesktopUpdates,
  {
    readonly getState: Effect.Effect<DesktopUpdateState>;
    /** True while a check, download, install, or channel change holds the
        updater's single action reservation. */
    readonly isActionActive: Effect.Effect<boolean>;
    /** True only while an install owns the updater action reservation. */
    readonly isInstallActive: Effect.Effect<boolean>;
    /** Current state plus a stream of every later state change. */
    readonly subscribe: Effect.Effect<
      {
        readonly latest: DesktopUpdateState;
        readonly changes: Stream.Stream<DesktopUpdateState>;
      },
      never,
      Scope.Scope
    >;
    readonly emitState: Effect.Effect<void>;
    readonly disabledReason: Effect.Effect<Option.Option<string>>;
    readonly configure: Effect.Effect<void, DesktopUpdateConfigureError, Scope.Scope>;
    readonly setChannel: (
      channel: DesktopUpdateChannel,
    ) => Effect.Effect<DesktopUpdateState, DesktopUpdateSetChannelError>;
    readonly check: (reason: string) => Effect.Effect<DesktopUpdateCheckResult>;
    /**
     * Checks (and downloads in the background) when automatic checks are on
     * and the last successful check is older than 2 minutes (or
     * `options.minAgeMs`). For wake, unlock, window-focus and Settings triggers.
     */
    readonly checkIfStale: (
      reason: string,
      options?: DesktopUpdateStaleCheckOptions,
    ) => Effect.Effect<void>;
    readonly download: Effect.Effect<DesktopUpdateActionResult>;
    readonly install: Effect.Effect<DesktopUpdateActionResult>;
    readonly installPrepared: (
      expectedVersion: string,
      options?: {
        readonly serviceLacksRelease?: boolean;
        readonly beforeQuit?: Effect.Effect<boolean>;
        readonly afterFailure?: Effect.Effect<void>;
      },
    ) => Effect.Effect<DesktopPreparedUpdateInstallResult>;
    /** Re-reads the saved update preferences and applies them to the updater. */
    readonly applyPreferences: Effect.Effect<void>;
    /**
     * How to read the local service: the app swaps itself for a downloaded
     * release only once that service runs it (appActivationGate.ts). Without
     * a probe, or when it returns null, there is no service to wait for.
     */
    readonly registerLocalServiceProbe: (probe: LocalServiceProbe) => Effect.Effect<void>;
    /**
     * Where to read "Include pre-releases" when the app is attached to a
     * service on this computer: that service's settings file, null for none.
     * Undefined while it is not known yet (startup still looking for the
     * service): then no pre-release is taken and none is dropped.
     * Without it the app's own server settings are read.
     */
    readonly registerServerSettingsPath: (
      path: Effect.Effect<string | null | undefined>,
    ) => Effect.Effect<void>;
    /** Reads the local service again and applies the swap gate. */
    readonly refreshActivation: Effect.Effect<void>;
    /** The app release a live Update now run installs next, or null (appActivationControl.ts). */
    readonly stageForRun: (version: string | null) => Effect.Effect<void>;
    /**
     * The app release an Update now run installs after the service when its
     * window named none: what this launch's checks found, else a download an
     * earlier launch left in electron-updater's cache; never one the app
     * already runs. Asked before the first check, that check runs now instead
     * of after the startup delay.
     */
    readonly appTargetForRun: Effect.Effect<string | null>;
  }
>()("@specweave-studio/desktop/updates/DesktopUpdates") {}

const {
  logInfo: logUpdaterInfo,
  logWarning: logUpdaterWarning,
  logError: logUpdaterError,
} = DesktopObservability.makeComponentLogger("desktop-updater");

function parseAppUpdateYml(raw: string): Effect.Effect<Option.Option<AppUpdateYmlConfig>> {
  const entries: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const match = line.match(/^(\w+):\s*(.+)$/);
    if (match?.[1] && match[2]) {
      entries[match[1]] = match[2].trim();
    }
  }

  return decodeAppUpdateYmlConfig(entries).pipe(
    Effect.map((config) => (config.provider ? Option.some(config) : Option.none())),
    Effect.orElseSucceed(() => Option.none<AppUpdateYmlConfig>()),
  );
}

function createBaseUpdateState(
  channel: DesktopUpdateChannel,
  enabled: boolean,
  environment: DesktopEnvironment.DesktopEnvironment["Service"],
): DesktopUpdateState {
  return {
    ...createInitialDesktopUpdateState(environment.appVersion, environment.runtimeInfo, channel),
    enabled,
    status: enabled ? "idle" : "disabled",
    productionBuild: isProductionBuild(environment),
  };
}

// The same test the updater uses: a dev or unpackaged build never updates
// itself, whatever SPECWITHCODE_DISABLE_AUTO_UPDATE says.
function isProductionBuild(environment: DesktopEnvironment.DesktopEnvironment["Service"]): boolean {
  return !environment.isDevelopment && environment.isPackaged;
}

function getCanRetryFromState(state: DesktopUpdateState): boolean {
  return state.availableVersion !== null || state.downloadedVersion !== null;
}

function shouldBroadcastDownloadProgress(
  currentState: DesktopUpdateState,
  nextPercent: number,
): boolean {
  if (currentState.status !== "downloading") {
    return true;
  }

  const currentPercent = currentState.downloadPercent;
  if (currentPercent === null) {
    return true;
  }

  const previousStep = Math.floor(currentPercent / 10);
  const nextStep = Math.floor(nextPercent / 10);
  return nextStep !== previousStep || nextPercent === 100;
}

function isArm64HostRunningIntelBuild(runtimeInfo: DesktopRuntimeInfo): boolean {
  return runtimeInfo.hostArch === "arm64" && runtimeInfo.appArch === "x64";
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const config = yield* DesktopConfig.DesktopConfig;
  const pool = yield* DesktopBackendPool.DesktopBackendPool;
  const desktopState = yield* DesktopState.DesktopState;
  const electronUpdater = yield* ElectronUpdater.ElectronUpdater;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const postUpdateNotice = yield* DesktopUpdateNotifier;
  const feedSource = yield* UpdateFeedSource;
  // One notification per version and kind, kept across launches so a restart
  // does not announce the same version again.
  const announcedNoticesPath = environment.path.join(environment.stateDir, "update-notices.json");
  let announcedNotices: Set<string> | null = null;
  const loadAnnouncedNotices = Effect.gen(function* () {
    if (announcedNotices !== null) return announcedNotices;
    const keys = yield* fileSystem.readFileString(announcedNoticesPath, "utf-8").pipe(
      Effect.flatMap(decodeAnnouncedNotices),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
    announcedNotices = new Set(keys);
    return announcedNotices;
  });
  const rememberAnnouncedNotice = (notices: Set<string>, key: string) =>
    Effect.gen(function* () {
      notices.add(key);
      const recent = [...notices].slice(-20);
      yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
      yield* fileSystem.writeFileString(
        announcedNoticesPath,
        yield* encodeAnnouncedNotices(recent),
      );
    }).pipe(Effect.catch(() => logUpdaterWarning("Could not record a shown update notification.")));

  const appUpdateYmlConfigRef = yield* Ref.make<Option.Option<AppUpdateYmlConfig>>(Option.none());
  const activeUpdateActionRef = yield* Ref.make<Option.Option<UpdateAction>>(Option.none());
  const finishedUpdateActions = yield* PubSub.unbounded<UpdateAction>();
  const updaterConfiguredRef = yield* Ref.make(false);
  // Background work (automatic downloads) runs in the scope `configure` opened.
  const backgroundScopeRef = yield* Ref.make<Option.Option<Scope.Scope>>(Option.none());
  const lastLoggedDownloadMilestoneRef = yield* Ref.make(-1);
  // Only a check that reached the feed counts; a failed offline check must
  // not hold back the next wake or focus re-check.
  const lastSuccessfulCheckAtRef = yield* Ref.make<number | null>(null);
  const markCheckSucceeded = DateTime.now.pipe(
    Effect.flatMap((now) => Ref.set(lastSuccessfulCheckAtRef, DateTime.toEpochMillis(now))),
  );
  const lastCheckAttemptAtRef = yield* Ref.make<number | null>(null);
  // Ends the startup delay early: a run asked for the app's release first.
  const startupCheckNow = yield* Deferred.make<void>();
  const markCheckAttempted = DateTime.now.pipe(
    Effect.flatMap((now) => Ref.set(lastCheckAttemptAtRef, DateTime.toEpochMillis(now))),
  );
  const updateStateRef = yield* Ref.make<DesktopUpdateState>({
    ...createInitialDesktopUpdateState(
      environment.appVersion,
      environment.runtimeInfo,
      environment.defaultDesktopSettings.updateChannel,
    ),
    productionBuild: isProductionBuild(environment),
  });

  // "Include pre-releases" as the last check read it (prereleaseSetting.ts), and the versions the
  // last release list that answered names as pre-releases (null until one answers; a failed read
  // keeps the last list).
  let includePrereleases = false;
  let prereleaseSettingRead = false;
  // False while the settings file that holds the setting is not known (attachedSettingsPath
  // answered undefined): a guess must neither take nor drop a pre-release.
  let settingSourceKnown = false;
  let attachedSettingsPath: Effect.Effect<string | null | undefined> = Effect.succeed(null);
  let listedPrereleases: ReadonlyArray<string> | null = null;
  // The newest promoted version that list names (null: none). Read with it, kept with it.
  let listedLatestPromoted: string | null = null;
  // Pre-releases dropped because the setting is off: never installed on quit nor named by a run,
  // until the release train promotes them.
  const droppedPrereleases = new Set<string>();
  // Pre-releases a signed Mac had already handed to Squirrel.Mac when the setting went off. Squirrel
  // installs a staged build on any quit and offers no way to take it back, so these are kept, and
  // the state says they install on quit, rather than reported as dropped.
  const stagedPrereleases = new Set<string>();
  // The release the updater last reported downloaded. Its file stays with the updater until
  // another download replaces it, whatever the state says.
  let updaterDownload: string | null = null;
  const isDroppedPrerelease = (version: string | null) =>
    version !== null &&
    settingSourceKnown &&
    !includePrereleases &&
    !stagedPrereleases.has(version) &&
    (droppedPrereleases.has(version) || (listedPrereleases?.includes(version) ?? false));

  // A state that names a dropped pre-release would show an update that install refuses: the
  // state forgets it, so what it offers and what installs always agree.
  const withoutDroppedPrereleases = (state: DesktopUpdateState): DesktopUpdateState => {
    const keepsAvailable = !isDroppedPrerelease(state.availableVersion);
    const keepsDownload = !isDroppedPrerelease(state.downloadedVersion);
    if (keepsAvailable && keepsDownload) return state;
    const availableVersion = keepsAvailable ? state.availableVersion : null;
    const downloadedVersion = keepsDownload ? state.downloadedVersion : null;
    const status =
      (state.status === "downloaded" && downloadedVersion === null) ||
      (state.status === "available" && availableVersion === null)
        ? availableVersion === null
          ? "up-to-date"
          : "available"
        : state.status;
    return {
      ...state,
      status,
      availableVersion,
      downloadedVersion,
      releaseNotes: [],
      omittedReleaseCount: 0,
      downloadPercent: null,
      // An error about the dropped build has nothing left to retry.
      ...(status === "up-to-date" ? { message: null, errorContext: null, canRetry: false } : {}),
    };
  };

  // Every state carries the setting and which of its versions are pre-releases, whichever path
  // (a reducer, a fresh base state, a restored snapshot) built it. A kept staged pre-release says
  // a quit installs it, which reducers that clear the message would otherwise hide.
  const withPrereleaseFacts = (next: DesktopUpdateState): DesktopUpdateState => {
    const staged = next.downloadedVersion;
    const state =
      staged !== null && stagedPrereleases.has(staged) && next.message === null
        ? { ...next, message: stagedPrereleaseNote(staged) }
        : next;
    const withSetting = prereleaseSettingRead ? { ...state, includePrereleases } : state;
    const listed = listedPrereleases;
    if (listed === null) return withSetting;
    const prereleaseVersions: string[] = [];
    for (const version of [state.currentVersion, state.availableVersion, state.downloadedVersion]) {
      if (version !== null && listed.includes(version) && !prereleaseVersions.includes(version)) {
        prereleaseVersions.push(version);
      }
    }
    return { ...withSetting, prereleaseVersions, latestPromotedVersion: listedLatestPromoted };
  };

  const stateChanges = yield* PubSub.sliding<DesktopUpdateState>(16);
  // Makes ref writes + publishes atomic against subscribe, so a snapshot
  // never overlaps with the first change a subscriber receives.
  const stateMutex = yield* Semaphore.make(1);

  const emitState = Ref.get(updateStateRef).pipe(
    Effect.flatMap((state) => electronWindow.sendAll(IpcChannels.UPDATE_STATE_CHANNEL, state)),
  );

  const setState = (next: DesktopUpdateState): Effect.Effect<void> =>
    Effect.suspend(() => {
      const state = withPrereleaseFacts(next);
      return stateMutex
        .withPermits(1)(
          Ref.set(updateStateRef, state).pipe(Effect.andThen(PubSub.publish(stateChanges, state))),
        )
        .pipe(Effect.andThen(emitState));
    });

  const updateState = (
    f: (state: DesktopUpdateState) => DesktopUpdateState,
  ): Effect.Effect<DesktopUpdateState> =>
    Ref.get(updateStateRef).pipe(
      Effect.flatMap((state) => {
        const nextState = f(state);
        return setState(nextState).pipe(Effect.as(nextState));
      }),
    );

  const readAppUpdateYml = fileSystem.readFileString(environment.appUpdateYmlPath, "utf-8").pipe(
    Effect.option,
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(Option.none<AppUpdateYmlConfig>()),
        onSome: parseAppUpdateYml,
      }),
    ),
  );

  // The .deb carries electron-builder's resources/package-type marker.
  // electron-updater reads the same file and installs updates with dpkg.
  const isDebPackage =
    environment.platform === "linux" && environment.isPackaged
      ? yield* fileSystem
          .readFileString(environment.path.join(environment.resourcesPath, "package-type"))
          .pipe(
            Effect.map((packageType) => packageType.trim() === "deb"),
            Effect.orElseSucceed(() => false),
          )
      : false;

  // MacUpdater's differential download is what copies each download to
  // <cache>/update.zip (MacUpdater.doDownloadUpdate's done), a second 150 MB
  // kept for good; on macOS every download is a full one instead.
  const disableDifferentialDownload =
    environment.platform === "darwin" || isArm64HostRunningIntelBuild(environment.runtimeInfo);

  const hasUpdateFeedConfig = Ref.get(appUpdateYmlConfigRef).pipe(
    Effect.map((appUpdateYmlConfig) => Option.isSome(appUpdateYmlConfig) || config.mockUpdates),
  );

  const resolveDisabledReason = Effect.gen(function* () {
    const hasFeedConfig = yield* hasUpdateFeedConfig;
    return Option.fromNullishOr(
      getAutoUpdateDisabledReason({
        isDevelopment: environment.isDevelopment,
        isPackaged: environment.isPackaged,
        platform: environment.platform,
        appImage: Option.getOrUndefined(config.appImagePath),
        isDebPackage,
        disabledByEnv: config.disableAutoUpdate,
        teamRulesFeedReason: teamRulesUpdateFeedReason(readTeamRulesUpdatePolicy()),
        hasUpdateFeedConfig: hasFeedConfig,
        feedIsUpstream: isUpstreamUpdateFeed(
          Option.getOrUndefined(yield* Ref.get(appUpdateYmlConfigRef)),
        ),
      }),
    );
  });

  const activeUpdateAction = Ref.get(activeUpdateActionRef);
  const isInstallActive = activeUpdateAction.pipe(
    Effect.map((action) => Option.isSome(action) && action.value === "install"),
  );

  const tryStartUpdateAction = (action: UpdateAction): Effect.Effect<boolean> =>
    Ref.modify(activeUpdateActionRef, (activeAction) =>
      Option.isSome(activeAction) ? [false, activeAction] : [true, Option.some(action)],
    );

  const tryStartChannelChange = Ref.modify(activeUpdateActionRef, (activeAction) =>
    Option.isSome(activeAction)
      ? [activeAction, activeAction]
      : [Option.none<UpdateAction>(), Option.some<UpdateAction>("channel")],
  );

  const finishUpdateAction = (action: UpdateAction): Effect.Effect<void> =>
    Ref.modify(activeUpdateActionRef, (activeAction) => {
      const finished = Option.isSome(activeAction) && activeAction.value === action;
      return [finished, finished ? Option.none() : activeAction] as const;
    }).pipe(
      Effect.flatMap((finished) =>
        finished ? PubSub.publish(finishedUpdateActions, action).pipe(Effect.asVoid) : Effect.void,
      ),
    );

  const applyAutoUpdaterChannel = Effect.fn("desktop.updates.applyAutoUpdaterChannel")(function* (
    channel: DesktopUpdateChannel,
  ) {
    yield* Effect.annotateCurrentSpan({ channel });
    // One release channel: `nightly` is a developer build only, and nothing ever downgrades.
    const allowsPrerelease = channel === "nightly";
    yield* electronUpdater.setChannel("latest");
    yield* electronUpdater.setAllowPrerelease(allowsPrerelease);
    yield* electronUpdater.setAllowDowngrade(false);
    yield* electronUpdater.setFullChangelog(allowsPrerelease);
    yield* logUpdaterInfo("using update channel", {
      channel,
      allowPrerelease: allowsPrerelease,
      allowDowngrade: false,
      fullChangelog: allowsPrerelease,
    });
  });

  const shouldEnableAutoUpdates = resolveDisabledReason.pipe(Effect.map(Option.isNone));

  // Read at configure and before every check, so a change made from any window applies at the
  // next check. Selection never goes through electron-updater's allowPrerelease: with the channel
  // fixed to `latest` its github provider would then find no release at all.
  const readPrereleaseSetting = Effect.gen(function* () {
    const settingsPath = yield* attachedSettingsPath;
    if (settingsPath === undefined) {
      // Startup has not yet found the service whose settings these are, and the app's own file
      // may say the opposite: promoted releases only, and nothing dropped, until it is known.
      if (settingSourceKnown || !prereleaseSettingRead) {
        yield* logUpdaterInfo("include pre-releases: waiting for the local service");
      }
      settingSourceKnown = false;
      includePrereleases = false;
      yield* electronUpdater.setIncludePrereleases(false);
      return;
    }
    settingSourceKnown = true;
    const value = yield* readIncludePrereleasesAt(
      fileSystem,
      settingsPath ?? environment.serverSettingsPath,
    );
    const changed = !prereleaseSettingRead || value !== includePrereleases;
    // Turned back on: a pre-release dropped earlier may be taken again.
    if (value) {
      droppedPrereleases.clear();
      stagedPrereleases.clear();
    }
    includePrereleases = value;
    prereleaseSettingRead = true;
    yield* electronUpdater.setIncludePrereleases(value);
    if (changed) yield* logUpdaterInfo("include pre-releases", { includePrereleases: value });
  }).pipe(Effect.withSpan("desktop.updates.readPrereleaseSetting"));

  // The token the current feed sends, so a refused check knows whether a token went out.
  const feedTokenRef = yield* Ref.make<string | null>(null);

  // Private GitHub releases need a token, read from the `gh` login before each
  // check and handed only to the updater (updateFeedSource.ts). The product's
  // own public release repository never gets one. `anonymous` is the retry
  // after GitHub refused a token.
  // Returns the versions the release list names as pre-releases, null when it was not read.
  const refreshGitHubFeed = Effect.fn("desktop.updates.refreshGitHubFeed")(function* (
    anonymous: boolean,
  ) {
    yield* Ref.set(feedTokenRef, null);
    if (config.mockUpdates) return null;
    const appUpdateYmlConfig = yield* Ref.get(appUpdateYmlConfigRef);
    if (Option.isNone(appUpdateYmlConfig)) return null;
    const { provider, owner, repo } = appUpdateYmlConfig.value;
    if (provider !== "github" || !owner || !repo) return null;
    const { feed, fallbackTag, prereleaseVersions, latestPromotedVersion, sentToken } =
      yield* Effect.promise(() =>
        buildUpdateFeed({
          source: feedSource,
          owner,
          repo,
          platform: environment.platform,
          arch: environment.runtimeInfo.appArch,
          isDebPackage,
          anonymous,
          includePrereleases,
          currentVersion: environment.appVersion,
        }),
      );
    if (fallbackTag) {
      const version = versionFromTag(fallbackTag);
      yield* logUpdaterInfo(
        version !== null && prereleaseVersions?.includes(version)
          ? "using the pre-release"
          : "Latest has no feed here; using",
        { tag: fallbackTag },
      );
    }
    // Read from the same list as the pre-releases: an unread list keeps the last known value.
    if (prereleaseVersions !== null) listedLatestPromoted = latestPromotedVersion;
    yield* Ref.set(feedTokenRef, sentToken);
    yield* electronUpdater.setFeedURL(feed);
    return prereleaseVersions;
  });

  // With "Include pre-releases" off, an app pre-release found or downloaded earlier is dropped
  // before the check: from the state, from the updater and from its cache, and install-on-quit
  // stops covering it. A build promoted meanwhile is no longer listed and stays.
  // A kept pre-release stays the downloaded update; rewriting the state adds its note.
  const noteStagedPrerelease = Effect.gen(function* () {
    const state = yield* Ref.get(updateStateRef);
    const version = state.downloadedVersion;
    if (version === null || !stagedPrereleases.has(version)) return;
    if (state.message === stagedPrereleaseNote(version)) return;
    yield* updateState((current) => current);
    yield* logUpdaterInfo("kept an app pre-release: it is staged and installs on quit", {
      version,
    });
  });

  const dropUnwantedPrereleases = Effect.fn("desktop.updates.dropUnwantedPrereleases")(function* (
    listed: ReadonlyArray<string>,
  ) {
    listedPrereleases = listed;
    for (const version of droppedPrereleases) {
      if (!listed.includes(version)) droppedPrereleases.delete(version);
    }
    if (includePrereleases || !settingSourceKnown) return;
    for (const version of stagedPrereleases) {
      if (!(yield* electronUpdater.installsOnAnyQuit(version))) stagedPrereleases.delete(version);
    }
    const state = yield* Ref.get(updateStateRef);
    const dropped = new Set<string>();
    for (const version of [state.availableVersion, state.downloadedVersion, updaterDownload]) {
      if (version === null || !listed.includes(version)) continue;
      if (yield* electronUpdater.installsOnAnyQuit(version)) stagedPrereleases.add(version);
      else dropped.add(version);
    }
    // A download an earlier launch left in electron-updater's cache. A staged one stays: MacUpdater
    // keeps its pending copy too, and Squirrel.Mac installs it on quit whatever the cache holds.
    const removed = yield* removeAppDownloadOf(
      fileSystem,
      join,
      yield* updaterCache,
      listed.filter((version) => !stagedPrereleases.has(version)),
    );
    if (removed !== null && !stagedPrereleases.has(removed)) dropped.add(removed);
    yield* noteStagedPrerelease;
    if (dropped.size === 0) return;
    for (const version of dropped) {
      droppedPrereleases.add(version);
      yield* electronUpdater.discardDownload(version);
    }
    yield* updateState((current) => {
      const keepsAvailable = !dropped.has(current.availableVersion ?? "");
      const keepsDownload = !dropped.has(current.downloadedVersion ?? "");
      if (keepsAvailable && keepsDownload) return current;
      return {
        ...current,
        availableVersion: keepsAvailable ? current.availableVersion : null,
        downloadedVersion: keepsDownload ? current.downloadedVersion : null,
        releaseNotes: [],
        omittedReleaseCount: 0,
        downloadPercent: null,
      };
    });
    yield* activation.applyActivation;
    yield* logUpdaterInfo("dropped an app pre-release: include pre-releases is off", {
      versions: [...dropped].join(", "),
    });
  });

  const checkForUpdates = Effect.fn("desktop.updates.checkForUpdates")(function* (
    reason: string,
    actionReservation: "acquire" | "held" = "acquire",
  ) {
    yield* Effect.annotateCurrentSpan({ reason });
    if (yield* Ref.get(desktopState.quitting)) return false;
    if (!(yield* Ref.get(updaterConfiguredRef))) return false;

    const state = yield* Ref.get(updateStateRef);
    if (state.status === "downloading") {
      yield* logUpdaterInfo("skipping update check while update is active", {
        reason,
        status: state.status,
      });
      return false;
    }

    if (actionReservation === "acquire" && !(yield* tryStartUpdateAction("check"))) return false;
    yield* markCheckAttempted;

    const check = Effect.gen(function* () {
      const checkedAt = yield* currentIsoTimestamp;
      yield* readPrereleaseSetting;
      yield* setState(reduceDesktopUpdateStateOnCheckStart(state, checkedAt));
      yield* logUpdaterInfo("checking for updates", { reason });
      // An unread list (offline, rate limited) keeps the last one that answered, and the setting
      // read above still applies to it: a pre-release that list named is dropped now rather than
      // left showing as downloaded while install refuses it. One promoted meanwhile comes back at
      // the next check that reads the list.
      const listed = (yield* refreshGitHubFeed(false)) ?? listedPrereleases;
      if (listed !== null) yield* dropUnwantedPrereleases(listed);

      const handleCheckForUpdatesFailure = Effect.fn(
        "desktop.updates.handleCheckForUpdatesFailure",
      )(function* (error: ElectronUpdater.ElectronUpdaterCheckForUpdatesError) {
        const failedAt = yield* currentIsoTimestamp;
        yield* updateState((current) =>
          reduceDesktopUpdateStateOnCheckFailure(current, error.message, failedAt),
        );
        yield* logUpdaterError(error.message, {
          errorTag: error._tag,
          channel: error.channel,
          ...updaterFailureDetail(error.cause),
        });
        return true;
      });

      return yield* electronUpdater.checkForUpdates.pipe(
        Effect.as(true),
        Effect.catchTags({
          ElectronUpdaterCheckForUpdatesError: Effect.fn("desktop.updates.retryRefusedSignIn")(
            function* (error) {
              // GitHub refused the token (revoked, expired, under-scoped): hold it back until it
              // changes and check once more without it, which a public repository answers.
              const sentToken = yield* Ref.get(feedTokenRef);
              if (sentToken === null || !isTokenRejection(error.cause)) {
                return yield* handleCheckForUpdatesFailure(error);
              }
              yield* Effect.sync(() => feedSource.rejectToken(sentToken));
              yield* logUpdaterWarning(
                "GitHub refused the update sign-in; checking again without it",
                updaterFailureDetail(error.cause),
              );
              const listedAnonymously = yield* refreshGitHubFeed(true);
              if (listedAnonymously !== null) yield* dropUnwantedPrereleases(listedAnonymously);
              return yield* electronUpdater.checkForUpdates.pipe(
                Effect.as(true),
                Effect.catchTags({
                  ElectronUpdaterCheckForUpdatesError: handleCheckForUpdatesFailure,
                }),
              );
            },
          ),
        }),
      );
    });

    return yield* actionReservation === "held"
      ? check
      : check.pipe(
          // The state from before the check, less a pre-release the check dropped meanwhile. The
          // setting was already read, so the drop runs here too if the interrupt came first: a
          // dropped version is then gone from disk as well, and a staged one is kept with its note.
          Effect.onInterrupt(() =>
            Effect.suspend(() =>
              listedPrereleases === null ? Effect.void : dropUnwantedPrereleases(listedPrereleases),
            ).pipe(
              Effect.andThen(Effect.suspend(() => setState(withoutDroppedPrereleases(state)))),
            ),
          ),
          // Any other failure must not leave the state on "checking", which
          // would hide a downloaded update until the next launch.
          Effect.onError((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : currentIsoTimestamp.pipe(
                  Effect.flatMap((failedAt) =>
                    updateState((current) =>
                      current.status === "checking"
                        ? reduceDesktopUpdateStateOnCheckFailure(
                            current,
                            "The update check failed unexpectedly.",
                            failedAt,
                          )
                        : current,
                    ),
                  ),
                  Effect.asVoid,
                ),
          ),
          Effect.ensuring(finishUpdateAction("check")),
        );
  });

  const downloadAvailableUpdate = Effect.gen(function* () {
    const state = yield* Ref.get(updateStateRef);
    if (!(yield* Ref.get(updaterConfiguredRef)) || state.status !== "available") {
      return { accepted: false, completed: false };
    }

    if (!(yield* tryStartUpdateAction("download"))) {
      return { accepted: false, completed: false };
    }

    return yield* Effect.gen(function* () {
      yield* setState(reduceDesktopUpdateStateOnDownloadStart(state));
      // Squirrel stages the download for install-on-quit if the flag is set
      // when it finishes: set it now, for this version.
      yield* Effect.suspend(() => activation.applyActivation);
      yield* electronUpdater.setDisableDifferentialDownload(disableDifferentialDownload);
      yield* logUpdaterInfo("downloading update");
      const finished = yield* electronUpdater.downloadUpdate.pipe(
        Effect.timeoutOption(DOWNLOAD_STALL_LIMIT),
      );
      if (Option.isNone(finished)) {
        const current = yield* Ref.get(updateStateRef);
        if (current.status === "downloaded") return { accepted: true, completed: true };
        const message = "The update download stopped responding.";
        yield* updateState((latest) => reduceDesktopUpdateStateOnDownloadFailure(latest, message));
        yield* logUpdaterError(message, { errorTag: "DownloadStalled" });
        return { accepted: true, completed: false };
      }
      return { accepted: true, completed: true };
    }).pipe(
      Effect.catchTags({
        ElectronUpdaterDownloadUpdateError: Effect.fn("desktop.updates.handleDownloadFailure")(
          function* (error) {
            const detail = describeUpdaterCause(error.cause);
            const message = detail === null ? error.message : `${error.message} ${detail}`;
            yield* updateState((current) =>
              reduceDesktopUpdateStateOnDownloadFailure(current, message),
            );
            yield* logUpdaterError(error.message, {
              errorTag: error._tag,
              channel: error.channel,
              ...(detail === null ? {} : { detail }),
            });
            return { accepted: true, completed: false };
          },
        ),
      }),
      Effect.onInterrupt(() =>
        updateState((current) => (current.status === "downloading" ? state : current)).pipe(
          Effect.asVoid,
        ),
      ),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.failCause(cause);
        }
        const error = new DesktopUpdateUnexpectedActionError({ action: "download", cause });
        return Effect.gen(function* () {
          yield* updateState((current) =>
            reduceDesktopUpdateStateOnDownloadFailure(current, error.message),
          );
          yield* logUpdaterError(error.message, {
            errorTag: error._tag,
            action: error.action,
          });
          return { accepted: true, completed: false };
        });
      }),
      Effect.ensuring(finishUpdateAction("download")),
    );
  }).pipe(Effect.withSpan("desktop.updates.downloadAvailableUpdate"));

  // With "download in the background" on, a found update starts downloading
  // as soon as the check that found it releases the updater.
  const startAutomaticDownload = Effect.gen(function* () {
    const settings = yield* desktopSettings.get;
    if (
      !(readTeamRulesUpdatePolicy().automatic ?? settings.updatePreferences.downloadAutomatically)
    )
      return;
    const state = yield* Ref.get(updateStateRef);
    if (state.status !== "available") return;
    const scope = yield* Ref.get(backgroundScopeRef);
    if (Option.isNone(scope)) return;
    yield* logUpdaterInfo("downloading update in the background", {
      version: state.availableVersion,
    });
    yield* downloadAvailableUpdate.pipe(Effect.asVoid, Effect.forkIn(scope.value));
  }).pipe(Effect.withSpan("desktop.updates.startAutomaticDownload"));

  const checkThenDownload = (reason: string) =>
    checkForUpdates(reason).pipe(Effect.tap(() => startAutomaticDownload));

  const automaticChecksEnabled = desktopSettings.get.pipe(
    Effect.map(
      (settings) =>
        readTeamRulesUpdatePolicy().automatic ?? settings.updatePreferences.checkAutomatically,
    ),
  );

  const checkIfStale = Effect.fn("desktop.updates.checkIfStale")(
    function* (reason: string, options?: DesktopUpdateStaleCheckOptions) {
      if (!(yield* Ref.get(updaterConfiguredRef))) return;
      if (!(yield* automaticChecksEnabled)) return;
      // An update being fetched needs no new check; a downloaded one still
      // does, so a newer release replaces it.
      if ((yield* Ref.get(updateStateRef)).status === "downloading") return;
      const last = yield* Ref.get(lastSuccessfulCheckAtRef);
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      if (last !== null && now - last < (options?.minAgeMs ?? STALE_CHECK_MIN_AGE_MS)) return;
      const lastAttempt = yield* Ref.get(lastCheckAttemptAtRef);
      // Only an attempt newer than the last success failed (or is running).
      if (
        lastAttempt !== null &&
        (last === null || lastAttempt > last) &&
        now - lastAttempt < (options?.retryMinAgeMs ?? STALE_RETRY_MIN_AGE_MS)
      ) {
        return;
      }
      yield* checkThenDownload(reason);
    },
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.void;
      const error = new DesktopUpdatePollerError({ poller: "stale", cause });
      return logUpdaterError(error.message, { errorTag: error._tag, poller: error.poller });
    }),
  );

  // Install-on-quit follows the saved preference and the app swap gate.
  const activation = makeAppActivationControl({
    updaterConfigured: Ref.get(updaterConfiguredRef),
    getState: Ref.get(updateStateRef),
    updateState,
    installAutomatically: desktopSettings.get.pipe(
      Effect.map((settings) => {
        const rules = readTeamRulesUpdatePolicy();
        return (
          rules.automatic !== false &&
          rules.feed === undefined &&
          settings.updatePreferences.installAutomatically
        );
      }),
    ),
    holdInstallOnQuit: Effect.sync(() => stagingForInstall),
    // A dropped pre-release, or no target while the updater still holds one, never installs on
    // quit.
    refusesInstallOnQuit: (target) =>
      Effect.sync(() => isDroppedPrerelease(target ?? updaterDownload)),
    setAutoInstallOnAppQuit: electronUpdater.setAutoInstallOnAppQuit,
    backgroundScope: Ref.get(backgroundScopeRef),
    checkForUpdates: (reason) => checkForUpdates(reason),
    startAutomaticDownload,
    tryStartDownload: tryStartUpdateAction("download"),
    finishDownload: finishUpdateAction("download"),
    downloadUpdate: electronUpdater
      .setDisableDifferentialDownload(disableDifferentialDownload)
      .pipe(Effect.andThen(electronUpdater.downloadUpdate)),
    downloadStallLimit: DOWNLOAD_STALL_LIMIT,
    installReady: electronUpdater.installReady,
  });
  const applyInstallPreference = activation.applyActivation;

  // Tells the primary backend that the coming stop is an update restart, so it
  // keeps its managed tunnel for the backend the updated app starts. Best
  // effort: without the marker the backend only re-provisions its tunnel.
  const updateRestartMarkerDir = environment.path.join(environment.baseDir, "runtime");
  const updateRestartMarkerPath = environment.path.join(
    updateRestartMarkerDir,
    DESKTOP_UPDATE_RESTART_MARKER_FILE,
  );
  const writeUpdateRestartMarker = fileSystem
    .makeDirectory(updateRestartMarkerDir, { recursive: true })
    .pipe(
      Effect.andThen(fileSystem.writeFileString(updateRestartMarkerPath, "")),
      Effect.catch((error) =>
        logUpdaterWarning("Could not write the update restart marker.", { errorTag: error._tag }),
      ),
    );

  const installAttemptPath = environment.path.join(updateRestartMarkerDir, INSTALL_ATTEMPT_FILE);
  const installFailurePath = environment.path.join(updateRestartMarkerDir, INSTALL_FAILURE_FILE);
  const readRuntimeFile = (path: string) =>
    fileSystem.readFileString(path).pipe(Effect.orElseSucceed(() => ""));
  const removeInstallAttempt = fileSystem
    .remove(installAttemptPath, { force: true })
    .pipe(Effect.ignore);
  const writeInstallAttempt = Effect.gen(function* () {
    const targetVersion = (yield* Ref.get(updateStateRef)).downloadedVersion;
    if (targetVersion === null) return;
    const at = yield* currentIsoTimestamp;
    yield* fileSystem.makeDirectory(updateRestartMarkerDir, { recursive: true });
    yield* fileSystem.writeFileString(
      installAttemptPath,
      serializeInstallRecord({ targetVersion, fromVersion: environment.appVersion, at }),
    );
  }).pipe(Effect.ignore);
  const recordInstallFailure = (failure: DesktopUpdateInstallFailure) =>
    Effect.gen(function* () {
      yield* updateState((current) => ({ ...current, lastInstallFailure: failure }));
      yield* logUpdaterError("Desktop update did not install.", {
        targetVersion: failure.targetVersion,
        reason: failure.reason,
      });
      yield* fileSystem
        .makeDirectory(updateRestartMarkerDir, { recursive: true })
        .pipe(
          Effect.andThen(
            fileSystem.writeFileString(installFailurePath, serializeInstallRecord(failure)),
          ),
          Effect.ignore,
        );
    });

  // The updater quits even when the package manager refused its file, so the relaunch checks
  // whether the attempt took, and looks on this machine for why not.
  const reviewInstallAttempt = Effect.gen(function* () {
    const stored = parseInstallFailure(yield* readRuntimeFile(installFailurePath));
    if (stored !== null) {
      if (versionReached(environment.appVersion, stored.targetVersion)) {
        yield* fileSystem.remove(installFailurePath, { force: true }).pipe(Effect.ignore);
      } else {
        yield* updateState((current) => ({ ...current, lastInstallFailure: stored }));
      }
    }
    const attempt = parseInstallAttempt(yield* readRuntimeFile(installAttemptPath));
    yield* removeInstallAttempt;
    if (attempt === null) return;
    if (versionReached(environment.appVersion, attempt.targetVersion)) return;
    const installerError = yield* Effect.tryPromise(() =>
      investigateInstallAttempt(attempt, environment.platform),
    ).pipe(Effect.orElseSucceed(() => null));
    const failure = diagnoseInstallAttempt({
      attempt,
      runningVersion: environment.appVersion,
      installerError,
    });
    if (failure !== null) yield* recordInstallFailure(failure);
  });

  // A failed or interrupted install brings no updated backend, so a later
  // quit must release the tunnel.
  const removeUpdateRestartMarker = fileSystem
    .remove(updateRestartMarkerPath, { force: true })
    .pipe(Effect.ignore);

  const resetInstallAction = Effect.all(
    [
      finishUpdateAction("install"),
      Ref.set(desktopState.quitting, false),
      removeUpdateRestartMarker,
      removeInstallAttempt,
    ],
    { discard: true },
  );

  // While an install stages the download, an updater error belongs to that
  // download (it fails on its own), not to a quit that has not started.
  let stagingForInstall = false;
  // Each accepted install arms one watch; a later install disarms older ones.
  let installAttempt = 0;

  const waitForStaging = Effect.gen(function* () {
    for (let poll = 0; poll < SQUIRREL_STAGE_WAIT_POLLS; poll++) {
      if (yield* electronUpdater.installReady) return true;
      yield* Effect.sleep(SQUIRREL_STAGE_POLL);
    }
    return yield* electronUpdater.installReady;
  });

  // Squirrel.Mac stages a download only when it finishes with install-on-quit
  // set; quitAndInstall on an unstaged one never quits by itself. Fetch it
  // again (from electron-updater's cache) with the flag set so Squirrel
  // stages it, then wait for that. A restage that just handed it over may
  // still be unpacking, so that one is waited for instead of fetched again.
  const stageForInstall = (restaged: boolean) =>
    Effect.gen(function* () {
      if (restaged && (yield* waitForStaging)) return true;
      yield* logUpdaterInfo("staging the downloaded update before installing it");
      yield* electronUpdater.setAutoInstallOnAppQuit(true);
      const finished = yield* electronUpdater
        .setDisableDifferentialDownload(disableDifferentialDownload)
        .pipe(
          Effect.andThen(electronUpdater.downloadUpdate),
          Effect.timeoutOption(DOWNLOAD_STALL_LIMIT),
        );
      if (Option.isNone(finished)) return false;
      return yield* waitForStaging;
    }).pipe(
      Effect.catchTags({
        ElectronUpdaterDownloadUpdateError: (error) =>
          logUpdaterError(error.message, { errorTag: error._tag, channel: error.channel }).pipe(
            Effect.as(false),
          ),
      }),
      Effect.ensuring(
        Effect.sync(() => {
          stagingForInstall = false;
        }),
      ),
      Effect.withSpan("desktop.updates.stageForInstall"),
    );

  // The updater's quit skips the app's own shutdown and waits on every window. Work that holds a
  // window only its owner closes is brought to rest and held there by the install attempt, which
  // lets go of it on every way the attempt ends without a quit: refusal, recovery, interruption.
  let quitHolds: {
    readonly attempt: number;
    readonly holds: Array<DesktopState.UpdateQuitHold>;
    /** Aborted when the attempt lets go: a guard still bringing its work to rest gives up too. */
    readonly abort: AbortController;
  } | null = null;
  /** Lets go of the holds of `attempt` (of whichever attempt holds them when omitted). */
  const releaseQuitHolds = (attempt?: number) =>
    Effect.sync(() => {
      if (quitHolds === null || (attempt !== undefined && quitHolds.attempt !== attempt)) return;
      const { holds, abort } = quitHolds;
      quitHolds = null;
      abort.abort();
      for (const hold of holds) {
        try {
          hold.release();
        } catch {
          // A hold that cannot let go is its owner's to report.
        }
      }
    });
  /** True when every guard holds its work at rest for `attempt`, which then owns those holds. */
  const quietForUpdateQuit = (attempt: number) =>
    Effect.gen(function* () {
      // One attempt holds at a time: whatever an older one still holds goes first.
      yield* releaseQuitHolds();
      const holds: Array<DesktopState.UpdateQuitHold> = [];
      const abort = new AbortController();
      quitHolds = { attempt, holds, abort };
      for (const guard of yield* Ref.get(desktopState.updateQuitGuards)) {
        // Interrupted, or let go by recovery, while this guard works: it gives up what it took,
        // also when its hold was already on its way back (the guard keeps listening).
        const hold = yield* Effect.promise((signal) =>
          guard.quiet(AbortSignal.any([signal, abort.signal])).catch(() => null),
        );
        // Recovery or a newer attempt took over while this guard was quieting.
        if (quitHolds?.attempt !== attempt) {
          hold?.release();
          return false;
        }
        if (hold === null) {
          yield* releaseQuitHolds(attempt);
          return false;
        }
        holds.push(hold);
      }
      return true;
    });
  /** Right before the quit: false when a hold lost its work's rest, or this attempt its holds. */
  const commitQuitHolds = (attempt: number) =>
    Effect.sync(() => {
      if (quitHolds?.attempt !== attempt) return false;
      return quitHolds.holds.every((hold) => {
        try {
          return hold.commit();
        } catch {
          return false;
        }
      });
    });
  /**
   * Whether `attempt` still owns the install: its reservation and its holds. Recovery takes both;
   * a later attempt takes the reservation. The action carries no attempt, so the counter does.
   */
  const ownsInstall = (attempt: number) =>
    Ref.get(activeUpdateActionRef).pipe(
      Effect.map(
        (active) =>
          attempt === installAttempt &&
          quitHolds?.attempt === attempt &&
          Option.isSome(active) &&
          active.value === "install",
      ),
    );

  const recoverFailedInstall = Effect.fn("desktop.updates.recoverFailedInstall")(function* (
    message: string,
  ) {
    const ownsRecovery = yield* Ref.modify(activeUpdateActionRef, (activeAction) =>
      Option.isSome(activeAction) && activeAction.value === "install"
        ? ([true, Option.some<UpdateAction>("install-recovery")] as const)
        : ([false, activeAction] as const),
    );
    if (!ownsRecovery) return;

    yield* Ref.set(desktopState.quitting, false);
    // A quit the updater began and that never ended is over too: the Dock can
    // bring a window back, and a later quit is the app's own, in order.
    yield* Ref.set(desktopState.shutdownBegun, false);
    yield* Ref.set(desktopState.updaterQuitAllowed, false);
    yield* releaseQuitHolds();
    yield* removeUpdateRestartMarker;
    yield* removeInstallAttempt;
    const failedVersion = (yield* Ref.get(updateStateRef)).downloadedVersion;
    if (failedVersion !== null) {
      yield* recordInstallFailure({
        targetVersion: failedVersion,
        reason: message,
        at: yield* currentIsoTimestamp,
      });
    }
    yield* Effect.gen(function* () {
      const instances = yield* pool.list;
      const restartExit = yield* Effect.forEach(instances, (instance) => instance.start, {
        concurrency: "unbounded",
        discard: true,
      }).pipe(Effect.exit);
      yield* updateState((current) => reduceDesktopUpdateStateOnInstallFailure(current, message));
      if (Exit.isFailure(restartExit)) {
        yield* logUpdaterError("Desktop update install recovery could not restart every backend.");
      }
    }).pipe(
      Effect.catchCause(() =>
        logUpdaterError("Desktop update install recovery failed unexpectedly."),
      ),
      Effect.ensuring(finishUpdateAction("install-recovery")),
    );
  });

  const recoverStalledInstall = Effect.gen(function* () {
    if (!(yield* isInstallActive)) return;
    yield* logUpdaterWarning(INSTALL_DID_NOT_QUIT);
    yield* recoverFailedInstall(INSTALL_DID_NOT_QUIT);
  }).pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause)
        : logUpdaterError("Could not recover from an install that did not quit."),
    ),
    Effect.withSpan("desktop.updates.recoverStalledInstall"),
  );

  const awaitQuitStart = Effect.gen(function* () {
    for (let poll = 0; poll < INSTALL_QUIT_START_POLLS; poll++) {
      if (yield* Ref.get(desktopState.shutdownBegun)) return true;
      yield* Effect.sleep(INSTALL_QUIT_START_POLL);
    }
    return yield* Ref.get(desktopState.shutdownBegun);
  });

  const installDownloadedUpdate = (
    expectedVersion?: string,
    serviceLacksRelease = false,
    beforeQuit?: Effect.Effect<boolean>,
    afterFailure: Effect.Effect<void> = Effect.void,
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        // Without the signed pkexec helper and its polkit action, a .deb install
        // opens a password dialog, so an idle install waits for one that cannot
        // (the helper ready for this download, or a binary already replaced).
        if (
          beforeQuit !== undefined &&
          isDebPackage &&
          !runningInstallReplaced() &&
          !(yield* electronUpdater.silentInstallReady)
        ) {
          return { accepted: false, completed: false, failed: false, reason: "disabled" as const };
        }
        if (yield* activation.refusesInstall(expectedVersion, serviceLacksRelease)) {
          yield* markRestartStep("app-install", { detail: "service-behind" });
          return {
            accepted: false,
            completed: false,
            failed: false,
            reason: "service-behind" as const,
          };
        }
        // The gate that just opened may have forked a restage; installing
        // ahead of it would leave Squirrel without the staged bundle.
        const restaged = yield* activation.awaitRestage(PREPARED_INSTALL_CHECK_WAIT);
        const actionCompletions = yield* PubSub.subscribe(finishedUpdateActions);
        let admission: "admitted" | "refused" | "wait-for-check" = "wait-for-check";
        let refusal: DesktopUpdateRefusalReason = "busy";
        const refuse = (reason: DesktopUpdateRefusalReason) => {
          refusal = reason;
          return "refused" as const;
        };
        while (admission === "wait-for-check") {
          admission = yield* stateMutex.withPermits(1)(
            Effect.gen(function* () {
              const state = yield* Ref.get(updateStateRef);
              const activeAction = yield* Ref.get(activeUpdateActionRef);
              const hasExpectedDownload =
                state.downloadedVersion !== null &&
                (expectedVersion === undefined || state.downloadedVersion === expectedVersion);
              if (yield* Ref.get(desktopState.quitting)) return refuse("quitting");
              if (!(yield* Ref.get(updaterConfiguredRef))) return refuse("disabled");
              if (!hasExpectedDownload) return refuse("no-download");
              // A pre-release dropped after "Include pre-releases" was turned off, as a state
              // restored by an interrupted check may still name it.
              if (isDroppedPrerelease(state.downloadedVersion)) return refuse("no-download");
              if (Option.isSome(activeAction)) {
                // A check or a download ends on its own: wait for it instead of refusing.
                return (activeAction.value === "check" && expectedVersion !== undefined) ||
                  activeAction.value === "download"
                  ? ("wait-for-check" as const)
                  : refuse("busy");
              }
              const hasInstallableDownload =
                state.status === "downloaded" ||
                (state.status === "error" &&
                  (state.errorContext === null || state.errorContext === "install"));
              if (!hasInstallableDownload) return refuse("no-download");
              return (yield* tryStartUpdateAction("install"))
                ? ("admitted" as const)
                : refuse("busy");
            }),
          );
          if (admission === "wait-for-check") {
            const finishedAction = yield* PubSub.take(actionCompletions).pipe(
              Effect.timeoutOption(PREPARED_INSTALL_CHECK_WAIT),
            );
            if (Option.isNone(finishedAction)) {
              admission = refuse("busy");
            }
          }
        }
        if (admission === "refused") {
          yield* markRestartStep("app-install", { detail: refusal });
          return { accepted: false, completed: false, failed: false, reason: refusal };
        }
        yield* markRestartStep("app-install", { detail: "admitted" });

        // Taken at admission, so an older install's watch never acts on this one.
        const attempt = ++installAttempt;
        const recoverOwnStalledInstall = Effect.suspend(() =>
          attempt === installAttempt
            ? recoverStalledInstall.pipe(Effect.ensuring(afterFailure))
            : Effect.void,
        );
        // Everything this attempt took before the quit, let go of on every way it ends without
        // one: its holds, and its reservation and markers while no later attempt owns the updater.
        let wroteMarkers = false;
        // Set once the attempt handed over to shutdown (`quitting`): from there the interrupt
        // reset and the watchdog own the cleanup, and an interrupt may be the quit itself.
        let handedOff = false;
        const giveUpAttempt = Effect.gen(function* () {
          yield* releaseQuitHolds(attempt);
          if (attempt !== installAttempt) return;
          installAttempt++;
          if (wroteMarkers) {
            yield* removeUpdateRestartMarker;
            yield* removeInstallAttempt;
          }
          yield* finishUpdateAction("install");
          yield* activation.applyActivation;
        });
        // Interrupted before it handed over to shutdown.
        yield* Effect.addFinalizer((exit) =>
          Exit.hasInterrupts(exit) && !handedOff
            ? Ref.get(desktopState.shutdownBegun).pipe(
                Effect.flatMap((begun) => (begun ? Effect.void : giveUpAttempt)),
              )
            : Effect.void,
        );

        const markStaged = yield* markRestartStepFromNow("staged");
        if (yield* electronUpdater.installReady) {
          yield* markStaged("staged before the install");
        } else {
          stagingForInstall = true;
          const staged = yield* stageForInstall(restaged).pipe(
            Effect.onInterrupt(() =>
              finishUpdateAction("install").pipe(Effect.andThen(activation.applyActivation)),
            ),
          );
          if (!staged) {
            yield* updateState((current) =>
              reduceDesktopUpdateStateOnInstallFailure(current, INSTALL_NOT_STAGED),
            );
            yield* finishUpdateAction("install");
            // Back to the install-on-quit setting the preference and gate allow.
            yield* activation.applyActivation;
            yield* logUpdaterError(INSTALL_NOT_STAGED);
            yield* markStaged("not staged");
            return { accepted: true, completed: false, failed: true };
          }
          yield* markStaged(
            restaged ? "staged at the install, after a restage" : "staged at the install",
          );
        }

        // Screen sharing's banner and control helper are gone before the updater's quit, which
        // would otherwise wait on that window. A live session is never ended for an update, and a
        // helper whose exit is not confirmed leaves the install for later too. This comes before
        // the idle proof, so nothing waits between that proof and the quit.
        const refuseAttempt = (detail?: string) =>
          Effect.gen(function* () {
            yield* giveUpAttempt;
            if (detail !== undefined) yield* markRestartStep("app-install", { detail });
            return { accepted: false, completed: false, failed: false, reason: "busy" as const };
          });
        if (!(yield* quietForUpdateQuit(attempt))) return yield* refuseAttempt("not-quiet");

        // The updater quit destroys windows without a close event, so the last move, monitor and
        // full-screen state are saved first. These writes come before the idle proof, so nothing
        // waits from that proof to the first backend stop; a refusal removes the markers again.
        yield* desktopWindow.flushMainWindowBounds;
        wroteMarkers = true;
        yield* writeUpdateRestartMarker;
        // The relaunch into a replaced install runs no installer to report on.
        if (!runningInstallReplaced()) yield* writeInstallAttempt;

        // Automatic installs fence admission only after staging has finished.
        // A refused fence must not leave a watchdog or action reservation behind.
        if (beforeQuit !== undefined && !(yield* beforeQuit)) return yield* refuseAttempt();
        // Nothing waits from here to the first backend stop. Recovery or a later attempt may have
        // taken this one meanwhile, or a hold lost its rest: then nothing stops and nothing quits.
        if (!(yield* ownsInstall(attempt)) || !(yield* commitQuitHolds(attempt)))
          return yield* refuseAttempt("not-quiet");
        handedOff = true;
        yield* Ref.set(desktopState.quitting, true);

        const result = yield* Effect.gen(function* () {
          // Stop every backend in the pool, not just the primary. With
          // parallel WSL + Windows backends, leaving the WSL instance up
          // means quitAndInstall's app.quit() exits before the pool's
          // scope cascade has a chance to run its stop finalizer, so the
          // WSL child gets hard-killed by the OS instead of receiving
          // SIGTERM + grace. Stops run concurrently with the same 5s
          // budget the primary had on its own.
          const instances = yield* pool.list;
          yield* Effect.forEach(
            instances,
            (instance) => instance.stop({ timeout: Duration.seconds(5) }),
            { concurrency: "unbounded" },
          );
          // Recovery took the attempt while the backends stopped: it already started them, which
          // this stop may have undone. They run again, and nothing quits.
          if (!(yield* ownsInstall(attempt))) {
            yield* Effect.forEach(instances, (instance) => instance.start, {
              concurrency: "unbounded",
              discard: true,
            }).pipe(Effect.exit);
            return { accepted: true, completed: false, failed: true };
          }
          yield* markRestartStep("quit-and-install");
          yield* electronUpdater.quitAndInstall({
            isSilent: true,
            isForceRunAfter: true,
          });
          // An accepted install quits within seconds. Still running after
          // APP_INSTALL_APPLY_MS, the app gets its updater and backends back,
          // also for an install made before the background scope exists.
          const backstop = Effect.sleep(Duration.millis(APP_INSTALL_APPLY_MS)).pipe(
            Effect.andThen(recoverOwnStalledInstall),
          );
          const scope = yield* Ref.get(backgroundScopeRef);
          yield* Option.isSome(scope)
            ? Effect.forkIn(backstop, scope.value)
            : Effect.forkDetach(backstop);
          return { accepted: true, completed: false, failed: false };
        }).pipe(
          Effect.catchTags({
            ElectronUpdaterQuitAndInstallError: Effect.fn("desktop.updates.handleInstallFailure")(
              function* (error) {
                yield* recoverFailedInstall(error.message);
                yield* logUpdaterError(error.message, {
                  errorTag: error._tag,
                  channel: error.channel,
                  isSilent: error.isSilent,
                  isForceRunAfter: error.isForceRunAfter,
                });
                return { accepted: true, completed: false, failed: true };
              },
            ),
          }),
          Effect.onInterrupt(() =>
            resetInstallAction.pipe(Effect.andThen(releaseQuitHolds(attempt))),
          ),
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              if (Cause.hasInterruptsOnly(cause)) {
                return yield* Effect.failCause(cause);
              }
              const error = new DesktopUpdateUnexpectedActionError({ action: "install", cause });
              yield* recoverFailedInstall(error.message);
              yield* logUpdaterError(error.message, {
                errorTag: error._tag,
                action: error.action,
              });
              return { accepted: true, completed: false, failed: true };
            }),
          ),
        );
        // Outside the reset on interrupt above: an interrupt here may be the
        // quit itself, and the backstop still recovers an install that stays.
        if (result.failed || (yield* awaitQuitStart)) return result;
        yield* recoverOwnStalledInstall;
        return { accepted: true, completed: false, failed: true };
      }),
    ).pipe(Effect.withSpan("desktop.updates.installDownloadedUpdate"));

  const installWithExpectedVersion = Effect.fn("desktop.updates.install")(function* (
    expectedVersion?: string,
    serviceLacksRelease = false,
    beforeQuit?: Effect.Effect<boolean>,
    afterFailure: Effect.Effect<void> = Effect.void,
  ) {
    if (yield* Ref.get(desktopState.quitting)) {
      return {
        accepted: false,
        completed: false,
        failed: false,
        reason: "quitting" as const,
        state: yield* Ref.get(updateStateRef),
      };
    }
    const result: {
      accepted: boolean;
      completed: boolean;
      failed: boolean;
      reason?: DesktopUpdateRefusalReason;
    } = yield* installDownloadedUpdate(
      expectedVersion,
      serviceLacksRelease,
      beforeQuit,
      afterFailure,
    );
    return {
      accepted: result.accepted,
      completed: result.completed,
      failed: result.failed,
      ...(result.reason ? { reason: result.reason } : {}),
      state: yield* Ref.get(updateStateRef),
    };
  });

  const join = (...parts: ReadonlyArray<string>) => environment.path.join(...parts);
  // electron-updater's cache folder, named by app-update.yml.
  const updaterCache = Ref.get(appUpdateYmlConfigRef).pipe(
    Effect.map((appUpdateYml) =>
      updaterCacheDir({
        platform: environment.platform,
        homeDirectory: environment.homeDirectory,
        localAppData: Option.getOrUndefined(config.localAppDataDirectory),
        xdgCacheHome: Option.getOrUndefined(config.xdgCacheHome),
        updaterCacheDirName: Option.getOrUndefined(appUpdateYml)?.updaterCacheDirName,
        join,
      }),
    ),
  );

  const appTargetForRun = Effect.gen(function* () {
    if (!(yield* Ref.get(updaterConfiguredRef))) return null;
    const running = environment.appVersion;
    const state = yield* Ref.get(updateStateRef);
    const found = newestRelease(
      [state.availableVersion, state.downloadedVersion].filter(
        (version) => !isDroppedPrerelease(version),
      ),
      running,
    );
    // The feed answered this launch: nothing newer, whatever the cache holds.
    if (found !== null || (yield* Ref.get(lastSuccessfulCheckAtRef)) !== null) return found;
    // Not yet: its answer soon replaces a cached release that left the feed.
    yield* Deferred.succeed(startupCheckNow, undefined);
    const cacheDir = yield* updaterCache;
    const pendingDir = cacheDir === null ? null : join(cacheDir, "pending");
    const cached = yield* readPendingAppDownload(fileSystem, join, pendingDir);
    if (
      cached === null ||
      !isNewerRelease(cached.version, running) ||
      isDroppedPrerelease(cached.version) ||
      resolveDefaultDesktopUpdateChannel(cached.version) !== state.channel
    ) {
      return null;
    }
    yield* logUpdaterInfo("update run names the app release downloaded earlier", {
      version: cached.version,
    });
    return cached.version;
  }).pipe(Effect.withSpan("desktop.updates.appTargetForRun"));

  // The app runs the release electron-updater downloaded: drop that download.
  // Runs before the startup check, so no download of this launch is going.
  const removeInstalledDownload = Effect.gen(function* () {
    if (Option.isSome(yield* activeUpdateAction)) return;
    const cacheDir = yield* updaterCache;
    yield* removeInstalledAppDownload(fileSystem, join, cacheDir, environment.appVersion);
  });

  const startUpdatePollers: Effect.Effect<void, never, Scope.Scope> = Effect.gen(function* () {
    yield* reviewInstallAttempt;
    // Counts as an attempt so the first window focus at launch leaves the
    // check to the startup pass instead of skipping its delay.
    yield* markCheckAttempted;
    yield* removeInstalledDownload.pipe(
      Effect.andThen(
        Effect.sleep(AUTO_UPDATE_STARTUP_DELAY).pipe(
          Effect.raceFirst(Deferred.await(startupCheckNow)),
        ),
      ),
      Effect.andThen(Effect.when(checkThenDownload("startup"), automaticChecksEnabled)),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.void;
        }
        const error = new DesktopUpdatePollerError({ poller: "startup", cause });
        return logUpdaterError(error.message, {
          errorTag: error._tag,
          poller: error.poller,
        });
      }),
      Effect.forkScoped,
    );
    // checkIfStale handles its own failure, so one bad pass never ends polling.
    yield* Effect.sleep(AUTO_UPDATE_POLL_TICK).pipe(
      Effect.andThen(checkIfStale("poll")),
      Effect.forever,
      Effect.ignoreCause,
      Effect.forkScoped,
    );
  }).pipe(Effect.withSpan("desktop.updates.startPollers"));

  // Brings an app window forward on Settings > App > General, where the version
  // row shows the update.
  const openUpdateSettings = Effect.gen(function* () {
    const window = yield* electronWindow.focusedMainOrFirst;
    if (Option.isNone(window) || window.value.isDestroyed()) return;
    yield* electronWindow.reveal(window.value);
    window.value.webContents.send(IpcChannels.MENU_ACTION_CHANNEL, "open-settings");
  }).pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : logUpdaterWarning("Could not open Settings from an update notification."),
    ),
  );

  const announceUpdate = Effect.fn("desktop.updates.announceUpdate")(function* (
    kind: DesktopUpdateNotice["kind"],
    version: string,
  ) {
    const key = `${kind}:${version}`;
    const notices = yield* loadAnnouncedNotices;
    if (notices.has(key)) return;
    const settings = yield* desktopSettings.get;
    // Notices follow "Check for updates automatically": with it off the
    // person looks for releases from Settings.
    const automatic = readTeamRulesUpdatePolicy().automatic;
    if (!(automatic ?? settings.updatePreferences.checkAutomatically)) return;
    yield* rememberAnnouncedNotice(notices, key);
    const notice = describeUpdateNotice(
      kind,
      version,
      automatic ?? settings.updatePreferences.downloadAutomatically,
    );
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    yield* Effect.try(() =>
      postUpdateNotice(notice, () => {
        void runPromise(openUpdateSettings);
      }),
    ).pipe(
      Effect.catch(() => logUpdaterWarning("Could not show an update notification.", { kind })),
    );
    yield* logUpdaterInfo("update notice posted", { kind, version });
  });

  const handleUpdateAvailable = Effect.fn("desktop.updates.handleUpdateAvailable")(function* (
    raw: unknown,
  ) {
    yield* decodeUpdateInfo(raw).pipe(
      Effect.flatMap(
        Effect.fn("desktop.updates.applyUpdateAvailable")(function* (info) {
          yield* markCheckSucceeded;
          const state = yield* Ref.get(updateStateRef);
          if (isDroppedPrerelease(info.version)) {
            yield* logUpdaterInfo("ignoring a pre-release: include pre-releases is off", {
              version: info.version,
            });
            const checkedAt = yield* currentIsoTimestamp;
            yield* setState(reduceDesktopUpdateStateOnNoUpdate(state, checkedAt));
            yield* Ref.set(lastLoggedDownloadMilestoneRef, -1);
            return;
          }
          const older = isDowngrade(info.version, environment.appVersion);
          if (older || resolveDefaultDesktopUpdateChannel(info.version) !== state.channel) {
            yield* logUpdaterInfo("ignoring update that is older or on another channel", {
              version: info.version,
              channel: state.channel,
            });
            const checkedAt = yield* currentIsoTimestamp;
            yield* setState(reduceDesktopUpdateStateOnNoUpdate(state, checkedAt));
            yield* Ref.set(lastLoggedDownloadMilestoneRef, -1);
            return;
          }

          const checkedAt = yield* currentIsoTimestamp;
          const { releaseNotes, omittedReleaseCount } = normalizeDesktopUpdateReleaseNotes(
            info.releaseNotes,
            info.version,
            state.channel,
          );
          yield* setState(
            reduceDesktopUpdateStateOnUpdateAvailable(
              state,
              info.version,
              checkedAt,
              releaseNotes,
              omittedReleaseCount,
            ),
          );
          yield* Ref.set(lastLoggedDownloadMilestoneRef, -1);
          yield* logUpdaterInfo("update available", {
            version: info.version,
            releaseNoteGroups: releaseNotes.length,
            omittedReleaseCount,
          });
          yield* announceUpdate("available", info.version);
        }),
      ),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.void;
        }
        const error = new DesktopUpdateEventHandlingError({ event: "update-available", cause });
        return logUpdaterWarning(error.message, {
          errorTag: error._tag,
          event: error.event,
        });
      }),
    );
  });

  const handleUpdateNotAvailable = Effect.gen(function* () {
    yield* markCheckSucceeded;
    const checkedAt = yield* currentIsoTimestamp;
    const state = yield* Ref.get(updateStateRef);
    yield* setState(reduceDesktopUpdateStateOnNoUpdate(state, checkedAt));
    yield* Ref.set(lastLoggedDownloadMilestoneRef, -1);
    yield* logUpdaterInfo("no updates available");
  }).pipe(Effect.withSpan("desktop.updates.handleUpdateNotAvailable"));

  const handleUpdaterError = Effect.fn("desktop.updates.handleUpdaterError")(function* (
    cause: unknown,
  ) {
    const activeAction = yield* activeUpdateAction;
    const error = new DesktopUpdaterReportedError({
      operation: Option.match(activeAction, {
        onNone: () => "background" as const,
        onSome: (action) => (action === "install-recovery" ? "install" : action),
      }),
      cause,
    });
    if (Option.isSome(activeAction) && activeAction.value === "install" && !stagingForInstall) {
      const reason = updaterFailureReason(cause);
      yield* recoverFailedInstall(reason ?? error.message);
      yield* logUpdaterError(error.message, {
        errorTag: error._tag,
        operation: error.operation,
        status: updaterFailureDetail(cause).status,
        reason,
      });
      return;
    }

    if (Option.isNone(activeAction)) {
      const checkedAt = yield* currentIsoTimestamp;
      yield* updateState((current) => ({
        ...current,
        status: "error",
        message: error.message,
        checkedAt,
        downloadPercent: null,
        errorContext: current.errorContext,
        canRetry: getCanRetryFromState(current),
      }));
    }

    // electron-updater reports a refused check here before the check fails; checkForUpdates
    // then retries without the token, so this is not yet an error.
    const retriesWithoutToken =
      Option.isSome(activeAction) &&
      activeAction.value === "check" &&
      (yield* Ref.get(feedTokenRef)) !== null &&
      isTokenRejection(cause);
    yield* (retriesWithoutToken ? logUpdaterWarning : logUpdaterError)(error.message, {
      errorTag: error._tag,
      operation: error.operation,
      ...updaterFailureDetail(cause),
    });
  });

  const handleDownloadProgress = Effect.fn("desktop.updates.handleDownloadProgress")(function* (
    raw: unknown,
  ) {
    yield* decodeDownloadProgressInfo(raw).pipe(
      Effect.flatMap(
        Effect.fn("desktop.updates.applyDownloadProgress")(function* (progress) {
          const state = yield* Ref.get(updateStateRef);
          const percent = Math.floor(progress.percent);
          if (shouldBroadcastDownloadProgress(state, progress.percent) || state.message !== null) {
            yield* setState(reduceDesktopUpdateStateOnDownloadProgress(state, progress.percent));
          }
          const milestone = percent - (percent % 10);
          const lastLoggedMilestone = yield* Ref.get(lastLoggedDownloadMilestoneRef);
          if (milestone > lastLoggedMilestone) {
            yield* Ref.set(lastLoggedDownloadMilestoneRef, milestone);
            yield* logUpdaterInfo("download progress", { percent });
          }
        }),
      ),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.void;
        }
        const error = new DesktopUpdateEventHandlingError({ event: "download-progress", cause });
        return logUpdaterWarning(error.message, {
          errorTag: error._tag,
          event: error.event,
        });
      }),
    );
  });

  const handleUpdateDownloaded = Effect.fn("desktop.updates.handleUpdateDownloaded")(function* (
    raw: unknown,
  ) {
    yield* decodeUpdateInfo(raw).pipe(
      Effect.flatMap(
        Effect.fn("desktop.updates.applyUpdateDownloaded")(function* (info) {
          updaterDownload = info.version;
          // "Include pre-releases" may have been turned off while this download ran.
          if (!(yield* isInstallActive)) yield* readPrereleaseSetting;
          // Squirrel.Mac may already hold it, and then a quit installs it whatever happens here.
          if (
            isDroppedPrerelease(info.version) &&
            (yield* electronUpdater.installsOnAnyQuit(info.version))
          ) {
            stagedPrereleases.add(info.version);
          }
          if (isDroppedPrerelease(info.version) && !(yield* isInstallActive)) {
            droppedPrereleases.add(info.version);
            yield* electronUpdater.discardDownload(info.version);
            // This handler runs on its own after the setting read above. A state that no longer
            // follows this download (a newer check, another release) keeps its status and only
            // forgets this version.
            yield* updateState((current) =>
              current.status !== "checking" &&
              (current.availableVersion === info.version ||
                current.downloadedVersion === info.version)
                ? {
                    ...current,
                    status: "up-to-date",
                    availableVersion: null,
                    downloadedVersion: null,
                    releaseNotes: [],
                    omittedReleaseCount: 0,
                    downloadPercent: null,
                    message: null,
                    errorContext: null,
                    canRetry: false,
                  }
                : withoutDroppedPrereleases(current),
            );
            yield* activation.applyActivation;
            yield* logUpdaterInfo("dropped an app pre-release: include pre-releases is off", {
              versions: info.version,
            });
            yield* finishUpdateAction("download");
            return;
          }
          const state = yield* Ref.get(updateStateRef);
          yield* setState(reduceDesktopUpdateStateOnDownloadComplete(state, info.version));
          yield* noteStagedPrerelease;
          yield* logUpdaterInfo("update downloaded", { version: info.version });
          yield* activation.applyActivation;
          yield* announceUpdate("downloaded", info.version);
          // Downloaded is done, even when the updater's download promise never
          // settles: release the updater so a restart can install it.
          yield* finishUpdateAction("download");
        }),
      ),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.void;
        }
        const error = new DesktopUpdateEventHandlingError({ event: "update-downloaded", cause });
        return logUpdaterWarning(error.message, {
          errorTag: error._tag,
          event: error.event,
        });
      }),
    );
  });

  return DesktopUpdates.of({
    getState: Ref.get(updateStateRef),
    isActionActive: activeUpdateAction.pipe(Effect.map(Option.isSome)),
    isInstallActive,
    subscribe: stateMutex.withPermits(1)(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(stateChanges);
        const latest = yield* Ref.get(updateStateRef);
        return { latest, changes: Stream.fromSubscription(subscription) };
      }),
    ),
    emitState,
    disabledReason: resolveDisabledReason,
    configure: Effect.gen(function* () {
      const context = yield* Effect.context<never>();
      const runEffect = (effect: Effect.Effect<void>) => {
        void Effect.runPromiseWith(context)(effect);
      };

      const appUpdateYmlConfig = yield* readAppUpdateYml;
      yield* Ref.set(appUpdateYmlConfigRef, appUpdateYmlConfig);

      if (config.mockUpdates) {
        yield* electronUpdater.setFeedURL({
          provider: "generic",
          url: `http://localhost:${config.mockUpdateServerPort}`,
        } as ElectronUpdater.ElectronUpdaterFeedUrl);
      }

      const settings = yield* desktopSettings.get;
      const enabled = yield* shouldEnableAutoUpdates;
      yield* readPrereleaseSetting;
      yield* setState(createBaseUpdateState(settings.updateChannel, enabled, environment));
      if (!enabled) {
        return;
      }
      yield* Ref.set(updaterConfiguredRef, true);
      yield* Ref.set(backgroundScopeRef, Option.some(yield* Effect.scope));

      yield* electronUpdater.setAutoDownload(false);
      yield* activation.applyActivation;
      yield* applyAutoUpdaterChannel(settings.updateChannel);
      yield* electronUpdater.setDisableDifferentialDownload(disableDifferentialDownload);

      if (isArm64HostRunningIntelBuild(environment.runtimeInfo)) {
        yield* logUpdaterInfo(
          "Apple Silicon host detected while running Intel build; updates will switch to arm64 packages",
        );
      }

      yield* electronUpdater.on("checking-for-update", () => {
        runEffect(
          logUpdaterInfo("looking for updates").pipe(
            Effect.withSpan("desktop.updates.handleCheckingForUpdate"),
          ),
        );
      });
      yield* electronUpdater.on("update-available", (info: unknown) => {
        runEffect(handleUpdateAvailable(info));
      });
      yield* electronUpdater.on("update-not-available", () => {
        runEffect(handleUpdateNotAvailable);
      });
      yield* electronUpdater.on("error", (error: unknown) => {
        runEffect(handleUpdaterError(error));
      });
      yield* electronUpdater.on("download-progress", (progress: unknown) => {
        runEffect(handleDownloadProgress(progress));
      });
      yield* electronUpdater.on("update-downloaded", (info: unknown) => {
        runEffect(handleUpdateDownloaded(info));
      });

      yield* startUpdatePollers;
    }).pipe(Effect.withSpan("desktop.updates.configure")),
    setChannel: Effect.fn("desktop.updates.setChannel")(function* (
      requestedChannel: DesktopUpdateChannel,
    ) {
      const nextChannel = resolveDesktopUpdateChannel(environment.appVersion, requestedChannel);
      yield* Effect.annotateCurrentSpan({ channel: nextChannel });
      const activeAction = yield* tryStartChannelChange;
      if (Option.isSome(activeAction)) {
        return yield* new DesktopUpdateActionInProgressError({
          action: activeAction.value === "install-recovery" ? "install" : activeAction.value,
          requestedChannel,
        });
      }

      return yield* Effect.gen(function* () {
        const state = yield* Ref.get(updateStateRef);
        if (nextChannel === state.channel) {
          return state;
        }

        yield* desktopSettings
          .setUpdateChannel(nextChannel)
          .pipe(
            Effect.mapError(
              (cause) => new DesktopUpdateChannelPersistenceError({ channel: nextChannel, cause }),
            ),
          );

        const enabled = yield* shouldEnableAutoUpdates;
        yield* setState(createBaseUpdateState(nextChannel, enabled, environment));

        if (!enabled || !(yield* Ref.get(updaterConfiguredRef))) {
          return yield* Ref.get(updateStateRef);
        }

        yield* applyAutoUpdaterChannel(nextChannel);
        yield* checkForUpdates("channel-change", "held");
        return yield* Ref.get(updateStateRef);
      }).pipe(Effect.ensuring(finishUpdateAction("channel")));
    }),
    check: Effect.fn("desktop.updates.check")(function* (reason: string) {
      yield* Effect.annotateCurrentSpan({ reason });
      if (!(yield* Ref.get(updaterConfiguredRef))) {
        return {
          checked: false,
          state: yield* Ref.get(updateStateRef),
        };
      }
      const checked = yield* checkThenDownload(reason);
      return {
        checked,
        state: yield* Ref.get(updateStateRef),
      };
    }),
    download: Effect.gen(function* () {
      const result = yield* downloadAvailableUpdate;
      return {
        accepted: result.accepted,
        completed: result.completed,
        state: yield* Ref.get(updateStateRef),
      };
    }).pipe(Effect.withSpan("desktop.updates.download")),
    install: installWithExpectedVersion(),
    installPrepared: (expectedVersion, options) =>
      installWithExpectedVersion(
        expectedVersion,
        options?.serviceLacksRelease === true,
        options?.beforeQuit,
        options?.afterFailure,
      ),
    checkIfStale,
    applyPreferences: applyInstallPreference,
    registerLocalServiceProbe: activation.registerProbe,
    registerServerSettingsPath: (path) =>
      Effect.sync(() => {
        attachedSettingsPath = path;
      }),
    refreshActivation: activation.applyActivation,
    stageForRun: activation.stageForRun,
    appTargetForRun,
  });
});

export const layer = Layer.effect(DesktopUpdates, make);
