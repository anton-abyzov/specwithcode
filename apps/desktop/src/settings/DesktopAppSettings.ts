import {
  DesktopServerExposureModeSchema,
  DesktopUpdateChannelSchema,
  type DesktopServerExposureMode,
  type DesktopUpdateChannel,
  type DesktopUpdatePreferences,
  type DesktopUpdatePreferencesPatch,
} from "@specweave-studio/contracts";
import { fromLenientJson } from "@specweave-studio/shared/schemaJson";
import { resolveSymlinkTarget } from "@specweave-studio/shared/symlink";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import {
  DEFAULT_LINUX_PASSWORD_STORE,
  normalizeLinuxPasswordStorePreference,
  type LinuxPasswordStorePreference,
} from "../linuxSecretStorage.ts";
import {
  resolveDefaultDesktopUpdateChannel,
  resolveDesktopUpdateChannel,
} from "../updates/updateChannels.ts";
import { isValidDistroName } from "../wsl/wslPathParsing.ts";

export interface DesktopSettings {
  readonly localEnvironmentEnabled: boolean;
  readonly linuxPasswordStore: LinuxPasswordStorePreference;
  readonly mainWindowBounds: DesktopWindowBounds | null;
  readonly mainWindowMaximized: boolean;
  // Left out when false or unknown, so settings written by older builds and
  // test fixtures keep their shape.
  readonly mainWindowFullScreen?: boolean;
  readonly mainWindowDisplay?: DesktopWindowDisplay;
  // Where each project's own window was last placed. A list rather than a map
  // because object key order is not stable for integer-like keys, and the
  // order matters here: oldest first, most recently saved last, so the cap
  // forgets the projects that have gone longest without a window.
  readonly projectWindowBounds: readonly DesktopProjectWindowState[];
  readonly serverExposureMode: DesktopServerExposureMode;
  readonly tailscaleServeEnabled: boolean;
  readonly tailscaleServePort: number;
  readonly updateChannel: DesktopUpdateChannel;
  readonly updateChannelConfiguredByUser: boolean;
  /** How updates of the app and of the attached Studio service are applied. */
  readonly updatePreferences: DesktopUpdatePreferences;
  // Was a "local" | "wsl" swap mode in an earlier iteration of the WSL
  // integration. We now run Windows and WSL backends side by side, so the
  // setting is just whether the WSL backend should be running alongside the
  // primary. Persisted documents that still carry the legacy `wslMode: "wsl"`
  // value are migrated to `wslBackendEnabled: true` on load.
  readonly wslBackendEnabled: boolean;
  readonly wslDistro: string | null;
  // When true (and wslBackendEnabled is also true) the desktop runs only
  // the WSL backend as the primary, and the Windows-side Node backend is
  // not started. Designed for users who develop entirely inside WSL and
  // don't want a second backend process running. Defaults to false so
  // existing setups stay on the parallel-backends behavior. Changing
  // this requires a desktop restart because the pool's primary spec is
  // chosen once at layer init.
  readonly wslOnly: boolean;
}

export interface DesktopProjectWindowState {
  readonly projectKey: string;
  readonly bounds: DesktopWindowBounds;
  readonly maximized: boolean;
  readonly fullScreen?: boolean;
  readonly display?: DesktopWindowDisplay;
}

