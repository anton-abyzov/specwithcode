/**
 * The single source of truth for the agent's two wires. The Swift helper mirrors this file, and
 * `fixtures.json` holds lines both sides must read the same way.
 *
 * 1. The native helper pipe (fd 3): one JSON object per line. A whole encoded record, JSON escapes
 *    and the newline included, is at most `LIVE_AGENT_MAX_RECORD_BYTES`. Requests from the desktop
 *    carry an integer `id`; the helper answers each exactly once with the same `id` and `op`, or a
 *    typed error, except `state`, which has no reply. Events carry `event` and no `id`. The first
 *    request is `hello`; either side refuses a different `LIVE_AGENT_PROTOCOL_VERSION`. Every
 *    request planned on a frame carries that frame's observation id `obs`.
 * 2. The desktop-only server routes under `/api/desktop/live-agent/`: config, session, turn (an
 *    NDJSON stream), decide, handoff and status.
 *
 * Coordinates are frame pixels of the observation they name, origin top left. Every parser here
 * fails closed: an unknown key, a wrong type or an oversized value yields null.
 */
import { isCanonicalKey } from "./commandLines.ts";
import {
  LIVE_AGENT_MAX_COMMAND_LINE,
  LIVE_AGENT_MAX_ELEMENTS,
  LIVE_AGENT_MAX_FRAME_EDGE,
  LIVE_AGENT_MAX_HANDOFF_ANSWER,
  LIVE_AGENT_MAX_HANDOFF_TEXT,
  LIVE_AGENT_MAX_HISTORY_LINE,
  LIVE_AGENT_MAX_INK_LABEL,
  LIVE_AGENT_MAX_INK_RADIUS,
  LIVE_AGENT_MAX_OPEN_NAME,
  LIVE_AGENT_MAX_RECORD_BYTES,
  LIVE_AGENT_MAX_SAY_TEXT,
  LIVE_AGENT_MAX_SCROLL_PX,
  LIVE_AGENT_MAX_TEXT,
  LIVE_AGENT_MAX_TYPE_TEXT,
  LIVE_AGENT_MAX_WAIT_MS,
} from "./limits.ts";

export * from "./limits.ts";

// ---------------------------------------------------------------------------------------------
// Version and limits

/** Bumped on any change a peer built against the previous version would misread. */
export const LIVE_AGENT_PROTOCOL_VERSION = 5;
/**
 * Bumped when the consent text changes; older consent no longer covers a session. 2: the product
 * always acts (Guide and Dry run are gone), so people who had chosen either agree again.
 */
export const LIVE_AGENT_CONSENT_VERSION = 2;

/** Base64 of one JPEG frame. The whole observe record must still fit the record cap. */
export const LIVE_AGENT_MAX_FRAME_BASE64 = LIVE_AGENT_MAX_RECORD_BYTES - 64 * 1024;
export const LIVE_AGENT_MAX_BODY_BYTES = 6 * 1024 * 1024;
export const LIVE_AGENT_MAX_TRANSCRIPTS = 5;
export const LIVE_AGENT_MAX_HISTORY = 12;
export const LIVE_AGENT_MAX_TURNS = 6;
/** The most text a confirmation pill shows whole; a step that needs approval never types more. */
export const LIVE_AGENT_CONFIRM_TEXT_MAX = 240;
export const LIVE_AGENT_MAX_TASK_MS = 120_000;
export const LIVE_AGENT_MAX_ELEMENT_NAME = 200;
export const LIVE_AGENT_MAX_ROLE = 64;
export const LIVE_AGENT_MAX_STREAM_TEXT = 64 * 1024;
/**
 * One encoded NDJSON line of the turn stream. JSON can grow a character to six (`\udXXX` for a
 * lone surrogate), so any text chunk within `LIVE_AGENT_MAX_STREAM_TEXT` fits.
 */
export const LIVE_AGENT_MAX_STREAM_LINE = LIVE_AGENT_MAX_STREAM_TEXT * 6 + 256;
export const LIVE_AGENT_MAX_RECIPIENTS = 8;
/** A decision score at or above this asks for confirmation (AC-16). */
export const LIVE_AGENT_RISK_CONFIRM = 0.6;
/** A decision answer later than this grants nothing. */
export const LIVE_AGENT_DECIDE_TIMEOUT_MS = 2500;

// ---------------------------------------------------------------------------------------------
// Settings vocabulary (Ask Persi settings are not part of generic server settings)

export const LIVE_AGENT_PROVIDERS = ["openai", "openai-compatible", "codex-plan"] as const;
export type LiveAgentProvider = (typeof LIVE_AGENT_PROVIDERS)[number];
/** Alias kept for readers built against the first draft. */
export const LIVE_AGENT_PROVIDER_IDS = LIVE_AGENT_PROVIDERS;

/**
 * Every mode a saved config or an older peer may still name. The product always acts: a config
 * loads as `act`, and the settings route never saves another mode. A request to show, find or
 * point at something makes the planner point instead of clicking.
 */
export const LIVE_AGENT_MODES = ["guide", "act", "dry-run"] as const;
export type LiveAgentMode = (typeof LIVE_AGENT_MODES)[number];

const MODE_RANK: Readonly<Record<LiveAgentMode, number>> = { guide: 0, "dry-run": 1, act: 2 };

/** The mode that acts less, as the helper's `AgentMode.effective` picks it. */
export function narrowerMode(a: LiveAgentMode, b: LiveAgentMode): LiveAgentMode {
  return MODE_RANK[b] < MODE_RANK[a] ? b : a;
}

export const OPENAI_DECISIONS_MODEL = "gpt-6-luna";
export const LIVE_AGENT_DECIDERS = ["planner", "openai-decisions", "jev", "off"] as const;
export type LiveAgentDecider = (typeof LIVE_AGENT_DECIDERS)[number];

// ---------------------------------------------------------------------------------------------
// Permissions

export const LIVE_AGENT_PERMISSION_NAMES = [
  "microphone",
  "speech",
  "screen",
  "accessibility",
  "inputMonitoring",
] as const;
export type LiveAgentPermissionName = (typeof LIVE_AGENT_PERMISSION_NAMES)[number];

export const LIVE_AGENT_PERMISSION_STATES = [
  "missing",
  "denied",
  "granted",
  "restricted",
  "relaunch",
  "notRequired",
] as const;
export type LiveAgentPermissionState = (typeof LIVE_AGENT_PERMISSION_STATES)[number];

export type LiveAgentPermissions = Readonly<
  Record<LiveAgentPermissionName, LiveAgentPermissionState>
>;

export const LIVE_AGENT_PERMISSION_ACTIONS = [
  "check",
  "request",
  "openPane",
  "reveal",
  "voiceCheck",
] as const;
export type LiveAgentPermissionAction = (typeof LIVE_AGENT_PERMISSION_ACTIONS)[number];

/** Grants **Show Persi in Finder** applies to: the lists a person drags the app into. */
export const LIVE_AGENT_REVEAL_PERMISSIONS: readonly LiveAgentPermissionName[] = [
  "screen",
  "accessibility",
  "inputMonitoring",
];

/**
 * The grants a mode needs. Guide sees and draws; Act and Dry run also read and drive
 * Accessibility. Every mode needs the takeover tap (double Esc stops Ask Persi from any app),
 * which runs on Accessibility or Input Monitoring: the helper reports Input Monitoring
 * `notRequired` once Accessibility runs the tap and `missing` when neither grant can.
 * fixtures.json `modeReadiness` holds the cases the Swift helper must agree with.
 */
export function requiredPermissions(
  mode: LiveAgentMode,
  permissions?: LiveAgentPermissions,
): readonly LiveAgentPermissionName[] {
  const required: LiveAgentPermissionName[] =
    mode === "guide" ? ["screen"] : ["accessibility", "screen"];
  if (permissions?.inputMonitoring !== "notRequired") required.push("inputMonitoring");
  return required;
}

/** Only the stop tap can be covered by another grant. Voice is set up independently. */
export function permissionsReady(mode: LiveAgentMode, permissions: LiveAgentPermissions): boolean {
  return requiredPermissions(mode, permissions).every((name) => permissions[name] === "granted");
}

/** The modes these grants allow, in the order the panel offers them. */
export function possibleModes(permissions: LiveAgentPermissions): readonly LiveAgentMode[] {
  return LIVE_AGENT_MODES.filter((mode) => permissionsReady(mode, permissions));
}

// ---------------------------------------------------------------------------------------------
// Commands (frame pixels)

export type MouseButton = "left" | "right" | "middle";

/** Everything that can change the screen. Drag, held keys and releases are not in this version. */
export type AgentCommand =
  | { readonly verb: "move"; readonly x: number; readonly y: number }
  | {
      readonly verb: "click";
      readonly x: number;
      readonly y: number;
      readonly button: MouseButton;
      readonly count: 1 | 2 | 3;
    }
  | {
      readonly verb: "scroll";
      readonly x: number;
      readonly y: number;
      readonly dx: number;
      readonly dy: number;
    }
  | { readonly verb: "type"; readonly text: string }
  | { readonly verb: "press"; readonly keys: readonly string[] }
  | { readonly verb: "wait"; readonly ms: number }
  | { readonly verb: "open"; readonly name: string }
  /**
   * Opens a public https page (`isVisitUrl`) with the default browser, or with `app`: an installed
   * app that handles https and is not denied. An open browser gets a new tab. Needs no keyboard
   * focus; the helper answers `done` only when that browser is frontmost.
   */
  | { readonly verb: "visit"; readonly url: string; readonly app: string | null }
  | {
      readonly verb: "arrange";
      readonly layout: "left" | "right" | "fill";
      readonly apps: readonly [];
    }
  | { readonly verb: "arrange"; readonly layout: "pair"; readonly apps: readonly [string, string] }
  | { readonly verb: "pressElement"; readonly n: number }
  | { readonly verb: "typeElement"; readonly n: number; readonly text: string }
  | { readonly verb: "focusElement"; readonly n: number };

export type AgentVerb = AgentCommand["verb"];

/** Drawing only; never an input event. Allowed in every mode and on partial speech. */
export type InkCommand =
  | { readonly shape: "point"; readonly x: number; readonly y: number; readonly label?: string }
  | { readonly shape: "pointElement"; readonly n: number; readonly label?: string }
  | {
      readonly shape: "highlight";
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly label?: string;
    }
  | { readonly shape: "circle"; readonly x: number; readonly y: number; readonly r: number }
  | {
      readonly shape: "arrow";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }
  | { readonly shape: "clear" };

export type InkShape = Exclude<InkCommand["shape"], "pointElement">;
export const LIVE_AGENT_INK_SHAPES = ["point", "highlight", "circle", "arrow", "clear"] as const;

