import { Schema } from "effect";
import { Rpc } from "effect/rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import { AccessRequestIcon } from "./accessRequest.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Computer use: agents see and drive the desktop of the machine the
 * Persi desktop app runs on. The server owns the MCP tools; the desktop
 * app is the host that performs each action, so the operating system's
 * Screen Recording and Accessibility permissions belong to the app.
 *
 * Coordinates are always pixels of the latest `computer_screenshot` image.
 * The host scales them to the display, so agents never handle Retina factors.
 */

/** Longest screenshot side sent to agents; larger displays are scaled down. */
export const COMPUTER_USE_MAX_SCREENSHOT_EDGE = 1568;

/**
 * How long an action waits for the user to allow a missing macOS permission
 * before it fails, so the first request goes through once they click Allow.
 */
export const COMPUTER_USE_PERMISSION_WAIT_MS = 120_000;

/** Host platforms whose desktop app can perform computer-use actions. */
export const COMPUTER_USE_SUPPORTED_HOST_PLATFORMS: ReadonlyArray<string> = ["macos"];

export const isComputerUseSupportedHostPlatform = (platform: string): boolean =>
  COMPUTER_USE_SUPPORTED_HOST_PLATFORMS.includes(platform);

const HOST_PLATFORM_NAMES: Readonly<Record<string, string>> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
};

/** The host platform name a desktop app reports for Node's `process.platform`. */
export const computerUseHostPlatformFor = (nodePlatform: string | undefined): string =>
  nodePlatform === "darwin"
    ? "macos"
    : nodePlatform === "win32"
      ? "windows"
      : nodePlatform === "linux"
        ? "linux"
        : (nodePlatform ?? "").trim() || "unknown";

/** What agents and users are told on an operating system without computer use yet. */
export const computerUseUnsupportedPlatformReason = (platform: string): string =>
  `Computer use is not available on ${HOST_PLATFORM_NAMES[platform] ?? "this operating system"} yet: Persi supports it on macOS only.`;

const Coordinate = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  .check(Schema.isLessThanOrEqualTo(100_000))
  .annotate({ description: "Pixels from the top-left corner of the latest computer_screenshot." });

export const ComputerUseMouseButton = Schema.Literals(["left", "right", "middle"]);
export type ComputerUseMouseButton = typeof ComputerUseMouseButton.Type;

export const ComputerUseModifier = Schema.Literals(["cmd", "shift", "alt", "ctrl", "fn"]);
export type ComputerUseModifier = typeof ComputerUseModifier.Type;

const Modifiers = Schema.Array(ComputerUseModifier).annotate({
  description: 'Keys held during the action, for example ["cmd"] or ["shift", "alt"].',
});

/** A key chord such as `cmd+space`, `return`, `shift+tab` or `cmd+shift+4`. */
const KeyChord = Schema.String.check(Schema.isTrimmed())
  .check(Schema.isNonEmpty())
  .check(Schema.isMaxLength(64))
  .annotate({
    description:
      "One chord: modifiers joined with + then a key, for example cmd+space, return, escape, tab, shift+tab, cmd+comma, up, pagedown, f5, a.",
  });

const ApplicationName = TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
  description: 'An installed application name such as "System Settings", "Finder" or "Notes".',
});

/** The longest bundle id a host or server sends. */
export const COMPUTER_USE_BUNDLE_ID_MAX_LENGTH = 255;

/** A macOS bundle id: letters, digits, dots, hyphens and underscores, starting with a letter or digit. */
export const COMPUTER_USE_BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A bundle id as macOS reports it for a process or an installed app, such as "com.apple.Notes". */
export const ComputerUseBundleId = Schema.String.check(
  Schema.isMaxLength(COMPUTER_USE_BUNDLE_ID_MAX_LENGTH),
)
  .check(Schema.isPattern(COMPUTER_USE_BUNDLE_ID_PATTERN))
  .annotate({ description: 'A macOS bundle id such as "com.apple.Notes".' });

/**
 * The bundle id the host must read from the target process at the moment of
 * input. The host refuses the input when the process reports another bundle
 * id or none. Absent, the host checks names only, as before.
 */
const ExpectedBundleId = Schema.optional(ComputerUseBundleId);

/** The only URL scheme `computer_open` accepts: System Settings panes. */
export const COMPUTER_USE_SETTINGS_URL_PREFIX = "x-apple.systempreferences:";