// The monitor a window was showing on when it was saved. The id is the
// operating system's display id (CGDirectDisplayID on macOS), which stays the
// same for one monitor across restarts; the bounds tell how far the monitor
// moved when the arrangement changed.
export interface DesktopWindowDisplay {
  readonly id: number;
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

// What a window remembers besides its normal bounds and maximized state.
export interface DesktopWindowPlacementExtras {
  readonly fullScreen: boolean;
  readonly display: DesktopWindowDisplay | null;
}

export interface DesktopSettingsChange {
  readonly settings: DesktopSettings;
  readonly changed: boolean;
}

const DEFAULT_TAILSCALE_SERVE_PORT = 443;
/** "Restart when idle" stops running work for the update after this long. */
export const DEFAULT_FORCE_INSTALL_AFTER_MINUTES = 2;
const MAX_FORCE_INSTALL_AFTER_MINUTES = 24 * 60;

export function normalizeForceInstallAfterMinutes(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.min(Math.round(value), MAX_FORCE_INSTALL_AFTER_MINUTES)
    : DEFAULT_FORCE_INSTALL_AFTER_MINUTES;
}

/** An automatic service install pauses running work after waiting this long for it. */
export const DEFAULT_PAUSE_WORK_AFTER_MINUTES = 10;
const MAX_PAUSE_WORK_AFTER_MINUTES = 24 * 60;

/** Whole minutes from 1 (the agent never pauses work at once) to a day; else the default. */
export function normalizePauseWorkAfterMinutes(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.min(Math.round(value), MAX_PAUSE_WORK_AFTER_MINUTES)
    : DEFAULT_PAUSE_WORK_AFTER_MINUTES;
}
// Background updates are on by default: check, download, and install at the
// next quit (app) or quiet moment (service). Each step has its own switch.
export const DEFAULT_UPDATE_PREFERENCES: DesktopUpdatePreferences = {
  checkAutomatically: true,
  downloadAutomatically: true,
  installAutomatically: true,
  restartWhenIdle: true,
  forceInstallAfterMinutes: DEFAULT_FORCE_INSTALL_AFTER_MINUTES,
  pauseWorkAfterMinutes: DEFAULT_PAUSE_WORK_AFTER_MINUTES,
};
const MIN_MAIN_WINDOW_SIZE = {
  width: 840,
  height: 620,
} as const;
export const DesktopWindowBoundsSchema = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MIN_MAIN_WINDOW_SIZE.width)),
  height: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MIN_MAIN_WINDOW_SIZE.height)),
});
export type DesktopWindowBounds = typeof DesktopWindowBoundsSchema.Type;
export const DesktopWindowDisplaySchema = Schema.Struct({
  id: Schema.Int,
  bounds: Schema.Struct({
    x: Schema.Int,
    y: Schema.Int,
    width: Schema.Int.check(Schema.isGreaterThan(0)),
    height: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
});
export const DEFAULT_MAIN_WINDOW_SIZE = {
  width: 1100,
  height: 780,
} as const;
// Remembered project window placements are capped so a long-lived install
// that has opened hundreds of projects does not grow the settings file
// without bound.
export const MAX_PROJECT_WINDOW_BOUNDS_ENTRIES = 50;
const MAX_PROJECT_WINDOW_KEY_LENGTH = 1024;

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  localEnvironmentEnabled: true,
  linuxPasswordStore: DEFAULT_LINUX_PASSWORD_STORE,
  mainWindowBounds: null,
  mainWindowMaximized: false,
  projectWindowBounds: [],
  serverExposureMode: "local-only",
  tailscaleServeEnabled: false,
  tailscaleServePort: DEFAULT_TAILSCALE_SERVE_PORT,
  updateChannel: "latest",
  updateChannelConfiguredByUser: false,
  updatePreferences: DEFAULT_UPDATE_PREFERENCES,
  wslBackendEnabled: false,
  wslDistro: null,
  wslOnly: false,
};

const DesktopWindowBoundsDocument = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});

const DesktopSettingsDocument = Schema.Struct({
  localEnvironmentEnabled: Schema.optionalKey(Schema.Boolean),
  linuxPasswordStore: Schema.optionalKey(Schema.Unknown),
  mainWindowBounds: Schema.optionalKey(Schema.NullOr(DesktopWindowBoundsDocument)),
  mainWindowMaximized: Schema.optionalKey(Schema.Boolean),
  // Loose like the monitor below: a bad value must not reset every setting.
  mainWindowFullScreen: Schema.optionalKey(Schema.Unknown),
  mainWindowDisplay: Schema.optionalKey(Schema.Unknown),
  // Kept loose and normalised entry by entry on load, so one damaged entry is
  // dropped on its own instead of failing the whole document and resetting
  // every other setting.
  projectWindowBounds: Schema.optionalKey(Schema.Unknown),
  serverExposureMode: Schema.optionalKey(DesktopServerExposureModeSchema),
  tailscaleServeEnabled: Schema.optionalKey(Schema.Boolean),
  tailscaleServePort: Schema.optionalKey(Schema.Number),
  updateChannel: Schema.optionalKey(DesktopUpdateChannelSchema),
  updateChannelConfiguredByUser: Schema.optionalKey(Schema.Boolean),
  updatePreferences: Schema.optionalKey(
    Schema.Struct({
      checkAutomatically: Schema.optionalKey(Schema.Boolean),
      downloadAutomatically: Schema.optionalKey(Schema.Boolean),
      installAutomatically: Schema.optionalKey(Schema.Boolean),
      restartWhenIdle: Schema.optionalKey(Schema.Boolean),
      forceInstallAfterMinutes: Schema.optionalKey(Schema.Number),
      pauseWorkAfterMinutes: Schema.optionalKey(Schema.Number),
    }),
  ),
  // Newer form of the WSL toggle. `wslMode` is still accepted on load so
  // existing on-disk settings keep working; on the next persist we write the
  // new boolean and the legacy key drops out.
  wslBackendEnabled: Schema.optionalKey(Schema.Boolean),
  wslMode: Schema.optionalKey(Schema.Literals(["local", "wsl"])),
  wslDistro: Schema.optionalKey(Schema.NullOr(Schema.String)),
  wslOnly: Schema.optionalKey(Schema.Boolean),
});

