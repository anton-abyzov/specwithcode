export {
  DesktopUpdatePreferencesSchema,
  DesktopUpdatePreferencesPatchSchema,
  StudioServiceUpdateStatusSchema,
  StudioServiceUpdateStateSchema,
} from "./managedUpdates.ts";
export type {
  DesktopUpdatePreferences,
  DesktopUpdatePreferencesPatch,
  StudioServiceUpdateStatus,
  StudioServiceUpdateState,
} from "./managedUpdates.ts";
import type { DesktopUpdateBridge } from "./desktopUpdateBridge.ts";
import type { DesktopArtifactAppsBridge } from "./artifactApps.ts";
export type { DesktopUpdateBridge } from "./desktopUpdateBridge.ts";
export * from "./desktopUpdateState.ts";
export * from "./desktopUpdateActions.ts";
import * as Schema from "effect/Schema";

import { SnapShotSource } from "./chatAttachment.ts";
import { EnvironmentId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { BrowserProfileId } from "./browserProfile.ts";
import type { DesktopKeepAwakeReport, DesktopKeepAwakeState } from "./keepAwake.ts";
import type { ScreenShareBridge } from "./screenShare.ts";
import type {
  ComputerUseAction,
  ComputerUseActionResult,
  ComputerUsePermission,
  ComputerUsePermissions,
} from "./computerUse.ts";
import type {
  BrowserImportResult,
  BrowserImportSource,
  BrowserImportSourceId,
} from "./browserImport.ts";
import { AuthAccessTokenResult, AuthSessionState, AuthWebSocketTicketResult } from "./auth.ts";
import { AdvertisedEndpoint } from "./remoteAccess.ts";
import { ExecutionEnvironmentDescriptor } from "./environment.ts";
import {
  type ClientSettings,
  type QuitConfirmationMode,
  type SnapShotKeyChord,
  SnapShotShortcut,
} from "./settings.ts";
import type { EditorId } from "./editor.ts";
import type { ExternalBrowser, OpenInExternalBrowserInput } from "./externalBrowser.ts";
import type { PreviewForwardedShortcut } from "./keybindings.ts";

import type {
  DesktopAppActivationRequest,
  DesktopAppActivationResponse,
} from "./desktopAppActivation.ts";

export interface ContextMenuItem<T extends string = string> {
  id: T;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Renders as a non-interactive section header label. Web fallback only — stripped on desktop native menus. */
  header?: boolean;
  /** Icon keyword resolved by the web fallback. Stripped on desktop native menus. */
  icon?: string;
  /** Inserts a visual section divider immediately before this item. */
  separatorBefore?: boolean;
  /** Shows a check mark. Used to mark the current option inside a submenu. */
  checked?: boolean;
  children?: readonly ContextMenuItem<T>[];
}

export type QuitShortcutHintEvent =
  | { readonly state: "down"; readonly mode: Exclude<QuitConfirmationMode, "direct"> }
  | { readonly state: "up" };

export interface ContextMenuItemSchemaType {
  readonly id: string;
  readonly label: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly header?: boolean;
  readonly icon?: string;
  readonly separatorBefore?: boolean;
  readonly checked?: boolean;
  readonly children?: readonly ContextMenuItemSchemaType[];
}

export const ContextMenuItemSchema: Schema.Codec<ContextMenuItemSchemaType> = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  destructive: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  header: Schema.optionalKey(Schema.Boolean),
  icon: Schema.optionalKey(Schema.String),
  separatorBefore: Schema.optionalKey(Schema.Boolean),
  checked: Schema.optionalKey(Schema.Boolean),
  children: Schema.optionalKey(
    Schema.Array(
      Schema.suspend((): Schema.Codec<ContextMenuItemSchemaType> => ContextMenuItemSchema),
    ),
  ),
});

export type DesktopTheme = "light" | "dark" | "system";
export type DesktopAppStageLabel = "Alpha" | "Dev" | "Nightly";

export const DesktopThemeSchema = Schema.Literals(["light", "dark", "system"]);
export const DesktopAppStageLabelSchema = Schema.Literals(["Alpha", "Dev", "Nightly"]);

export interface DesktopAppBranding {
  baseName: string;
  stageLabel: DesktopAppStageLabel;
  displayName: string;
}

export const DesktopAppBrandingSchema = Schema.Struct({
  baseName: Schema.String,
  stageLabel: DesktopAppStageLabelSchema,
  displayName: Schema.String,
});

export const DesktopSnapShotMode = Schema.Literals(["direct", "portal", "unavailable"]);
export type DesktopSnapShotMode = typeof DesktopSnapShotMode.Type;

export const DesktopCaptureExtensionState = Schema.Struct({
  status: Schema.Literals([
    "not-installed",
    "disabled",
    "enabled",
    "restart-required",
    "update-required",
    "extensions-disabled",
    "unsupported",
    "error",
  ]),
  message: Schema.String,
});
export type DesktopCaptureExtensionState = typeof DesktopCaptureExtensionState.Type;

export const DesktopCaptureHelperState = Schema.Struct({
  status: Schema.Literals(["not-installed", "update-required", "ready", "error"]),
  message: Schema.String,
  feedbackAvailable: Schema.optional(Schema.Boolean),
});
export type DesktopCaptureHelperState = typeof DesktopCaptureHelperState.Type;

export const DesktopSnapShotSetupAction = Schema.Literals([
  "install-extension",
  "enable-extension",
  "disable-extension",
  "install-kde-helper",
  "remove-kde-helper",
  "install-hyprland-helper",
  "remove-hyprland-helper",
  "test-mac-capture",
  "allow-screen-recording",
  "allow-accessibility",
  "retry-shortcut",
]);
export type DesktopSnapShotSetupAction = typeof DesktopSnapShotSetupAction.Type;

export const DesktopCaptureConfigRequest = Schema.Struct({
  operation: Schema.Literals(["install", "remove"]),
  chooseFile: Schema.Boolean,
  shortcut: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
});
export type DesktopCaptureConfigRequest = typeof DesktopCaptureConfigRequest.Type;

export const DesktopCaptureConfigPreview = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  resolvedPath: Schema.String,
  before: Schema.String,
  after: Schema.String,
  shortcut: Schema.String,
  operation: Schema.Literals(["install", "remove"]),
});
export type DesktopCaptureConfigPreview = typeof DesktopCaptureConfigPreview.Type;

export const DesktopCaptureConfigApplied = Schema.Struct({
  backupPath: Schema.NullOr(Schema.String),
  warning: Schema.NullOr(Schema.String),
});
export type DesktopCaptureConfigApplied = typeof DesktopCaptureConfigApplied.Type;

export const DesktopSnapShotState = Schema.Struct({
  mode: DesktopSnapShotMode,
  windows: Schema.optional(Schema.Boolean),
  linuxDesktop: Schema.optional(Schema.Literals(["gnome", "kde", "niri", "hyprland"])),
  linuxBackend: Schema.optional(
    Schema.Literals(["screenshot-portal", "gnome-extension", "niri", "kde", "hyprland", "picker"]),
  ),
  linuxFeedbackAvailable: Schema.optional(Schema.Boolean),
  shortcut: SnapShotShortcut,
  shortcutRegistered: Schema.Boolean,
  shortcutPending: Schema.optional(Schema.Boolean),
  shortcutCanRetry: Schema.optional(Schema.Boolean),
  shortcutLabel: Schema.optional(Schema.String),
  shortcutMessage: Schema.NullOr(Schema.String),
  shortcutBinding: Schema.optional(Schema.String),
  shortcutConfigPath: Schema.optional(Schema.String),
  shortcutActionRegistered: Schema.optional(Schema.Boolean),
  gnomeExtension: Schema.optional(DesktopCaptureExtensionState),
  kdeHelper: Schema.optional(DesktopCaptureHelperState),
  hyprlandHelper: Schema.optional(DesktopCaptureHelperState),
  macPermissions: Schema.optional(
    Schema.Struct({ screenRecording: Schema.Boolean, accessibility: Schema.Boolean }),
  ),
  shortcutVerified: Schema.optional(Schema.Boolean),
  message: Schema.NullOr(Schema.String),
});
export type DesktopSnapShotState = typeof DesktopSnapShotState.Type;

/** The quick pop-up as the desktop shell has it now (1678). */
export const DesktopQuickAskState = Schema.Struct({
  enabled: Schema.Boolean,
  /** False when the shortcut is off, refused, or this desktop cannot register one. */
  shortcutRegistered: Schema.Boolean,
  /** False where the desktop gives an app no shortcut at all (Wayland): nothing to change. */
  shortcutSupported: Schema.Boolean,
  shortcutMessage: Schema.NullOr(Schema.String),
  /** Whether the window is drawn on system glass now (setting, platform and accessibility). */
  glass: Schema.Boolean,
  /** Whether this platform has a glass material at all, for the settings page. */
  glassSupported: Schema.Boolean,
  /** Milliseconds from the last request to show the pop-up until it was on screen. */
  lastShowMs: Schema.NullOr(Schema.Number),
});
export type DesktopQuickAskState = typeof DesktopQuickAskState.Type;

/** The conversation a pop-up hands to the main window. */
export const DesktopQuickAskThreadTarget = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
});
export type DesktopQuickAskThreadTarget = typeof DesktopQuickAskThreadTarget.Type;