/** The geometry part of an `ink` request; `pointElement` is resolved to `point` first. */
export type InkWire =
  | {
      readonly shape: "point";
      readonly target?: number;
      readonly geometry: { readonly x: number; readonly y: number };
      readonly label?: string;
    }
  | {
      readonly shape: "highlight";
      readonly geometry: {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
      };
      readonly label?: string;
    }
  | {
      readonly shape: "circle";
      readonly geometry: { readonly x: number; readonly y: number; readonly r: number };
    }
  | {
      readonly shape: "arrow";
      readonly geometry: {
        readonly x1: number;
        readonly y1: number;
        readonly x2: number;
        readonly y2: number;
      };
    }
  | { readonly shape: "clear"; readonly geometry: Readonly<Record<string, never>> };

// ---------------------------------------------------------------------------------------------
// Helper wire shapes

export const LIVE_AGENT_STATES = [
  "idle",
  "listening",
  "thinking",
  "working",
  "waiting",
  "paused",
  "error",
  "done",
] as const;
export type LiveAgentState = (typeof LIVE_AGENT_STATES)[number];

export const LIVE_AGENT_CAPABILITIES = [
  "capture",
  "elements",
  "ink",
  "input",
  "speech",
  "voice",
  "takeover",
  "companion",
  "handoff",
] as const;
export type LiveAgentCapability = (typeof LIVE_AGENT_CAPABILITIES)[number];

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** One Accessibility element in frame pixels; secure fields and their subtree are never listed. */
export interface ScreenElement {
  readonly n: number;
  readonly role: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface FrontApp {
  readonly name: string;
  readonly bundleId: string;
  readonly pid: number;
}

export interface FrontWindow {
  readonly id: number;
  readonly title: string;
}

/**
 * The element with keyboard focus when the frame was taken. A secure field is reported with
 * `isSecure` and an empty name; the safety rules refuse to type or press keys into it.
 */
export interface FocusedElement {
  readonly role: string;
  readonly name: string;
  readonly isTextField: boolean;
  readonly isSecure: boolean;
}

/** Why no frame was returned. */
export const LIVE_AGENT_WITHHELD = [
  "secure_input",
  "locked",
  "persi_front",
  "denied_app",
  "no_permission",
  "no_display",
  "no_frame",
  "stopped",
] as const;
export type WithheldReason = (typeof LIVE_AGENT_WITHHELD)[number];

export const ACT_OUTCOMES = [
  "done",
  "refused",
  "stale_target",
  "unknown_effect",
  "stopped",
] as const;
/** `unknown_effect`: delivery is uncertain; the desktop never retries it and never says done. */
export type ActOutcome = (typeof ACT_OUTCOMES)[number];
/** Only a physical click on the pill approves; a timeout or Esc cancels. */
export const CONFIRM_ANSWERS = ["approve", "cancel", "timeout"] as const;
export type ConfirmAnswer = (typeof CONFIRM_ANSWERS)[number];
export const HANDOFF_ANSWERS = ["send", "cancel"] as const;
export type HandoffAnswer = (typeof HANDOFF_ANSWERS)[number];

/** Typed errors a helper may answer any request with (other than `state`). */
export const LIVE_AGENT_HELPER_ERRORS = [
  "bad_request",
  "version_mismatch",
  "not_started",
  "already_started",
  "no_permission",
  "unknown_observation",
  "stale_observation",
  "guide_mode",
  "busy",
  "stopped",
  "too_large",
  "unsupported",
  "internal",
] as const;
export type HelperError = (typeof LIVE_AGENT_HELPER_ERRORS)[number];

export const LIVE_AGENT_STOP_REASONS = [
  "escape",
  "stop_button",
  "lock",
  "sleep",
  "user_switch",
  "quit",
  "tap_lost",
  "pipe_closed",
  "permission_revoked",
  "idle_timeout",
  "error",
] as const;
export type StopReason = (typeof LIVE_AGENT_STOP_REASONS)[number];

type Req<Op extends string, Body> = { readonly id: number; readonly op: Op } & Body;

export type HelperRequest =
  | Req<"hello", { readonly version: number; readonly mode: LiveAgentMode }>
  | Req<
      "permissions",
      {
        readonly action: LiveAgentPermissionAction;
        readonly name?: LiveAgentPermissionName;
        readonly sample?: string;
        readonly inline?: "silent" | "reply";
      }
    >
  | Req<
      "start",
      {
        readonly mode: LiveAgentMode;
        readonly speak: boolean;
        readonly recipients: readonly string[];
      }
    >
  | Req<
      "observe",
      {
        readonly elements: boolean;
        /**
         * Optional. `persi`: when Persi itself is frontmost, the helper first brings forward the most
         * recently used ordinary app (not Persi, not a denied app, with a window on screen; else
         * Finder), waits up to 1.5 s for it to be frontmost, then observes it. `any`: the same also
         * when a denied app is in front. When it cannot, it answers withheld as before.
         */
        readonly yield?: LiveAgentObserveYield;
      }
    >
  | Req<
      "act",
      {
        readonly obs: string;
        readonly command: AgentCommand;
        readonly dryRun: boolean;
        /**
         * One act request: the desktop gives each act it sends its own id and never reuses it, so
         * the helper refuses a resent copy of a step it already posted. Optional; the helper also
         * refuses any input after an uncertain effect until the person makes a new request.
         */
        readonly actId?: string;
        /**
         * A newer look of the same app (often the focus recheck before keyed input) whose focus
         * keys and text must go to. Optional. Without it the helper binds keys to the focus of
         * `obs`, or to the element it focused since; after a step that may have moved focus it
         * refuses keys and text as `stale_target` until a look names the focus.
         */
        readonly focusObs?: string;
      }
    >
  | Req<"waitChange", { readonly after: number; readonly timeoutMs: number }>
  | Req<
      "fly",
      { readonly obs: string; readonly x: number; readonly y: number; readonly label?: string }
    >
  | Req<"ink", { readonly obs: string } & InkWire>
  | Req<
      "confirm",
      {
        readonly obs: string;
        readonly text: string;
        readonly seconds: number;
        readonly x?: number;
        readonly y?: number;
        /**
         * The exact step awaiting approval. The helper shows it on the pill, refuses a confirm
         * without it, and accepts only this command as the next act on `obs` after approval.
         */
        readonly action?: AgentCommand;
      }
    >
  | Req<"handoff", { readonly text: string; readonly destination: string }>
  | Req<"say", { readonly text: string; readonly speak: boolean }>
  | Req<
      "state",
      {
        readonly state: LiveAgentState;
        readonly label?: string;
        readonly transcript?: string;
        readonly recipient?: string;
      }
    >
  | Req<"cancel", { readonly generation: number }>;

export const LIVE_AGENT_OBSERVE_YIELDS = ["persi", "any"] as const;
export type LiveAgentObserveYield = (typeof LIVE_AGENT_OBSERVE_YIELDS)[number];

export type HelperOp = HelperRequest["op"];
export type HelperReplyOp = Exclude<HelperOp, "state">;
export const LIVE_AGENT_HELPER_OPS = [
  "hello",
  "permissions",
  "start",
  "observe",
  "act",
  "waitChange",
  "fly",
  "ink",
  "confirm",
  "handoff",
  "say",
  "state",
  "cancel",
] as const satisfies readonly HelperOp[];

export type ObserveFrame = Req<
  "observe",
  {
    readonly obs: string;
    readonly frame: { readonly jpeg: string; readonly width: number; readonly height: number };
    /** Capture time on the helper's clock; only ever passed back as `waitChange.after`. */
    readonly t: number;
    readonly cursor: Point | null;
    readonly app: FrontApp;
    readonly window: FrontWindow | null;
    readonly focused: FocusedElement | null;
    readonly elements: readonly ScreenElement[];
    /** Helper-only evidence for local named clicks. Missing means unknown. */
    readonly controlsComplete?: boolean;
    /** The foreground window is elsewhere. This screen supports guidance and app launch only. */
    readonly focusOnOtherDisplay?: boolean;
    /** Same-owner windows visible on this display, for local checks only. */
    readonly visibleWindows?: readonly number[];
    /** Age since the compositor displayed the sample, at helper reply time. */
    readonly ageMs?: number;
    /** The app that was in front before the helper yielded to this one (`observe.yield`). */
    readonly yieldedFrom?: string;
  }
>;

export type HelperReply =
  | Req<
      "hello",
      {
        readonly version: number;
        readonly capabilities: readonly LiveAgentCapability[];
        readonly permissions: LiveAgentPermissions;
      }
    >
  | Req<"permissions", { readonly permissions: LiveAgentPermissions }>
  | Req<"start", { readonly started: boolean }>
  | ObserveFrame
  | Req<"observe", { readonly withheld: WithheldReason }>
  | Req<
      "act",
      {
        readonly outcome: ActOutcome;
        readonly reason?: string;
        readonly t: number;
        /** Optional: when the first event or AX write of this act posted, on the helper's clock. */
        readonly postT?: number;
        /** Dispatch that can produce the intended effect, excluding hover and setup. */
        readonly effectT?: number;
        /** The original AX object was re-read as the focused target. */
        readonly focusedTarget?: true;
        /** macOS launch result, to be verified with a fresh front-app observation. */
        readonly opened?: Pick<ObserveFrame["app"], "pid" | "bundleId">;
        /** Optional: when the takeover tap saw the act's last event pass, on the helper's clock. */
        readonly ackT?: number;
      }
    >
  /**
   * Optional `lost` (round 3, R3-1): the frames the wait compared with were dropped (a capture
   * invalidation or a withheld moment), so `changed: false` proves nothing; look again.
   */
  | Req<
      "waitChange",
      {
        readonly changed: boolean;
        readonly t: number;
        readonly lost?: true;
        readonly atTarget?: true;
        /** First physical click after this Guide mark. No click coordinates cross the pipe. */
        readonly clickedTarget?: boolean;
      }
    >
  | Req<"fly", { readonly landed: boolean }>
  /** `t`: when the ink was up, on the helper's clock; a Guide step waits for change after it. */
  | Req<"ink", { readonly drawn: boolean; readonly t: number }>
  | Req<"confirm", { readonly answer: ConfirmAnswer }>
  | Req<"handoff", { readonly answer: HandoffAnswer; readonly text: string }>
  /** `t`: when the line was said, on the helper's clock. */
  | Req<"say", { readonly spoken: boolean; readonly t: number }>
  /** Optional `held` (round 3, H3): what may still be down when `released` is false. */
  | Req<
      "cancel",
      { readonly stopped: boolean; readonly released: boolean; readonly held?: readonly string[] }
    >
  | Req<HelperReplyOp, { readonly error: HelperError }>;

// No transcripts or audio cross the practice boundary.
export const PRACTICE_PHASES = [
  "listening",
  "recognizing",
  "heard",
  "day",
  "sunset",
  "night",
  "missed",
  "unavailable",
  "playbackFailed",
] as const;
export type PracticeSignal = number | (typeof PRACTICE_PHASES)[number];
export type HelperEvent =
  | { readonly event: "practice"; readonly signal: PracticeSignal }
  | { readonly event: "finishDictation"; readonly utterance: number }
  | {
      readonly event: "partial" | "final";
      readonly utterance: number;
      readonly revision: number;
      readonly text: string;
      /**
       * Final only: how long before this event the speech ended, by the recognizer's audio
       * clock. Optional; without it the desktop records no end-of-speech time.
       */
      readonly audioEndMsAgo?: number;
    }
  | { readonly event: "typed"; readonly text: string }
  | { readonly event: "speaking"; readonly on: boolean }
  | { readonly event: "mute"; readonly on: boolean }
  | { readonly event: "mode"; readonly mode: LiveAgentMode }
  | { readonly event: "permissions"; readonly permissions: LiveAgentPermissions }
  | { readonly event: "takeover" }
  | { readonly event: "idle" }
  | {
      readonly event: "stop";
      readonly reason: StopReason;
      /** False when a key or button this helper pressed may still be held. */
      readonly released?: boolean;
      /**
       * Optional, with `released: false`: what may still be down, as `key:<code>` or
       * `button:left|right|middle`, at most 16. Control stays blocked until it is released.
       */
      readonly held?: readonly string[];
    };

export type HelperMessage =
  | { readonly type: "reply"; readonly reply: HelperReply }
  | { readonly type: "event"; readonly event: HelperEvent };

// ---------------------------------------------------------------------------------------------
// Strict readers

type Rec = Record<string, unknown>;

const isRecord = (value: unknown): value is Rec =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Every required key present, nothing outside required and optional. */
function keys(value: Rec, required: readonly string[], optional: readonly string[] = []): boolean {
  for (const key of required) if (!Object.hasOwn(value, key)) return false;
  for (const key of Object.keys(value))
    if (!required.includes(key) && !optional.includes(key)) return false;
  return true;
}

const int = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

const num = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

const LABEL_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const TEXT_CONTROL = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** A single-line label: no control or format characters. */
const label = (value: unknown, max: number, allowEmpty = false): value is string =>
  typeof value === "string" &&
  value.length <= max &&
  (allowEmpty || value.length > 0) &&
  !LABEL_CONTROL.test(value);

/** Free text: newlines and tabs allowed, other control and format characters not. */
const text = (value: unknown, max: number, allowEmpty = false): value is string =>
  typeof value === "string" &&
  value.length <= max &&
  (allowEmpty || value.length > 0) &&
  !TEXT_CONTROL.test(value);

/** Free text with at least one visible character. */
const prose = (value: unknown, max: number): value is string =>
  text(value, max) && value.trim().length > 0;

const bool = (value: unknown): value is boolean => typeof value === "boolean";
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);
const optional = (value: unknown, check: (value: unknown) => boolean) =>
  value === undefined || check(value);