const SettingsPaneUrl = Schema.String.check(Schema.isTrimmed())
  .check(Schema.isMaxLength(512))
  .check(Schema.isPattern(/^x-apple\.systempreferences:[A-Za-z0-9._\-?=&%:/]+$/))
  .annotate({
    description:
      "A System Settings pane URL, for example x-apple.systempreferences:com.apple.Trackpad-Settings.extension or x-apple.systempreferences:com.apple.Mouse-Settings.extension.",
  });

export const ComputerUseDelivery = Schema.Literals(["background_ax", "foreground_hid"]);
export type ComputerUseDelivery = typeof ComputerUseDelivery.Type;

export const ComputerUseWindowBounds = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
});
export type ComputerUseWindowBounds = typeof ComputerUseWindowBounds.Type;

const SessionKey = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const CoordinateSpace = Schema.Literals(["window", "display"]);

export const ComputerUseAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("status") }),
  Schema.Struct({
    kind: Schema.Literal("screenshot"),
    application: Schema.optional(ApplicationName),
    /** With `application`, captures only a window whose process reports this bundle id. */
    expectedBundleId: ExpectedBundleId,
    sessionKey: Schema.optional(SessionKey),
  }),
  Schema.Struct({
    kind: Schema.Literal("click"),
    x: Coordinate,
    y: Coordinate,
    button: Schema.optional(ComputerUseMouseButton),
    count: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
    modifiers: Schema.optional(Modifiers),
    application: Schema.optional(ApplicationName),
    expectedBundleId: ExpectedBundleId,
    coordinateSpace: Schema.optional(CoordinateSpace),
    sessionKey: Schema.optional(SessionKey),
  }),
  Schema.Struct({
    kind: Schema.Literal("move"),
    x: Coordinate,
    y: Coordinate,
    application: Schema.optional(ApplicationName),
    expectedBundleId: ExpectedBundleId,
    coordinateSpace: Schema.optional(CoordinateSpace),
    sessionKey: Schema.optional(SessionKey),
  }),
  Schema.Struct({
    kind: Schema.Literal("drag"),
    fromX: Coordinate,
    fromY: Coordinate,
    toX: Coordinate,
    toY: Coordinate,
    application: Schema.optional(ApplicationName),
    toApplication: Schema.optional(ApplicationName),
    expectedBundleId: ExpectedBundleId,
    /** The bundle id expected at the drop point; defaults to `expectedBundleId`. */
    toBundleId: ExpectedBundleId,
    coordinateSpace: Schema.optional(CoordinateSpace),
    sessionKey: Schema.optional(SessionKey),
  }),
  Schema.Struct({
    kind: Schema.Literal("scroll"),
    x: Coordinate,
    y: Coordinate,
    direction: Schema.Literals(["up", "down", "left", "right"]),
    amount: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
    application: Schema.optional(ApplicationName),
    expectedBundleId: ExpectedBundleId,
    coordinateSpace: Schema.optional(CoordinateSpace),
    sessionKey: Schema.optional(SessionKey),
  }),
  Schema.Struct({
    kind: Schema.Literal("type"),
    text: Schema.String.check(Schema.isNonEmpty()).check(Schema.isMaxLength(10_000)),
    application: Schema.optional(ApplicationName),
    expectedBundleId: ExpectedBundleId,
    requireBackgroundField: Schema.optional(Schema.Boolean),
    sessionKey: Schema.optional(SessionKey),
  }),
  Schema.Struct({
    kind: Schema.Literal("key"),
    keys: KeyChord,
    repeat: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
    application: Schema.optional(ApplicationName),
    expectedBundleId: ExpectedBundleId,
    sessionKey: Schema.optional(SessionKey),
  }),
  Schema.Struct({
    kind: Schema.Literal("open"),
    application: Schema.optional(ApplicationName),
    /** Opens exactly this bundle (`open -b`); wins over `application`. */
    bundleId: Schema.optional(ComputerUseBundleId),
    url: Schema.optional(SettingsPaneUrl),
    sessionKey: Schema.optional(SessionKey),
  }),
  /**
   * Looks an app up without opening it: its name as macOS shows it and its
   * icon. With `bundleId`, describes the installed bundle with that id.
   */
  Schema.Struct({
    kind: Schema.Literal("appInfo"),
    application: ApplicationName,
    bundleId: Schema.optional(ComputerUseBundleId),
  }),
  /**
   * The app that owns the topmost window under a point, in screenshot pixels
   * like a click: the app a click or drag there reaches. Changes nothing.
   */
  Schema.Struct({ kind: Schema.Literal("appAt"), x: Coordinate, y: Coordinate }),
  /**
   * The window an explicit app name would act on, as the input actions choose
   * it, with the bundle id read from that window's process. Changes nothing.
   * It is the topmost layer-0 window of that name. Display-space actions pick
   * the window under their point instead, so when two processes share a name
   * they may refuse on the other one's bundle id (fail-closed).
   */
  Schema.Struct({ kind: Schema.Literal("appWindow"), application: ApplicationName }),
]);
export type ComputerUseAction = typeof ComputerUseAction.Type;
export type ComputerUseActionKind = ComputerUseAction["kind"];