/** The main window's menu action that opens a pop-up conversation: this prefix, then `<environment>/<thread>`. */
export const DESKTOP_QUICK_ASK_OPEN_ACTION_PREFIX = "quick-ask-open:";

export const DesktopSnapShotShortcutAvailability = Schema.Struct({
  available: Schema.Boolean,
  message: Schema.NullOr(Schema.String),
});
export type DesktopSnapShotShortcutAvailability = typeof DesktopSnapShotShortcutAvailability.Type;

export const DesktopSnapShotId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-f0-9-]+$/i),
);
export type DesktopSnapShotId = typeof DesktopSnapShotId.Type;

/** Main-process capture lifecycle pushes. `id` is absent for failures before a capture exists. */
export const DesktopSnapShotEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("requested"), id: DesktopSnapShotId }),
  Schema.Struct({ type: Schema.Literal("started"), id: DesktopSnapShotId }),
  Schema.Struct({ type: Schema.Literal("ready"), id: DesktopSnapShotId }),
  Schema.Struct({ type: Schema.Literal("failed"), id: Schema.optional(DesktopSnapShotId) }),
  Schema.Struct({ type: Schema.Literal("shortcut-changed") }),
]);
export type DesktopSnapShotEvent = typeof DesktopSnapShotEvent.Type;

export const DesktopPendingSnapShot = Schema.Struct({
  id: DesktopSnapShotId,
  name: Schema.String,
  mimeType: Schema.Literal("image/png"),
  sizeBytes: Schema.Int,
  source: SnapShotSource,
});
export type DesktopPendingSnapShot = typeof DesktopPendingSnapShot.Type;

export const DesktopSnapShot = Schema.Struct({
  ...DesktopPendingSnapShot.fields,
  dataUrl: Schema.String,
});
export type DesktopSnapShot = typeof DesktopSnapShot.Type;

export const DesktopSnapShotAnimationDestination = Schema.Struct({
  id: DesktopSnapShotId,
  viewportFrame: Schema.Struct({
    x: Schema.Number,
    y: Schema.Number,
    width: Schema.Number,
    height: Schema.Number,
  }),
  backgroundColor: Schema.String,
  borderColor: Schema.String,
  borderWidth: Schema.Number,
  cornerRadius: Schema.Number,
  details: Schema.optional(
    Schema.Struct({
      appName: SnapShotSource.fields.appName,
      windowTitle: SnapShotSource.fields.windowTitle,
      appIconDataUrl: SnapShotSource.fields.appIconDataUrl,
    }),
  ),
});
export type DesktopSnapShotAnimationDestination = typeof DesktopSnapShotAnimationDestination.Type;

// Stable id for the Windows-native primary backend. Desktop side wraps
// this with a brand inside DesktopBackendManager; web side keeps it as
// a plain string so the env-runtime can compare against it without
// importing brand machinery from the desktop package.
export const PRIMARY_LOCAL_ENVIRONMENT_ID = "primary";

export interface DesktopEnvironmentBootstrap {
  // Stable backend instance id (e.g. "primary" or "wsl:ubuntu"). The
  // web env runtime keys local environments off this so projects
  // routed to a specific backend reopen against the same one.
  id: string;
  label: string;
  // Concrete WSL distro used by the current backend run. This stays separate
  // from id because a default-tracking instance keeps the stable
  // "wsl:default" IPC target while each run launches a specific distro.
  runningDistro?: string | null;
  httpBaseUrl: string | null;
  wsBaseUrl: string | null;
  bootstrapToken?: string;
}

export const DesktopEnvironmentBootstrapSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  runningDistro: Schema.optionalKey(Schema.NullOr(Schema.String)),
  httpBaseUrl: Schema.NullOr(Schema.String),
  wsBaseUrl: Schema.NullOr(Schema.String),
  bootstrapToken: Schema.optionalKey(Schema.String),
});

export const DesktopSshEnvironmentTargetSchema = Schema.Struct({
  alias: Schema.String,
  hostname: Schema.String,
  username: Schema.NullOr(Schema.String),
  port: Schema.NullOr(Schema.Number),
});
export type DesktopSshEnvironmentTarget = typeof DesktopSshEnvironmentTargetSchema.Type;

export type DesktopSshHostSource = "ssh-config" | "known-hosts";
export const DesktopSshHostSourceSchema = Schema.Literals(["ssh-config", "known-hosts"]);

export interface DesktopDiscoveredSshHost extends DesktopSshEnvironmentTarget {
  source: DesktopSshHostSource;
}

export const DesktopDiscoveredSshHostSchema = Schema.Struct({
  alias: Schema.String,
  hostname: Schema.String,
  username: Schema.NullOr(Schema.String),
  port: Schema.NullOr(Schema.Number),
  source: DesktopSshHostSourceSchema,
});

export interface DesktopSshEnvironmentBootstrap {
  target: DesktopSshEnvironmentTarget;
  httpBaseUrl: string;
  wsBaseUrl: string;
  pairingToken: string | null;
  remotePort?: number;
  remoteServerKind?: "external" | "managed";
}

export const DesktopSshEnvironmentBootstrapSchema = Schema.Struct({
  target: DesktopSshEnvironmentTargetSchema,
  httpBaseUrl: Schema.String,
  wsBaseUrl: Schema.String,
  pairingToken: Schema.NullOr(Schema.String),
  remotePort: Schema.optionalKey(Schema.Number),
  remoteServerKind: Schema.optionalKey(Schema.Literals(["external", "managed"])),
});

export interface DesktopSshPasswordPromptRequest {
  requestId: string;
  destination: string;
  username: string | null;
  prompt: string;
  expiresAt: string;
}

export const DesktopSshPasswordPromptCancelledType = "ssh-password-prompt-cancelled" as const;

export const DesktopSshPasswordPromptCancelledResultSchema = Schema.Struct({
  type: Schema.Literal(DesktopSshPasswordPromptCancelledType),
  message: Schema.String,
});

export const DesktopSshEnvironmentEnsureOptionsSchema = Schema.Struct({
  issuePairingToken: Schema.optionalKey(Schema.Boolean),
});

export const DesktopSshEnvironmentEnsureInputSchema = Schema.Struct({
  target: DesktopSshEnvironmentTargetSchema,
  options: Schema.optionalKey(DesktopSshEnvironmentEnsureOptionsSchema),
});

export const DesktopSshEnvironmentEnsureResultSchema = Schema.Union([
  DesktopSshEnvironmentBootstrapSchema,
  DesktopSshPasswordPromptCancelledResultSchema,
]);

export const DesktopSshHttpBaseUrlInputSchema = Schema.Struct({
  httpBaseUrl: Schema.String,
});

export const DesktopSshBearerRequestInputSchema = Schema.Struct({
  httpBaseUrl: Schema.String,
  bearerToken: Schema.String,
});

export const DesktopSshBearerBootstrapInputSchema = Schema.Struct({
  httpBaseUrl: Schema.String,
  credential: Schema.String,
});

export const DesktopSshPasswordPromptResolutionInputSchema = Schema.Struct({
  requestId: Schema.String,
  password: Schema.NullOr(Schema.String),
});

export const PersistedSavedEnvironmentRecordSchema = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  wsBaseUrl: Schema.String,
  httpBaseUrl: Schema.String,
  createdAt: Schema.String,
  lastConnectedAt: Schema.NullOr(Schema.String),
  desktopSsh: Schema.optionalKey(DesktopSshEnvironmentTargetSchema),
  relayManaged: Schema.optionalKey(
    Schema.Struct({
      relayUrl: Schema.String,
    }),
  ),
});
export type PersistedSavedEnvironmentRecord = typeof PersistedSavedEnvironmentRecordSchema.Type;

export type DesktopServerExposureMode = "local-only" | "network-accessible";

export const DesktopServerExposureModeSchema = Schema.Literals([
  "local-only",
  "network-accessible",
]);

export interface DesktopServerExposureState {
  mode: DesktopServerExposureMode;
  endpointUrl: string | null;
  advertisedHost: string | null;
  tailscaleServeEnabled: boolean;
  tailscaleServePort: number;
  /**
   * True when the desktop reads Tailscale for the endpoint list. It skips that
   * until the user opts in, because spawning the Mac App Store Tailscale CLI
   * shows a macOS permission prompt. Optional: older desktop builds omit it.
   */
  tailscaleChecked?: boolean;
  /** True when the desktop uses an installed Studio service instead of its own backend. */
  localServiceAttached?: boolean;
}

export const DesktopServerExposureStateSchema = Schema.Struct({
  mode: DesktopServerExposureModeSchema,
  endpointUrl: Schema.NullOr(Schema.String),
  advertisedHost: Schema.NullOr(Schema.String),
  tailscaleServeEnabled: Schema.Boolean,
  tailscaleServePort: Schema.Number,
  tailscaleChecked: Schema.optionalKey(Schema.Boolean),
  localServiceAttached: Schema.optionalKey(Schema.Boolean),
});