const MAX_ID = 2 ** 31 - 1;
const MAX_COORD = LIVE_AGENT_MAX_FRAME_EDGE - 1;
const MAX_T = Number.MAX_SAFE_INTEGER;
const OBS_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** A machine reason: lower snake case, never free text. */
const REASON = /^[a-z][a-z0-9_]{0,39}$/;
const MODEL = /^[A-Za-z0-9._:/@+-]{0,100}$/;
const API_KEY = /^[\x21-\x7e]{0,512}$/;
const SHORTCUT = /^(?:[A-Za-z0-9]+\+)+[A-Za-z0-9]+$/;

const obsId = (value: unknown): value is string => typeof value === "string" && OBS_ID.test(value);
const reason = (value: unknown): value is string => typeof value === "string" && REASON.test(value);

function utf8Length(line: string): number {
  return new TextEncoder().encode(line).length;
}

/** The record, without its newline, fits the cap once the newline is added. */
function recordFits(line: string): boolean {
  const budget = LIVE_AGENT_MAX_RECORD_BYTES - 1;
  if (line.length > budget) return false;
  return line.length * 3 <= budget || utf8Length(line) <= budget;
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

const point = (value: unknown): value is Point =>
  isRecord(value) &&
  keys(value, ["x", "y"]) &&
  int(value.x, -100_000, 100_000) &&
  int(value.y, -100_000, 100_000);

const elementN = (value: unknown): value is number => int(value, 1, LIVE_AGENT_MAX_ELEMENTS);
const coord = (value: unknown): value is number => int(value, 0, MAX_COORD);
const inkLabel = (value: unknown) => label(value, LIVE_AGENT_MAX_INK_LABEL);

function readPermissions(value: unknown): LiveAgentPermissions | null {
  if (!isRecord(value) || !keys(value, LIVE_AGENT_PERMISSION_NAMES)) return null;
  return LIVE_AGENT_PERMISSION_NAMES.every((name) =>
    oneOf(LIVE_AGENT_PERMISSION_STATES, value[name]),
  )
    ? (value as LiveAgentPermissions)
    : null;
}

function recipientList(value: unknown): value is readonly string[] {
  if (!Array.isArray(value) || value.length > LIVE_AGENT_MAX_RECIPIENTS) return false;
  const list = value as unknown[];
  return list.every((item) => label(item, 100)) && new Set(list).size === list.length;
}

/** Structural check of a command on the wire; the line parser already checked the real frame. */
export function readAgentCommand(value: unknown): AgentCommand | null {
  if (!isRecord(value) || typeof value.verb !== "string") return null;
  const c = value;
  const ok = (() => {
    switch (c.verb) {
      case "move":
        return keys(c, ["verb", "x", "y"]) && coord(c.x) && coord(c.y);
      case "click":
        return (
          keys(c, ["verb", "x", "y", "button", "count"]) &&
          coord(c.x) &&
          coord(c.y) &&
          oneOf(["left", "right", "middle"], c.button) &&
          int(c.count, 1, 3)
        );
      case "scroll":
        return (
          keys(c, ["verb", "x", "y", "dx", "dy"]) &&
          coord(c.x) &&
          coord(c.y) &&
          int(c.dx, -LIVE_AGENT_MAX_SCROLL_PX, LIVE_AGENT_MAX_SCROLL_PX) &&
          int(c.dy, -LIVE_AGENT_MAX_SCROLL_PX, LIVE_AGENT_MAX_SCROLL_PX)
        );
      case "type":
        return keys(c, ["verb", "text"]) && text(c.text, LIVE_AGENT_MAX_TYPE_TEXT);
      case "press":
        return (
          keys(c, ["verb", "keys"]) &&
          Array.isArray(c.keys) &&
          c.keys.length >= 1 &&
          c.keys.length <= 5 &&
          (c.keys as unknown[]).every((key) => typeof key === "string" && isCanonicalKey(key))
        );
      case "wait":
        return keys(c, ["verb", "ms"]) && int(c.ms, 0, LIVE_AGENT_MAX_WAIT_MS);
      case "arrange":
        return (
          keys(c, ["verb", "layout", "apps"]) &&
          Array.isArray(c.apps) &&
          (c.layout === "pair"
            ? c.apps.length === 2 && c.apps.every((name) => label(name, LIVE_AGENT_MAX_OPEN_NAME))
            : oneOf(["left", "right", "fill"] as const, c.layout) && c.apps.length === 0)
        );
      case "open":
        return keys(c, ["verb", "name"]) && label(c.name, LIVE_AGENT_MAX_OPEN_NAME);
      case "visit":
        return (
          keys(c, ["verb", "url", "app"]) &&
          typeof c.url === "string" &&
          isVisitUrl(c.url) &&
          (c.app === null || label(c.app, LIVE_AGENT_MAX_OPEN_NAME))
        );
      case "pressElement":
      case "focusElement":
        return keys(c, ["verb", "n"]) && elementN(c.n);
      case "typeElement":
        return (
          keys(c, ["verb", "n", "text"]) && elementN(c.n) && text(c.text, LIVE_AGENT_MAX_TYPE_TEXT)
        );
      default:
        return false;
    }
  })();
  return ok ? (c as AgentCommand) : null;
}

/** The `shape`, `geometry` and `label` of an ink request, checked against the largest frame. */
function readInkWire(v: Rec, extra: readonly string[]): boolean {
  const g = v.geometry;
  if (!isRecord(g)) return false;
  switch (v.shape) {
    case "point":
      return (
        keys(v, [...extra, "shape", "geometry"], ["label", "target"]) &&
        optional(v.target, elementN) &&
        keys(g, ["x", "y"]) &&
        coord(g.x) &&
        coord(g.y) &&
        optional(v.label, inkLabel)
      );
    case "highlight":
      return (
        keys(v, [...extra, "shape", "geometry"], ["label"]) &&
        keys(g, ["x", "y", "w", "h"]) &&
        coord(g.x) &&
        coord(g.y) &&
        int(g.w, 1, LIVE_AGENT_MAX_FRAME_EDGE) &&
        int(g.h, 1, LIVE_AGENT_MAX_FRAME_EDGE) &&
        g.x + g.w <= LIVE_AGENT_MAX_FRAME_EDGE &&
        g.y + g.h <= LIVE_AGENT_MAX_FRAME_EDGE &&
        optional(v.label, inkLabel)
      );
    case "circle":
      return (
        keys(v, [...extra, "shape", "geometry"]) &&
        keys(g, ["x", "y", "r"]) &&
        coord(g.x) &&
        coord(g.y) &&
        int(g.r, 1, LIVE_AGENT_MAX_INK_RADIUS) &&
        g.x - g.r >= 0 &&
        g.y - g.r >= 0 &&
        g.x + g.r <= MAX_COORD &&
        g.y + g.r <= MAX_COORD
      );
    case "arrow":
      return (
        keys(v, [...extra, "shape", "geometry"]) &&
        keys(g, ["x1", "y1", "x2", "y2"]) &&
        coord(g.x1) &&
        coord(g.y1) &&
        coord(g.x2) &&
        coord(g.y2) &&
        (g.x1 !== g.x2 || g.y1 !== g.y2)
      );
    case "clear":
      return keys(v, [...extra, "shape", "geometry"]) && keys(g, []);
    default:
      return false;
  }
}

/**
 * The wire form of an ink command. `pointElement` points at the centre of its element, clamped to
 * the frame; it is null when the element is not in the table.
 */
export function inkToWire(
  ink: InkCommand,
  elements: readonly ScreenElement[] = [],
  frame: { readonly width: number; readonly height: number } = {
    width: LIVE_AGENT_MAX_FRAME_EDGE,
    height: LIVE_AGENT_MAX_FRAME_EDGE,
  },
): InkWire | null {
  const withLabel = <T extends object>(base: T, value: string | undefined) =>
    value === undefined ? base : { ...base, label: value };
  switch (ink.shape) {
    case "point":
      return withLabel({ shape: "point", geometry: { x: ink.x, y: ink.y } } as const, ink.label);
    case "pointElement": {
      const element = elements.find((item) => item.n === ink.n);
      if (!element) return null;
      const clamp = (value: number, size: number) => Math.min(size - 1, Math.max(0, value));
      const x = clamp(Math.round(element.x + element.w / 2), frame.width);
      const y = clamp(Math.round(element.y + element.h / 2), frame.height);
      return withLabel({ shape: "point", target: ink.n, geometry: { x, y } } as const, ink.label);
    }
    case "highlight":
      return withLabel(
        { shape: "highlight", geometry: { x: ink.x, y: ink.y, w: ink.w, h: ink.h } } as const,
        ink.label,
      );
    case "circle":
      return { shape: "circle", geometry: { x: ink.x, y: ink.y, r: ink.r } };
    case "arrow":
      return { shape: "arrow", geometry: { x1: ink.x1, y1: ink.y1, x2: ink.x2, y2: ink.y2 } };
    case "clear":
      return { shape: "clear", geometry: {} };
  }
}

function readElement(value: unknown): ScreenElement | null {
  if (
    !isRecord(value) ||
    !keys(value, ["n", "role", "name", "x", "y", "w", "h"]) ||
    !elementN(value.n) ||
    !label(value.role, LIVE_AGENT_MAX_ROLE) ||
    !label(value.name, LIVE_AGENT_MAX_ELEMENT_NAME, true) ||
    !int(value.x, -100_000, 100_000) ||
    !int(value.y, -100_000, 100_000) ||
    !int(value.w, 0, 100_000) ||
    !int(value.h, 0, 100_000)
  )
    return null;
  return value as unknown as ScreenElement;
}

function readElements(value: unknown): readonly ScreenElement[] | null {
  if (!Array.isArray(value) || value.length > LIVE_AGENT_MAX_ELEMENTS) return null;
  const seen = new Set<number>();
  for (const item of value as unknown[]) {
    const element = readElement(item);
    if (!element || seen.has(element.n)) return null;
    seen.add(element.n);
  }
  return value as readonly ScreenElement[];
}

const frameSize = (width: unknown, height: unknown) =>
  int(width, 1, LIVE_AGENT_MAX_FRAME_EDGE) && int(height, 1, LIVE_AGENT_MAX_FRAME_EDGE);

const jpeg = (value: unknown): value is string =>
  typeof value === "string" && value.length <= LIVE_AGENT_MAX_FRAME_BASE64 && BASE64.test(value);

function readRequest(v: Rec): HelperRequest | null {
  if (!int(v.id, 1, MAX_ID)) return null;
  const ok = (() => {
    switch (v.op) {
      case "hello":
        return (
          keys(v, ["id", "op", "version", "mode"]) &&
          int(v.version, 1, MAX_ID) &&
          oneOf(LIVE_AGENT_MODES, v.mode)
        );
      case "permissions": {
        if (
          !keys(v, ["id", "op", "action"], ["name", "sample", "inline"]) ||
          (v.inline !== undefined &&
            (v.action !== "voiceCheck" ||
              (v.inline !== "reply" && (v.inline !== "silent" || v.sample !== undefined)))) ||
          (v.sample !== undefined &&
            (v.action !== "voiceCheck" || parseVoiceSample(v.sample) === null)) ||
          !oneOf(LIVE_AGENT_PERMISSION_ACTIONS, v.action)
        )
          return false;
        if (v.action === "check") return v.name === undefined;
        if (v.action === "voiceCheck") return v.name === "microphone";
        if (!oneOf(LIVE_AGENT_PERMISSION_NAMES, v.name)) return false;
        return v.action !== "reveal" || LIVE_AGENT_REVEAL_PERMISSIONS.includes(v.name);
      }
      case "start":
        // The panel shows the active recipient while sharing, so there is always one.
        return (
          keys(v, ["id", "op", "mode", "speak", "recipients"]) &&
          oneOf(LIVE_AGENT_MODES, v.mode) &&
          bool(v.speak) &&
          recipientList(v.recipients) &&
          (v.recipients as unknown[]).length > 0
        );
      case "observe":
        return (
          keys(v, ["id", "op", "elements"], ["yield"]) &&
          bool(v.elements) &&
          optional(v.yield, (x) => oneOf(LIVE_AGENT_OBSERVE_YIELDS, x))
        );
      case "act":
        return (
          keys(v, ["id", "op", "obs", "command", "dryRun"], ["actId", "focusObs"]) &&
          obsId(v.obs) &&
          readAgentCommand(v.command) !== null &&
          bool(v.dryRun) &&
          optional(v.actId, obsId) &&
          optional(v.focusObs, obsId)
        );
      case "waitChange":
        return (
          keys(v, ["id", "op", "after", "timeoutMs"]) &&
          num(v.after, 0, MAX_T) &&
          int(v.timeoutMs, 0, 10_000)
        );
      case "fly":
        return (
          keys(v, ["id", "op", "obs", "x", "y"], ["label"]) &&
          obsId(v.obs) &&
          coord(v.x) &&
          coord(v.y) &&
          optional(v.label, inkLabel)
        );
      case "ink":
        return obsId(v.obs) && readInkWire(v, ["id", "op", "obs"]);
      case "confirm":
        return (
          keys(v, ["id", "op", "obs", "text", "seconds"], ["x", "y", "action"]) &&
          obsId(v.obs) &&
          label(v.text, 200) &&
          int(v.seconds, 3, 30) &&
          optional(v.x, coord) &&
          optional(v.y, coord) &&
          (v.x === undefined) === (v.y === undefined) &&
          optional(v.action, (x) => readAgentCommand(x) !== null)
        );
      case "handoff":
        return (
          keys(v, ["id", "op", "text", "destination"]) &&
          prose(v.text, LIVE_AGENT_MAX_HANDOFF_TEXT) &&
          label(v.destination, 100)
        );
      case "say":
        return (
          keys(v, ["id", "op", "text", "speak"]) &&
          label(v.text, LIVE_AGENT_MAX_SAY_TEXT) &&
          bool(v.speak)
        );
      case "state":
        return (
          keys(v, ["id", "op", "state"], ["label", "transcript", "recipient"]) &&
          oneOf(LIVE_AGENT_STATES, v.state) &&
          optional(v.label, (x) => label(x, 120)) &&
          optional(v.transcript, (x) => label(x, LIVE_AGENT_MAX_TEXT, true)) &&
          optional(v.recipient, (x) => label(x, 100))
        );
      case "cancel":
        return keys(v, ["id", "op", "generation"]) && int(v.generation, 0, MAX_ID);
      default:
        return false;
    }
  })();
  return ok ? (v as unknown as HelperRequest) : null;
}

const HELD_ENTRY = /^(?:key:(?:0|[1-9]\d{0,2})|button:(?:left|right|middle))$/;

/** What a stop says may still be down: at most 16 `key:<0-255>` or `button:<name>` entries. */
const heldList = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length <= 16 &&
  value.every(
    (item) =>
      typeof item === "string" &&
      HELD_ENTRY.test(item) &&
      (!item.startsWith("key:") || Number(item.slice(4)) <= 255),
  );

function readObserve(v: Rec): boolean {
  if (Object.hasOwn(v, "withheld"))
    return keys(v, ["id", "op", "withheld"]) && oneOf(LIVE_AGENT_WITHHELD, v.withheld);
  if (
    !keys(
      v,
      ["id", "op", "obs", "frame", "t", "cursor", "app", "window", "focused", "elements"],
      ["controlsComplete", "ageMs", "visibleWindows", "focusOnOtherDisplay", "yieldedFrom"],
    ) ||
    !optional(v.yieldedFrom, (x) => label(x, 200)) ||
    !optional(
      v.visibleWindows,
      (ids) =>
        Array.isArray(ids) && ids.length <= 64 && ids.every((id) => int(id, 0, 4_294_967_295)),
    ) ||
    !optional(v.ageMs, (value) => int(value, 0, 600_000)) ||
    !optional(v.focusOnOtherDisplay, bool) ||
    !optional(v.controlsComplete, bool)
  )
    return false;
  const { frame, app, cursor, window, focused } = v;
  return (
    obsId(v.obs) &&
    isRecord(frame) &&
    keys(frame, ["jpeg", "width", "height"]) &&
    jpeg(frame.jpeg) &&
    frameSize(frame.width, frame.height) &&
    num(v.t, 0, MAX_T) &&
    (cursor === null || point(cursor)) &&
    isRecord(app) &&
    keys(app, ["name", "bundleId", "pid"]) &&
    label(app.name, 200, true) &&
    label(app.bundleId, 255, true) &&
    int(app.pid, 0, MAX_ID) &&
    (window === null ||
      (isRecord(window) &&
        keys(window, ["id", "title"]) &&
        int(window.id, 0, 2 ** 32 - 1) &&
        label(window.title, 200, true))) &&
    (focused === null ||
      (isRecord(focused) &&
        keys(focused, ["role", "name", "isTextField", "isSecure"]) &&
        label(focused.role, LIVE_AGENT_MAX_ROLE) &&
        label(focused.name, LIVE_AGENT_MAX_ELEMENT_NAME, true) &&
        bool(focused.isTextField) &&
        bool(focused.isSecure) &&
        (!focused.isSecure || focused.name === ""))) &&
    readElements(v.elements) !== null
  );
}

function readReply(v: Rec): HelperReply | null {
  if (!int(v.id, 1, MAX_ID)) return null;
  if (Object.hasOwn(v, "error")) {
    return keys(v, ["id", "op", "error"]) &&
      oneOf(LIVE_AGENT_HELPER_OPS, v.op) &&
      v.op !== "state" &&
      oneOf(LIVE_AGENT_HELPER_ERRORS, v.error)
      ? (v as unknown as HelperReply)
      : null;
  }
  const ok = (() => {
    switch (v.op) {
      case "hello":
        return (
          keys(v, ["id", "op", "version", "capabilities", "permissions"]) &&
          int(v.version, 1, MAX_ID) &&
          Array.isArray(v.capabilities) &&
          (v.capabilities as unknown[]).every((c) => oneOf(LIVE_AGENT_CAPABILITIES, c)) &&
          new Set(v.capabilities as unknown[]).size === (v.capabilities as unknown[]).length &&
          readPermissions(v.permissions) !== null
        );
      case "permissions":
        return keys(v, ["id", "op", "permissions"]) && readPermissions(v.permissions) !== null;
      case "start":
        return keys(v, ["id", "op", "started"]) && bool(v.started);
      case "observe":
        return readObserve(v);
      case "act":
        return (
          keys(
            v,
            ["id", "op", "outcome", "t"],
            ["reason", "postT", "ackT", "effectT", "focusedTarget", "opened"],
          ) &&
          oneOf(ACT_OUTCOMES, v.outcome) &&
          num(v.t, 0, MAX_T) &&
          optional(v.reason, reason) &&
          optional(v.effectT, (x) => num(x, 0, MAX_T)) &&
          optional(v.focusedTarget, (x) => x === true && v.outcome === "done") &&
          optional(
            v.opened,
            (x) =>
              v.outcome === "done" &&
              isRecord(x) &&
              keys(x, ["bundleId", "pid"]) &&
              label(x.bundleId, 255) &&
              int(x.pid, 1, MAX_ID),
          ) &&
          optional(v.postT, (x) => num(x, 0, MAX_T)) &&
          optional(v.ackT, (x) => num(x, 0, MAX_T))
        );
      case "waitChange":
        return (
          keys(v, ["id", "op", "changed", "t"], ["lost", "atTarget", "clickedTarget"]) &&
          optional(v.clickedTarget, bool) &&
          bool(v.changed) &&
          num(v.t, 0, MAX_T) &&
          optional(v.lost, (x) => x === true) &&
          optional(v.atTarget, (x) => x === true && v.changed === true) &&
          !(v.lost === true && v.changed === true)
        );
      case "fly":
        return keys(v, ["id", "op", "landed"]) && bool(v.landed);
      case "ink":
        return keys(v, ["id", "op", "drawn", "t"]) && bool(v.drawn) && num(v.t, 0, MAX_T);
      case "confirm":
        return keys(v, ["id", "op", "answer"]) && oneOf(CONFIRM_ANSWERS, v.answer);
      case "handoff":
        return (
          keys(v, ["id", "op", "answer", "text"]) &&
          oneOf(HANDOFF_ANSWERS, v.answer) &&
          (v.answer === "send"
            ? prose(v.text, LIVE_AGENT_MAX_HANDOFF_TEXT)
            : text(v.text, LIVE_AGENT_MAX_HANDOFF_TEXT, true))
        );
      case "say":
        return keys(v, ["id", "op", "spoken", "t"]) && bool(v.spoken) && num(v.t, 0, MAX_T);
      case "cancel":
        return (
          keys(v, ["id", "op", "stopped", "released"], ["held"]) &&
          bool(v.stopped) &&
          bool(v.released) &&
          optional(v.held, heldList) &&
          !(v.held !== undefined && v.released === true)
        );
      default:
        return false;
    }
  })();
  return ok ? (v as unknown as HelperReply) : null;
}

function readEvent(v: Rec): HelperEvent | null {
  const ok = (() => {
    switch (v.event) {
      case "practice":
        return (
          keys(v, ["event", "signal"]) &&
          (int(v.signal, 0, 100) || oneOf(PRACTICE_PHASES, v.signal))
        );
      case "finishDictation":
        return keys(v, ["event", "utterance"]) && int(v.utterance, 1, MAX_ID);
      case "partial":
      case "final":
        return (
          keys(
            v,
            ["event", "utterance", "revision", "text"],
            v.event === "final" ? ["audioEndMsAgo"] : [],
          ) &&
          optional(v.audioEndMsAgo, (x) => int(x, 0, 60_000)) &&
          int(v.utterance, 1, MAX_ID) &&
          int(v.revision, 1, MAX_ID) &&
          label(v.text, LIVE_AGENT_MAX_TEXT, true)
        );
      case "typed":
        return (
          keys(v, ["event", "text"]) && label(v.text, LIVE_AGENT_MAX_TEXT) && v.text.trim() !== ""
        );
      case "speaking":
      case "mute":
        return keys(v, ["event", "on"]) && bool(v.on);
      case "mode":
        return keys(v, ["event", "mode"]) && oneOf(LIVE_AGENT_MODES, v.mode);
      case "permissions":
        return keys(v, ["event", "permissions"]) && readPermissions(v.permissions) !== null;
      case "takeover":
      case "idle":
        return keys(v, ["event"]);
      case "stop":
        return (
          keys(v, ["event", "reason"], ["released", "held"]) &&
          oneOf(LIVE_AGENT_STOP_REASONS, v.reason) &&
          optional(v.released, bool) &&
          optional(v.held, heldList)
        );
      default:
        return false;
    }
  })();
  return ok ? (v as unknown as HelperEvent) : null;
}

function readMessage(value: unknown): HelperMessage | null {
  if (!isRecord(value)) return null;
  if (Object.hasOwn(value, "event")) {
    const event = Object.hasOwn(value, "id") ? null : readEvent(value);
    return event ? { type: "event", event } : null;
  }
  const reply = readReply(value);
  return reply ? { type: "reply", reply } : null;
}

/** One line from the helper, without its newline: a reply (has `id`) or an event (has `event`). */
export function parseHelperMessage(line: string): HelperMessage | null {
  if (typeof line !== "string" || !recordFits(line)) return null;
  return readMessage(parseJson(line));
}

/** One request line as the helper reads it; the Swift helper mirrors this check. */
export function parseHelperRequest(line: string): HelperRequest | null {
  if (typeof line !== "string" || !recordFits(line)) return null;
  const value = parseJson(line);
  return isRecord(value) ? readRequest(value) : null;
}

/** A newline-terminated request line, or null when the request is malformed or over the cap. */
export function encodeRequest(request: HelperRequest): string | null {
  if (!isRecord(request) || readRequest(request as unknown as Rec) === null) return null;
  const line = JSON.stringify(request);
  return recordFits(line) ? `${line}\n` : null;
}

/**
 * A newline-terminated reply or event line, or null when it is malformed or the whole record is
 * over the cap. A helper whose observe record does not fit re-encodes the frame smaller or answers
 * `too_large`; it never writes a cut record.
 */
export function encodeHelperMessage(message: HelperReply | HelperEvent): string | null {
  if (!readMessage(message)) return null;
  const line = JSON.stringify(message);
  return recordFits(line) ? `${line}\n` : null;
}

/** The hello reply speaks this protocol version. */
export function isCompatibleHello(reply: HelperReply): boolean {
  return (
    reply.op === "hello" && "version" in reply && reply.version === LIVE_AGENT_PROTOCOL_VERSION
  );
}

// ---------------------------------------------------------------------------------------------
// Server routes

export const LIVE_AGENT_ROUTE_PREFIX = "/api/desktop/live-agent";
export const LIVE_AGENT_ROUTES = {
  /** GET: the redacted config. PUT: a `LiveAgentConfigPatch`; answers the new redacted config. */
  config: `${LIVE_AGENT_ROUTE_PREFIX}/config`,
  /** Only the fixed microphone exercise. Never accepts speech, screen data or user text. */
  voiceSample: `${LIVE_AGENT_ROUTE_PREFIX}/voice-sample`,
  /** POST the saved version on an explicit click. No inference or grants. */
  visionModels: `${LIVE_AGENT_ROUTE_PREFIX}/vision-models`,
  /** POST `{action: "start", mode}` answers a grant; POST `{action: "end", session}`. */
  session: `${LIVE_AGENT_ROUTE_PREFIX}/session`,
  /** POST a turn request; answers NDJSON stream chunks. */
  turn: `${LIVE_AGENT_ROUTE_PREFIX}/turn`,
  /** POST a risk question; answers `{score}`. */
  decide: `${LIVE_AGENT_ROUTE_PREFIX}/decide`,
  /** POST sends a reviewed hand-off; GET `?session=&requestId=` reads its state. */
  handoff: `${LIVE_AGENT_ROUTE_PREFIX}/handoff`,
  /** GET: readiness, recipients and spend. */
  status: `${LIVE_AGENT_ROUTE_PREFIX}/status`,
} as const;
export const LIVE_AGENT_TURN_PATH = LIVE_AGENT_ROUTES.turn;
export const LIVE_AGENT_DECIDE_PATH = LIVE_AGENT_ROUTES.decide;
export const LIVE_AGENT_STATUS_PATH = LIVE_AGENT_ROUTES.status;
export const LIVE_AGENT_NDJSON_HEADERS = {
  "content-type": "application/x-ndjson",
  "cache-control": "no-store, no-transform",
} as const;

/** The JSON body of every non-2xx answer: `{error: code}`. Provider error bodies never pass. */
export const LIVE_AGENT_ROUTE_ERRORS = [
  "unauthorized",
  "forbidden",
  "bad_request",
  "too_large",
  "not_found",
  "disabled",
  "not_configured",
  "consent_required",
  "grant_expired",
  "grant_revoked",
  "rules_hold",
  "budget",
  "busy",
  /** The plan planner was chosen, but the installed Codex CLI is not shown safe yet. */
  "codex_unavailable",
  /** OpenAI refused the saved key (401 or 403) when its models were listed. */
  "key_rejected",
  "internal",
] as const;
export type LiveAgentRouteError = (typeof LIVE_AGENT_ROUTE_ERRORS)[number];

export function parseRouteError(value: unknown): { readonly error: LiveAgentRouteError } | null {
  return isRecord(value) && keys(value, ["error"]) && oneOf(LIVE_AGENT_ROUTE_ERRORS, value.error)
    ? (value as { error: LiveAgentRouteError })
    : null;
}

// Config -------------------------------------------------------------------------------------

/** The lowest reasoning effort a preset accepts, for the quickest answer on a screen task. */
export type LiveAgentReasoningEffort = "none" | "low";

// Published standard input/output USD per million tokens. Terra and Astra: official model pages
// checked December 16, 2026 (https://developers.openai.com/api/docs/models/), both take image
// input. Availability depends on the API account. Keep the pair in one patch: changing a model
// separately clears its prices and consent.
//
// `recommended` marks the preset the settings offer first. `retired` presets are no longer in the
// official catalog: they are not offered to a new setup, and a saved choice keeps its price.
// `effort` is the reasoning effort the planner asks for; null sends none.
export const LIVE_AGENT_VISION_MODELS = [
  {
    value: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    hint: "Fast screen tasks",
    prices: { inputPerM: 1, outputPerM: 5 },
    recommended: true,
    retired: false,
    effort: "none",
  },
  {
    value: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
    hint: "Complex visual tasks",
    prices: { inputPerM: 8, outputPerM: 40 },
    recommended: false,
    retired: false,
    // Astra has no `none`.
    effort: "low",
  },
  {
    value: "gpt-5.4-mini",
    label: "GPT-5.4 mini",
    hint: "Fast everyday guidance",
    prices: { inputPerM: 0.75, outputPerM: 4.5 },
    recommended: false,
    retired: true,
    effort: null,
  },
  {
    value: "gpt-5.4",
    label: "GPT-5.4",
    hint: "Detailed screen tasks",
    prices: { inputPerM: 2.5, outputPerM: 15 },
    recommended: false,
    retired: true,
    effort: null,
  },
] as const satisfies readonly {
  readonly value: string;
  readonly label: string;
  readonly hint: string;
  readonly prices: LiveAgentPrices;
  readonly recommended: boolean;
  readonly retired: boolean;
  readonly effort: LiveAgentReasoningEffort | null;
}[];

/** The preset offered first to a new setup. */
export const LIVE_AGENT_RECOMMENDED_MODEL = "gpt-6.1-terra";

/** The reasoning effort to ask for with a preset model; null for any other model. */
export function visionModelEffort(model: string): LiveAgentReasoningEffort | null {
  return LIVE_AGENT_VISION_MODELS.find((entry) => entry.value === model)?.effort ?? null;
}

/** Account discovery can only return identifiers with known image support and a price. */
export function parseVisionModels(input: unknown): readonly string[] | null {
  if (
    !Array.isArray(input) ||
    input.length > LIVE_AGENT_VISION_MODELS.length ||
    new Set(input).size !== input.length ||
    !input.every((id) => LIVE_AGENT_VISION_MODELS.some((model) => model.value === id))
  )
    return null;
  return input;
}

/** A short in-memory MP3 for the optional voice exercise, capped independently of the pipe. */
export const LIVE_AGENT_SAMPLE_LIMIT = 256 * 1024;
export function parseVoiceSample(input: unknown): string | null {
  return typeof input === "string" &&
    input.length <= LIVE_AGENT_SAMPLE_LIMIT &&
    input.length % 4 === 0 &&
    BASE64.test(input)
    ? input
    : null;
}

export interface LiveAgentPrices {
  /** USD per million input tokens. */
  readonly inputPerM: number;
  readonly outputPerM: number;
}

export interface LiveAgentConsent {
  /** Every company that receives the screen and the request, as the consent step named them. */
  readonly recipients: readonly string[];
  /** `LIVE_AGENT_CONSENT_VERSION` of the text the person agreed to. */
  readonly version: number;
}

/** What GET answers. The key itself never leaves the server; `hasKey` says whether one is set. */
export interface LiveAgentConfig {
  /** Bumped by the server on every saved change; a grant pins it. */
  readonly version: number;
  readonly enabled: boolean;
  readonly provider: LiveAgentProvider;
  readonly model: string;
  /** Only for `openai-compatible`; empty otherwise. */
  readonly baseUrl: string;
  readonly hasKey: boolean;
  /**
   * Whether an OpenAI key for the OpenAI Decisions check is saved apart from the planner's key.
   * Optional on the wire; a server that has no such key slot leaves it out.
   */
  readonly hasDecisionsKey?: boolean;
  /** Required for a paid endpoint; a paid call without a known price is refused. */
  readonly prices: LiveAgentPrices | null;
  readonly decider: LiveAgentDecider;
  readonly mode: LiveAgentMode;
  readonly speak: boolean;
  readonly capUsd: number;
  readonly confirmSeconds: number;
  readonly shortcut: string;
  readonly consent: LiveAgentConsent | null;
}

/** What PUT takes. `apiKey` is write-only: a string sets it, an empty string clears it. */
export type LiveAgentConfigPatch = {
  readonly enabled?: boolean;
  readonly provider?: LiveAgentProvider;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly apiKey?: string;
  /** Write-only like `apiKey`: the OpenAI key used only for OpenAI Decisions checks. */
  readonly decisionsApiKey?: string;
  readonly prices?: LiveAgentPrices | null;
  readonly decider?: LiveAgentDecider;
  readonly mode?: LiveAgentMode;
  readonly speak?: boolean;
  readonly capUsd?: number;
  readonly confirmSeconds?: number;
  readonly shortcut?: string;
  readonly consent?: LiveAgentConsent | null;
};

export const LIVE_AGENT_CAP_USD = { min: 0.1, max: 50, default: 2 } as const;
export const LIVE_AGENT_CONFIRM_SECONDS = { min: 3, max: 30, default: 8 } as const;
export const LIVE_AGENT_DEFAULT_SHORTCUT = "Control+Alt+H";

export const LIVE_AGENT_DEFAULT_CONFIG: LiveAgentConfig = {
  version: 0,
  enabled: false,
  provider: "openai",
  model: "",
  baseUrl: "",
  hasKey: false,
  prices: null,
  decider: "planner",
  mode: "act",
  speak: false,
  capUsd: LIVE_AGENT_CAP_USD.default,
  confirmSeconds: LIVE_AGENT_CONFIRM_SECONDS.default,
  shortcut: LIVE_AGENT_DEFAULT_SHORTCUT,
  consent: null,
};

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Host names that only ever mean a cloud's instance metadata service. */
const METADATA_HOSTS = new Set(["metadata.google.internal", "metadata", "instance-data"]);

/** An IPv4 address that is not on the public internet: private, link-local, metadata and the like. */
function nonPublicIpv4(octets: readonly number[]): boolean {
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && octets[2] === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function ipv4Octets(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null;
  const octets = parts.map(Number);
  return octets.every((octet) => octet <= 255) ? octets : null;
}

/** The eight 16-bit groups of a bracketed IPv6 literal as `URL` writes it, or null. */
function ipv6Groups(host: string): number[] | null {
  if (!host.startsWith("[") || !host.endsWith("]")) return null;
  let body = host.slice(1, -1).toLowerCase();
  const tail: number[] = [];
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/.exec(body);
  if (dotted) {
    const octets = ipv4Octets(dotted[1]!);
    if (!octets) return null;
    tail.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
    // Keep a `::` that ends right before the address; drop a single separating colon.
    const prefix = body.slice(0, dotted.index + 1);
    body = prefix.endsWith("::") ? prefix : prefix.slice(0, -1);
  }
  const halves = body.split("::");
  if (halves.length > 2) return null;
  const read = (part: string) =>
    part === ""
      ? []
      : part.split(":").map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN));
  const head = read(halves[0]!);
  const rest = halves.length === 2 ? read(halves[1]!) : [];
  const given = head.length + rest.length + tail.length;
  if (halves.length === 1 && given !== 8) return null;
  if (given > 8) return null;
  const groups = [...head, ...Array.from({ length: 8 - given }, () => 0), ...rest, ...tail];
  return groups.every((group) => Number.isInteger(group)) ? groups : null;
}