export const ComputerUseScreenshot = Schema.Struct({
  mimeType: Schema.Literals(["image/jpeg", "image/png"]),
  data: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
});
export type ComputerUseScreenshot = typeof ComputerUseScreenshot.Type;

export const ComputerUsePermissions = Schema.Struct({
  screenRecording: Schema.Boolean,
  accessibility: Schema.Boolean,
});
export type ComputerUsePermissions = typeof ComputerUsePermissions.Type;

/** A macOS permission computer use needs. Both belong to the Persi app. */
export const ComputerUsePermission = Schema.Literals(["screen-recording", "accessibility"]);
export type ComputerUsePermission = typeof ComputerUsePermission.Type;

/** The permission an action needs before it can run, if any. */
export function computerUsePermissionFor(
  kind: ComputerUseActionKind,
): ComputerUsePermission | undefined {
  if (kind === "screenshot") return "screen-recording";
  if (
    kind === "status" ||
    kind === "open" ||
    kind === "appInfo" ||
    kind === "appAt" ||
    kind === "appWindow"
  ) {
    return undefined;
  }
  return "accessibility";
}

/**
 * The desktop app's errors for a missing permission start with these phrases,
 * so a thread can tell that failure apart and show the permission card.
 */
export const COMPUTER_USE_PERMISSION_ERROR_PHRASES: Record<ComputerUsePermission, string> = {
  "screen-recording": "Persi needs Screen Recording",
  accessibility: "Persi needs Accessibility",
};

// Desktop builds up to 1.0.43 wrote "The user did not allow Screen Recording for SpecWithCode";
// later builds before the Persi name wrote "SpecWithCode needs Screen Recording".
const LEGACY_PERMISSION_ERROR =
  /did not allow (Screen Recording|Accessibility) for SpecWithCode|SpecWithCode needs (Screen Recording|Accessibility)/;

/** Which permission a computer-use error says is missing, if any. */
export function computerUsePermissionFromError(text: string): ComputerUsePermission | undefined {
  if (text.includes(COMPUTER_USE_PERMISSION_ERROR_PHRASES["screen-recording"])) {
    return "screen-recording";
  }
  if (text.includes(COMPUTER_USE_PERMISSION_ERROR_PHRASES.accessibility)) return "accessibility";
  const match = LEGACY_PERMISSION_ERROR.exec(text);
  const legacy = match?.[1] ?? match?.[2];
  if (legacy === "Screen Recording") return "screen-recording";
  if (legacy === "Accessibility") return "accessibility";
  return undefined;
}

/** The longest full app name an access card shows next to the running name. */
export const APP_FULL_NAME_MAX_LENGTH = 48;

/**
 * Characters a full app name on an access card never holds: controls, format
 * characters (direction overrides and isolates, zero-width characters),
 * private use, unassigned code points, lone surrogates, characters that
 * render blank, any bracket (the card puts parentheses around the name), and
 * stacks of three or more combining marks.
 */
const UNSAFE_APP_NAME_CHARACTER =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\p{Ps}\p{Pe}\u115F\u1160\u2800\u3164\uFFA0()]|\p{M}{3}/u;
const WORD_CHARACTER = /[\p{L}\p{M}]/u;

const plainAppName = (name: string) => name.normalize("NFC").replace(/\s+/gu, " ").trim();

/** Whether `word` stands in `text` as a whole word, not inside another ("Arc" in "Search"). */
function holdsWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    const before = Array.from(text.slice(0, at)).at(-1) ?? "";
    const after = Array.from(text.slice(at + word.length))[0] ?? "";
    if (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after)) return true;
  }
  return false;
}