/** The `specwithcode` command the desktop app puts on PATH (Settings > Machines > Command line). */
export const DesktopCommandLineToolStateSchema = Schema.Struct({
  platform: Schema.Literals(["darwin", "linux", "win32"]),
  unavailable: Schema.NullOr(
    Schema.Literals(["development", "temporary-location", "missing-shim"]),
  ),
  commandPath: Schema.String,
  binDirectory: Schema.String,
  install: Schema.Literals([
    "none",
    "installed",
    "other-copy",
    "broken",
    "blocked-managed",
    "blocked-other",
  ]),
  pointsAt: Schema.NullOr(Schema.String),
  version: Schema.NullOr(Schema.String),
  appVersion: Schema.String,
  onPath: Schema.Literals(["yes", "no", "unknown"]),
  shadowedBy: Schema.NullOr(Schema.String),
  startupFile: Schema.NullOr(Schema.String),
  pathLine: Schema.NullOr(Schema.String),
  startupLineAdded: Schema.Boolean,
});
export type DesktopCommandLineToolState = typeof DesktopCommandLineToolStateSchema.Type;

export const DesktopCommandLineToolActionSchema = Schema.Literals([
  "inspect",
  "install",
  "remove",
  "add-to-path",
]);
export type DesktopCommandLineToolAction = typeof DesktopCommandLineToolActionSchema.Type;

export const DesktopCommandLineToolReasonSchema = Schema.Struct({
  code: Schema.Literals([
    "development",
    "temporary-location",
    "missing-shim",
    "blocked-managed",
    "blocked-other",
    "changed",
    "unknown-shell",
    "fish-file-exists",
    "startup-file-unreadable",
    "startup-file-write",
    "remove-partial",
    "remove-partial-path",
    "path-read",
    "path-write",
    "path-changed",
    "unsafe-path",
    "write-failed",
  ]),
  path: Schema.NullOr(Schema.String),
  errno: Schema.NullOr(Schema.String),
});
export type DesktopCommandLineToolReason = typeof DesktopCommandLineToolReasonSchema.Type;

export const DesktopCommandLineToolResultSchema = Schema.Struct({
  ok: Schema.Boolean,
  reason: Schema.NullOr(DesktopCommandLineToolReasonSchema),
  state: DesktopCommandLineToolStateSchema,
});
export type DesktopCommandLineToolResult = typeof DesktopCommandLineToolResultSchema.Type;

export interface PickFolderOptions {
  initialPath?: string | null;
  // When set, the desktop dialog opens against the named backend's
  // filesystem instead of the primary's. Used by callers that already
  // know which local environment they're targeting (e.g. opening a
  // project that lives inside WSL). Omitting it keeps the historical
  // behavior so non-WSL users never see a different picker.
  targetEnvironmentId?: string;
  /** The dialog's title, where the system shows one. Says what the folder is for. */
  title?: string;
  /** The confirm button's words, naming what choosing does, instead of "Open". */
  buttonLabel?: string;
}

export const PickFolderOptionsSchema = Schema.Struct({
  initialPath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  targetEnvironmentId: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  buttonLabel: Schema.optionalKey(Schema.String),
});

/**
 * A file returned by the desktop theme-file picker. Oversized files carry an
 * empty text so the renderer can reject them by size without the main
 * process ever holding their contents.
 */
export interface PickedThemeFile {
  name: string;
  size: number;
  text: string;
}

export const PickedThemeFileSchema = Schema.Struct({
  name: Schema.String,
  size: Schema.Number,
  text: Schema.String,
});

export interface DesktopWslDistro {
  name: string;
  isDefault: boolean;
  version: 1 | 2;
}

export const DesktopWslDistroSchema = Schema.Struct({
  name: Schema.String,
  isDefault: Schema.Boolean,
  version: Schema.Literals([1, 2]),
});

export interface DesktopWslState {
  // True when the user has opted the WSL backend in; the actual backend
  // process is registered with the desktop pool independently of this
  // flag and may take a moment to come up after the user enables it.
  enabled: boolean;
  // null means "track the current WSL default distro".
  distro: string | null;
  available: boolean;
  // When true (and `enabled` is also true) the desktop runs only the
  // WSL backend as the primary; the Windows-side Node backend is not
  // started. Toggling this requires an app restart because the
  // primary backend's spec is captured once at layer init.
  wslOnly: boolean;
  distros: readonly DesktopWslDistro[];
  // Reason the dual-mode WSL backend last failed preflight (no node, wrong
  // version, missing build tools), or null. Surfaced inline in Connections
  // settings. Always null in wsl-only mode — that path shows a dialog and
  // falls back to Windows instead.
  preflightError: string | null;
}

export const DesktopWslStateSchema = Schema.Struct({
  enabled: Schema.Boolean,
  distro: Schema.NullOr(Schema.String),
  available: Schema.Boolean,
  wslOnly: Schema.Boolean,
  distros: Schema.Array(DesktopWslDistroSchema),
  preflightError: Schema.NullOr(Schema.String),
});

/**
 * Renderer-facing snapshot of a desktop preview tab. Mirrors the main-process
 * PreviewTabState shape but uses serialisable primitives only.
 */
export type DesktopPreviewNavStatus =
  | { kind: "Idle" }
  | { kind: "Loading"; url: string; title: string }
  | { kind: "Success"; url: string; title: string }
  | {
      kind: "LoadFailed";
      url: string;
      title: string;
      code: number;
      description: string;
    };

/**
 * Emulated `prefers-color-scheme` for the guest page. "system" clears the
 * override so the page follows the OS appearance.
 */
export type DesktopPreviewColorScheme = "system" | "light" | "dark";

export const DesktopPreviewColorSchemeSchema: Schema.Codec<DesktopPreviewColorScheme> =
  Schema.Literals(["system", "light", "dark"]);

export const FAVICON_DATA_URL_MAX_LENGTH = 8192;
export const FAVICON_CAPTURED_AT_MAX = 8_640_000_000_000_000;

export interface DesktopPreviewFavicon {
  dataUrl: string;
  pageUrl: string;
  capturedAt: number;
}

export interface DesktopPreviewTabState {
  tabId: string;
  webContentsId: number | null;
  navStatus: DesktopPreviewNavStatus;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Current zoom factor (1.0 = 100%). */
  zoomFactor: number;
  /** Whether this tab is currently mirrored into a desktop picture-in-picture window. */
  pictureInPicture: boolean;
  colorScheme: DesktopPreviewColorScheme;
  /**
   * Whether the user has silenced this tab. Per tab rather than per origin, so
   * two tabs on the same site mute independently. Survives navigation and
   * webview swaps, but is dropped when the tab closes.
   */
  audioMuted: boolean;
  /**
   * Whether the guest is currently emitting audio. Observed from Chromium, and
   * independent of {@link audioMuted}: a muted tab that is playing still reports
   * `true`, which is what lets the tab strip distinguish "muted and making
   * sound" from "muted and silent".
   */
  audible: boolean;
  controller: "human" | "agent" | "none";
  favicon?: DesktopPreviewFavicon;
  updatedAt: string;
}

export const DesktopPreviewTabIdSchema = Schema.String.check(Schema.isTrimmed()).check(
  Schema.isNonEmpty(),
);

export interface DesktopPreviewPointerEvent {
  tabId: string;
  phase: "move" | "click";
  x: number;
  y: number;
  sequence: number;
  createdAt: string;
}

/** Recording decorations are forwarded separately from the captured page pixels. */
export const DesktopPreviewRecordingInputSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("pointer"),
    phase: Schema.Literals(["move", "down", "up", "click"]),
    x: Schema.Finite,
    y: Schema.Finite,
    width: Schema.Finite.check(Schema.isGreaterThan(0)),
    height: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    type: Schema.Literal("key"),
    label: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100))),
    held: Schema.Boolean,
    width: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({ type: Schema.Literal("clear") }),
]);
export type DesktopPreviewRecordingInput = typeof DesktopPreviewRecordingInputSchema.Type;
export interface DesktopPreviewRecordingInputEvent {
  readonly tabId: string;
  readonly input: DesktopPreviewRecordingInput;
}

/**
 * Static config a renderer needs to mount a preview `<webview>`. Returned
 * atomically by `DesktopPreviewBridge.getPreviewConfig()` so the renderer
 * doesn't have to wait on three separate IPC round-trips before the webview
 * can attach.
 */
export interface DesktopPreviewWebviewConfig {
  /** `persist:studio-preview` (or whatever the desktop chose). */
  partition: string;
  /**
   * Canonical `<webview webpreferences="...">` string. Encodes the security
   * posture (sandboxed but contextIsolation off so the picker preload can
   * read the page's React DevTools hook). Always present.
   */
  webPreferences: string;
  /**
   * Absolute `file://`-style URL to the picker preload bundle. Set to null
   * when the bundle isn't present (older builds, broken install) — the
   * renderer must then disable element-pick affordances.
   */
  preloadUrl: string | null;
}

export const DesktopPreviewWebviewConfigSchema: Schema.Codec<DesktopPreviewWebviewConfig> =
  Schema.Struct({
    partition: Schema.String,
    webPreferences: Schema.String,
    preloadUrl: Schema.NullOr(Schema.String),
  });

export interface DesktopPreviewAnnotationTheme {
  colorScheme: "light" | "dark";
  radius: string;
  background: string;
  foreground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  border: string;
  input: string;
  ring: string;
  fontSans: string;
  fontMono: string;
}