/** An IPv6 address that is not on the public internet, counting IPv4 carried inside it. */
function nonPublicIpv6(groups: readonly number[]): boolean {
  const g = groups;
  const embedded = () => [g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff];
  if (g.slice(0, 6).every((group) => group === 0)) return true; // ::, ::1 and IPv4-compatible
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff)
    return nonPublicIpv4(embedded()); // IPv4-mapped
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((group) => group === 0))
    return nonPublicIpv4(embedded()); // NAT64
  return (
    (g[0]! & 0xfe00) === 0xfc00 || // unique local
    (g[0]! & 0xffc0) === 0xfe80 || // link-local
    (g[0]! & 0xffc0) === 0xfec0 || // site-local
    (g[0]! & 0xff00) === 0xff00 || // multicast
    (g[0] === 0x2001 && g[1] === 0x0db8) // documentation
  );
}

/**
 * A host that names this machine's network, a cloud metadata service or another non-public
 * address. Only literal addresses can be told apart here; the server still resolves names.
 */
export function isNonPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || METADATA_HOSTS.has(host)) return true;
  const v4 = ipv4Octets(host);
  if (v4) return nonPublicIpv4(v4);
  const v6 = ipv6Groups(host);
  if (v6) return nonPublicIpv6(v6);
  return host.startsWith("[");
}