/**
 * The full name an access card may show after an app's running name, or
 * undefined. It must be plain text of at most 48 characters, differ from the
 * running name and hold it as a whole word: "Visual Studio Code" for "Code".
 * A name that could hide, reverse or crowd out the running name is dropped,
 * never cleaned up, and the card shows the running name alone.
 */
export function appFullName(
  runningName: string,
  candidate: string | undefined,
): string | undefined {
  if (candidate === undefined) return undefined;
  const normalized = candidate.normalize("NFC");
  if (UNSAFE_APP_NAME_CHARACTER.test(normalized)) return undefined;
  const full = plainAppName(normalized);
  const name = plainAppName(runningName).toLowerCase();
  if (name === "" || full.length > APP_FULL_NAME_MAX_LENGTH) return undefined;
  const lower = full.toLowerCase();
  return lower !== name && holdsWord(lower, name) ? full : undefined;
}

/** What the desktop host reports back for one action. */
export const ComputerUseActionResult = Schema.Struct({
  /** The host's platform, so agents know which shortcuts apply. */
  platform: Schema.String,
  permissions: ComputerUsePermissions,
  /** The main display in screenshot pixels. */
  display: Schema.optional(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
  /** The pointer after the action, in screenshot pixels. */
  cursor: Schema.optional(Schema.Struct({ x: Schema.Int, y: Schema.Int })),
  frontmostApplication: Schema.optional(Schema.String),
  /** The frontmost app's bundle id, read from its process. */
  frontmostBundleId: Schema.optional(ComputerUseBundleId),
  /**
   * For status: the host compares `expectedBundleId` and `toBundleId` with
   * the target process at the moment of input. Older hosts leave it out.
   */
  bundleIdChecks: Schema.optional(Schema.Boolean),
  screenshot: Schema.optional(ComputerUseScreenshot),
  /** Whether the action ran in the background via Accessibility or fell back to foreground HID. */
  delivery: Schema.optional(ComputerUseDelivery),
  /** True when a background AX click selected an editable text field; false/absent otherwise. */
  backgroundFieldSelected: Schema.optional(Schema.Boolean),
  /** For per-window background screenshots: the macOS CGWindowID captured. */
  windowId: Schema.optional(Schema.Int),
  /** For per-window background screenshots: the window's bounds in global display points. */
  bounds: Schema.optional(ComputerUseWindowBounds),
  /**
   * For appInfo: the installed app, or absent when no app has that name.
   * For appAt: the app owning the window under the point, or absent when no
   * window is there. For appWindow: the app owning the window an explicit
   * name acts on, with its pid. For a per-window screenshot: the window's app.
   * Outside appInfo, `bundleId` is read from the window's process.
   */
  application: Schema.optional(
    Schema.Struct({
      name: TrimmedNonEmptyString,
      /**
       * The app's full name when it differs from `name` ("Visual Studio Code"
       * for "Code"); see `appFullName` for what a card shows.
       */
      displayName: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
      bundleId: Schema.optional(ComputerUseBundleId),
      pid: Schema.optional(Schema.Int),
      icon: Schema.optional(AccessRequestIcon),
    }),
  ),
});
export type ComputerUseActionResult = typeof ComputerUseActionResult.Type;

export const ComputerUseHostInput = Schema.Struct({
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  platform: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
});
export type ComputerUseHostInput = typeof ComputerUseHostInput.Type;

export const ComputerUseHostRequest = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  action: ComputerUseAction,
  /** The thread whose agent asked, so the app can show a permission card there. */
  threadId: Schema.optional(TrimmedNonEmptyString),
});
export type ComputerUseHostRequest = typeof ComputerUseHostRequest.Type;

export const ComputerUseHostEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("connected"), hostId: TrimmedNonEmptyString }),
  Schema.Struct({ type: Schema.Literal("request"), request: ComputerUseHostRequest }),
]);
export type ComputerUseHostEvent = typeof ComputerUseHostEvent.Type;

export const ComputerUseRespondInput = Schema.Struct({
  hostId: TrimmedNonEmptyString,
  requestId: TrimmedNonEmptyString,
  result: Schema.optional(ComputerUseActionResult),
  /** A message the host wrote for the agent, when the action failed. */
  error: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
});
export type ComputerUseRespondInput = typeof ComputerUseRespondInput.Type;