export const DesktopPreviewAnnotationThemeSchema: Schema.Codec<DesktopPreviewAnnotationTheme> =
  Schema.Struct({
    colorScheme: Schema.Literals(["light", "dark"]),
    radius: Schema.String,
    background: Schema.String,
    foreground: Schema.String,
    popover: Schema.String,
    popoverForeground: Schema.String,
    primary: Schema.String,
    primaryForeground: Schema.String,
    muted: Schema.String,
    mutedForeground: Schema.String,
    accent: Schema.String,
    accentForeground: Schema.String,
    border: Schema.String,
    input: Schema.String,
    ring: Schema.String,
    fontSans: Schema.String,
    fontMono: Schema.String,
  });

export interface DesktopPreviewRecordingFrame {
  tabId: string;
  data: string;
  width: number;
  height: number;
  receivedAt: string;
}

export interface DesktopPreviewRecordingArtifact {
  id: string;
  tabId: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export const DesktopPreviewRecordingArtifactSchema: Schema.Codec<DesktopPreviewRecordingArtifact> =
  Schema.Struct({
    id: Schema.String,
    tabId: DesktopPreviewTabIdSchema,
    path: Schema.String,
    mimeType: Schema.String,
    sizeBytes: Schema.Int,
    createdAt: Schema.String,
  });

export interface DesktopPreviewScreenshotArtifact {
  id: string;
  tabId: string;
  path: string;
  mimeType: "image/png";
  sizeBytes: number;
  createdAt: string;
}

export const DesktopPreviewScreenshotArtifactSchema: Schema.Codec<DesktopPreviewScreenshotArtifact> =
  Schema.Struct({
    id: Schema.String,
    tabId: DesktopPreviewTabIdSchema,
    path: Schema.String,
    mimeType: Schema.Literal("image/png"),
    sizeBytes: Schema.Int,
    createdAt: Schema.String,
  });

/**
 * Single stack frame captured by react-grab's `getElementContext`. We surface
 * the source file/line so coding agents can jump straight to the JSX that
 * produced the picked DOM node.
 */
export interface PickedElementStackFrame {
  functionName: string | null;
  fileName: string | null;
  lineNumber: number | null;
  columnNumber: number | null;
}

export const PickedElementStackFrameSchema: Schema.Codec<PickedElementStackFrame> = Schema.Struct({
  functionName: Schema.NullOr(Schema.String),
  fileName: Schema.NullOr(Schema.String),
  lineNumber: Schema.NullOr(Schema.Number),
  columnNumber: Schema.NullOr(Schema.Number),
});

/**
 * A successful element pick from the preview webview. All fields are
 * best-effort — pages that don't ship a React fiber tree (or aren't running
 * in dev) will still produce a usable payload (selector + html preview),
 * just without component / source attribution.
 */
export interface PickedElementPayload {
  /** URL of the page the element was picked on. */
  pageUrl: string;
  /** Optional `<title>` of that page (best-effort). */
  pageTitle: string | null;
  /** Lowercase tag name, e.g. `"button"`. */
  tagName: string;
  /** CSS selector resolving back to the element on a re-render. */
  selector: string | null;
  /** Truncated outer-HTML preview (matches react-grab's `htmlPreview`). */
  htmlPreview: string;
  /** Nearest React component display name, or null when unavailable. */
  componentName: string | null;
  /** First source-mapped stack frame (file + line of the JSX source). */
  source: PickedElementStackFrame | null;
  /** Full owner-stack frames; can be empty. Useful for richer context. */
  stack: ReadonlyArray<PickedElementStackFrame>;
  /** Author CSS only (UA defaults stripped) — react-grab's `styles`. */
  styles: string;
  /** Wall-clock pick time as ISO-8601 string. */
  pickedAt: string;
}

export const PickedElementPayloadSchema: Schema.Codec<PickedElementPayload> = Schema.Struct({
  pageUrl: Schema.String,
  pageTitle: Schema.NullOr(Schema.String),
  tagName: Schema.String,
  selector: Schema.NullOr(Schema.String),
  htmlPreview: Schema.String,
  componentName: Schema.NullOr(Schema.String),
  source: Schema.NullOr(PickedElementStackFrameSchema),
  stack: Schema.Array(PickedElementStackFrameSchema),
  styles: Schema.String,
  pickedAt: Schema.String,
});

export interface PreviewAnnotationRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const PreviewAnnotationRectSchema: Schema.Codec<PreviewAnnotationRect> = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});

export interface PreviewAnnotationPoint {
  x: number;
  y: number;
}

export const PreviewAnnotationPointSchema: Schema.Codec<PreviewAnnotationPoint> = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
});

export interface PreviewAnnotationElementTarget {
  id: string;
  element: PickedElementPayload;
  rect: PreviewAnnotationRect;
}

export const PreviewAnnotationElementTargetSchema: Schema.Codec<PreviewAnnotationElementTarget> =
  Schema.Struct({
    id: Schema.String,
    element: PickedElementPayloadSchema,
    rect: PreviewAnnotationRectSchema,
  });

export interface PreviewAnnotationRegionTarget {
  id: string;
  rect: PreviewAnnotationRect;
}

export const PreviewAnnotationRegionTargetSchema: Schema.Codec<PreviewAnnotationRegionTarget> =
  Schema.Struct({
    id: Schema.String,
    rect: PreviewAnnotationRectSchema,
  });

export interface PreviewAnnotationStrokeTarget {
  id: string;
  color: string;
  width: number;
  points: ReadonlyArray<PreviewAnnotationPoint>;
  bounds: PreviewAnnotationRect;
}

export const PreviewAnnotationStrokeTargetSchema: Schema.Codec<PreviewAnnotationStrokeTarget> =
  Schema.Struct({
    id: Schema.String,
    color: Schema.String,
    width: Schema.Number,
    points: Schema.Array(PreviewAnnotationPointSchema),
    bounds: PreviewAnnotationRectSchema,
  });

export interface PreviewAnnotationStyleChange {
  targetId: string;
  selector: string | null;
  property: string;
  previousValue: string;
  value: string;
}

export const PreviewAnnotationStyleChangeSchema: Schema.Codec<PreviewAnnotationStyleChange> =
  Schema.Struct({
    targetId: Schema.String,
    selector: Schema.NullOr(Schema.String),
    property: Schema.String,
    previousValue: Schema.String,
    value: Schema.String,
  });

export interface PreviewAnnotationScreenshot {
  dataUrl: string;
  width: number;
  height: number;
  cropRect: PreviewAnnotationRect;
}

export const PreviewAnnotationScreenshotSchema: Schema.Codec<PreviewAnnotationScreenshot> =
  Schema.Struct({
    dataUrl: Schema.String,
    width: Schema.Number,
    height: Schema.Number,
    cropRect: PreviewAnnotationRectSchema,
  });

/**
 * A submitted preview annotation. One annotation may reference multiple DOM
 * elements, freeform regions, and ink strokes. The desktop main process adds
 * the screenshot after the guest preload submits the structured draft.
 */
export interface PreviewAnnotationPayload {
  id: string;
  pageUrl: string;
  pageTitle: string | null;
  comment: string;
  elements: ReadonlyArray<PreviewAnnotationElementTarget>;
  regions: ReadonlyArray<PreviewAnnotationRegionTarget>;
  strokes: ReadonlyArray<PreviewAnnotationStrokeTarget>;
  styleChanges: ReadonlyArray<PreviewAnnotationStyleChange>;
  screenshot: PreviewAnnotationScreenshot | null;
  createdAt: string;
}

export const PreviewAnnotationPayloadSchema: Schema.Codec<PreviewAnnotationPayload> = Schema.Struct(
  {
    id: Schema.String,
    pageUrl: Schema.String,
    pageTitle: Schema.NullOr(Schema.String),
    comment: Schema.String,
    elements: Schema.Array(PreviewAnnotationElementTargetSchema),
    regions: Schema.Array(PreviewAnnotationRegionTargetSchema),
    strokes: Schema.Array(PreviewAnnotationStrokeTargetSchema),
    styleChanges: Schema.Array(PreviewAnnotationStyleChangeSchema),
    screenshot: Schema.NullOr(PreviewAnnotationScreenshotSchema),
    createdAt: Schema.String,
  },
);

export type PreviewAnnotationSubmission = "attach" | "send";
export const PreviewAnnotationSubmissionSchema: Schema.Codec<PreviewAnnotationSubmission> =
  Schema.Literals(["attach", "send"]);

export interface PreviewAnnotationSubmissionResult {
  annotation: PreviewAnnotationPayload;
  submission: PreviewAnnotationSubmission;
  /** The crop was requested but failed or timed out, so `annotation.screenshot` is null. */
  screenshotFailed?: boolean;
}
export const PreviewAnnotationSubmissionResultSchema: Schema.Codec<PreviewAnnotationSubmissionResult> =
  Schema.Struct({
    annotation: PreviewAnnotationPayloadSchema,
    submission: PreviewAnnotationSubmissionSchema,
    screenshotFailed: Schema.optionalKey(Schema.Boolean),
  });

export const DesktopPreviewTabInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
});

/**
 * Tab creation carries the client's configured browser defaults so the guest
 * is born already zoomed and color-scheme-emulated. Applying them after
 * creation instead would paint one frame at 100%/system first, which reads as
 * a flash on every tab open. Both fields are optional so an older renderer
 * still gets the historical defaults.
 */
export const DesktopPreviewCreateTabInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  zoomFactor: Schema.optional(Schema.Number.check(Schema.isGreaterThan(0))),
  colorScheme: Schema.optional(DesktopPreviewColorSchemeSchema),
  serverTab: Schema.optional(
    Schema.Struct({ threadId: TrimmedNonEmptyString, tabId: TrimmedNonEmptyString }),
  ),
});

export interface DesktopPreviewTabDefaults {
  readonly zoomFactor?: number | undefined;
  readonly colorScheme?: DesktopPreviewColorScheme | undefined;
  /** A tab of the desktop's own server: the server drives it through the desktop browser channel. */
  readonly serverTab?: { readonly threadId: string; readonly tabId: string } | undefined;
}

export const DesktopPreviewRegisterWebviewInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  webContentsId: Schema.Int.check(Schema.isGreaterThan(0)),
});

export const DesktopPreviewNavigateInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  url: Schema.String,
});

export const DesktopPreviewConfigInputSchema = Schema.Struct({
  environmentId: EnvironmentId,
  /**
   * Browser profile the partition is derived from. Derivation stays in main:
   * `will-attach-webview` only prefix-checks the partition string, so a
   * renderer-supplied partition could attach to a session that never had the
   * UA rewrite or permission handlers installed.
   */
  profileId: Schema.optional(BrowserProfileId),
});

export const DesktopPreviewClearDataInputSchema = Schema.Struct({
  environmentId: EnvironmentId,
  /** Omit to clear every profile; otherwise only this profile's partition. */
  profileId: Schema.optional(BrowserProfileId),
});

export const DesktopPreviewSetColorSchemeInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  colorScheme: DesktopPreviewColorSchemeSchema,
});

export const DesktopPreviewSetZoomFactorInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  zoomFactor: Schema.Number.check(Schema.isGreaterThan(0)),
});

export const DesktopPreviewSetAudioMutedInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  audioMuted: Schema.Boolean,
});

export const DesktopPreviewAnnotationThemeInputSchema = Schema.Struct({
  theme: DesktopPreviewAnnotationThemeSchema,
});

export const DesktopPreviewAnnotationSendEnabledInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  enabled: Schema.Boolean,
});

export const DesktopPreviewArtifactInputSchema = Schema.Struct({
  path: Schema.String.check(Schema.isTrimmed()).check(Schema.isNonEmpty()),
});

export const DesktopPreviewRecordingSaveInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  mimeType: Schema.String.check(Schema.isTrimmed()).check(Schema.isNonEmpty()),
  data: Schema.Uint8Array,
});

export * from "./desktopVoice.ts";
import type {
  DesktopVoiceStatus,
  DesktopVoiceVocabulary,
  DesktopLocalVoice,
  DesktopLegacyVoicePreferences,
  DesktopVoiceReplyRecord,
} from "./desktopVoice.ts";

/**
 * A System Settings pane the app can deep-link to. The identifier crosses IPC
 * rather than a URL, so the renderer can only reach these known destinations.
 */
export const SystemSettingsPaneSchema = Schema.Literals([
  "full-disk-access",
  "app-data",
  "screen-recording",
  "accessibility",
  "automation",
  "sharing",
]);
export type SystemSettingsPane = typeof SystemSettingsPaneSchema.Type;

/**
 * Opens a pane with the drag helper. `agentHost` names the item to drag when
 * agents run under a launchd service rather than under SpecWithCode.app
 * (from `machineHandoff.privacyAccess`); without it the helper offers the app.
 */
export const SystemSettingsRequestSchema = Schema.Union([
  SystemSettingsPaneSchema,
  Schema.Struct({
    pane: SystemSettingsPaneSchema,
    agentHost: Schema.optional(
      Schema.Struct({
        path: Schema.String.check(Schema.isMaxLength(4096)),
        name: Schema.String.check(Schema.isMaxLength(255)),
      }),
    ),
  }),
]);
export type SystemSettingsRequest = typeof SystemSettingsRequestSchema.Type;

/**
 * A project to open in its own desktop window. `projectKey` is the logical
 * project key used by the `/projects/$projectKey` route; `title` names the
 * window in the Window menu and Mission Control.
 */
export const DesktopOpenProjectWindowInputSchema = Schema.Struct({
  projectKey: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
});
export type DesktopOpenProjectWindowInput = typeof DesktopOpenProjectWindowInputSchema.Type;

/**
 * Something the operating system asked the app to open (1728): a file by its
 * full path on this machine, or a `studio://app/artifact` link to a project file.
 */
export const DesktopOpenRequestSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("file"),
    path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
    /**
     * A one-file grant the app's own process got for a board no project owns
     * (1728 D-03), so it opens editable. Only for a file the operating system
     * handed over, and only to the main window; the window keeps it in memory.
     */
    grantId: Schema.optionalKey(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("link"),
    url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8192)),
  }),
]);
export type DesktopOpenRequest = typeof DesktopOpenRequestSchema.Type;

/** The thread a native thread notification opens when clicked. */
export const DesktopThreadNotificationTargetSchema = Schema.Struct({
  projectId: Schema.optionalKey(Schema.String),
  environmentId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  threadId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
});
export type DesktopThreadNotificationTarget = typeof DesktopThreadNotificationTargetSchema.Type;

export const DesktopThreadNotificationInputSchema = Schema.Struct({
  /** One notification per tag; a newer one replaces the older. */
  tag: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(600)),
  title: Schema.String.check(Schema.isMaxLength(256)),
  body: Schema.String.check(Schema.isMaxLength(1024)),
  target: DesktopThreadNotificationTargetSchema,
});
export type DesktopThreadNotificationInput = typeof DesktopThreadNotificationInputSchema.Type;

/**
 * Where a desktop Connect sign-in through another site stands, sent to the
 * window that asked: the browser was opened and the app waits for it
 * (`waiting`), another window's request took over (`replaced`), the browser
 * could not be opened (`open-failed`), it did not come back in time
 * (`timed-out`), or it came back (`completed`).
 */
export type DesktopConnectSignInState =
  | "waiting"
  | "replaced"
  | "open-failed"
  | "timed-out"
  | "completed";

/** Handoff mode menu actions the desktop sends over `onMenuAction`. */
export const DESKTOP_HANDOFF_MACHINE_ACTION = "handoff-mode:open-machine-dialog";
/** Away mode menu and tray actions: open the Away dialog to leave, or to bring work back. */
export const DESKTOP_AWAY_START_ACTION = "away-mode:leave";
export const DESKTOP_AWAY_BACK_ACTION = "away-mode:back";
/** The Mac woke after work left while it slept: show the wake card (Bring back). */
export const DESKTOP_AWAY_WAKE_ACTION = "away-mode:wake";

/** Help > Send Feedback menu actions; the renderer opens the matching GitHub issue form. */
export const DESKTOP_FEEDBACK_ACTIONS = {
  bug: "send-feedback:bug",
  idea: "send-feedback:idea",
  question: "send-feedback:question",
} as const;

/** Where first-run setup reopens after Quit & Reopen (increment 1387). */
export interface FirstRunResumeMarker {
  readonly step: string;
  readonly environmentId: string;
  readonly setupIds: readonly string[];
  /**
   * The machines Files and commands acted on when it was answered on that run;
   * after the reopen the row shows the saved answer for them. Absent when the
   * row had no answer.
   */
  readonly filesIds?: readonly string[];
  /** When it was written, in milliseconds since the epoch. */
  readonly at: number;
}

/** Every Ask Persi bridge answer: a value, or a fixed error word. Never a key or a token. */
export type DesktopLiveAgentResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: string };

/**
 * The structural form of `LiveAgentBridge` (shared cannot be a dependency of contracts). Each call
 * goes from the main process to this Mac's server with the desktop owner proof; values are
 * already checked there with the shared parsers.
 */