/** The longest page address `visit` takes. */
export const LIVE_AGENT_MAX_VISIT_URL = 200;

/**
 * A page `visit` may open: `https` to a public dotted host name, at most 200 characters, with no
 * user name, password, port, query or fragment. Never an IP address, `localhost`, a `.local` or
 * `.internal` name, or a host written with percent escapes. The Swift helper checks the same rule.
 */
export function isVisitUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > LIVE_AGENT_MAX_VISIT_URL)
    return false;
  // Plain ASCII only, so both sides read the same host; a trailing dot is not a name either.
  if (!/^[\x21-\x7e]+$/.test(value) || value.includes("\\")) return false;
  if (!/^https:\/\/[^/?#@:]+(?:\/[^?#]*)?$/i.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  if (url.search || url.hash) return false;
  const host = url.hostname.toLowerCase();
  // The host as written: URL parsing decodes `%61` and the helper does not, so both read it raw.
  if (value.slice("https://".length).split("/")[0]!.toLowerCase() !== host) return false;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host))
    return false;
  return !host.endsWith(".local") && !host.endsWith(".internal") && !isNonPublicHost(host);
}

/**
 * An endpoint the server may call: `https` to a public host, or `http`/`https` on loopback only;
 * never a private, link-local or metadata address (M-04). No user name, password, query or
 * fragment, so no secret can ride in the URL.
 */