type DesktopSettingsDocument = typeof DesktopSettingsDocument.Type;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const DesktopSettingsJson = fromLenientJson(DesktopSettingsDocument);
const decodeDesktopSettingsJson = Schema.decodeEffect(DesktopSettingsJson);
const encodeDesktopSettingsJson = Schema.encodeEffect(DesktopSettingsJson);
const decodeDesktopWindowBounds = Schema.decodeUnknownOption(DesktopWindowBoundsSchema);
const decodeDesktopWindowDisplay = Schema.decodeUnknownOption(DesktopWindowDisplaySchema);
const desktopWindowDisplayEquivalence = Schema.toEquivalence(DesktopWindowDisplaySchema);
const desktopWindowBoundsEquivalence = Schema.toEquivalence(DesktopWindowBoundsSchema);

const settingsChange = (settings: DesktopSettings, changed: boolean): DesktopSettingsChange => ({
  settings,
  changed,
});

const DesktopSettingsWriteOperation = Schema.Literals([
  "create-temporary-file-name",
  "resolve-symlink",
  "encode-document",
  "create-directory",
  "write-temporary-file",
  "replace-settings-file",
]);
type DesktopSettingsWriteOperation = typeof DesktopSettingsWriteOperation.Type;

export class DesktopSettingsWriteError extends Schema.TaggedError<DesktopSettingsWriteError>()(
  "DesktopSettingsWriteError",
  {
    operation: DesktopSettingsWriteOperation,
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop settings write failed during ${this.operation} at ${this.path}.`;
  }
}

export class DesktopAppSettings extends Context.Service<
  DesktopAppSettings,
  {
    readonly load: Effect.Effect<DesktopSettings>;
    readonly get: Effect.Effect<DesktopSettings>;
    readonly setLocalEnvironmentEnabled: (
      enabled: boolean,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setMainWindowBounds: (
      bounds: DesktopWindowBounds,
      isMaximized: boolean,
      extras?: DesktopWindowPlacementExtras,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setProjectWindowBounds: (
      projectKey: string,
      bounds: DesktopWindowBounds,
      isMaximized: boolean,
      extras?: DesktopWindowPlacementExtras,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setServerExposureMode: (
      mode: DesktopServerExposureMode,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setTailscaleServe: (input: {
      readonly enabled: boolean;
      readonly port: Option.Option<number>;
    }) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setUpdateChannel: (
      channel: DesktopUpdateChannel,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setUpdatePreferences: (
      patch: DesktopUpdatePreferencesPatch,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setWslBackendEnabled: (
      enabled: boolean,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setWslDistro: (
      distro: string | null,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly setWslOnly: (
      enabled: boolean,
    ) => Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError>;
    readonly applyWslWindowsFallback: Effect.Effect<
      DesktopSettingsChange,
      DesktopSettingsWriteError
    >;
    readonly applyWslWindowsFallbackInMemory: Effect.Effect<DesktopSettingsChange>;
  }
>()("@specweave-studio/desktop/settings/DesktopAppSettings") {}

export function resolveDefaultDesktopSettings(appVersion: string): DesktopSettings {
  return {
    ...DEFAULT_DESKTOP_SETTINGS,
    updateChannel: resolveDefaultDesktopUpdateChannel(appVersion),
  };
}

function normalizeTailscaleServePort(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535
    ? value
    : DEFAULT_TAILSCALE_SERVE_PORT;
}

function normalizeWslDistro(value: unknown): string | null {
  return typeof value === "string" && isValidDistroName(value) ? value : null;
}

export function normalizeMainWindowBounds(value: unknown): DesktopWindowBounds | null {
  return Option.getOrNull(decodeDesktopWindowBounds(value));
}

export function normalizeWindowDisplay(value: unknown): DesktopWindowDisplay | null {
  return Option.getOrNull(decodeDesktopWindowDisplay(value));
}

// Only the keys that differ from "not full screen, monitor unknown", so an
// entry saved without them reads back equal to one that never had them.
function placementExtrasFields(extras: DesktopWindowPlacementExtras | undefined): {
  readonly fullScreen?: true;
  readonly display?: DesktopWindowDisplay;
} {
  return {
    ...(extras?.fullScreen === true ? { fullScreen: true as const } : {}),
    ...(extras?.display ? { display: extras.display } : {}),
  };
}

function mainWindowExtrasFields(extras: DesktopWindowPlacementExtras | undefined): {
  readonly mainWindowFullScreen?: true;
  readonly mainWindowDisplay?: DesktopWindowDisplay;
} {
  const { fullScreen, display } = placementExtrasFields(extras);
  return {
    ...(fullScreen ? { mainWindowFullScreen: fullScreen } : {}),
    ...(display ? { mainWindowDisplay: display } : {}),
  };
}

function samePlacementExtras(
  savedFullScreen: boolean | undefined,
  savedDisplay: DesktopWindowDisplay | undefined,
  extras: DesktopWindowPlacementExtras | undefined,
): boolean {
  const display = extras?.display ?? undefined;
  return (
    (savedFullScreen === true) === (extras?.fullScreen === true) &&
    (savedDisplay === undefined || display === undefined
      ? savedDisplay === display
      : desktopWindowDisplayEquivalence(savedDisplay, display))
  );
}

function isValidProjectWindowKey(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= MAX_PROJECT_WINDOW_KEY_LENGTH
  );
}

function capProjectWindowBounds(
  entries: readonly DesktopProjectWindowState[],
): readonly DesktopProjectWindowState[] {
  return entries.length > MAX_PROJECT_WINDOW_BOUNDS_ENTRIES
    ? entries.slice(-MAX_PROJECT_WINDOW_BOUNDS_ENTRIES)
    : entries;
}

function normalizeProjectWindowBounds(value: unknown): readonly DesktopProjectWindowState[] {
  if (!Array.isArray(value)) {
    return [];
  }

  // Insertion order of the map is the saved order. Deleting before setting
  // makes a repeated key take the position of its last occurrence.
  const entriesByKey = new Map<string, DesktopProjectWindowState>();
  for (const entry of value as readonly unknown[]) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const { projectKey, bounds, maximized, fullScreen, display } = entry as Record<string, unknown>;
    if (!isValidProjectWindowKey(projectKey)) {
      continue;
    }
    const normalizedBounds = normalizeMainWindowBounds(bounds);
    if (normalizedBounds === null) {
      continue;
    }
    entriesByKey.delete(projectKey);
    const normalizedDisplay = normalizeWindowDisplay(display);
    entriesByKey.set(projectKey, {
      projectKey,
      bounds: normalizedBounds,
      maximized: maximized === true,
      ...placementExtrasFields({ fullScreen: fullScreen === true, display: normalizedDisplay }),
    });
  }

  return capProjectWindowBounds([...entriesByKey.values()]);
}

export function findProjectWindowState(
  settings: DesktopSettings,
  projectKey: string,
): DesktopProjectWindowState | null {
  return settings.projectWindowBounds.find((entry) => entry.projectKey === projectKey) ?? null;
}

function normalizeDesktopSettingsDocument(
  parsed: DesktopSettingsDocument,
  appVersion: string,
): DesktopSettings {
  const defaultSettings = resolveDefaultDesktopSettings(appVersion);
  const mainWindowBounds = normalizeMainWindowBounds(parsed.mainWindowBounds);
  const parsedUpdateChannel = Option.fromNullishOr(parsed.updateChannel);
  const isLegacySettings = parsed.updateChannelConfiguredByUser === undefined;
  // The Insiders track is retired: a saved `nightly` on a released build is no choice any more
  // and reads as the default, Stable. Only a `-nightly` developer build keeps it.
  const savedInsiders =
    Option.contains(parsedUpdateChannel, "nightly") &&
    resolveDesktopUpdateChannel(appVersion, "nightly") !== "nightly";
  const updateChannelConfiguredByUser =
    !savedInsiders &&
    (parsed.updateChannelConfiguredByUser === true ||
      (isLegacySettings && Option.contains(parsedUpdateChannel, "nightly")));

  // Newer form wins when both are present; otherwise fall back to the legacy
  // `wslMode === "wsl"` signal so users coming off the swap-mode build keep
  // their WSL backend enabled.
  const wslBackendEnabled =
    parsed.wslBackendEnabled === true ||
    (parsed.wslBackendEnabled === undefined && parsed.wslMode === "wsl");

  return {
    localEnvironmentEnabled: parsed.localEnvironmentEnabled !== false,
    linuxPasswordStore: normalizeLinuxPasswordStorePreference(parsed.linuxPasswordStore),
    mainWindowBounds,
    mainWindowMaximized: mainWindowBounds !== null && parsed.mainWindowMaximized === true,
    ...(mainWindowBounds === null
      ? {}
      : mainWindowExtrasFields({
          fullScreen: parsed.mainWindowFullScreen === true,
          display: normalizeWindowDisplay(parsed.mainWindowDisplay),
        })),
    projectWindowBounds: normalizeProjectWindowBounds(parsed.projectWindowBounds),
    serverExposureMode:
      parsed.serverExposureMode === "network-accessible" ? "network-accessible" : "local-only",
    tailscaleServeEnabled: parsed.tailscaleServeEnabled === true,
    tailscaleServePort: normalizeTailscaleServePort(parsed.tailscaleServePort),
    updateChannel: updateChannelConfiguredByUser
      ? Option.getOrElse(parsedUpdateChannel, () => defaultSettings.updateChannel)
      : defaultSettings.updateChannel,
    updateChannelConfiguredByUser,
    updatePreferences: {
      checkAutomatically: parsed.updatePreferences?.checkAutomatically !== false,
      downloadAutomatically: parsed.updatePreferences?.downloadAutomatically !== false,
      installAutomatically: parsed.updatePreferences?.installAutomatically !== false,
      restartWhenIdle: parsed.updatePreferences?.restartWhenIdle !== false,
      forceInstallAfterMinutes: normalizeForceInstallAfterMinutes(
        parsed.updatePreferences?.forceInstallAfterMinutes,
      ),
      pauseWorkAfterMinutes: normalizePauseWorkAfterMinutes(
        parsed.updatePreferences?.pauseWorkAfterMinutes,
      ),
    },
    wslBackendEnabled,
    wslDistro: normalizeWslDistro(parsed.wslDistro),
    wslOnly: parsed.wslOnly === true,
  };
}

function toDesktopSettingsDocument(
  settings: DesktopSettings,
  defaults: DesktopSettings,
): DesktopSettingsDocument {
  const document: Mutable<DesktopSettingsDocument> = {};

  if (settings.localEnvironmentEnabled !== defaults.localEnvironmentEnabled) {
    document.localEnvironmentEnabled = settings.localEnvironmentEnabled;
  }

  if (settings.linuxPasswordStore !== defaults.linuxPasswordStore) {
    document.linuxPasswordStore = settings.linuxPasswordStore;
  }
  if (settings.mainWindowBounds !== null) {
    document.mainWindowBounds = settings.mainWindowBounds;
  }
  if (settings.mainWindowMaximized) {
    document.mainWindowMaximized = true;
  }
  if (settings.mainWindowBounds !== null && settings.mainWindowFullScreen === true) {
    document.mainWindowFullScreen = true;
  }
  if (settings.mainWindowBounds !== null && settings.mainWindowDisplay !== undefined) {
    document.mainWindowDisplay = settings.mainWindowDisplay;
  }
  if (settings.projectWindowBounds.length > 0) {
    document.projectWindowBounds = settings.projectWindowBounds;
  }
  if (settings.serverExposureMode !== defaults.serverExposureMode) {
    document.serverExposureMode = settings.serverExposureMode;
  }
  if (settings.tailscaleServeEnabled !== defaults.tailscaleServeEnabled) {
    document.tailscaleServeEnabled = settings.tailscaleServeEnabled;
  }
  if (settings.tailscaleServePort !== defaults.tailscaleServePort) {
    document.tailscaleServePort = settings.tailscaleServePort;
  }
  if (settings.updateChannel !== defaults.updateChannel) {
    document.updateChannel = settings.updateChannel;
  }
  if (settings.updateChannelConfiguredByUser !== defaults.updateChannelConfiguredByUser) {
    document.updateChannelConfiguredByUser = settings.updateChannelConfiguredByUser;
  }
  if (
    settings.updatePreferences.checkAutomatically !==
      defaults.updatePreferences.checkAutomatically ||
    settings.updatePreferences.downloadAutomatically !==
      defaults.updatePreferences.downloadAutomatically ||
    settings.updatePreferences.installAutomatically !==
      defaults.updatePreferences.installAutomatically ||
    settings.updatePreferences.restartWhenIdle !== defaults.updatePreferences.restartWhenIdle ||
    (settings.updatePreferences.forceInstallAfterMinutes ?? DEFAULT_FORCE_INSTALL_AFTER_MINUTES) !==
      (defaults.updatePreferences.forceInstallAfterMinutes ??
        DEFAULT_FORCE_INSTALL_AFTER_MINUTES) ||
    (settings.updatePreferences.pauseWorkAfterMinutes ?? DEFAULT_PAUSE_WORK_AFTER_MINUTES) !==
      (defaults.updatePreferences.pauseWorkAfterMinutes ?? DEFAULT_PAUSE_WORK_AFTER_MINUTES)
  ) {
    document.updatePreferences = { ...settings.updatePreferences };
  }
  if (settings.wslBackendEnabled !== defaults.wslBackendEnabled) {
    document.wslBackendEnabled = settings.wslBackendEnabled;
  }
  if (settings.wslDistro !== defaults.wslDistro) {
    document.wslDistro = settings.wslDistro;
  }
  if (settings.wslOnly !== defaults.wslOnly) {
    document.wslOnly = settings.wslOnly;
  }

  return document;
}

function setServerExposureMode(
  settings: DesktopSettings,
  requestedMode: DesktopServerExposureMode,
): DesktopSettings {
  return settings.serverExposureMode === requestedMode
    ? settings
    : {
        ...settings,
        serverExposureMode: requestedMode,
      };
}

function setMainWindowBounds(
  settings: DesktopSettings,
  bounds: DesktopWindowBounds,
  isMaximized: boolean,
  extras?: DesktopWindowPlacementExtras,
): DesktopSettings {
  if (
    settings.mainWindowBounds !== null &&
    desktopWindowBoundsEquivalence(settings.mainWindowBounds, bounds) &&
    settings.mainWindowMaximized === isMaximized &&
    samePlacementExtras(settings.mainWindowFullScreen, settings.mainWindowDisplay, extras)
  ) {
    return settings;
  }
  const { mainWindowFullScreen: _fullScreen, mainWindowDisplay: _display, ...rest } = settings;
  return {
    ...rest,
    mainWindowBounds: bounds,
    mainWindowMaximized: isMaximized,
    ...mainWindowExtrasFields(extras),
  };
}

function setProjectWindowBounds(
  settings: DesktopSettings,
  projectKey: string,
  bounds: DesktopWindowBounds,
  isMaximized: boolean,
  extras?: DesktopWindowPlacementExtras,
): DesktopSettings {
  if (!isValidProjectWindowKey(projectKey)) {
    return settings;
  }

  // Window move and resize events arrive in bursts. Only an entry that is
  // already the newest and unchanged can skip the write; an unchanged entry
  // further back still has to move to the end so it is the last to be evicted.
  const entries = settings.projectWindowBounds;
  const newest = entries[entries.length - 1];
  if (
    newest !== undefined &&
    newest.projectKey === projectKey &&
    newest.maximized === isMaximized &&
    desktopWindowBoundsEquivalence(newest.bounds, bounds) &&
    samePlacementExtras(newest.fullScreen, newest.display, extras)
  ) {
    return settings;
  }

  return {
    ...settings,
    projectWindowBounds: capProjectWindowBounds([
      ...entries.filter((entry) => entry.projectKey !== projectKey),
      { projectKey, bounds, maximized: isMaximized, ...placementExtrasFields(extras) },
    ]),
  };
}

function setTailscaleServe(
  settings: DesktopSettings,
  input: { readonly enabled: boolean; readonly port: Option.Option<number> },
): DesktopSettings {
  const port = Option.match(input.port, {
    onNone: () => settings.tailscaleServePort,
    onSome: normalizeTailscaleServePort,
  });
  return settings.tailscaleServeEnabled === input.enabled && settings.tailscaleServePort === port
    ? settings
    : {
        ...settings,
        tailscaleServeEnabled: input.enabled,
        tailscaleServePort: port,
      };
}

function setUpdateChannel(
  settings: DesktopSettings,
  requestedChannel: DesktopUpdateChannel,
): DesktopSettings {
  return settings.updateChannel === requestedChannel
    ? settings
    : {
        ...settings,
        updateChannel: requestedChannel,
        updateChannelConfiguredByUser: true,
      };
}

export function setUpdatePreferences(
  settings: DesktopSettings,
  patch: DesktopUpdatePreferencesPatch,
): DesktopSettings {
  const next: DesktopUpdatePreferences = {
    ...settings.updatePreferences,
    ...patch,
    forceInstallAfterMinutes: normalizeForceInstallAfterMinutes(
      patch.forceInstallAfterMinutes ?? settings.updatePreferences.forceInstallAfterMinutes,
    ),
    pauseWorkAfterMinutes: normalizePauseWorkAfterMinutes(
      patch.pauseWorkAfterMinutes ?? settings.updatePreferences.pauseWorkAfterMinutes,
    ),
  };
  const current = settings.updatePreferences;
  return next.checkAutomatically === current.checkAutomatically &&
    next.downloadAutomatically === current.downloadAutomatically &&
    next.installAutomatically === current.installAutomatically &&
    next.restartWhenIdle === current.restartWhenIdle &&
    next.forceInstallAfterMinutes === current.forceInstallAfterMinutes &&
    next.pauseWorkAfterMinutes === current.pauseWorkAfterMinutes
    ? settings
    : { ...settings, updatePreferences: next };
}

function setWslBackendEnabled(settings: DesktopSettings, enabled: boolean): DesktopSettings {
  return settings.wslBackendEnabled === enabled
    ? settings
    : {
        ...settings,
        wslBackendEnabled: enabled,
      };
}

function setWslDistro(settings: DesktopSettings, distro: string | null): DesktopSettings {
  const normalized = normalizeWslDistro(distro);
  return settings.wslDistro === normalized
    ? settings
    : {
        ...settings,
        wslDistro: normalized,
      };
}

function setWslOnly(settings: DesktopSettings, enabled: boolean): DesktopSettings {
  return settings.wslOnly === enabled
    ? settings
    : {
        ...settings,
        wslOnly: enabled,
      };
}

function setLocalEnvironmentEnabled(settings: DesktopSettings, enabled: boolean): DesktopSettings {
  return settings.localEnvironmentEnabled === enabled
    ? settings
    : { ...settings, localEnvironmentEnabled: enabled };
}

function applyWslWindowsFallback(settings: DesktopSettings): DesktopSettings {
  return setWslOnly(setWslBackendEnabled(settings, false), false);
}

function readSettings(
  fileSystem: FileSystem.FileSystem,
  settingsPath: string,
  appVersion: string,
): Effect.Effect<DesktopSettings> {
  const defaultSettings = resolveDefaultDesktopSettings(appVersion);

  return fileSystem.readFileString(settingsPath).pipe(
    Effect.option,
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(defaultSettings),
        onSome: (raw) =>
          decodeDesktopSettingsJson(raw).pipe(
            Effect.map((parsed) => normalizeDesktopSettingsDocument(parsed, appVersion)),
            Effect.orElseSucceed(() => defaultSettings),
          ),
      }),
    ),
  );
}

const writeSettings = Effect.fn("desktop.settings.writeSettings")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly settingsPath: string;
  readonly settings: DesktopSettings;
  readonly defaultSettings: DesktopSettings;
  readonly suffix: string;
}): Effect.fn.Return<void, DesktopSettingsWriteError> {
  const targetPath = yield* resolveSymlinkTarget(input.settingsPath).pipe(
    Effect.provideService(FileSystem.FileSystem, input.fileSystem),
    Effect.provideService(Path.Path, input.path),
    Effect.mapError(
      (cause) =>
        new DesktopSettingsWriteError({
          operation: "resolve-symlink",
          path: input.settingsPath,
          cause,
        }),
    ),
  );
  const directory = input.path.dirname(targetPath);
  const tempPath = `${targetPath}.${process.pid}.${input.suffix}.tmp`;
  const encoded = yield* encodeDesktopSettingsJson(
    toDesktopSettingsDocument(input.settings, input.defaultSettings),
  ).pipe(
    Effect.mapError(
      (cause) =>
        new DesktopSettingsWriteError({
          operation: "encode-document",
          path: input.settingsPath,
          cause,
        }),
    ),
  );
  yield* input.fileSystem.makeDirectory(directory, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new DesktopSettingsWriteError({
          operation: "create-directory",
          path: directory,
          cause,
        }),
    ),
  );
  yield* input.fileSystem.writeFileString(tempPath, `${encoded}\n`).pipe(
    Effect.mapError(
      (cause) =>
        new DesktopSettingsWriteError({
          operation: "write-temporary-file",
          path: tempPath,
          cause,
        }),
    ),
  );
  yield* input.fileSystem.rename(tempPath, targetPath).pipe(
    Effect.mapError(
      (cause) =>
        new DesktopSettingsWriteError({
          operation: "replace-settings-file",
          path: input.settingsPath,
          cause,
        }),
    ),
  );
});

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const settingsRef = yield* SynchronizedRef.make(environment.defaultDesktopSettings);

  const updateInMemory = (update: (settings: DesktopSettings) => DesktopSettings) =>
    SynchronizedRef.modify(settingsRef, (settings) => {
      const nextSettings = update(settings);
      return [settingsChange(nextSettings, nextSettings !== settings), nextSettings] as const;
    });

  const persist = (
    update: (settings: DesktopSettings) => DesktopSettings,
  ): Effect.Effect<DesktopSettingsChange, DesktopSettingsWriteError> =>
    SynchronizedRef.modifyEffect(settingsRef, (settings) => {
      const nextSettings = update(settings);
      if (nextSettings === settings) {
        return Effect.succeed([settingsChange(settings, false), settings] as const);
      }

      return crypto.randomUUIDv4.pipe(
        Effect.map((uuid) => uuid.replace(/-/g, "")),
        Effect.mapError(
          (cause) =>
            new DesktopSettingsWriteError({
              operation: "create-temporary-file-name",
              path: environment.desktopSettingsPath,
              cause,
            }),
        ),
        Effect.flatMap((suffix) =>
          writeSettings({
            fileSystem,
            path,
            settingsPath: environment.desktopSettingsPath,
            settings: nextSettings,
            defaultSettings: environment.defaultDesktopSettings,
            suffix,
          }),
        ),
        Effect.as([settingsChange(nextSettings, true), nextSettings] as const),
      );
    });

  return DesktopAppSettings.of({
    get: SynchronizedRef.get(settingsRef),
    load: Effect.gen(function* () {
      const settings = yield* readSettings(
        fileSystem,
        environment.desktopSettingsPath,
        environment.appVersion,
      );
      return yield* SynchronizedRef.setAndGet(settingsRef, settings);
    }).pipe(Effect.withSpan("desktop.settings.load")),
    setMainWindowBounds: (bounds, isMaximized, extras) =>
      persist((settings) => setMainWindowBounds(settings, bounds, isMaximized, extras)).pipe(
        Effect.withSpan("desktop.settings.setMainWindowBounds", {
          attributes: {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            isMaximized,
            isFullScreen: extras?.fullScreen === true,
            displayId: extras?.display?.id ?? -1,
          },
        }),
      ),
    // The project key is left out of the span on purpose: it can contain a
    // filesystem path.
    setProjectWindowBounds: (projectKey, bounds, isMaximized, extras) =>
      persist((settings) =>
        setProjectWindowBounds(settings, projectKey, bounds, isMaximized, extras),
      ).pipe(
        Effect.withSpan("desktop.settings.setProjectWindowBounds", {
          attributes: {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            isMaximized,
          },
        }),
      ),
    setServerExposureMode: (mode) =>
      persist((settings) => setServerExposureMode(settings, mode)).pipe(
        Effect.withSpan("desktop.settings.setServerExposureMode", { attributes: { mode } }),
      ),
    setTailscaleServe: (input) =>
      persist((settings) => setTailscaleServe(settings, input)).pipe(
        Effect.withSpan("desktop.settings.setTailscaleServe", { attributes: input }),
      ),
    setUpdateChannel: (channel) =>
      persist((settings) => setUpdateChannel(settings, channel)).pipe(
        Effect.withSpan("desktop.settings.setUpdateChannel", { attributes: { channel } }),
      ),
    setUpdatePreferences: (patch) =>
      persist((settings) => setUpdatePreferences(settings, patch)).pipe(
        Effect.withSpan("desktop.settings.setUpdatePreferences", { attributes: patch }),
      ),
    setWslBackendEnabled: (enabled) =>
      persist((settings) => setWslBackendEnabled(settings, enabled)).pipe(
        Effect.withSpan("desktop.settings.setWslBackendEnabled", { attributes: { enabled } }),
      ),
    setWslDistro: (distro) =>
      persist((settings) => setWslDistro(settings, distro)).pipe(
        Effect.withSpan("desktop.settings.setWslDistro", {
          attributes: { distro: distro ?? null },
        }),
      ),
    setWslOnly: (enabled) =>
      persist((settings) => setWslOnly(settings, enabled)).pipe(
        Effect.withSpan("desktop.settings.setWslOnly", { attributes: { enabled } }),
      ),
    setLocalEnvironmentEnabled: (enabled) =>
      persist((settings) => setLocalEnvironmentEnabled(settings, enabled)).pipe(
        Effect.withSpan("desktop.settings.setLocalEnvironmentEnabled", { attributes: { enabled } }),
      ),
    applyWslWindowsFallback: persist(applyWslWindowsFallback).pipe(
      Effect.withSpan("desktop.settings.applyWslWindowsFallback"),
    ),
    applyWslWindowsFallbackInMemory: updateInMemory(applyWslWindowsFallback).pipe(
      Effect.withSpan("desktop.settings.applyWslWindowsFallbackInMemory"),
    ),
  });
});

export const layer = Layer.effect(DesktopAppSettings, make);

export const layerTest = (initialSettings: DesktopSettings = DEFAULT_DESKTOP_SETTINGS) =>
  Layer.effect(
    DesktopAppSettings,
    Effect.gen(function* () {
      const settingsRef = yield* SynchronizedRef.make(initialSettings);
      const update = (f: (settings: DesktopSettings) => DesktopSettings) =>
        SynchronizedRef.modify(settingsRef, (settings) => {
          const nextSettings = f(settings);
          return [
            {
              settings: nextSettings,
              changed: nextSettings !== settings,
            },
            nextSettings,
          ] as const;
        });

      return DesktopAppSettings.of({
        get: SynchronizedRef.get(settingsRef),
        load: SynchronizedRef.get(settingsRef),
        setMainWindowBounds: (bounds, isMaximized, extras) =>
          update((settings) => setMainWindowBounds(settings, bounds, isMaximized, extras)),
        setProjectWindowBounds: (projectKey, bounds, isMaximized, extras) =>
          update((settings) =>
            setProjectWindowBounds(settings, projectKey, bounds, isMaximized, extras),
          ),
        setServerExposureMode: (mode) =>
          update((settings) => setServerExposureMode(settings, mode)),
        setTailscaleServe: (input) => update((settings) => setTailscaleServe(settings, input)),
        setUpdateChannel: (channel) => update((settings) => setUpdateChannel(settings, channel)),
        setUpdatePreferences: (patch) =>
          update((settings) => setUpdatePreferences(settings, patch)),
        setWslBackendEnabled: (enabled) =>
          update((settings) => setWslBackendEnabled(settings, enabled)),
        setWslDistro: (distro) => update((settings) => setWslDistro(settings, distro)),
        setWslOnly: (enabled) => update((settings) => setWslOnly(settings, enabled)),
        setLocalEnvironmentEnabled: (enabled) =>
          update((settings) => setLocalEnvironmentEnabled(settings, enabled)),
        applyWslWindowsFallback: update(applyWslWindowsFallback),
        applyWslWindowsFallbackInMemory: update(applyWslWindowsFallback),
      });
    }),
  );