export interface DesktopLiveAgentBridge {
  readonly shareableApps?: () => Promise<DesktopLiveAgentResult>;
  /** Redirect this Mac's talk shortcut to setup for the lifetime of the subscription. */
  readonly testShortcut?: (listener: (shortcut: string, taken: boolean) => void) => () => void;
  /** Final desktop request. The listener returns a cancellation callback for Stop. */
  readonly onProjectRequest?: (
    listener: (
      text: string,
      authorize: (project: string) => Promise<boolean>,
      finish: (answer: string) => Promise<boolean>,
    ) => () => void,
  ) => () => void;
  /**
   * `listener` gets an error code. `note` gets a session's own words, already written out; the
   * page keeps warnings until dismissed. A confirmed preference change expires on its own.
   */
  readonly onNotice?: (
    listener: (error: string) => void,
    note?: (message: string, confirmation?: boolean) => void,
  ) => () => void;
  readonly visionModels?: (version: number) => Promise<DesktopLiveAgentResult>;
  /** A connection or picture check on the draft. The key is write-only. */
  readonly routeCheck?: (request: {
    readonly check: "connection" | "vision";
    readonly baseUrl: string;
    readonly model: string;
    readonly apiKey?: string;
  }) => Promise<DesktopLiveAgentResult>;
  readonly getConfig: () => Promise<DesktopLiveAgentResult>;
  readonly saveConfig: (
    patch: Readonly<Record<string, unknown>>,
  ) => Promise<DesktopLiveAgentResult>;
  readonly status: () => Promise<DesktopLiveAgentResult>;
  /** The ChatGPT plan check; `recheck` runs a new one. Absent on desktop builds before it. */
  readonly planStatus?: (recheck: boolean) => Promise<DesktopLiveAgentResult>;
  /** Saves the plan's speed tier, model, or both, and answers the plan status. */
  readonly planChoose?: (choice: {
    readonly tier?: "standard" | "faster" | "ultrafast";
    readonly model?: string;
  }) => Promise<DesktopLiveAgentResult>;
  /**
   * The ChatGPT voice check. `run: false` reads the last result for this Mac; `run: true` runs a
   * new one (only from its button: it uses plan voice allowance), naming each step to `onStep`.
   * Absent on desktop builds before it.
   */
  readonly planVoiceCheck?: (
    run: boolean,
    onStep?: (step: string) => void,
  ) => Promise<DesktopLiveAgentResult>;
  readonly permissions: () => Promise<DesktopLiveAgentResult>;
  /** A permission button or the explicit local voice check. No grants are automatic. */
  readonly permissionAction: (
    name: string,
    action: "request" | "openPane" | "reveal" | "voiceCheck" | "elevenLabsCheck" | "rehearsalCheck",
    practice?: {
      readonly id: string;
      readonly onReady: () => void;
      readonly inline?: "silent" | "reply";
      readonly onSignal?: (signal: number | string) => void;
    },
  ) => Promise<DesktopLiveAgentResult>;
  readonly cancelVoiceCheck?: (id: string) => Promise<DesktopLiveAgentResult>;
  readonly start: (
    options?:
      | { readonly listen?: boolean; readonly reviewedVersion?: number }
      | {
          readonly input: true;
          readonly card?: {
            readonly x: number;
            readonly y: number;
            readonly w: number;
            readonly h: number;
          };
        },
  ) => Promise<DesktopLiveAgentResult>;
  /**
   * The sidebar button: the same activation as the File menu and the talk shortcut, without
   * listening. Absent on desktop builds before it.
   */
  readonly activate?: () => Promise<DesktopLiveAgentResult>;
}