export function isAllowedBaseUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return false;
  if (LABEL_CONTROL.test(value) || /\s/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    value.includes("?") ||
    value.includes("#")
  )
    return false;
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.hostname.length === 0) return false;
  if (LOOPBACK.has(url.hostname)) return true;
  return url.protocol === "https:" && !isNonPublicHost(url.hostname);
}

const prices = (value: unknown): value is LiveAgentPrices | null =>
  value === null ||
  (isRecord(value) &&
    keys(value, ["inputPerM", "outputPerM"]) &&
    num(value.inputPerM, 0, 1000) &&
    num(value.outputPerM, 0, 1000));

const consent = (value: unknown): value is LiveAgentConsent | null =>
  value === null ||
  (isRecord(value) &&
    keys(value, ["recipients", "version"]) &&
    recipientList(value.recipients) &&
    (value.recipients as unknown[]).length > 0 &&
    int(value.version, 1, MAX_ID));

const CONFIG_CHECKS = {
  enabled: bool,
  provider: (v: unknown) => oneOf(LIVE_AGENT_PROVIDERS, v),
  model: (v: unknown) => typeof v === "string" && MODEL.test(v),
  baseUrl: (v: unknown) => v === "" || (typeof v === "string" && isAllowedBaseUrl(v)),
  prices,
  decider: (v: unknown) => oneOf(LIVE_AGENT_DECIDERS, v),
  mode: (v: unknown) => oneOf(LIVE_AGENT_MODES, v),
  speak: bool,
  capUsd: (v: unknown) => num(v, LIVE_AGENT_CAP_USD.min, LIVE_AGENT_CAP_USD.max),
  confirmSeconds: (v: unknown) =>
    int(v, LIVE_AGENT_CONFIRM_SECONDS.min, LIVE_AGENT_CONFIRM_SECONDS.max),
  shortcut: (v: unknown) => typeof v === "string" && v.length <= 100 && SHORTCUT.test(v),
  consent,
} as const satisfies Record<string, (value: unknown) => boolean>;

const CONFIG_FIELDS = Object.keys(CONFIG_CHECKS) as (keyof typeof CONFIG_CHECKS)[];