export class ComputerUseHostError extends Schema.TaggedError<ComputerUseHostError>()(
  "ComputerUseHostError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

/** Every `computer_*` failure: a server-written reason the agent can act on. */
export class ComputerUseToolError extends Schema.TaggedError<ComputerUseToolError>()(
  "ComputerUseToolError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

// MCP tool inputs. Each is the action without its `kind`.

export const ComputerToolScreenshotInput = Schema.Struct({
  includeImage: Schema.optional(
    Schema.Boolean.annotate({ description: "Set false to get only the metadata. Default true." }),
  ),
  application: Schema.optional(
    ApplicationName.annotate({
      description:
        "Optional approved application name to capture its window in the background without bringing it forward.",
    }),
  ),
});
export const ComputerToolClickInput = Schema.Struct({
  x: Coordinate,
  y: Coordinate,
  button: Schema.optional(ComputerUseMouseButton.annotate({ description: "Default left." })),
  count: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })).annotate({
      description: "2 for a double click, 3 for a triple click. Default 1.",
    }),
  ),
  modifiers: Schema.optional(Modifiers),
  application: Schema.optional(
    ApplicationName.annotate({
      description:
        "Optional approved application name to target in the background without moving the pointer or stealing focus.",
    }),
  ),
});
export const ComputerToolMoveInput = Schema.Struct({ x: Coordinate, y: Coordinate });
export const ComputerToolDragInput = Schema.Struct({
  fromX: Coordinate,
  fromY: Coordinate,
  toX: Coordinate,
  toY: Coordinate,
});
export const ComputerToolScrollInput = Schema.Struct({
  x: Coordinate,
  y: Coordinate,
  direction: Schema.Literals(["up", "down", "left", "right"]),
  amount: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "Wheel notches. Default 3.",
    }),
  ),
  application: Schema.optional(
    ApplicationName.annotate({
      description:
        "Optional approved application name to scroll using window-local coordinates from a targeted app screenshot.",
    }),
  ),
});
export const ComputerToolTypeInput = Schema.Struct({
  text: Schema.String.check(Schema.isNonEmpty())
    .check(Schema.isMaxLength(10_000))
    .annotate({ description: "Text to enter into the focused field. Any language works." }),
  application: Schema.optional(
    ApplicationName.annotate({
      description:
        "Optional approved application name to type into in the background without stealing focus or touching the clipboard.",
    }),
  ),
});
export const ComputerToolKeyInput = Schema.Struct({
  keys: KeyChord,
  repeat: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "Press the chord this many times. Default 1.",
    }),
  ),
});
export const ComputerToolOpenInput = Schema.Struct({
  application: Schema.optional(ApplicationName),
  url: Schema.optional(SettingsPaneUrl),
});

/** The result of a `computer_*` action other than the screenshot. */
export const ComputerToolActionResult = Schema.Struct({
  platform: Schema.String,
  permissions: ComputerUsePermissions,
  display: Schema.optional(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
  cursor: Schema.optional(Schema.Struct({ x: Schema.Int, y: Schema.Int })),
  frontmostApplication: Schema.optional(Schema.String),
  delivery: Schema.optional(ComputerUseDelivery),
});
export type ComputerToolActionResult = typeof ComputerToolActionResult.Type;

export const ComputerToolScreenshotResult = Schema.Struct({
  platform: Schema.String,
  display: Schema.optional(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
  cursor: Schema.optional(Schema.Struct({ x: Schema.Int, y: Schema.Int })),
  frontmostApplication: Schema.optional(Schema.String),
  windowId: Schema.optional(Schema.Int),
  bounds: Schema.optional(ComputerUseWindowBounds),
  screenshot: ComputerUseScreenshot,
});
export type ComputerToolScreenshotResult = typeof ComputerToolScreenshotResult.Type;

export const COMPUTER_USE_RPC_METHODS = {
  /** The desktop app offers itself as this machine's computer-use host. */
  computerUseHost: "computerUse.host",
  /** The host answers one request. */
  computerUseRespond: "computerUse.respond",
} as const;

export const computerUseRpcs = [
  Rpc.make(COMPUTER_USE_RPC_METHODS.computerUseHost, {
    payload: ComputerUseHostInput,
    success: ComputerUseHostEvent,
    error: EnvironmentAuthorizationError,
    stream: true,
  }),
  Rpc.make(COMPUTER_USE_RPC_METHODS.computerUseRespond, {
    payload: ComputerUseRespondInput,
    success: Schema.Struct({}),
    error: Schema.Union([ComputerUseHostError, EnvironmentAuthorizationError]),
  }),
] as const;