export interface DesktopBridge extends DesktopUpdateBridge, DesktopArtifactAppsBridge {
  getAppBranding: () => DesktopAppBranding | null;
  /** Absolute path of a dropped or picked file; absent on desktop builds predating it. */
  getPathForFile?: (file: File) => string;
  /** The desktop client's OS platform, read from Electron's preload process. */
  getClientPlatform?: () => string;
  setNotificationBadge?: (badge: { count: number; image: string | null }) => Promise<void>;
  onNotificationBadgeClear?: (listener: () => void) => () => void;
  /**
   * Which kind of app window this client runs in. Absent on desktop builds
   * that only have a main window.
   */
  getWindowRole?: () => "main" | "project" | "artifact-app" | "screen-viewer" | "quick-ask";
  /** The project a project window was opened for; null in the main window. */
  getWindowProjectKey?: () => string | null;
  /**
   * With several app windows open, exactly one raises thread alerts (sound,
   * toast, system notification) so one event is not announced once per window.
   * Absent on desktop builds with a single window, where every renderer owns
   * its alerts.
   */
  getNotificationOwner?: () => boolean;
  onNotificationOwnerChange?: (listener: (owner: boolean) => void) => () => void;
  /**
   * Shows a native system notification for a thread. Clicking it brings the
   * app forward and calls the `onThreadNotificationOpen` listener of the
   * window that raised it. Resolves false when the system cannot show
   * notifications. Absent on desktop builds predating it.
   */
  showThreadNotification?: (input: DesktopThreadNotificationInput) => Promise<boolean>;
  /** Withdraws the native notification raised with `tag`, if it is still shown. */
  closeThreadNotification?: (tag: string) => Promise<void>;
  /**
   * Called with the thread of a native notification the user clicked. A click
   * that arrives before any window listens is delivered to the first listener.
   */
  onThreadNotificationOpen?: (
    listener: (target: DesktopThreadNotificationTarget) => void,
  ) => () => void;
  /**
   * Opens a project in its own window, or brings that project's window
   * forward when it is already open. Absent on desktop builds predating it.
   */
  openProjectWindow?: (input: DesktopOpenProjectWindowInput) => Promise<void>;
  /**
   * Drags a file on this machine out of the app as the file itself, into a
   * browser upload field or Finder. Resolves false when the path is not a
   * file. Absent on desktop builds predating it.
   */
  startFileDrag?: (path: string) => Promise<boolean>;
  /**
   * The files and project-file links the operating system handed to the app
   * since the last call (a board opened from Finder, a `studio://app/artifact`
   * link). Each is returned once, and only to the main window. Absent on
   * desktop builds predating it.
   */
  takeOpenRequests?: () => Promise<ReadonlyArray<DesktopOpenRequest>>;
  /** Fires when something new is waiting for `takeOpenRequests`. */
  onOpenRequest?: (listener: () => void) => () => void;
  /**
   * Prints a document page (HTML the app built, pictures as data URLs) to PDF
   * in a hidden window that runs no script, then asks where to save it.
   * Resolves the saved path, or null when the person cancels. Absent on
   * desktop builds predating the Word editor.
   */
  printDocumentPdf?: (input: {
    readonly html: string;
    readonly name: string;
    readonly pageSize?: "A4" | "Letter";
  }) => Promise<{ readonly path: string | null }>;
  /**
   * Holds off idle system sleep while `active` and the battery choice allows it
   * (1457). Answers whether it holds and whether the machine is on battery;
   * builds before 1457 answer nothing. Absent on desktop builds predating it.
   */
  setKeepAwake?: (state: DesktopKeepAwakeReport) => Promise<DesktopKeepAwakeState | void>;
  /** Screen sharing on this machine (1490). Absent on desktop builds predating it. */
  screenShare?: ScreenShareBridge;
  /**
   * Ask Persi settings and start (1884), on macOS only. Absent elsewhere and on builds
   * predating it. The typed shape is `LiveAgentBridge` in
   * `@specweave-studio/shared/liveAgent/protocol`.
   */
  liveAgent?: DesktopLiveAgentBridge;
  /**
   * Performs one computer-use action on this machine's desktop for an agent.
   * Rejects with a message written for the agent. Absent on desktop builds
   * predating computer use and on platforms without it.
   */
  runComputerUseAction?: (action: ComputerUseAction) => Promise<ComputerUseActionResult>;
  /** Whether this app has the macOS permissions computer use needs. */
  getComputerUsePermissions?: () => Promise<ComputerUsePermissions>;
  /**
   * Asks macOS for one permission the way the user would: the system prompt
   * when it has not been answered yet, otherwise the matching Privacy &
   * Security pane with the drag-to-allow helper. Resolves with the status
   * right after asking; the user grants it in System Settings.
   */
  requestComputerUsePermission?: (
    permission: ComputerUsePermission,
  ) => Promise<ComputerUsePermissions>;
  /**
   * Clears this app's own entry in the permission's Privacy & Security list
   * and asks again. macOS ties a switch to the build that first asked, so a
   * switch made for another build (a local development build, an older
   * release) can read as on while this app is still refused. Rejects with
   * the reason when the reset fails.
   */
  resetComputerUsePermission?: (
    permission: ComputerUsePermission,
  ) => Promise<ComputerUsePermissions>;
  /** Quits and reopens the app, which macOS needs before a new Screen Recording grant applies. */
  relaunchForComputerUse?: () => Promise<void>;
  /**
   * Saves where first-run setup was before Quit & Reopen, in the app's
   * user-data folder; resolves once the file is written.
   */
  saveFirstRunResume?: (marker: FirstRunResumeMarker) => Promise<void>;
  /** Claims that marker: the first caller gets it, every later one gets null. */
  takeFirstRunResume?: () => Promise<FirstRunResumeMarker | null>;
  /**
   * Whether macOS has iPhone Mirroring (`/System/Applications/iPhone Mirroring.app`).
   * `unknown` when the check failed. Absent on desktop builds predating it.
   */
  getIphoneMirroring?: () => Promise<"present" | "absent" | "unknown">;
  /** Opens iPhone Mirroring and no other app; resolves false when macOS could not open it. */
  openIphoneMirroring?: () => Promise<boolean>;
  /** Voice calls; all absent on desktop builds predating them. */
  getVoiceStatus?: () => Promise<DesktopVoiceStatus>;
  /** Shows the macOS microphone prompt when unanswered; on Linux downloads the speech files. */
  requestVoiceAccess?: () => Promise<DesktopVoiceStatus>;
  /** The window may open the microphone only while its call or dictation is active. */
  setVoiceCallActive?: (state: {
    active: boolean;
    projectCall?: { id: string; name: string };
  }) => Promise<void>;
  /** A status-only mirror. The Mac can end this session but cannot send a message or an approval. */
  updateProjectCall?: (state: { id: string; phase: string; caption: string }) => Promise<void>;
  onProjectCallStop?: (listener: (id: string) => void) => () => void;
  /** On-device speech to text for a 16 kHz mono WAV. */
  transcribeVoice?: (input: {
    audio: Uint8Array;
    locale?: string;
    /** The language was chosen in Settings, so engines that auto-detect use it. */
    pinLanguage?: boolean;
  }) => Promise<string>;
  listLocalVoices?: () => Promise<readonly DesktopLocalVoice[]>;
  /** Voice settings an earlier build saved on this Mac, for a one-time move to the server. */
  readLegacyVoicePreferences?: () => Promise<DesktopLegacyVoicePreferences | null>;
  /** Deletes those files once the server has the settings. */
  forgetLegacyVoicePreferences?: () => Promise<void>;
  previewLocalVoice?: (input: { voiceId: string; rate: number }) => Promise<Uint8Array>;
  /** The user's own words for speech recognition, kept on this machine only. */
  readVoiceVocabulary?: () => Promise<DesktopVoiceVocabulary>;
  saveVoiceVocabulary?: (input: {
    text: string;
    watchLive?: boolean;
  }) => Promise<DesktopVoiceVocabulary>;
  /** On-device speech. ElevenLabs replies come from the server (`voice.synthesize`). */
  synthesizeVoice?: (input: {
    text: string;
    voiceId?: string;
    rate?: number;
    /** Labels the reply's trace span only. */
    language?: string;
  }) => Promise<Uint8Array>;
  /** Records a reply the server spoke (ElevenLabs) on its span in the desktop trace. */
  recordVoiceReply?: (input: DesktopVoiceReplyRecord) => Promise<void>;
  openMicrophoneSettings?: () => Promise<void>;
  onTrackpadScrollEnd?: (listener: () => void) => () => void;
  /**
   * Every plain Escape pressed in the window. Chromium's PDF viewer keeps the
   * keys pressed in it from the page, so the page answers this one only while
   * focus is in such a frame (1777).
   */
  onFrameEscape?: (listener: () => void) => () => void;
  /**
   * The OS locale as a BCP-47 tag, which the renderer cannot read for itself:
   * the packaged app ships only the `en-US` Chromium locale pak, so
   * `navigator.language` and the default `Intl` locale are pinned to `en-US`
   * regardless of OS settings.
   */
  getSystemLocale?: () => string | null;
  // One bootstrap per pool instance currently registered with bootstrap
  // info (omits instances whose backend hasn't produced a config yet).
  // The primary backend is identified by id === PRIMARY_LOCAL_ENVIRONMENT_ID.
  getLocalEnvironmentBootstraps: () => readonly DesktopEnvironmentBootstrap[];
  getLocalEnvironmentEnabled?: () => boolean;
  setLocalEnvironmentEnabled?: (enabled: boolean) => Promise<void>;
  /**
   * Whether the local backend is one this app started, which quits with it on
   * an update restart. False while attached to an installed service; absent on
   * older desktop builds.
   */
  ownsBundledService?: () => Promise<boolean>;
  getLocalEnvironmentBearerToken: () => Promise<string>;
  getClientSettings: () => Promise<ClientSettings | null>;
  setClientSettings: (settings: ClientSettings) => Promise<void>;
  /** Client settings saved by another app window. */
  onClientSettingsChange?: (listener: (settings: ClientSettings) => void) => () => void;
  getConnectionCatalog?: () => Promise<string | null>;
  setConnectionCatalog?: (catalog: string) => Promise<boolean>;
  clearConnectionCatalog?: () => Promise<void>;
  discoverSshHosts: () => Promise<readonly DesktopDiscoveredSshHost[]>;
  /** Resolves a suggested SSH alias before populating the connection form. */
  resolveSshHost: (alias: string) => Promise<DesktopSshEnvironmentTarget>;
  requestSnapShotPermissions?: (includeAccessibility: boolean) => Promise<void>;
  getSnapShotState?: () => Promise<DesktopSnapShotState>;
  setupSnapShot?: (action: DesktopSnapShotSetupAction) => Promise<void>;
  previewSnapShotConfig?: (
    request: DesktopCaptureConfigRequest,
  ) => Promise<DesktopCaptureConfigPreview | null>;
  applySnapShotConfig?: (previewId: string) => Promise<DesktopCaptureConfigApplied>;
  checkSnapShotShortcut?: (
    shortcut: SnapShotShortcut,
  ) => Promise<DesktopSnapShotShortcutAvailability>;
  setSnapShotShortcutSuppressed?: (suppressed: boolean) => Promise<void>;
  /** The quick pop-up (1678). Optional: older desktop builds have none. */
  getQuickAskState?: () => Promise<DesktopQuickAskState>;
  checkQuickAskShortcut?: (
    shortcut: SnapShotKeyChord,
  ) => Promise<DesktopSnapShotShortcutAvailability>;
  /** Shows the pop-up, as its shortcut would. */
  showQuickAsk?: () => Promise<void>;
  /** The four below answer the pop-up's own window only. */
  hideQuickAsk?: () => Promise<void>;
  /** Tall once a conversation is on screen, short while only the input is. */
  setQuickAskExpanded?: (expanded: boolean) => Promise<void>;
  /** Keeps the pop-up open while a system dialog it opened has the focus. */
  setQuickAskHeld?: (held: boolean) => Promise<void>;
  openQuickAskInApp?: (target: DesktopQuickAskThreadTarget) => Promise<void>;
  onQuickAskShown?: (listener: () => void) => () => void;
  onQuickAskStateChanged?: (listener: (state: DesktopQuickAskState) => void) => () => void;
  listPendingSnapShots?: () => Promise<readonly DesktopPendingSnapShot[]>;
  readSnapShot?: (id: string) => Promise<DesktopSnapShot>;
  setSnapShotAnimationDestination?: (
    destination: DesktopSnapShotAnimationDestination,
  ) => Promise<void>;
  dismissSnapShotAnimation?: (id: DesktopSnapShotId) => Promise<void>;
  acknowledgeSnapShot?: (id: string) => Promise<void>;
  ensureSshEnvironment: (
    target: DesktopSshEnvironmentTarget,
    options?: { issuePairingToken?: boolean },
  ) => Promise<DesktopSshEnvironmentBootstrap>;
  disconnectSshEnvironment: (target: DesktopSshEnvironmentTarget) => Promise<void>;
  fetchSshEnvironmentDescriptor: (httpBaseUrl: string) => Promise<ExecutionEnvironmentDescriptor>;
  bootstrapSshBearerSession: (
    httpBaseUrl: string,
    credential: string,
  ) => Promise<AuthAccessTokenResult>;
  fetchSshSessionState: (httpBaseUrl: string, bearerToken: string) => Promise<AuthSessionState>;
  issueSshWebSocketTicket: (
    httpBaseUrl: string,
    bearerToken: string,
  ) => Promise<AuthWebSocketTicketResult>;
  onSshPasswordPrompt: (listener: (request: DesktopSshPasswordPromptRequest) => void) => () => void;
  resolveSshPasswordPrompt: (requestId: string, password: string | null) => Promise<void>;
  /** Optional: older desktop builds have no command-line tool action. */
  commandLineTool?: (action: DesktopCommandLineToolAction) => Promise<DesktopCommandLineToolResult>;
  getServerExposureState: () => Promise<DesktopServerExposureState>;
  setServerExposureMode: (mode: DesktopServerExposureMode) => Promise<DesktopServerExposureState>;
  setTailscaleServeEnabled: (input: {
    readonly enabled: boolean;
    readonly port?: number;
  }) => Promise<DesktopServerExposureState>;
  getAdvertisedEndpoints: () => Promise<readonly AdvertisedEndpoint[]>;
  /**
   * Starts reading Tailscale for the endpoint list and drops any cached
   * answer. Optional: older desktop builds lack it.
   */
  checkTailscaleHttps?: () => Promise<DesktopServerExposureState>;
  getWslState: () => Promise<DesktopWslState>;
  setWslBackendEnabled: (enabled: boolean) => Promise<DesktopWslState>;
  setWslDistro: (distro: string | null) => Promise<DesktopWslState>;
  setWslOnly: (enabled: boolean) => Promise<DesktopWslState>;
  downloadShareZip?: (url: string) => Promise<ShareZipDownloadResult>;
  pickSaveFile?: (title: string) => Promise<string | null>;
  pickFolder: (options?: PickFolderOptions) => Promise<string | null>;
  /** Optional while older desktop shells can host a newer web client. */
  pickProjectFavicon?: (initialPath?: string) => Promise<string | null>;
  /**
   * Multi-select JSON file picker that opens in the VS Code extensions
   * directory when one exists. Optional: older desktop builds lack it, and
   * web callers fall back to a plain file input.
   */
  pickThemeFiles?: () => Promise<readonly PickedThemeFile[] | null>;
  setTheme: (theme: DesktopTheme) => Promise<void>;
  showContextMenu: <T extends string>(
    items: readonly ContextMenuItem<T>[],
    position?: { x: number; y: number },
  ) => Promise<T | null>;
  /** Receives a local OAuth code for a sign-in owned by a remote environment. */
  receiveProviderAuthCallback?: (authorizationUrl: string) => Promise<string>;
  cancelProviderAuthCallback?: (authorizationUrl: string) => Promise<void>;
  openExternal: (url: string) => Promise<boolean>;
  /**
   * Chromium-family browsers installed on this machine and their profiles.
   * Optional: older desktop builds lack it, and the web build has no access.
   */
  listExternalBrowsers?: () => Promise<ReadonlyArray<ExternalBrowser>>;
  /**
   * Opens an http(s) URL in an installed browser, in the given profile.
   * Resolves false when the browser or profile is not found or the launch
   * fails; callers then fall back to `openExternal`.
   */
  openInExternalBrowser?: (input: OpenInExternalBrowserInput) => Promise<boolean>;
  /**
   * Clears the clipboard when it still holds exactly `text`, as after a
   * pairing code was pasted. Resolves whether it cleared. Optional: older
   * desktop builds lack it.
   */
  clearClipboardIfText?: (text: string) => Promise<boolean>;
  /**
   * Open a System Settings pane by identifier. Optional: older desktop builds
   * lack it, and callers no-op when it is missing.
   */
  openSystemSettings?: (request: SystemSettingsRequest) => Promise<boolean>;
  checkSystemPermission?: (pane: SystemSettingsPane) => Promise<boolean>;
  /** Closes the drag helper, for example once the agent host reports access. */
  closeSystemSettingsHelper?: () => Promise<void>;
  /**
   * Probe this desktop machine for installed remote-capable editor CLIs
   * (used for remote open-in-editor deep links). Optional: older desktop
   * builds lack it; callers fall back to VS Code only.
   */
  probeRemoteEditors?: () => Promise<readonly EditorId[]>;
  /** Present when the desktop shell can perform an ordered plain-text paste. */
  pasteAsText?: () => Promise<void>;
  onMenuAction: (listener: (action: string) => void) => () => void;
  onSnapShotEvent?: (listener: (event: DesktopSnapShotEvent) => void) => () => void;
  /**
   * The local backend answers again, as after a restart. Optional: older
   * desktop builds never emit it.
   */
  onBackendReady?: (listener: () => void) => () => void;
  /** The computer woke from sleep or was unlocked. Optional: older desktop builds never emit it. */
  onSystemResume?: (listener: () => void) => () => void;
  /**
   * State of a Connect sign-in this window started through another site.
   * Optional: older desktop builds never emit it.
   */
  onConnectSignInState?: (listener: (state: DesktopConnectSignInState) => void) => () => void;
  /**
   * Quit-confirmation hint pushes. Optional: older desktop builds never emit
   * them.
   */
  onQuitShortcut?: (listener: (event: QuitShortcutHintEvent) => void) => () => void;
  getWindowFullscreenState: () => boolean;
  onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void) => () => void;
  /** Present when the desktop shell accepts `specweave-studio app` activation requests. */
  appActivation?: {
    setReady: (ready: boolean) => Promise<void>;
    complete: (response: DesktopAppActivationResponse) => Promise<void>;
    onRequest: (listener: (request: DesktopAppActivationRequest) => void) => () => void;
  };
  /**
   * Desktop-only preview surface. Present iff the renderer is hosted by the
   * Electron desktop build; web builds have `preview === undefined`.
   */
  preview?: DesktopPreviewBridge;
}