export function parseConfig(value: unknown): LiveAgentConfig | null {
  if (
    !isRecord(value) ||
    !keys(value, ["version", "hasKey", ...CONFIG_FIELDS], ["hasDecisionsKey"])
  )
    return null;
  if (!int(value.version, 0, MAX_T) || !bool(value.hasKey)) return null;
  if (value.hasDecisionsKey !== undefined && !bool(value.hasDecisionsKey)) return null;
  return CONFIG_FIELDS.every((field) => CONFIG_CHECKS[field](value[field]))
    ? (value as unknown as LiveAgentConfig)
    : null;
}

/** A PUT body: at least one known field; `version` and `hasKey` are the server's to set. */
export function parseConfigPatch(value: unknown): LiveAgentConfigPatch | null {
  if (!isRecord(value) || Object.keys(value).length === 0) return null;
  if (!keys(value, [], [...CONFIG_FIELDS, "apiKey", "decisionsApiKey"])) return null;
  for (const [field, item] of Object.entries(value)) {
    if (field === "apiKey" || field === "decisionsApiKey") {
      if (typeof item !== "string" || !API_KEY.test(item)) return null;
    } else if (!CONFIG_CHECKS[field as keyof typeof CONFIG_CHECKS](item)) return null;
  }
  return value as LiveAgentConfigPatch;
}

/** The consent on file names every current recipient and is for the current text. */
export function consentCovers(config: LiveAgentConfig, recipients: readonly string[]): boolean {
  const given = config.consent;
  return (
    given !== null &&
    given.version === LIVE_AGENT_CONSENT_VERSION &&
    recipients.length > 0 &&
    recipients.every((name) => given.recipients.includes(name))
  );
}

// Session ------------------------------------------------------------------------------------

export type LiveAgentSessionRequest =
  | {
      readonly action: "start";
      readonly mode: LiveAgentMode;
      /** The grant this one replaces in the same panel session: its spend carries over. */
      readonly previous?: string;
    }
  | { readonly action: "end"; readonly session: string };

export function parseSessionRequest(value: unknown): LiveAgentSessionRequest | null {
  if (!isRecord(value)) return null;
  if (value.action === "start")
    return keys(value, ["action", "mode"], ["previous"]) &&
      oneOf(LIVE_AGENT_MODES, value.mode) &&
      (value.previous === undefined ||
        (typeof value.previous === "string" && SESSION_ID.test(value.previous)))
      ? (value as LiveAgentSessionRequest)
      : null;
  if (value.action === "end")
    return keys(value, ["action", "session"]) &&
      typeof value.session === "string" &&
      SESSION_ID.test(value.session)
      ? (value as LiveAgentSessionRequest)
      : null;
  return null;
}

/**
 * The server's answer to start. The desktop checks it before each capture and each action,
 * instant commands included; a hold, a config change or a refusal ends it on the server.
 */
export interface LiveAgentGrant {
  readonly session: string;
  /** On the server's wall clock; the desktop also ends the session on its own timer. */
  readonly expiresAtMs: number;
  readonly configVersion: number;
  readonly provider: LiveAgentProvider;
  readonly model: string;
  readonly mode: LiveAgentMode;
  readonly decider: LiveAgentDecider;
  readonly recipients: readonly string[];
  /** The planner writes on the 0-1000 grid. */
  readonly grid: boolean;
  readonly capUsd: number;
}

export function parseGrant(value: unknown): LiveAgentGrant | null {
  return isRecord(value) &&
    keys(value, [
      "session",
      "expiresAtMs",
      "configVersion",
      "provider",
      "model",
      "mode",
      "decider",
      "recipients",
      "grid",
      "capUsd",
    ]) &&
    typeof value.session === "string" &&
    SESSION_ID.test(value.session) &&
    int(value.expiresAtMs, 0, MAX_T) &&
    int(value.configVersion, 0, MAX_T) &&
    oneOf(LIVE_AGENT_PROVIDERS, value.provider) &&
    typeof value.model === "string" &&
    value.model.length > 0 &&
    MODEL.test(value.model) &&
    oneOf(LIVE_AGENT_MODES, value.mode) &&
    oneOf(LIVE_AGENT_DECIDERS, value.decider) &&
    recipientList(value.recipients) &&
    (value.recipients as unknown[]).length > 0 &&
    bool(value.grid) &&
    num(value.capUsd, LIVE_AGENT_CAP_USD.min, LIVE_AGENT_CAP_USD.max)
    ? (value as unknown as LiveAgentGrant)
    : null;
}

export function parseSessionEnded(value: unknown): { readonly ended: true } | null {
  return isRecord(value) && keys(value, ["ended"]) && value.ended === true ? { ended: true } : null;
}

// Turn ---------------------------------------------------------------------------------------

export const HISTORY_OUTCOMES = [
  "ok",
  "simulated",
  "rejected",
  "denied",
  "refused",
  "held",
  "stale_target",
  "unknown_effect",
  "cancelled",
  "skipped",
  "stopped",
  "error",
] as const;
export type HistoryOutcome = (typeof HISTORY_OUTCOMES)[number];

/** One earlier line, already bounded and redacted (`historyLine` in `commandLines.ts`). */
export interface LiveAgentHistoryLine {
  readonly line: string;
  readonly outcome: HistoryOutcome;
  readonly reason?: string;
}

/** No observation id: the server never needs one. Frame, elements and history are untrusted. */
export interface LiveAgentTurnRequest {
  readonly session: string;
  readonly turn: number;
  readonly of: number;
  readonly mode: LiveAgentMode;
  readonly task: string;
  readonly transcripts: readonly string[];
  readonly speculative: boolean;
  readonly frame: {
    readonly jpeg: string;
    readonly width: number;
    readonly height: number;
    readonly ageMs: number;
  };
  readonly cursor: Point | null;
  readonly app: { readonly name: string };
  readonly elements: readonly ScreenElement[];
  readonly history: readonly LiveAgentHistoryLine[];
  readonly feedback?: string;
  /** Persi was in front; the helper brought the app behind it forward, and that app is shown. */
  readonly yielded?: true;
}

function readHistory(value: unknown): readonly LiveAgentHistoryLine[] | null {
  if (!Array.isArray(value) || value.length > LIVE_AGENT_MAX_HISTORY) return null;
  for (const item of value as unknown[]) {
    if (
      !isRecord(item) ||
      !keys(item, ["line", "outcome"], ["reason"]) ||
      !label(item.line, LIVE_AGENT_MAX_HISTORY_LINE) ||
      !oneOf(HISTORY_OUTCOMES, item.outcome) ||
      !optional(item.reason, (x) => label(x, 200))
    )
      return null;
  }
  return value as readonly LiveAgentHistoryLine[];
}

/** The parsed JSON body of a turn request. The route checks the byte cap before parsing. */
export function parseTurnRequest(value: unknown): LiveAgentTurnRequest | null {
  if (
    !isRecord(value) ||
    !keys(
      value,
      [
        "session",
        "turn",
        "of",
        "mode",
        "task",
        "transcripts",
        "speculative",
        "frame",
        "cursor",
        "app",
        "elements",
        "history",
      ],
      ["feedback", "yielded"],
    )
  )
    return null;
  const { session, turn, of, task, transcripts, speculative, frame, cursor, app, feedback } = value;
  if (value.yielded !== undefined && value.yielded !== true) return null;
  if (
    typeof session !== "string" ||
    !SESSION_ID.test(session) ||
    !int(of, 1, LIVE_AGENT_MAX_TURNS) ||
    !int(turn, 1, of) ||
    !oneOf(LIVE_AGENT_MODES, value.mode) ||
    !prose(task, LIVE_AGENT_MAX_TEXT) ||
    !Array.isArray(transcripts) ||
    transcripts.length > LIVE_AGENT_MAX_TRANSCRIPTS ||
    !(transcripts as unknown[]).every((item) => label(item, LIVE_AGENT_MAX_TEXT)) ||
    !bool(speculative) ||
    !isRecord(frame) ||
    !keys(frame, ["jpeg", "width", "height", "ageMs"]) ||
    !jpeg(frame.jpeg) ||
    !frameSize(frame.width, frame.height) ||
    !int(frame.ageMs, 0, 600_000) ||
    !(cursor === null || point(cursor)) ||
    !isRecord(app) ||
    !keys(app, ["name"]) ||
    !label(app.name, 200, true) ||
    readElements(value.elements) === null ||
    readHistory(value.history) === null ||
    !optional(feedback, (x) => prose(x, LIVE_AGENT_MAX_TEXT))
  )
    return null;
  return value as unknown as LiveAgentTurnRequest;
}

/** `stop` is the only clean end: only then may the parser release an unterminated last line. */
export const STREAM_END_REASONS = [
  "stop",
  "length",
  "refused",
  "error",
  "budget",
  "cancelled",
] as const;
export type StreamEndReason = (typeof STREAM_END_REASONS)[number];

/** Fixed codes on an `end` chunk with reason `error` or `refused`. */
export const LIVE_AGENT_TURN_ERRORS = [
  "not_configured",
  "no_key",
  "no_price",
  "grant_expired",
  "grant_revoked",
  "rules_hold",
  "model_not_allowed",
  "computer_use_refused",
  "provider_auth",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_bad_output",
  "stream_too_large",
  "internal",
] as const;
export type LiveAgentTurnError = (typeof LIVE_AGENT_TURN_ERRORS)[number];

export type LiveAgentStreamChunk =
  | { readonly t: "text"; readonly v: string }
  | { readonly t: "timing"; readonly headersMs: number; readonly firstTokenMs: number | null }
  | {
      readonly t: "usage";
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly costUsd: number;
    }
  | { readonly t: "end"; readonly reason: StreamEndReason; readonly code?: LiveAgentTurnError };

const MAX_MS = 3_600_000;

function readChunk(v: unknown): LiveAgentStreamChunk | null {
  if (!isRecord(v)) return null;
  const ok = (() => {
    switch (v.t) {
      case "text":
        return keys(v, ["t", "v"]) && text(v.v, LIVE_AGENT_MAX_STREAM_TEXT);
      case "timing":
        return (
          keys(v, ["t", "headersMs", "firstTokenMs"]) &&
          num(v.headersMs, 0, MAX_MS) &&
          (v.firstTokenMs === null || num(v.firstTokenMs, 0, MAX_MS))
        );
      case "usage":
        return (
          keys(v, ["t", "inputTokens", "outputTokens", "costUsd"]) &&
          int(v.inputTokens, 0, 100_000_000) &&
          int(v.outputTokens, 0, 100_000_000) &&
          num(v.costUsd, 0, 1000)
        );
      case "end":
        if (!oneOf(STREAM_END_REASONS, v.reason)) return false;
        if (v.reason === "error" || v.reason === "refused")
          return (
            keys(v, ["t", "reason"], ["code"]) &&
            optional(v.code, (c) => oneOf(LIVE_AGENT_TURN_ERRORS, c))
          );
        return keys(v, ["t", "reason"]);
      default:
        return false;
    }
  })();
  return ok ? (v as LiveAgentStreamChunk) : null;
}

/** One NDJSON line of the turn stream, without its newline. */
export function parseStreamChunk(line: string): LiveAgentStreamChunk | null {
  if (typeof line !== "string" || line.length > LIVE_AGENT_MAX_STREAM_LINE) return null;
  return readChunk(parseJson(line));
}

/** The newline-terminated line, or null when the chunk is invalid or would not fit the parser. */
export function encodeStreamChunk(chunk: LiveAgentStreamChunk): string | null {
  if (!readChunk(chunk)) return null;
  const line = JSON.stringify(chunk);
  return line.length > LIVE_AGENT_MAX_STREAM_LINE ? null : `${line}\n`;
}

// Decide -------------------------------------------------------------------------------------

/** Risk only. The score is bound to this exact canonical command and target. */
export interface LiveAgentDecideRequest {
  readonly session: string;
  /** The canonical line of a click, type or press command (`click 10 20`, `press #3`). */
  readonly command: string;
  readonly target: { readonly role: string; readonly name: string } | null;
  readonly app: string;
  readonly task: string;
}

const SCORED_LINE = /^(?:click|double|type|press) /;

export function parseDecideRequest(value: unknown): LiveAgentDecideRequest | null {
  if (!isRecord(value) || !keys(value, ["session", "command", "target", "app", "task"]))
    return null;
  const { target } = value;
  return typeof value.session === "string" &&
    SESSION_ID.test(value.session) &&
    label(value.command, LIVE_AGENT_MAX_COMMAND_LINE) &&
    SCORED_LINE.test(value.command) &&
    (target === null ||
      (isRecord(target) &&
        keys(target, ["role", "name"]) &&
        label(target.role, LIVE_AGENT_MAX_ROLE) &&
        label(target.name, LIVE_AGENT_MAX_ELEMENT_NAME, true))) &&
    label(value.app, 200, true) &&
    prose(value.task, LIVE_AGENT_MAX_TEXT)
    ? (value as unknown as LiveAgentDecideRequest)
    : null;
}

/**
 * `command` echoes the request's canonical line, so an answer about another command is detected.
 * `score: null` means no judgment; it never grants anything.
 */
export interface LiveAgentDecideResponse {
  readonly command: string;
  readonly score: number | null;
}

export function parseDecideResponse(value: unknown): LiveAgentDecideResponse | null {
  return isRecord(value) &&
    keys(value, ["command", "score"]) &&
    label(value.command, LIVE_AGENT_MAX_COMMAND_LINE) &&
    SCORED_LINE.test(value.command) &&
    (value.score === null || num(value.score, 0, 1))
    ? (value as unknown as LiveAgentDecideResponse)
    : null;
}

/**
 * The score of an answer to this exact request, or null when the answer is malformed, has no
 * judgment or names another command. Pass it to `mergeRisk`; null changes nothing.
 */
export function decisionScore(request: LiveAgentDecideRequest, response: unknown): number | null {
  const answer = parseDecideResponse(response);
  return answer && answer.command === request.command ? answer.score : null;
}

// Hand-off -----------------------------------------------------------------------------------

export const HANDOFF_STATES = ["queued", "working", "needs-you", "done", "failed"] as const;
export type HandoffState = (typeof HANDOFF_STATES)[number];

/** Sent only after a physical click on the hand-off pill; `requestId` makes a retry a no-op. */
export interface LiveAgentHandoffRequest {
  readonly session: string;
  readonly requestId: string;
  readonly text: string;
}

export function parseHandoffRequest(value: unknown): LiveAgentHandoffRequest | null {
  return isRecord(value) &&
    keys(value, ["session", "requestId", "text"]) &&
    typeof value.session === "string" &&
    SESSION_ID.test(value.session) &&
    typeof value.requestId === "string" &&
    REQUEST_ID.test(value.requestId) &&
    prose(value.text, LIVE_AGENT_MAX_HANDOFF_TEXT)
    ? (value as unknown as LiveAgentHandoffRequest)
    : null;
}

export interface LiveAgentHandoffQuery {
  readonly session: string;
  readonly requestId: string;
}

/** The GET query: exactly `session` and `requestId`. */
export function parseHandoffQuery(
  params: URLSearchParams | Readonly<Record<string, string>>,
): LiveAgentHandoffQuery | null {
  const entries =
    params instanceof URLSearchParams ? [...params.entries()] : Object.entries(params);
  const record: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (Object.hasOwn(record, key)) return null;
    record[key] = value;
  }
  return keys(record, ["session", "requestId"]) &&
    SESSION_ID.test(record.session!) &&
    REQUEST_ID.test(record.requestId!)
    ? { session: record.session!, requestId: record.requestId! }
    : null;
}

/** The POST answer and the GET answer. `answer` comes only with `done`; it is never a command. */
export interface LiveAgentHandoffStatus {
  readonly state: HandoffState;
  readonly answer?: string;
}

export function parseHandoffStatus(value: unknown): LiveAgentHandoffStatus | null {
  if (
    !isRecord(value) ||
    !keys(value, ["state"], ["answer"]) ||
    !oneOf(HANDOFF_STATES, value.state)
  )
    return null;
  if (
    value.answer !== undefined &&
    (value.state !== "done" ||
      !label(value.answer, LIVE_AGENT_MAX_HANDOFF_ANSWER) ||
      value.answer.trim() === "")
  )
    return null;
  return value as unknown as LiveAgentHandoffStatus;
}

/**
 * Text as one `say` line: control and line-break runs become one space, spaces collapse, and text
 * past `LIVE_AGENT_MAX_SAY_TEXT` ends in an ellipsis. The server shapes a hand-off answer with it.
 */
export function toSayText(text: string): string {
  const flat = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= LIVE_AGENT_MAX_SAY_TEXT) return flat;
  const cut = flat.slice(0, LIVE_AGENT_MAX_SAY_TEXT - 1);
  // Never leave half of a surrogate pair before the ellipsis.
  const safe = /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
  return `${safe.trimEnd()}…`;
}

// Status -------------------------------------------------------------------------------------

export const LIVE_AGENT_STATUS_REASONS = [
  "disabled",
  "no_model",
  "no_key",
  "no_base_url",
  "no_price",
  "no_decision_price",
  "no_decision_key",
  "consent_required",
  "rules_hold",
  "codex_unavailable",
  "unsupported_os",
] as const;
export type LiveAgentStatusReason = (typeof LIVE_AGENT_STATUS_REASONS)[number];

export interface LiveAgentStatus {
  readonly enabled: boolean;
  readonly ready: boolean;
  /** Why it is not ready; absent when ready. */
  readonly reason?: LiveAgentStatusReason;
  readonly provider: LiveAgentProvider;
  readonly model: string;
  readonly mode: LiveAgentMode;
  readonly decider: LiveAgentDecider;
  readonly recipients: readonly string[];
  readonly spentUsd: number;
  readonly capUsd: number;
  /** The running session, if any. */
  readonly session: string | null;
  /**
   * Whether the setup window may offer the ChatGPT plan through the installed Codex CLI. Absent
   * means false: a server from before this field, or one where the plan is still off, omits it.
   */
  readonly planAvailable?: boolean;
}

export function parseStatusResponse(value: unknown): LiveAgentStatus | null {
  if (
    !isRecord(value) ||
    !keys(
      value,
      [
        "enabled",
        "ready",
        "provider",
        "model",
        "mode",
        "decider",
        "recipients",
        "spentUsd",
        "capUsd",
        "session",
      ],
      ["reason", "planAvailable"],
    )
  )
    return null;
  return bool(value.enabled) &&
    (value.planAvailable === undefined || bool(value.planAvailable)) &&
    bool(value.ready) &&
    (value.ready ? value.reason === undefined : oneOf(LIVE_AGENT_STATUS_REASONS, value.reason)) &&
    oneOf(LIVE_AGENT_PROVIDERS, value.provider) &&
    typeof value.model === "string" &&
    MODEL.test(value.model) &&
    oneOf(LIVE_AGENT_MODES, value.mode) &&
    oneOf(LIVE_AGENT_DECIDERS, value.decider) &&
    recipientList(value.recipients) &&
    num(value.spentUsd, 0, 1000) &&
    num(value.capUsd, 0, 1000) &&
    (value.session === null ||
      (typeof value.session === "string" && SESSION_ID.test(value.session)))
    ? (value as unknown as LiveAgentStatus)
    : null;
}

// ---------------------------------------------------------------------------------------------
// Desktop bridge for the settings section (preload -> renderer). Every value is plain data.

/** `shortcut_taken`: the new shortcut belongs to another feature or app; nothing was saved. */
export const LIVE_AGENT_BRIDGE_ERRORS = [
  "unavailable",
  "not_macos",
  "timeout",
  "shortcut_taken",
] as const;
export type LiveAgentBridgeError = LiveAgentRouteError | (typeof LIVE_AGENT_BRIDGE_ERRORS)[number];

/** Why start was refused (AC-01). A second start focuses the running session instead. */
export const LIVE_AGENT_START_REFUSALS = [
  "disabled",
  "not_configured",
  "consent_required",
  "permissions",
  "locked",
  "remote_control",
  "remote_view",
  "showing_remote",
  "voice_check_open",
  "gate_busy",
  "not_macos",
  "rules_hold",
] as const;
export type LiveAgentStartRefusal = (typeof LIVE_AGENT_START_REFUSALS)[number];

export type LiveAgentBridgeResult<T, E extends string = LiveAgentBridgeError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export interface LiveAgentPermissionReport {
  /** Development only. A private offline recording is available for the mic exercise. */
  readonly hasRehearsal?: boolean;
  readonly permissions: LiveAgentPermissions;
  /** For the configured mode. */
  readonly required: readonly LiveAgentPermissionName[];
  readonly ready: boolean;
  /** Modes the current grants allow. */
  readonly modes: readonly LiveAgentMode[];
}

export interface LiveAgentStartResult {
  readonly state: "started" | "focused";
}

/** What the desktop preload exposes to the settings UI. Only the desktop app on this Mac has it. */
export interface LiveAgentBridge {
  visionModels?(version: number): Promise<LiveAgentBridgeResult<readonly string[]>>;
  getConfig(): Promise<LiveAgentBridgeResult<LiveAgentConfig>>;
  saveConfig(patch: LiveAgentConfigPatch): Promise<LiveAgentBridgeResult<LiveAgentConfig>>;
  status(): Promise<LiveAgentBridgeResult<LiveAgentStatus>>;
  permissions(): Promise<LiveAgentBridgeResult<LiveAgentPermissionReport>>;
  start(): Promise<
    LiveAgentBridgeResult<LiveAgentStartResult, LiveAgentStartRefusal | LiveAgentBridgeError>
  >;
}