/** Renderer callback invoked by Electron with a fresh user gesture before display-media capture. */
export const DESKTOP_PREVIEW_RECORDING_CAPTURE_TRIGGER = "__studioDesktopPreviewRecordingCapture";

export interface DesktopPreviewBridge {
  setForwardedShortcuts?: (shortcuts: ReadonlyArray<PreviewForwardedShortcut>) => Promise<void>;
  createTab: (tabId: string, defaults?: DesktopPreviewTabDefaults) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  registerWebview: (tabId: string, webContentsId: number) => Promise<void>;
  navigate: (tabId: string, url: string) => Promise<void>;
  goBack: (tabId: string) => Promise<void>;
  goForward: (tabId: string) => Promise<void>;
  refresh: (tabId: string) => Promise<void>;
  zoomIn: (tabId: string) => Promise<void>;
  zoomOut: (tabId: string) => Promise<void>;
  resetZoom: (tabId: string) => Promise<void>;
  /** Sets a tab's zoom to the factor its environment published, for tabs the server drives. */
  setZoomFactor: (tabId: string, zoomFactor: number) => Promise<void>;
  /** Reload bypassing the HTTP cache. */
  hardReload: (tabId: string) => Promise<void>;
  /**
   * Emulate `prefers-color-scheme` on the guest page ("system" clears the
   * override). Persists per tab and is re-applied across webview swaps.
   */
  setColorScheme: (tabId: string, colorScheme: DesktopPreviewColorScheme) => Promise<void>;
  /**
   * Silence the tab's audio output. Persists per tab and is re-applied across
   * webview swaps, but is dropped when the tab closes. Muting a silent tab is
   * allowed; it simply takes effect once the page plays something.
   */
  setAudioMuted: (tabId: string, audioMuted: boolean) => Promise<void>;
  /** Open the guest webview's DevTools (detached). */
  openDevTools: (tabId: string) => Promise<void>;
  /** Drop cookies + storage data for the preview partition (all tabs). */
  clearCookies: (environmentId: EnvironmentId, profileId?: string) => Promise<void>;
  /** Drop the HTTP cache for the preview partition (all tabs). */
  clearCache: (environmentId: EnvironmentId, profileId?: string) => Promise<void>;
  /**
   * One-shot config for mounting a preview `<webview>`. Replaces three
   * earlier round-trip calls (`getBrowserPartition`, `getWebviewPreferences`,
   * `getPickPreloadPath`) so adding a new field here only requires touching
   * the contract + main, not the renderer's mount logic.
   */
  getPreviewConfig: (
    environmentId: EnvironmentId,
    profileId?: string,
  ) => Promise<DesktopPreviewWebviewConfig>;
  /** Browsers on this machine whose cookies can be imported. */
  listBrowserImportSources: () => Promise<ReadonlyArray<BrowserImportSource>>;
  importBrowserCookies: (input: {
    readonly environmentId: EnvironmentId;
    readonly sourceId: BrowserImportSourceId;
    readonly sourceProfileDirectory: string;
    readonly targetProfileId: string;
  }) => Promise<BrowserImportResult>;
  setAnnotationTheme: (theme: DesktopPreviewAnnotationTheme) => Promise<void>;
  /** Keep an open annotation picker's send shortcut in sync with its thread grant. */
  setAnnotationSendEnabled: (tabId: string, enabled: boolean) => Promise<void>;
  /**
   * Activate the in-page element picker for the given tab. Resolves with
   * the picked annotation and its attach/send intent, or `null` when the
   * user cancels (Escape / nav). The promise rejects if the picker can't be
   * activated (no webview, etc.).
   */
  pickElement: (tabId: string) => Promise<PreviewAnnotationSubmissionResult | null>;
  /** Cancel an in-flight preview annotation session. */
  cancelPickElement: (tabId: string) => Promise<void>;
  captureScreenshot: (tabId: string) => Promise<DesktopPreviewScreenshotArtifact>;
  revealArtifact: (path: string) => Promise<void>;
  copyArtifactToClipboard: (path: string) => Promise<void>;
  pictureInPicture: {
    open: (tabId: string) => Promise<void>;
    close: (tabId: string) => Promise<void>;
  };
  recording: {
    onInput: (listener: (event: DesktopPreviewRecordingInputEvent) => void) => () => void;
    startScreencast: (tabId: string) => Promise<void>;
    stopScreencast: (tabId: string) => Promise<void>;
    save: (
      tabId: string,
      mimeType: string,
      data: Uint8Array,
    ) => Promise<DesktopPreviewRecordingArtifact>;
    onFrame: (listener: (frame: DesktopPreviewRecordingFrame) => void) => () => void;
  };
  onStateChange: (listener: (tabId: string, state: DesktopPreviewTabState) => void) => () => void;
  onPointerEvent: (listener: (event: DesktopPreviewPointerEvent) => void) => () => void;
}

export type ConfirmDialogVariant = "default" | "destructive";

export interface ConfirmDialogOptions {
  readonly variant?: ConfirmDialogVariant;
  /** Label of the confirming button in the themed dialog; defaults to "Confirm". */
  readonly confirmLabel?: string;
  /** Label of the cancelling button in the themed dialog; defaults to "Cancel". */
  readonly cancelLabel?: string;
}

/**
 * APIs bound to the local app shell, not to any particular backend environment.
 *
 * These capabilities describe the desktop/browser host that the user is
 * currently running: dialogs, external-link opening, context menus, and
 * app-level settings/config access. They must not be used as a proxy for
 * "whatever environment the user is targeting", because in a multi-environment
 * world the local shell and a selected backend environment are distinct
 * concepts.
 */
export interface LocalApi {
  dialogs: {
    downloadShareZip?: (url: string) => Promise<ShareZipDownloadResult>;
    pickSaveFile?: (title: string) => Promise<string | null>;
    pickFolder: (options?: PickFolderOptions) => Promise<string | null>;
    confirm: (message: string, options?: ConfirmDialogOptions) => Promise<boolean>;
  };
  shell: {
    openExternal: (url: string) => Promise<void>;
    /** Opens a known System Settings pane; no-ops outside the desktop app. */
    openSystemSettings: (request: SystemSettingsRequest) => Promise<void>;
  };
  contextMenu: {
    show: <T extends string>(
      items: readonly ContextMenuItem<T>[],
      position?: { x: number; y: number },
    ) => Promise<T | null>;
    close: () => Promise<void>;
  };
  persistence: {
    getClientSettings: () => Promise<ClientSettings | null>;
    setClientSettings: (settings: ClientSettings) => Promise<void>;
  };
}

export const ShareZipDownloadResult = Schema.Literals(["completed", "cancelled", "failed"]);
export type ShareZipDownloadResult = typeof ShareZipDownloadResult.Type;
