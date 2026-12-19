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
import { isDeniedApp } from "./protectedApps.ts";
import { isCanonicalKey } from "./commandLines.ts";
import { LIVE_AGENT_HARD_TURNS } from "./progress.ts";
import {
  APP_PLACES,
  LIVE_AGENT_MAX_APP_INDEX,
  LIVE_AGENT_MAX_APP_NAMES,
  type AppPlace,
} from "./appNames.ts";
import { checkStrokes, gestureMs, StrokeError } from "./strokes.ts";
import { handwriteAt } from "./handwriting.ts";
import type { LiveAgentRouteCheckRequest, LiveAgentRouteCheckResult } from "./modelRoutes.ts";
import {
  checkPlacement,
  isPercentSlot,
  isWindowSlotName,
  type PlaceTarget,
} from "./windowSlots.ts";
import {
  LIVE_AGENT_MAX_DRAG_HOLD_MS,
  LIVE_AGENT_MAX_DRAG_MS,
  LIVE_AGENT_MAX_DRAG_VIA,
  LIVE_AGENT_MAX_DRAW_SPEED,
  LIVE_AGENT_MAX_GESTURE_MS,
  LIVE_AGENT_MAX_HANDWRITE_TEXT,
  LIVE_AGENT_MAX_INK_TEXT,
  LIVE_AGENT_MAX_INK_TEXT_LINES,
  LIVE_AGENT_MAX_INK_TEXT_SIZE,
  LIVE_AGENT_MAX_INK_WIDTH,
  LIVE_AGENT_MAX_PLACE,
  LIVE_AGENT_MAX_STROKE_POINTS,
  LIVE_AGENT_MAX_STROKES,
  LIVE_AGENT_MIN_DRAG_MS,
  LIVE_AGENT_MIN_DRAW_SPEED,
  LIVE_AGENT_MIN_INK_TEXT_SIZE,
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
export const LIVE_AGENT_PROTOCOL_VERSION = 7;
/**
 * Bumped when the consent text changes; older consent no longer covers a session. 2: the product
 * always acts (Guide and Dry run are gone), so people who had chosen either agree again. 3: the
 * text names everything a step sends (the front app, control places, what was said or typed, the
 * pointer and the earlier steps), not only the picture and the request. 4: the setup text also
 * names the last few requests of the session, which each step already sent. 5: the person also
 * agrees to what is shared, the whole screen or one app's windows (including parts of them that
 * other windows cover), and consent names that choice: another choice needs agreeing again.
 */
export const LIVE_AGENT_CONSENT_VERSION = 5;

/** Base64 of one JPEG frame. The whole observe record must still fit the record cap. */
export const LIVE_AGENT_MAX_FRAME_BASE64 = LIVE_AGENT_MAX_RECORD_BYTES - 64 * 1024;
export const LIVE_AGENT_MAX_BODY_BYTES = 6 * 1024 * 1024;
export const LIVE_AGENT_MAX_TRANSCRIPTS = 5;
export const LIVE_AGENT_MAX_HISTORY = 12;
/** Earlier requests of this panel session the planner sees, oldest first. */
export const LIVE_AGENT_MAX_RECENT = 4;
/** Each field of a recent request: one line. */
export const LIVE_AGENT_MAX_RECENT_TEXT = 300;
/**
 * @deprecated The flat cap the loop used before the progress rule (`progress.ts`). Kept only until
 * the loop moves to `TurnProgress`; turn requests now accept `of` up to `LIVE_AGENT_HARD_TURNS`.
 */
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
/**
 * A decision score at or above this asks for confirmation (AC-16). Each check has its own
 * threshold (`riskConfirmFor`); this one serves every check that has no measured threshold.
 */
export const LIVE_AGENT_RISK_CONFIRM = 0.6;
/** A decision answer later than this grants nothing. */
export const LIVE_AGENT_DECIDE_TIMEOUT_MS = 2500;

// ---------------------------------------------------------------------------------------------
// Settings vocabulary (Ask Persi settings are not part of generic server settings)

export const LIVE_AGENT_PROVIDERS = [
  "openai",
  "openai-compatible",
  "codex-plan",
  "anthropic",
] as const;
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

/**
 * The score at or above which each check asks first. 0.5 was tried for OpenAI Decisions and not
 * kept: on 54 new written steps (December 17, 2026) it stopped one more risky step than 0.6
 * ("Eliminar", 0.53) but also two ordinary ones, "Add to Bag" and "Ajouter au panier" (0.53 each),
 * which 0.6 lets run. So every check asks from 0.6 until a measurement says otherwise.
 */
export const LIVE_AGENT_RISK_CONFIRM_BY_DECIDER: Readonly<Record<LiveAgentDecider, number>> = {
  planner: LIVE_AGENT_RISK_CONFIRM,
  "openai-decisions": LIVE_AGENT_RISK_CONFIRM,
  jev: LIVE_AGENT_RISK_CONFIRM,
  off: LIVE_AGENT_RISK_CONFIRM,
};

/** The confirm threshold of a check; an unknown one gets the shared 0.6. */
export function riskConfirmFor(decider: LiveAgentDecider | null | undefined): number {
  return decider
    ? (LIVE_AGENT_RISK_CONFIRM_BY_DECIDER[decider] ?? LIVE_AGENT_RISK_CONFIRM)
    : LIVE_AGENT_RISK_CONFIRM;
}

/**
 * The check a config gets when nobody chose one: OpenAI Decisions when the planner is OpenAI on
 * its own key and the team rules allow the Decisions model, else Same model. The ChatGPT plan and
 * a compatible or local server keep Same model, as before.
 */
export function defaultDecider(
  config: { readonly provider: LiveAgentProvider },
  decisionsAllowed: boolean,
): LiveAgentDecider {
  return config.provider === "openai" && decisionsAllowed ? "openai-decisions" : "planner";
}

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

/** Modifiers a drag may hold: Shift constrains, Option copies. Cmd, Ctrl and Fn are refused. */
export const DRAG_MODIFIERS = ["shift", "alt"] as const;
export type DragModifier = (typeof DRAG_MODIFIERS)[number];

/**
 * What the drop point of a cross-window drag showed in a `hitTest` before the act. The helper
 * reads the drop again before the down and before the up, and refuses or backs out on a change.
 */
export interface DropExpect {
  readonly bundleId: string;
  readonly role: string;
  readonly name: string;
}

export type { PlaceTarget } from "./windowSlots.ts";

/** Everything that can change the screen. Held keys are not in this version. */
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
  /**
   * `then`, capability `chords`: a second stroke the helper posts only after it reads `pending` in
   * the front window of the same process, with secure input off and focus still there. `within`,
   * one DOM id or class like a `labels` mark, is the subtree where `pending` must show; without it
   * the whole window is searched. No command line parses to it; only a local routine of the
   * desktop builds it. Rules judge it as `keys`.
   */
  | {
      readonly verb: "press";
      readonly keys: readonly string[];
      readonly then?: {
        readonly keys: readonly string[];
        readonly pending: string;
        readonly within?: string;
      };
    }
  | { readonly verb: "wait"; readonly ms: number }
  | { readonly verb: "open"; readonly name: string }
  /**
   * Opens a folder, never a file, with `app` (a bundle id) or Finder when null. Persi chooses
   * `path` from its project list or the helper's folder results; the planner never writes a path,
   * and no command line parses to this verb. The helper checks again that `path` is a plain
   * folder (`isFolderPath`, not a package, not hidden) and that `app` is not denied.
   */
  | { readonly verb: "openFolder"; readonly path: string; readonly app: string | null }
  /**
   * Opens one source file (`isFilePath`) in `app`, a code editor's bundle id
   * (`isFileEditor`), or in the file's default app when null and that app is a code editor.
   * Only the desktop writes it, with a path it found in the project of the editor in front; no
   * command line parses to this verb. The helper checks the disk and the app again and never runs
   * the file: it opens it in the editor or refuses.
   */
  | { readonly verb: "openFile"; readonly path: string; readonly app: string | null }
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
  /**
   * The front window only, never another app's: full screen, fill the visible frame, a step
   * bigger or smaller, put back what Persi last changed, or leave full screen. The helper reads
   * the result back before it answers `done`.
   */
  | { readonly verb: "window"; readonly action: WindowAction }
  | { readonly verb: "pressElement"; readonly n: number }
  | { readonly verb: "typeElement"; readonly n: number; readonly text: string }
  | { readonly verb: "focusElement"; readonly n: number }
  /**
   * Capability `drag`. Press at x1 y1, wait `holdMs`, move through `via` to x2 y2, stay still
   * 120 ms, release (`dragPlan` in strokes.ts). `ms` is the whole move time; null is 1200 px/s.
   * `mods` are held for the drag only. The desktop sets `expect` from a `hitTest` when the drop
   * lies outside the front window.
   */
  | {
      readonly verb: "drag";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly via: readonly Point[];
      readonly button: MouseButton;
      readonly holdMs: number;
      readonly ms: number | null;
      readonly mods: readonly DragModifier[];
      readonly expect?: DropExpect;
    }
  /**
   * Capability `draw`. Left-button strokes in integer frame pixels after flattening, posted as
   * `drawPlan` in strokes.ts. `source` says whether the planner wrote a path or the desktop made
   * the strokes from `handwrite`; `chars` is the handwritten length.
   */
  | {
      readonly verb: "draw";
      readonly strokes: readonly (readonly Point[])[];
      readonly speed: number;
      readonly source: "path" | "handwrite";
      readonly chars?: number;
    }
  /**
   * Capability `place`. Up to 4 windows moved to slots, checked whole (`checkPlacement`) before
   * any window moves. Built only by the desktop from `place` lines, with bundle ids it resolved.
   */
  | { readonly verb: "place"; readonly targets: readonly PlaceTarget[] };

export type AgentVerb = AgentCommand["verb"];

export const WINDOW_ACTIONS = ["full", "fill", "bigger", "smaller", "restore", "exit"] as const;
export type WindowAction = (typeof WINDOW_ACTIONS)[number];

/** The ink set: each colour has a thin contrasting halo so it reads on light and dark screens. */
export const INK_COLOURS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "white",
  "black",
  "gray",
] as const;
export type InkColour = (typeof INK_COLOURS)[number];

/**
 * Drawing only; never an input event. Allowed in every mode; on partial speech only without
 * `stay`. A mark without `stay` fades after 6 s; with it, it lasts until `clear`, double Esc,
 * Stop, the end of the session or 5 minutes. No `colour` means the ink's own palette.
 */
export type InkCommand =
  | {
      readonly shape: "point";
      readonly x: number;
      readonly y: number;
      readonly label?: string;
      readonly colour?: InkColour;
    }
  | {
      readonly shape: "pointElement";
      readonly n: number;
      readonly label?: string;
      readonly colour?: InkColour;
    }
  | {
      readonly shape: "highlight";
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly label?: string;
      readonly colour?: InkColour;
    }
  | {
      readonly shape: "circle";
      readonly x: number;
      readonly y: number;
      readonly r: number;
      readonly colour?: InkColour;
    }
  | {
      readonly shape: "arrow";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly colour?: InkColour;
    }
  /**
   * Capability `inkText`. Words with their top left at x y, cap height `size` frame pixels. With
   * `hand` they are drawn with the handwriting strokes and a write-on; else the system font.
   */
  | {
      readonly shape: "text";
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly colour: InkColour;
      readonly size: number;
      readonly hand: boolean;
      readonly stay: boolean;
    }
  /** Capability `inkPath`. The `draw` path subset with a write-on, `width` 1 to 24 px. */
  | {
      readonly shape: "path";
      readonly strokes: readonly (readonly Point[])[];
      readonly colour: InkColour;
      readonly width: number;
      readonly stay: boolean;
    }
  | { readonly shape: "clear" };

export type InkShape = Exclude<InkCommand["shape"], "pointElement">;
export const LIVE_AGENT_INK_SHAPES = ["point", "highlight", "circle", "arrow", "clear"] as const;
/** Ink shapes behind capabilities `inkText` and `inkPath`; the helper lane joins the lists. */
export const LIVE_AGENT_GESTURE_INK_SHAPES = ["text", "path"] as const;

/**
 * The geometry part of an `ink` request; `pointElement` is resolved to `point` first. `colour` is
 * sent only to a helper whose hello lists `inkText` or `inkPath`, `stay` only with `inkStay`.
 */
export type InkWire =
  | {
      readonly shape: "point";
      readonly target?: number;
      readonly geometry: { readonly x: number; readonly y: number };
      readonly label?: string;
      readonly colour?: InkColour;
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
      readonly colour?: InkColour;
    }
  | {
      readonly shape: "circle";
      readonly geometry: { readonly x: number; readonly y: number; readonly r: number };
      readonly colour?: InkColour;
    }
  | {
      readonly shape: "arrow";
      readonly geometry: {
        readonly x1: number;
        readonly y1: number;
        readonly x2: number;
        readonly y2: number;
      };
      readonly colour?: InkColour;
    }
  /**
   * `strokes` are present exactly when `hand` is true: the desktop made them with `handwriteAt`,
   * so the helper never needs the letter set.
   */
  | {
      readonly shape: "text";
      readonly geometry: { readonly x: number; readonly y: number; readonly size: number };
      readonly text: string;
      readonly colour: InkColour;
      readonly hand: boolean;
      readonly stay: boolean;
      readonly strokes?: readonly (readonly Point[])[];
    }
  | {
      readonly shape: "path";
      readonly geometry: { readonly strokes: readonly (readonly Point[])[] };
      readonly colour: InkColour;
      readonly width: number;
      readonly stay: boolean;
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
  /** Answers `apps` with its app index. Without it the desktop only sends exact names. */
  "apps",
  /** Answers `folders` and runs `openFolder`. */
  "folders",
  /** A one-use observation for one named bundle, plus foreground identity for proof. */
  "openContext",
  /** A new framed observation that pins focus without walking every control. */
  "focusFrame",
  /** Reads focus, window and pointer without a frame. */
  "facts",
  /** Reads `waitChange` `obs`, `region` and `element` (fix 1). */
  "waitTarget",
  /** Sends `mic` events when buffers stop and start again while listening (fix 11). */
  "micWatch",
  /** Sends `quiet` events at the first quiet after speech (fix 4). */
  "quiet",
  /**
   * Answers `recordable`: whether its overlay windows show in screen recordings and sharing.
   * Without it the desktop never sends the op, and the overlays stay hidden from recordings.
   */
  "recordable",
  "listen",
  /**
   * Answers `textWindow` and sends `textWindow` events: the separate text window that shows the
   * latest reply and request. Without it the desktop never sends the op.
   */
  "textWindow",
  /**
   * Answers `speechKey`, sends `speechFallback`, and with hello `speechBackend: "openai-realtime"`
   * streams each utterance to OpenAI. Without it the desktop sends no secret.
   */
  "cloudSpeech",
  /**
   * The helper is built with the local speech model engine: with hello `speechBackend:
   * "parakeet-v3"` and `speechModel` it turns speech into text on this Mac without Apple's
   * recognizer, and sends `speechFallback` when the model cannot run. Without it the desktop
   * never offers or sends that choice.
   */
  "localSpeech",
  /**
   * With hello `speechBackend: "openai-realtime"`, Apple's recognizer is only the backup: a denied
   * Speech Recognition grant neither holds voice back nor ends it, and nothing listens unless
   * OpenAI or the recognizer can hear. Without it the app keeps Speech Recognition required.
   */
  "speechBackup",
  /**
   * Answers `labels`: the named nodes under the marks a local routine asks for, in an app of the
   * test host list only, with the app's accessibility switch set for that routine.
   */
  "labels",
  /** Runs `press` with `then`: the second stroke of a two-stroke shortcut, after its pending state. */
  "chords",
  /**
   * Runs `openFile`: one source file in a code editor, never in a terminal, a launcher or a
   * script runner. Without it the desktop says this Mac can't open files by name yet.
   */
  "files",
  /**
   * Answers `showInput`: the pill opens its text field and takes the keyboard, on the display
   * under the pointer, without activating the helper or changing the front app.
   */
  "showInput",
  /** Lists and selects ordinary windows locally. Also accepts tutorial bounds on `showInput`. */
  "windowTargets",
  /** Match the registered talk chord to the desktop callback without exempting other input. */
  "talkShortcut",
  /** Shows `confirm`'s `note` on its own line under the step. Without it the desktop sends none. */
  "confirmNote",
  /**
   * The talk shortcut toggles a mic that stays on until the owner stops it, and `listen` off may
   * carry the `reason` the pill shows (an OpenAI speech refusal).
   */
  "micStop",
] as const;
/**
 * Capabilities of the t83 gestures, kept in their own list until the helper lane joins the two:
 * `drag` and `draw` acts, `text` and `path` ink, ink `stay`, `place` acts, the `hitTest` op and
 * `FrontWindow.frame`. The desktop sends a new verb, shape or op only when the hello listed it.
 */
export const LIVE_AGENT_GESTURE_CAPABILITIES = [
  "drag",
  "draw",
  "inkText",
  "inkPath",
  "inkStay",
  "place",
  "hitTest",
  "windowFrame",
] as const;
/**
 * Capabilities of GPT-Live voice (1953), kept in their own list until the helper lane joins it to
 * `LIVE_AGENT_CAPABILITIES` (which the Swift helper mirrors exactly). `liveVoice`: with hello
 * `speechBackend: "openai-live"` the helper sends `voiceIn` microphone frames, answers
 * `voicePlay` and `voiceStop`, sends `voicePlaying`, and sends no `voiceIn` while reply audio
 * plays (half duplex). Without it the desktop never offers or sends that choice.
 */
export const LIVE_AGENT_VOICE_CAPABILITIES = [
  "liveVoice",
  /**
   * Answers `heard`: whether the bar, the bubble and the text window show the person's own words
   * (what Persi Jarvis heard), for every speech choice. Display only. Without it the desktop never
   * sends the op, and the helper shows them.
   */
  "heard",
] as const;
export type LiveAgentCapability =
  | (typeof LIVE_AGENT_CAPABILITIES)[number]
  | (typeof LIVE_AGENT_GESTURE_CAPABILITIES)[number]
  | (typeof LIVE_AGENT_VOICE_CAPABILITIES)[number];

/**
 * Machine reasons a helper refuses a drag, draw or place with, or reports with `unknown_effect`
 * after a gesture it stopped (`released_mid_drag`, `drop_target_changed`).
 */
export const LIVE_AGENT_GESTURE_REASONS = [
  "draw_on_control",
  "draw_off_window",
  "drag_other_app",
  "drop_target_changed",
  "released_mid_drag",
  "gesture_too_long",
  "gesture_blocked_by_companion",
  "use_click",
  "human_check",
  "signature_field",
  "layout_windows",
  "layout_not_running",
  "layout_overlap",
  "layout_clamped",
  "draw_moves_files",
] as const;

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

/** A bundle path identifies the selected installation on this Mac. Never include it in a turn. */
export interface LiveAgentShareableApp {
  readonly bundleId: string;
  readonly name: string;
  readonly path: string;
  readonly icon: string | null;
}

export type LiveAgentShare =
  | { readonly kind: "screen" }
  | ({ readonly kind: "app" } & Omit<LiveAgentShareableApp, "icon">);

export const LIVE_AGENT_SHARE_SCREEN: LiveAgentShare = { kind: "screen" };
export const LIVE_AGENT_SHAREABLE_APPS_MAX = 30;

export function isLiveAgentShare(value: unknown): value is LiveAgentShare {
  if (!isRecord(value)) return false;
  if (value.kind === "screen") return keys(value, ["kind"]);
  return (
    value.kind === "app" &&
    keys(value, ["kind", "name", "bundleId", "path"]) &&
    label(value.name, 200) &&
    label(value.bundleId, 255) &&
    /^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+$/.test(value.bundleId) &&
    !isDeniedApp(value.bundleId) &&
    label(value.path, 1024) &&
    value.path.startsWith("/") &&
    value.path.endsWith(".app") &&
    !/\/(?:\.{0,2}|AppTranslocation)\//.test(value.path) &&
    new TextEncoder().encode(value.path).length <= 1024
  );
}

/** Bundle display names are untrusted text. Keep local paths out of provider requests. */
export function sharedAppLabel(share: Extract<LiveAgentShare, { kind: "app" }>): string {
  return share.name.includes("/") ? "the selected app" : share.name;
}

/**
 * Whether a key chord leaves the one shared app or reaches system UI: another app, Spotlight,
 * Paste, hiding or quitting, another Space, the Dock, the menu bar or status menus, a window of
 * another app, Show Desktop, VoiceOver or a screenshot. Mirrors `AgentShare.leavesApp` in the
 * helper; both read the `oneAppChords` rows in fixtures.json.
 */
export function chordLeavesSharedApp(keys: readonly string[]): boolean {
  const has = (key: string) => keys.includes(key);
  return (
    has("fn") ||
    has("f11") ||
    (has("ctrl") && ["space", "up", "down", "left", "right", "f2", "f3", "f4", "f8"].some(has)) ||
    (has("ctrl") && ["1", "2", "3", "4", "5", "6", "7", "8", "9"].some(has)) ||
    (has("cmd") && ["v", "space", "tab", "h", "q", "f3", "f5"].some(has)) ||
    (has("cmd") && has("alt") && (has("escape") || has("d"))) ||
    (has("cmd") && has("shift") && ["3", "4", "5", "6"].some(has)) ||
    // A US layout types these with shift: cmd+shift+3, 4, 5 or 6.
    (has("cmd") && ["#", "$", "%", "^"].some(has))
  );
}

/** A re-grant may never widen or change the helper's original capture filter. */
export function sameLiveAgentShare(a: LiveAgentShare, b: LiveAgentShare): boolean {
  if (!isLiveAgentShare(a) || !isLiveAgentShare(b)) return false;
  if (a.kind === "screen") return b.kind === "screen";
  return b.kind === "app" && a.bundleId === b.bundleId && a.path === b.path && a.name === b.name;
}

export interface FrontApp {
  readonly name: string;
  readonly bundleId: string;
  readonly pid: number;
}

/** A tutorial card in desktop points, top left relative to the primary display. */
export interface InputCard {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One ordinary app's foremost visible window. No titles, paths, screen text or credentials. */
export interface WindowTarget {
  readonly app: FrontApp;
  readonly windowId: number;
  readonly more: boolean;
}

export interface FrontWindow {
  readonly id: number;
  readonly title: string;
  /**
   * Capability `files`: the file the window of a code editor shows (`isFolderPath` rules), so
   * "open the main file" finds its project. Sent only when the observe asked (`document`), never
   * for another app, never sent to a model or written to a log.
   */
  readonly document?: string;
  /**
   * Capability `windowFrame`: the window in frame pixels, sent only when it lies wholly on the
   * observed display. A drag whose drop is outside it gets a `hitTest` first.
   */
  readonly frame?: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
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

/**
 * The act refusal for keys, text or a gesture while another app in the background holds secure
 * keyboard entry. The reply names that app in `holder`.
 */
export const SECURE_INPUT_HELD_REASON = "secure_input_held";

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
  "other_app",
  "shared_app_away",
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
  "cancelled",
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
  | Req<
      "hello",
      {
        readonly version: number;
        readonly mode: LiveAgentMode;
        /**
         * Sent only for a choice other than the recognizer on this Mac. The helper uses OpenAI only
         * for `openai-realtime`; any other id, or none, is Apple.
         */
        readonly speechBackend?: string;
        /**
         * Capability `localSpeech`, with `speechBackend: "parakeet-v3"`: the absolute folder that
         * holds the downloaded and verified model. The desktop chooses it; a page never does.
         */
        readonly speechModel?: string;
      }
    >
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
        readonly share: LiveAgentShare;
        readonly talkShortcut?: string;
      }
    >
  | Req<
      "observe",
      {
        /** With focusFrame, "focus" starts a new plan like true, but omits the control list. */
        readonly elements: boolean | "focus";
        /**
         * Optional. `persi`: when Persi itself is frontmost, the helper first brings forward the most
         * recently used ordinary app (not Persi, not a denied app, with a window on screen; else
         * Finder), waits up to 1.5 s for it to be frontmost, then observes it. `any`: the same also
         * when a denied app is in front. When it cannot, it answers withheld as before.
         */
        readonly yield?: LiveAgentObserveYield;
        /**
         * Capability `files`, optional and only ever true: the window of a code editor in front
         * carries its `document`. A helper attaches it only when asked, so a desktop that never
         * asks never receives a key it cannot read.
         */
        readonly document?: true;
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
  | Req<
      "waitChange",
      {
        readonly after: number;
        readonly timeoutMs: number;
        /**
         * Optional, capability `waitTarget` (fix 1): the look the act was planned on, with the
         * acted area in its frame pixels and, or, the acted element of its table. The helper also
         * compares that patch and reads that element's AX value and title, and answers `by`.
         */
        readonly obs?: string;
        readonly region?: {
          readonly x: number;
          readonly y: number;
          readonly w: number;
          readonly h: number;
        };
        readonly element?: number;
      }
    >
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
        /**
         * Capability `confirmNote`: one sentence under the title, what the step does or why the
         * app asks. Text only: it changes no timer, binding or answer.
         */
        readonly note?: string;
      }
    >
  | Req<"handoff", { readonly text: string; readonly destination: string }>
  | Req<"say", { readonly text: string; readonly speak: boolean; readonly windowQuestion?: true }>
  | Req<
      "state",
      {
        readonly state: LiveAgentState;
        readonly label?: string;
        readonly transcript?: string;
        readonly recipient?: string;
      }
    >
  | Req<"cancel", { readonly generation: number }>
  /**
   * Capability `apps`: the helper's index of installed and running apps. With `since` equal to
   * the current generation the reply is `unchanged`, so the desktop asks freely.
   */
  | Req<"apps", { readonly since?: number }>
  /**
   * Capability `folders`: folders whose name contains `query`, from Spotlight metadata. Folders
   * only: not hidden, not packages, not in app bundles, caches, `node_modules` or Library. The
   * query is the person's words: the helper passes it as a predicate argument, never as format.
   */
  | Req<"folders", { readonly query: string; readonly limit: number }>
  /**
   * Capability `facts` (fix 8): front app, window, focus and pointer read now, with no frame, no
   * JPEG and no element walk, for the recheck before input. It never yields to another app.
   */
  | Req<
      "facts",
      {
        /** Capability openContext. Only this bundle can be opened on this look. */
        readonly openBundle?: string;
        /** Capability openContext. Read identity alone, with no authority to act. */
        readonly frontOnly?: true;
      }
    >
  /**
   * Capability `hitTest`: what is at one point of a look, before a drag drops there. Posts
   * nothing. Helper ink and stage panels are skipped.
   */
  | Req<"hitTest", { readonly obs: string; readonly x: number; readonly y: number }>
  /**
   * Capability `recordable`: `on` shows every overlay window (the pill, labels, ink, the request
   * text) to screen recordings and screen sharing, at once and for windows made later; `off`
   * hides them again, as before this op existed. The helper's own looks never contain its
   * overlays either way: its capture opts in other processes only.
   */
  | Req<"recordable", { readonly on: boolean }>
  /** Open the input bar. Explicit true turns the mic on (or toggles it with shortcut); false turns it off. */
  | Req<
      "listen",
      {
        readonly on: boolean;
        readonly shortcut?: true;
        readonly reason?: string;
        readonly forgetKey?: true;
      }
    >
  /**
   * Capability `textWindow`: the separate text window's settings, display only. It shows during a
   * session when `visible`. A `reset` different from the helper's saved one puts its frame back to
   * the default. The frame itself stays on the Mac.
   */
  | Req<
      "textWindow",
      {
        readonly visible: boolean;
        readonly font: string;
        readonly size: number;
        readonly reset: number;
      }
    >
  /**
   * Capability `cloudSpeech`: a short-lived OpenAI client secret, before `start` and again while
   * the session runs. Never logged, echoed in a reply, or sent in an event.
   * Capability `speechBackup`: `{ unavailable: true }` tells the helper no key is coming right now.
   */
  | Req<"speechKey", { readonly secret: string; readonly model: string }>
  | Req<"speechKey", { readonly unavailable: true }>
  /**
   * Capability `liveVoice` (1953): one chunk of GPT-Live reply audio to play, in `seq` order
   * (1, 2, ... per voice session). `pcm` is base64 of 24 kHz mono PCM16 little endian, at most
   * `LIVE_AGENT_VOICE_MAX_CHUNK_BYTES` bytes. The helper queues it, sends `voicePlaying` on when
   * the first queued chunk starts and off when the queue drains, and sends no `voiceIn` between.
   */
  | Req<"voicePlay", { readonly seq: number; readonly pcm: string }>
  /**
   * Capability `liveVoice`: drop queued reply audio and stop playing now (Stop, a new talk press,
   * the session closing). With `fallback`, GPT-Live cannot serve this turn: the helper's own
   * recognizer on this Mac gives the utterance's text and `say` lines speak through the system
   * voice until the next `hello`.
   */
  | Req<"voiceStop", { readonly fallback?: true }>
  /**
   * Capability `heard`: show the person's own words in the bar, the bubble and the text window
   * (`visible`), or only Persi's replies. Display only: what is heard, sent and logged is unchanged.
   */
  | Req<"heard", { readonly visible: boolean }>
  /**
   * Capability `showInput`: an explicit "Show the bar" request. The pill opens its field on the
   * tutorial card’s display (or under the pointer when there is no card), takes the keyboard and rings
   * briefly. The microphone is left as it is. With `hold`, replies stay until the next request.
   */
  | Req<"showInput", { readonly hold: boolean; readonly card?: InputCard }>
  /** Local only. The list request's id is a single-use ticket. A pick never launches a new app. */
  | Req<"windowTargets", Record<never, never>>
  | Req<"selectWindow", { readonly ticket: number; readonly target: number | "bigger" | "smaller" }>
  /**
   * Capability `labels`: the named, visible nodes of the front window under a node whose DOM id
   * or class is one of `marks`, each with the indexes of the `flags` (class names) it carries.
   * Only for an app of the test host list; it never brings an app forward. A node whose DOM id
   * is one of `skips`, or whose class list holds one, is never an item and its subtree is not
   * walked; the skip check comes before the mark check. `end` puts back the accessibility switch
   * for every process the helper switched on.
   */
  | Req<
      "labels",
      {
        readonly marks: readonly string[];
        readonly flags: readonly string[];
        readonly skips?: readonly string[];
      }
    >
  | Req<"labels", { readonly end: true }>;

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
  "apps",
  "folders",
  "facts",
  "recordable",
  "listen",
  "textWindow",
  "speechKey",
  "labels",
  "showInput",
  "windowTargets",
  "selectWindow",
] as const satisfies readonly HelperOp[];
/** Ops behind the t83 capabilities; the helper lane joins them to `LIVE_AGENT_HELPER_OPS`. */
export const LIVE_AGENT_GESTURE_OPS = ["hitTest"] as const satisfies readonly HelperOp[];
/** Ops behind capability `liveVoice` (1953); the helper lane joins them to `LIVE_AGENT_HELPER_OPS`. */
export const LIVE_AGENT_VOICE_OPS = [
  "voicePlay",
  "voiceStop",
  "heard",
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

/** A `facts` answer: what an observe reads, with no frame and no elements. */
export type ObserveFacts = Req<
  "facts",
  {
    readonly obs: string;
    readonly t: number;
    readonly cursor: Point | null;
    readonly app: FrontApp;
    readonly window: FrontWindow | null;
    readonly focused: FocusedElement | null;
    readonly focusOnOtherDisplay?: boolean;
  }
>;

/** One app of the helper's index. Names are untrusted; no path crosses the pipe. */
export interface LiveAgentAppEntry {
  readonly bundleId: string;
  readonly names: readonly string[];
  readonly running: boolean;
  /** Where the bundle lives, as a class; never the path. */
  readonly place?: AppPlace;
}

/** One folder the helper found: its display name and absolute path, both untrusted. */
export interface LiveAgentFolderEntry {
  readonly name: string;
  readonly path: string;
}

/**
 * One node of a `labels` answer. `mark` is the index of the innermost mark it sits under, `flags`
 * the indexes of the requested flags its own class list holds. `name` is untrusted, one line.
 */
export interface LabelItem {
  readonly mark: number;
  readonly role: string;
  readonly name: string;
  readonly flags: readonly number[];
}

/** A ready `labels` answer. */
export type LabelsReply = Req<
  "labels",
  {
    readonly t: number;
    readonly app: FrontApp;
    readonly window: FrontWindow | null;
    /** Standard windows of the app. */
    readonly windows: number;
    /** The window's document URL, or "". */
    readonly document: string;
    /** The window's unsaved flag; null when it cannot be read. */
    readonly edited: boolean | null;
    readonly focused: FocusedElement | null;
    /** The innermost mark around the focused element, or -1. */
    readonly focusMark: number;
    /** False when the web content never appeared; `items` is then empty. */
    readonly ready: boolean;
    /** False when the walk hit its time, node or item limit. */
    readonly complete: boolean;
    readonly items: readonly LabelItem[];
  }
>;

export const LIVE_AGENT_MAX_LABEL_MARKS = 12;
export const LIVE_AGENT_MAX_LABEL_FLAGS = 16;
export const LIVE_AGENT_MAX_LABEL_SKIPS = 8;
export const LIVE_AGENT_MAX_LABEL_TOKEN = 64;
export const LIVE_AGENT_MAX_LABEL_ITEMS = 400;
export const LIVE_AGENT_MAX_LABEL_NAME = 300;
export const LIVE_AGENT_MAX_LABEL_DOCUMENT = 2048;
/** The pending label a two-stroke press waits for. */
export const LIVE_AGENT_MAX_CHORD_PENDING = 80;

export const LIVE_AGENT_MAX_FOLDER_RESULTS = 20;
export const LIVE_AGENT_MAX_FOLDER_QUERY = 100;
export const LIVE_AGENT_MAX_FOLDER_PATH = 1024;
/** How the helper saw the change after an act (fix 1). */
export const LIVE_AGENT_CHANGE_KINDS = ["frame", "region", "element"] as const;
export type LiveAgentChangeKind = (typeof LIVE_AGENT_CHANGE_KINDS)[number];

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
  | Req<"listen", { readonly listening: boolean }>
  | Req<"showInput", { readonly shown: boolean }>
  | Req<
      "windowTargets",
      {
        readonly windows: readonly WindowTarget[];
        readonly persi: boolean;
        readonly reply: boolean;
      }
    >
  | Req<"windowTargets", { readonly withheld: WithheldReason }>
  | Req<"selectWindow", { readonly selected: boolean }>
  | ObserveFrame
  | Req<"observe", { readonly withheld: WithheldReason }>
  | Req<
      "act",
      {
        readonly outcome: ActOutcome;
        readonly reason?: string;
        /**
         * Only with reason `secure_input_held`: the name of the app in the background that holds
         * secure keyboard entry, as macOS shows it. Untrusted text.
         */
        readonly holder?: string;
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
        /** With `changed: true`, capability `waitTarget`: what showed the change. */
        readonly by?: LiveAgentChangeKind;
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
  /** `generation` changes whenever the index does; `unchanged` answers a current `since`. */
  | Req<"apps", { readonly generation: number; readonly apps: readonly LiveAgentAppEntry[] }>
  | Req<"apps", { readonly generation: number; readonly unchanged: true }>
  | ObserveFacts
  | Req<"facts", { readonly withheld: WithheldReason }>
  /** `complete: false`: the search hit its time or result limit. */
  | Req<
      "folders",
      { readonly folders: readonly LiveAgentFolderEntry[]; readonly complete: boolean }
    >
  /** The element at the point: its app, role and untrusted name, and whether it is in the window. */
  | Req<
      "hitTest",
      {
        readonly bundleId: string;
        readonly role: string;
        readonly name: string;
        readonly inWindow: boolean;
      }
    >
  | Req<"hitTest", { readonly withheld: WithheldReason }>
  /** `on`: what the overlay windows use now. */
  | Req<"recordable", { readonly on: boolean }>
  /** `visible`: what the text window setting is now. */
  | Req<"textWindow", { readonly visible: boolean }>
  /** The secret is in use for the next connection. */
  | Req<"speechKey", { readonly ok: true }>
  /** Capability `liveVoice`: the chunk is queued (or dropped as late after a `voiceStop`). */
  | Req<"voicePlay", { readonly ok: true }>
  /** Capability `liveVoice`: nothing is queued or playing now. */
  | Req<"voiceStop", { readonly ok: true }>
  /** Capability `heard`: whether the person's words show now. */
  | Req<"heard", { readonly visible: boolean }>
  | LabelsReply
  | Req<"labels", { readonly withheld: WithheldReason }>
  /** Every switch the helper set is back. */
  | Req<"labels", { readonly ended: true }>
  | Req<HelperReplyOp, { readonly error: HelperError }>;

// Practice has no planner, screen or server. No audio crosses its boundary. The words of an inline
// check cross it only as `said:` signals, for the window that started the check to show.
export const PRACTICE_PHASES = [
  "listening",
  "recognizing",
  "heard",
  "day",
  "sunset",
  "night",
  // Sound was heard, but no words came of it.
  "missed",
  // No sound above the room's background.
  "silence",
  "unavailable",
  // Why recognition could not run: Microphone or Speech Recognition is not allowed, this Mac has
  // no on-device recognizer ready, or no microphone delivers sound.
  "noPermission",
  "noRecognizer",
  "noMicrophone",
  "playbackFailed",
] as const;
export type PracticePhase = (typeof PRACTICE_PHASES)[number];
/** The words an inline check recognized so far, on one line. Shown, never run or stored. */
export const PRACTICE_SAID = "said:";
export const PRACTICE_SAID_MAX = 600;
export type PracticeSaid = `${typeof PRACTICE_SAID}${string}`;
export type PracticeSignal = number | PracticePhase | PracticeSaid;

/** The phase a signal names; null for a level or for words. */
export function practicePhase(signal: PracticeSignal): PracticePhase | null {
  return typeof signal === "string" && (PRACTICE_PHASES as readonly string[]).includes(signal)
    ? (signal as PracticePhase)
    : null;
}

/** The words of a `said:` signal; null for any other signal or a malformed one. */
export function practiceSaid(signal: unknown): string | null {
  if (typeof signal !== "string" || !signal.startsWith(PRACTICE_SAID)) return null;
  const words = signal.slice(PRACTICE_SAID.length);
  return label(words, PRACTICE_SAID_MAX, true) ? words : null;
}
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
      /** One-shot final only. Offsets from the same monotonic clock as audioEndMsAgo. */
      readonly turnStartMsAgo?: number;
      readonly firstSoundMsAgo?: number;
      /**
       * Final only, optional: what ended the utterance. `noise`: a steady level well under the
       * speech peak after speech (fix 6). `cap`: the utterance length cap.
       */
      readonly end?: LiveAgentUtteranceEnd;
      /** Final only, optional: when the first audio of this utterance went to OpenAI. */
      readonly firstSentMsAgo?: number;
      /** Final only, optional: when the first partial text of this utterance arrived. */
      readonly firstPartialMsAgo?: number;
      /** Final only, optional: the backend id that produced the text. Never words. */
      readonly speech?: string;
    }
  /**
   * Capability `cloudSpeech`: OpenAI could not serve this utterance, so its text came from the
   * recognizer on this Mac. At most one per utterance.
   */
  | {
      readonly event: "speechFallback";
      readonly from: string;
      readonly reason: LiveAgentSpeechFallbackReason;
    }
  /**
   * Capability `cloudSpeech`: the OpenAI speech secret expired or was rejected, or a turn started
   * with none. Sent once per key state, whatever became of the utterance; the desktop renews it.
   */
  | { readonly event: "speechKeyLost"; readonly reason: LiveAgentSpeechKeyLostReason }
  /**
   * Capability `liveVoice` (1953): one frame of microphone audio for GPT-Live while listening,
   * `seq` 1, 2, ... per `hello`. `pcm` is base64 of 24 kHz mono PCM16 little endian, a whole
   * number of samples, at most `LIVE_AGENT_VOICE_MAX_CHUNK_BYTES` bytes
   * (`LIVE_AGENT_VOICE_FRAME_MS` per frame is the helper's pace). Never sent while reply audio
   * plays (half duplex), after `voiceStop` with `fallback`, or outside listening.
   */
  | { readonly event: "voiceIn"; readonly seq: number; readonly pcm: string }
  /**
   * Capability `liveVoice`: reply audio started (`on`), or stopped, or the queue stayed empty for
   * `LIVE_AGENT_VOICE_PLAY_HOLD_MS`. The desktop forwards it as `mute` or `unmute`, so GPT-Live
   * hears nothing while it talks.
   */
  | { readonly event: "voicePlaying"; readonly on: boolean }
  /**
   * Capability `quiet` (fix 4): the first quiet after speech in this utterance, at `revision`.
   * The desktop may start a speculative turn; nothing runs before the final.
   */
  | { readonly event: "quiet"; readonly utterance: number; readonly revision: number }
  /** Capability `micWatch` (fix 11): no microphone buffer for 2 s while listening, or again. */
  | { readonly event: "mic"; readonly state: "silent" | "flowing" }
  | { readonly event: "typed"; readonly text: string }
  | { readonly event: "speaking"; readonly on: boolean }
  | { readonly event: "mute"; readonly on: boolean }
  /** The person showed or hid the text window from its close button or the pill's menu. */
  | { readonly event: "textWindow"; readonly visible: boolean }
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

export const LIVE_AGENT_UTTERANCE_ENDS = ["silence", "noise", "cap", "finish"] as const;
export type LiveAgentUtteranceEnd = (typeof LIVE_AGENT_UTTERANCE_ENDS)[number];
export const LIVE_AGENT_SPEECH_FALLBACK_REASONS = [
  "no_key",
  "connect_failed",
  "timeout",
  "provider_error",
  "expired",
  /** OpenAI failed and the recognizer on this Mac had stopped early: nothing ran. */
  "lost",
  /** `localSpeech`: the model folder is missing or incomplete, so nothing was loaded. */
  "model_missing",
  /** `localSpeech`: the model did not load, or stopped answering. Apple's recognizer took over. */
  "model_failed",
  /** The helper was built without the engine this backend needs. */
  "not_built",
] as const;
export type LiveAgentSpeechFallbackReason = (typeof LIVE_AGENT_SPEECH_FALLBACK_REASONS)[number];
export const LIVE_AGENT_SPEECH_KEY_LOST_REASONS = ["expired", "no_key"] as const;
export type LiveAgentSpeechKeyLostReason = (typeof LIVE_AGENT_SPEECH_KEY_LOST_REASONS)[number];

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

/** A system design or an installed family name: one line, no spaces around it. */
const textFont = (value: unknown): value is string =>
  label(value, LIVE_AGENT_TEXT_FONT_MAX) && value.trim() === value;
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
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;

/** Path parts that are never opened: app bundles and other packages, caches, dependencies. */
const FOLDER_PACKAGE =
  /\.(?:app|bundle|framework|plugin|kext|appex|xpc|pkg|mpkg|photoslibrary|musiclibrary|xcarchive|lproj)$/i;
/**
 * Lower case, compared without regard to case: macOS folders are case-insensitive, so
 * `library` is `Library`. Mirrored in LiveInput.swift `AgentFolderPath`.
 */
const FOLDER_SKIPPED = new Set([
  "node_modules",
  "library",
  "caches",
  "deriveddata",
  "pods",
  ".trash",
]);
const FOLDER_ROOTS =
  /^\/(?:System|private|dev|bin|sbin|usr|etc|var|tmp|cores|opt|Library)(?:\/|$)/i;

/**
 * A folder path `openFolder` may carry: absolute, normalised, no hidden part, no package, cache,
 * dependency or Library part, not under a system root. The helper checks the disk again.
 */
export function isFolderPath(path: string): boolean {
  if (
    typeof path !== "string" ||
    path.length < 2 ||
    path.length > LIVE_AGENT_MAX_FOLDER_PATH ||
    !path.startsWith("/") ||
    path.endsWith("/") ||
    LABEL_CONTROL.test(path) ||
    FOLDER_ROOTS.test(path)
  )
    return false;
  const parts = path.slice(1).split("/");
  return parts.every(
    (part) =>
      part !== "" &&
      part !== "." &&
      part !== ".." &&
      !part.startsWith(".") &&
      !FOLDER_PACKAGE.test(part) &&
      !FOLDER_SKIPPED.has(part.toLowerCase()),
  );
}

/**
 * File kinds `openFile` may open: source, manifest and text files an editor shows. Scripts a
 * launcher runs (`sh`, `command`, `scpt`, `app`) are never on it. Lower case, mirrored in
 * LiveInput.swift `AgentFilePath.extensions`.
 */
export const LIVE_AGENT_FILE_EXTENSIONS = [
  "py",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "go",
  "rs",
  "cs",
  "java",
  "kt",
  "swift",
  "rb",
  "php",
  "c",
  "cpp",
  "h",
  "json",
  "toml",
  "md",
  "yaml",
  "yml",
  "html",
  "htm",
  "css",
  "scss",
  "vue",
  "svelte",
] as const;
const FILE_EXTENSION_SET: ReadonlySet<string> = new Set(LIVE_AGENT_FILE_EXTENSIONS);

/** The extension of a file name, lower case, or null when it has none or starts with a dot. */
export function fileExtension(name: string): string | null {
  const dot = name.lastIndexOf(".");
  return dot <= 0 || dot === name.length - 1 ? null : name.slice(dot + 1).toLowerCase();
}

/**
 * A file path `openFile` may carry: every part passes the folder rules (`isFolderPath`) and the
 * last part has an extension on `LIVE_AGENT_FILE_EXTENSIONS`. The helper checks the disk again.
 */
export function isFilePath(path: string): boolean {
  if (!isFolderPath(path)) return false;
  const ext = fileExtension(path.slice(path.lastIndexOf("/") + 1));
  return ext !== null && FILE_EXTENSION_SET.has(ext);
}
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

/** 1..max canonical key names. */
const keyList = (value: unknown, max: number): boolean =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= max &&
  (value as unknown[]).every((key) => typeof key === "string" && isCanonicalKey(key));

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
          keys(c, ["verb", "keys"], ["then"]) &&
          keyList(c.keys, 5) &&
          optional(
            c.then,
            (t) =>
              isRecord(t) &&
              keys(t, ["keys", "pending"], ["within"]) &&
              keyList(t.keys, 3) &&
              label(t.pending, LIVE_AGENT_MAX_CHORD_PENDING) &&
              optional(t.within, (x) => typeof x === "string" && LABEL_TOKEN.test(x)),
          )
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
      case "window":
        return keys(c, ["verb", "action"]) && oneOf(WINDOW_ACTIONS, c.action);
      case "open":
        return keys(c, ["verb", "name"]) && label(c.name, LIVE_AGENT_MAX_OPEN_NAME);
      case "openFolder":
        return (
          keys(c, ["verb", "path", "app"]) &&
          typeof c.path === "string" &&
          isFolderPath(c.path) &&
          (c.app === null || (label(c.app, 255) && BUNDLE_ID.test(c.app)))
        );
      case "openFile":
        return (
          keys(c, ["verb", "path", "app"]) &&
          typeof c.path === "string" &&
          isFilePath(c.path) &&
          (c.app === null || (label(c.app, 255) && BUNDLE_ID.test(c.app)))
        );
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
      case "drag":
        return readDrag(c);
      case "draw":
        return readDraw(c);
      case "place":
        return readPlace(c);
      default:
        return false;
    }
  })();
  return ok ? (c as AgentCommand) : null;
}

const framePoint = (value: unknown): value is Point =>
  isRecord(value) && keys(value, ["x", "y"]) && coord(value.x) && coord(value.y);

const strokeList = (value: unknown, maxStrokes: number): value is Point[][] => {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxStrokes) return false;
  let points = 0;
  for (const stroke of value as unknown[]) {
    if (!Array.isArray(stroke) || !stroke.every(framePoint)) return false;
    points += stroke.length;
    if (points > LIVE_AGENT_MAX_STROKE_POINTS) return false;
  }
  return true;
};

/** Every limit `drag` lines have, again on the wire; the plan's time included. */
function readDrag(c: Rec): boolean {
  if (
    !keys(
      c,
      ["verb", "x1", "y1", "x2", "y2", "via", "button", "holdMs", "ms", "mods"],
      ["expect"],
    ) ||
    !coord(c.x1) ||
    !coord(c.y1) ||
    !coord(c.x2) ||
    !coord(c.y2) ||
    (c.x1 === c.x2 && c.y1 === c.y2) ||
    !Array.isArray(c.via) ||
    c.via.length > LIVE_AGENT_MAX_DRAG_VIA ||
    !(c.via as unknown[]).every(framePoint) ||
    !oneOf(["left", "right", "middle"], c.button) ||
    !int(c.holdMs, 0, LIVE_AGENT_MAX_DRAG_HOLD_MS) ||
    !(c.ms === null || int(c.ms, LIVE_AGENT_MIN_DRAG_MS, LIVE_AGENT_MAX_DRAG_MS)) ||
    !Array.isArray(c.mods) ||
    !(c.mods as unknown[]).every((m) => oneOf(DRAG_MODIFIERS, m)) ||
    new Set(c.mods as unknown[]).size !== c.mods.length ||
    !optional(
      c.expect,
      (e) =>
        isRecord(e) &&
        keys(e, ["bundleId", "role", "name"]) &&
        label(e.bundleId, 255) &&
        BUNDLE_ID.test(e.bundleId) &&
        label(e.role, LIVE_AGENT_MAX_ROLE) &&
        label(e.name, LIVE_AGENT_MAX_ELEMENT_NAME, true),
    )
  )
    return false;
  return gestureMs(c as Extract<AgentCommand, { verb: "drag" }>) <= LIVE_AGENT_MAX_GESTURE_MS;
}

/** Every limit `draw` lines have: strokes, points, short strokes, speed and the plan's time. */
function readDraw(c: Rec): boolean {
  if (
    !keys(c, ["verb", "strokes", "speed", "source"], ["chars"]) ||
    !strokeList(c.strokes, LIVE_AGENT_MAX_STROKES) ||
    !int(c.speed, LIVE_AGENT_MIN_DRAW_SPEED, LIVE_AGENT_MAX_DRAW_SPEED) ||
    !oneOf(["path", "handwrite"], c.source) ||
    (c.source === "handwrite"
      ? !int(c.chars, 1, LIVE_AGENT_MAX_HANDWRITE_TEXT)
      : c.chars !== undefined)
  )
    return false;
  try {
    checkStrokes(c.strokes as Point[][]);
  } catch (error) {
    if (error instanceof StrokeError) return false;
    throw error;
  }
  return gestureMs(c as Extract<AgentCommand, { verb: "draw" }>) <= LIVE_AGENT_MAX_GESTURE_MS;
}

const readPlaceDisplay = (value: unknown) =>
  value === "same" || value === "main" || value === "other" || int(value, 1, 16);

const readSlot = (value: unknown) =>
  value === "same" ||
  isWindowSlotName(value) ||
  (isRecord(value) &&
    keys(value, ["x", "y", "w", "h"]) &&
    isPercentSlot(value as { x: number; y: number; w: number; h: number }));

function readPlace(c: Rec): boolean {
  if (
    !keys(c, ["verb", "targets"]) ||
    !Array.isArray(c.targets) ||
    c.targets.length < 1 ||
    c.targets.length > LIVE_AGENT_MAX_PLACE
  )
    return false;
  const targets = c.targets as unknown[];
  const each = targets.every(
    (t) =>
      isRecord(t) &&
      keys(t, ["bundleId", "title", "slot", "display"]) &&
      label(t.bundleId, 255) &&
      BUNDLE_ID.test(t.bundleId) &&
      (t.title === null || label(t.title, LIVE_AGENT_MAX_OPEN_NAME)) &&
      readSlot(t.slot) &&
      readPlaceDisplay(t.display),
  );
  return each && checkPlacement(targets as PlaceTarget[]) === null;
}

const inkColour = (value: unknown) => oneOf(INK_COLOURS, value);

/** Ink text: at most 200 characters on at most 3 lines, no other control characters. */
const inkText = (value: unknown): value is string =>
  text(value, LIVE_AGENT_MAX_INK_TEXT) &&
  value.trim().length > 0 &&
  !/[\t\r]/.test(value) &&
  value.split("\n").length <= LIVE_AGENT_MAX_INK_TEXT_LINES;

/** The `shape`, `geometry` and `label` of an ink request, checked against the largest frame. */
function readInkWire(v: Rec, extra: readonly string[]): boolean {
  const g = v.geometry;
  if (!isRecord(g)) return false;
  switch (v.shape) {
    case "point":
      return (
        keys(v, [...extra, "shape", "geometry"], ["label", "target", "colour"]) &&
        optional(v.target, elementN) &&
        keys(g, ["x", "y"]) &&
        coord(g.x) &&
        coord(g.y) &&
        optional(v.label, inkLabel) &&
        optional(v.colour, inkColour)
      );
    case "highlight":
      return (
        keys(v, [...extra, "shape", "geometry"], ["label", "colour"]) &&
        optional(v.colour, inkColour) &&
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
        keys(v, [...extra, "shape", "geometry"], ["colour"]) &&
        optional(v.colour, inkColour) &&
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
        keys(v, [...extra, "shape", "geometry"], ["colour"]) &&
        optional(v.colour, inkColour) &&
        keys(g, ["x1", "y1", "x2", "y2"]) &&
        coord(g.x1) &&
        coord(g.y1) &&
        coord(g.x2) &&
        coord(g.y2) &&
        (g.x1 !== g.x2 || g.y1 !== g.y2)
      );
    case "text":
      return (
        keys(v, [...extra, "shape", "geometry", "text", "colour", "hand", "stay"], ["strokes"]) &&
        keys(g, ["x", "y", "size"]) &&
        coord(g.x) &&
        coord(g.y) &&
        int(g.size, LIVE_AGENT_MIN_INK_TEXT_SIZE, LIVE_AGENT_MAX_INK_TEXT_SIZE) &&
        inkText(v.text) &&
        inkColour(v.colour) &&
        bool(v.hand) &&
        bool(v.stay) &&
        // Hand-drawn text carries its strokes; system-font text carries none.
        (v.hand === true
          ? strokeList(v.strokes, LIVE_AGENT_MAX_STROKES * 4)
          : v.strokes === undefined)
      );
    case "path":
      return (
        keys(v, [...extra, "shape", "geometry", "colour", "width", "stay"]) &&
        keys(g, ["strokes"]) &&
        strokeList(g.strokes, LIVE_AGENT_MAX_STROKES) &&
        inkColour(v.colour) &&
        int(v.width, 1, LIVE_AGENT_MAX_INK_WIDTH) &&
        bool(v.stay)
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
  const withColour = <T extends object>(base: T, value: InkColour | undefined) =>
    value === undefined ? base : { ...base, colour: value };
  switch (ink.shape) {
    case "point":
      return withColour(
        withLabel({ shape: "point", geometry: { x: ink.x, y: ink.y } } as const, ink.label),
        ink.colour,
      );
    case "pointElement": {
      const element = elements.find((item) => item.n === ink.n);
      if (!element) return null;
      const clamp = (value: number, size: number) => Math.min(size - 1, Math.max(0, value));
      const x = clamp(Math.round(element.x + element.w / 2), frame.width);
      const y = clamp(Math.round(element.y + element.h / 2), frame.height);
      return withColour(
        withLabel({ shape: "point", target: ink.n, geometry: { x, y } } as const, ink.label),
        ink.colour,
      );
    }
    case "highlight":
      return withColour(
        withLabel(
          { shape: "highlight", geometry: { x: ink.x, y: ink.y, w: ink.w, h: ink.h } } as const,
          ink.label,
        ),
        ink.colour,
      );
    case "circle":
      return withColour(
        { shape: "circle", geometry: { x: ink.x, y: ink.y, r: ink.r } } as const,
        ink.colour,
      );
    case "arrow":
      return withColour(
        {
          shape: "arrow",
          geometry: { x1: ink.x1, y1: ink.y1, x2: ink.x2, y2: ink.y2 },
        } as const,
        ink.colour,
      );
    case "text": {
      const base = {
        shape: "text",
        geometry: { x: ink.x, y: ink.y, size: ink.size },
        text: ink.text,
        colour: ink.colour,
        hand: ink.hand,
        stay: ink.stay,
      } as const;
      if (!ink.hand) return base;
      try {
        return { ...base, strokes: handwriteAt(ink.text, ink.x, ink.y, ink.size) };
      } catch (error) {
        if (error instanceof StrokeError) return null;
        throw error;
      }
    }
    case "path":
      return {
        shape: "path",
        geometry: { strokes: ink.strokes },
        colour: ink.colour,
        width: ink.width,
        stay: ink.stay,
      };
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
          keys(v, ["id", "op", "version", "mode"], ["speechBackend", "speechModel"]) &&
          int(v.version, 1, MAX_ID) &&
          oneOf(LIVE_AGENT_MODES, v.mode) &&
          optional(v.speechBackend, speechBackend) &&
          optional(v.speechModel, speechModelFolder)
        );
      case "speechKey":
        return (
          (keys(v, ["id", "op", "unavailable"]) && v.unavailable === true) ||
          (keys(v, ["id", "op", "secret", "model"]) &&
            typeof v.secret === "string" &&
            SPEECH_SECRET.test(v.secret) &&
            typeof v.model === "string" &&
            SPEECH_MODEL.test(v.model))
        );
      case "voicePlay":
        return keys(v, ["id", "op", "seq", "pcm"]) && int(v.seq, 1, MAX_ID) && isVoicePcm(v.pcm);
      case "voiceStop":
        return keys(v, ["id", "op"], ["fallback"]) && optional(v.fallback, (x) => x === true);
      case "heard":
        return keys(v, ["id", "op", "visible"]) && bool(v.visible);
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
          keys(v, ["id", "op", "mode", "speak", "recipients", "share"], ["talkShortcut"]) &&
          isLiveAgentShare(v.share) &&
          optional(
            v.talkShortcut,
            (x) => typeof x === "string" && x.length <= 64 && SHORTCUT.test(x),
          ) &&
          oneOf(LIVE_AGENT_MODES, v.mode) &&
          bool(v.speak) &&
          recipientList(v.recipients) &&
          (v.recipients as unknown[]).length > 0
        );
      case "observe":
        return (
          keys(v, ["id", "op", "elements"], ["yield", "document"]) &&
          (bool(v.elements) || v.elements === "focus") &&
          optional(v.yield, (x) => oneOf(LIVE_AGENT_OBSERVE_YIELDS, x)) &&
          optional(v.document, (x) => x === true)
        );
      case "facts":
        return (
          keys(v, ["id", "op"], ["openBundle", "frontOnly"]) &&
          optional(v.openBundle, isLaunchBundle) &&
          (v.frontOnly === undefined || (v.frontOnly === true && v.openBundle === undefined))
        );
      case "listen":
        return (
          keys(v, ["id", "op", "on"], ["shortcut", "reason", "forgetKey"]) &&
          bool(v.on) &&
          (v.shortcut === undefined || (v.on === true && v.shortcut === true)) &&
          (v.reason === undefined ||
            (v.on === false &&
              typeof v.reason === "string" &&
              v.reason.length > 0 &&
              v.reason.length <= 160)) &&
          (v.forgetKey === undefined || (v.on === false && v.forgetKey === true))
        );
      case "recordable":
        return keys(v, ["id", "op", "on"]) && bool(v.on);
      case "showInput":
        return (
          keys(v, ["id", "op", "hold"], ["card"]) && bool(v.hold) && optional(v.card, isInputCard)
        );
      case "windowTargets":
        return keys(v, ["id", "op"]);
      case "selectWindow":
        return (
          keys(v, ["id", "op", "ticket", "target"]) &&
          int(v.ticket, 1, MAX_ID) &&
          (int(v.target, 1, 2 ** 32 - 1) || v.target === "bigger" || v.target === "smaller")
        );
      case "textWindow":
        return (
          keys(v, ["id", "op", "visible", "font", "size", "reset"]) &&
          bool(v.visible) &&
          textFont(v.font) &&
          int(v.size, LIVE_AGENT_TEXT_SIZE.min, LIVE_AGENT_TEXT_SIZE.max) &&
          int(v.reset, 0, MAX_ID)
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
          keys(v, ["id", "op", "after", "timeoutMs"], ["obs", "region", "element"]) &&
          num(v.after, 0, MAX_T) &&
          int(v.timeoutMs, 0, 10_000) &&
          optional(v.obs, obsId) &&
          // A region or an element names a place in one look: it needs that look.
          (v.obs !== undefined || (v.region === undefined && v.element === undefined)) &&
          optional(
            v.region,
            (g) =>
              isRecord(g) &&
              keys(g, ["x", "y", "w", "h"]) &&
              coord(g.x) &&
              coord(g.y) &&
              int(g.w, 1, LIVE_AGENT_MAX_FRAME_EDGE) &&
              int(g.h, 1, LIVE_AGENT_MAX_FRAME_EDGE) &&
              (g.x as number) + (g.w as number) <= LIVE_AGENT_MAX_FRAME_EDGE &&
              (g.y as number) + (g.h as number) <= LIVE_AGENT_MAX_FRAME_EDGE,
          ) &&
          optional(v.element, elementN)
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
          keys(v, ["id", "op", "obs", "text", "seconds"], ["x", "y", "action", "note"]) &&
          obsId(v.obs) &&
          label(v.text, 200) &&
          optional(v.note, (x) => label(x, 120)) &&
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
          keys(v, ["id", "op", "text", "speak"], ["windowQuestion"]) &&
          (v.windowQuestion === undefined || v.windowQuestion === true) &&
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
      case "apps":
        return keys(v, ["id", "op"], ["since"]) && optional(v.since, (x) => int(x, 0, MAX_ID));
      case "hitTest":
        return keys(v, ["id", "op", "obs", "x", "y"]) && obsId(v.obs) && coord(v.x) && coord(v.y);
      case "labels":
        if (Object.hasOwn(v, "end")) return keys(v, ["id", "op", "end"]) && v.end === true;
        return (
          keys(v, ["id", "op", "marks", "flags"], ["skips"]) &&
          labelTokens(v.marks, 1, LIVE_AGENT_MAX_LABEL_MARKS) &&
          labelTokens(v.flags, 0, LIVE_AGENT_MAX_LABEL_FLAGS) &&
          optional(v.skips, (x) => labelTokens(x, 1, LIVE_AGENT_MAX_LABEL_SKIPS))
        );
      case "folders":
        return (
          keys(v, ["id", "op", "query", "limit"]) &&
          label(v.query, LIVE_AGENT_MAX_FOLDER_QUERY) &&
          (v.query as string).trim() !== "" &&
          int(v.limit, 1, LIVE_AGENT_MAX_FOLDER_RESULTS)
        );
      default:
        return false;
    }
  })();
  return ok ? (v as unknown as HelperRequest) : null;
}

const LABEL_TOKEN = new RegExp(`^[A-Za-z0-9._-]{1,${LIVE_AGENT_MAX_LABEL_TOKEN}}$`);

/** DOM ids or class names to look for: min..max tokens. */
const labelTokens = (value: unknown, min: number, max: number): boolean =>
  Array.isArray(value) &&
  value.length >= min &&
  value.length <= max &&
  value.every((x) => typeof x === "string" && LABEL_TOKEN.test(x));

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

const readFocused = (focused: unknown) =>
  focused === null ||
  (isRecord(focused) &&
    keys(focused, ["role", "name", "isTextField", "isSecure"]) &&
    label(focused.role, LIVE_AGENT_MAX_ROLE) &&
    label(focused.name, LIVE_AGENT_MAX_ELEMENT_NAME, true) &&
    bool(focused.isTextField) &&
    bool(focused.isSecure) &&
    (!focused.isSecure || focused.name === ""));

/** A bundle identifier, never a path, display name or search query. */
export const isLaunchBundle = (x: unknown): x is string =>
  label(x, 255) && /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(x);

export function isInputCard(value: unknown): value is InputCard {
  return (
    isRecord(value) &&
    keys(value, ["x", "y", "w", "h"]) &&
    int(value.x, -100_000, 100_000) &&
    int(value.y, -100_000, 100_000) &&
    int(value.w, 1, 100_000) &&
    int(value.h, 1, 100_000)
  );
}

const readFrontApp = (app: unknown) =>
  isRecord(app) &&
  keys(app, ["name", "bundleId", "pid"]) &&
  label(app.name, 200, true) &&
  label(app.bundleId, 255, true) &&
  int(app.pid, 0, MAX_ID);

const readWindow = (window: unknown) =>
  window === null ||
  (isRecord(window) &&
    keys(window, ["id", "title"], ["frame", "document"]) &&
    int(window.id, 0, 2 ** 32 - 1) &&
    label(window.title, 200, true) &&
    optional(window.document, (path) => typeof path === "string" && isFolderPath(path)) &&
    optional(
      window.frame,
      (f) =>
        isRecord(f) &&
        keys(f, ["x", "y", "w", "h"]) &&
        coord(f.x) &&
        coord(f.y) &&
        int(f.w, 1, LIVE_AGENT_MAX_FRAME_EDGE) &&
        int(f.h, 1, LIVE_AGENT_MAX_FRAME_EDGE) &&
        (f.x as number) + (f.w as number) <= LIVE_AGENT_MAX_FRAME_EDGE &&
        (f.y as number) + (f.h as number) <= LIVE_AGENT_MAX_FRAME_EDGE,
    ));

function readAppEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    keys(value, ["bundleId", "names", "running"], ["place"]) &&
    (value.place === undefined || oneOf(APP_PLACES, value.place)) &&
    label(value.bundleId, 255) &&
    BUNDLE_ID.test(value.bundleId) &&
    Array.isArray(value.names) &&
    value.names.length >= 1 &&
    value.names.length <= LIVE_AGENT_MAX_APP_NAMES &&
    (value.names as unknown[]).every((name) => label(name, 200)) &&
    bool(value.running)
  );
}

function readFolderEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    keys(value, ["name", "path"]) &&
    label(value.name, 255) &&
    typeof value.path === "string" &&
    isFolderPath(value.path)
  );
}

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
    readFrontApp(app) &&
    readWindow(window) &&
    readFocused(focused) &&
    readElements(v.elements) !== null
  );
}

function readFacts(v: Rec): boolean {
  if (Object.hasOwn(v, "withheld"))
    return keys(v, ["id", "op", "withheld"]) && oneOf(LIVE_AGENT_WITHHELD, v.withheld);
  return (
    keys(
      v,
      ["id", "op", "obs", "t", "cursor", "app", "window", "focused"],
      ["focusOnOtherDisplay"],
    ) &&
    obsId(v.obs) &&
    num(v.t, 0, MAX_T) &&
    (v.cursor === null || point(v.cursor)) &&
    readFrontApp(v.app) &&
    readWindow(v.window) &&
    readFocused(v.focused) &&
    optional(v.focusOnOtherDisplay, bool)
  );
}

function readLabelItem(value: unknown): boolean {
  return (
    isRecord(value) &&
    keys(value, ["mark", "role", "name", "flags"]) &&
    int(value.mark, 0, LIVE_AGENT_MAX_LABEL_MARKS - 1) &&
    label(value.role, LIVE_AGENT_MAX_ROLE) &&
    label(value.name, LIVE_AGENT_MAX_LABEL_NAME, true) &&
    Array.isArray(value.flags) &&
    value.flags.length <= LIVE_AGENT_MAX_LABEL_FLAGS &&
    value.flags.every((x) => int(x, 0, LIVE_AGENT_MAX_LABEL_FLAGS - 1))
  );
}

/** A labels answer: ready labels, withheld, or the end of the switch. */
function readLabels(v: Rec): boolean {
  if (Object.hasOwn(v, "withheld"))
    return keys(v, ["id", "op", "withheld"]) && oneOf(LIVE_AGENT_WITHHELD, v.withheld);
  if (Object.hasOwn(v, "ended")) return keys(v, ["id", "op", "ended"]) && v.ended === true;
  return (
    keys(v, [
      "id",
      "op",
      "t",
      "app",
      "window",
      "windows",
      "document",
      "edited",
      "focused",
      "focusMark",
      "ready",
      "complete",
      "items",
    ]) &&
    num(v.t, 0, MAX_T) &&
    readFrontApp(v.app) &&
    readWindow(v.window) &&
    int(v.windows, 0, 1000) &&
    label(v.document, LIVE_AGENT_MAX_LABEL_DOCUMENT, true) &&
    (v.edited === null || bool(v.edited)) &&
    readFocused(v.focused) &&
    int(v.focusMark, -1, LIVE_AGENT_MAX_LABEL_MARKS - 1) &&
    bool(v.ready) &&
    bool(v.complete) &&
    Array.isArray(v.items) &&
    v.items.length <= LIVE_AGENT_MAX_LABEL_ITEMS &&
    (v.ready === true || v.items.length === 0) &&
    (v.items as unknown[]).every(readLabelItem)
  );
}

function readReply(v: Rec): HelperReply | null {
  if (!int(v.id, 1, MAX_ID)) return null;
  if (Object.hasOwn(v, "error")) {
    return keys(v, ["id", "op", "error"]) &&
      (oneOf(LIVE_AGENT_HELPER_OPS, v.op) || oneOf(LIVE_AGENT_GESTURE_OPS, v.op)) &&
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
          // A newer helper may offer a capability this desktop does not know: it is dropped below,
          // never a reason to refuse the helper.
          (v.capabilities as unknown[]).every(
            (c) => typeof c === "string" && /^[A-Za-z]{1,64}$/.test(c),
          ) &&
          new Set(v.capabilities as unknown[]).size === (v.capabilities as unknown[]).length &&
          readPermissions(v.permissions) !== null
        );
      case "permissions":
        return keys(v, ["id", "op", "permissions"]) && readPermissions(v.permissions) !== null;
      case "listen":
        return keys(v, ["id", "op", "listening"]) && bool(v.listening);
      case "showInput":
        return keys(v, ["id", "op", "shown"]) && bool(v.shown);
      case "selectWindow":
        return keys(v, ["id", "op", "selected"]) && bool(v.selected);
      case "windowTargets":
        if (Object.hasOwn(v, "withheld"))
          return keys(v, ["id", "op", "withheld"]) && oneOf(LIVE_AGENT_WITHHELD, v.withheld);
        return (
          keys(v, ["id", "op", "windows", "persi", "reply"]) &&
          bool(v.persi) &&
          bool(v.reply) &&
          Array.isArray(v.windows) &&
          v.windows.length <= 12 &&
          v.windows.every(
            (entry: unknown) =>
              isRecord(entry) &&
              keys(entry, ["app", "windowId", "more"]) &&
              readFrontApp(entry.app) &&
              int(entry.windowId, 1, 2 ** 32 - 1) &&
              bool(entry.more),
          )
        );
      case "start":
        return keys(v, ["id", "op", "started"]) && bool(v.started);
      case "observe":
        return readObserve(v);
      case "facts":
        return readFacts(v);
      case "labels":
        return readLabels(v);
      case "act":
        return (
          keys(
            v,
            ["id", "op", "outcome", "t"],
            ["reason", "postT", "ackT", "effectT", "focusedTarget", "opened", "holder"],
          ) &&
          oneOf(ACT_OUTCOMES, v.outcome) &&
          num(v.t, 0, MAX_T) &&
          optional(v.reason, reason) &&
          optional(
            v.holder,
            (x) =>
              label(x, 100) && v.outcome === "refused" && v.reason === SECURE_INPUT_HELD_REASON,
          ) &&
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
          keys(v, ["id", "op", "changed", "t"], ["lost", "atTarget", "clickedTarget", "by"]) &&
          optional(v.by, (x) => oneOf(LIVE_AGENT_CHANGE_KINDS, x) && v.changed === true) &&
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
      case "recordable":
        return keys(v, ["id", "op", "on"]) && bool(v.on);
      case "textWindow":
      case "heard":
        return keys(v, ["id", "op", "visible"]) && bool(v.visible);
      case "speechKey":
      case "voicePlay":
      case "voiceStop":
        return keys(v, ["id", "op", "ok"]) && v.ok === true;
      case "cancel":
        return (
          keys(v, ["id", "op", "stopped", "released"], ["held"]) &&
          bool(v.stopped) &&
          bool(v.released) &&
          optional(v.held, heldList) &&
          !(v.held !== undefined && v.released === true)
        );
      case "apps":
        if (!int(v.generation, 0, MAX_ID)) return false;
        if (Object.hasOwn(v, "unchanged"))
          return keys(v, ["id", "op", "generation", "unchanged"]) && v.unchanged === true;
        return (
          keys(v, ["id", "op", "generation", "apps"]) &&
          Array.isArray(v.apps) &&
          v.apps.length <= LIVE_AGENT_MAX_APP_INDEX &&
          (v.apps as unknown[]).every(readAppEntry)
        );
      case "folders":
        return (
          keys(v, ["id", "op", "folders", "complete"]) &&
          bool(v.complete) &&
          Array.isArray(v.folders) &&
          v.folders.length <= LIVE_AGENT_MAX_FOLDER_RESULTS &&
          (v.folders as unknown[]).every(readFolderEntry)
        );
      case "hitTest":
        if (Object.hasOwn(v, "withheld"))
          return keys(v, ["id", "op", "withheld"]) && oneOf(LIVE_AGENT_WITHHELD, v.withheld);
        return (
          keys(v, ["id", "op", "bundleId", "role", "name", "inWindow"]) &&
          label(v.bundleId, 255, true) &&
          label(v.role, LIVE_AGENT_MAX_ROLE, true) &&
          label(v.name, LIVE_AGENT_MAX_ELEMENT_NAME, true) &&
          bool(v.inWindow)
        );
      default:
        return false;
    }
  })();
  if (!ok) return null;
  if (v.op === "hello")
    return {
      ...v,
      capabilities: (v.capabilities as string[]).filter(
        (c) =>
          oneOf(LIVE_AGENT_CAPABILITIES, c) ||
          oneOf(LIVE_AGENT_GESTURE_CAPABILITIES, c) ||
          oneOf(LIVE_AGENT_VOICE_CAPABILITIES, c),
      ),
    } as unknown as HelperReply;
  return v as unknown as HelperReply;
}

function readEvent(v: Rec): HelperEvent | null {
  const ok = (() => {
    switch (v.event) {
      case "practice":
        return (
          keys(v, ["event", "signal"]) &&
          (int(v.signal, 0, 100) ||
            oneOf(PRACTICE_PHASES, v.signal) ||
            practiceSaid(v.signal) !== null)
        );
      case "finishDictation":
        return keys(v, ["event", "utterance"]) && int(v.utterance, 1, MAX_ID);
      case "partial":
      case "final":
        return (
          keys(
            v,
            ["event", "utterance", "revision", "text"],
            v.event === "final"
              ? [
                  "audioEndMsAgo",
                  "end",
                  "turnStartMsAgo",
                  "firstSoundMsAgo",
                  "firstSentMsAgo",
                  "firstPartialMsAgo",
                  "speech",
                ]
              : [],
          ) &&
          optional(v.firstSentMsAgo, (x) => int(x, 0, 120_000)) &&
          optional(v.firstPartialMsAgo, (x) => int(x, 0, 120_000)) &&
          optional(v.speech, speechBackend) &&
          optional(v.turnStartMsAgo, (x) => int(x, 0, 120_000)) &&
          optional(v.firstSoundMsAgo, (x) => int(x, 0, 120_000)) &&
          optional(v.audioEndMsAgo, (x) => int(x, 0, 60_000)) &&
          optional(v.end, (x) => oneOf(LIVE_AGENT_UTTERANCE_ENDS, x)) &&
          int(v.utterance, 1, MAX_ID) &&
          int(v.revision, 1, MAX_ID) &&
          label(v.text, LIVE_AGENT_MAX_TEXT, true)
        );
      case "quiet":
        return (
          keys(v, ["event", "utterance", "revision"]) &&
          int(v.utterance, 1, MAX_ID) &&
          int(v.revision, 1, MAX_ID)
        );
      case "speechFallback":
        return (
          keys(v, ["event", "from", "reason"]) &&
          speechBackend(v.from) &&
          oneOf(LIVE_AGENT_SPEECH_FALLBACK_REASONS, v.reason)
        );
      case "speechKeyLost":
        return keys(v, ["event", "reason"]) && oneOf(LIVE_AGENT_SPEECH_KEY_LOST_REASONS, v.reason);
      case "voiceIn":
        return keys(v, ["event", "seq", "pcm"]) && int(v.seq, 1, MAX_ID) && isVoicePcm(v.pcm);
      case "voicePlaying":
        return keys(v, ["event", "on"]) && bool(v.on);
      case "mic":
        return keys(v, ["event", "state"]) && oneOf(["silent", "flowing"] as const, v.state);
      case "typed":
        return (
          keys(v, ["event", "text"]) && label(v.text, LIVE_AGENT_MAX_TEXT) && v.text.trim() !== ""
        );
      case "speaking":
      case "mute":
        return keys(v, ["event", "on"]) && bool(v.on);
      case "textWindow":
        return keys(v, ["event", "visible"]) && bool(v.visible);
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
  /**
   * POST a `LiveAgentRouteCheckRequest` on an explicit click: the connection or the vision check
   * of an OpenAI-compatible address. Answers a `LiveAgentRouteCheckResult`. No grant, no screen.
   */
  routeCheck: `${LIVE_AGENT_ROUTE_PREFIX}/route-check`,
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
  /**
   * GET `?session=`: Persi's own projects on this Mac, names and folder paths, for opening one by
   * name. Answered only on a live grant. Never sent to a model.
   */
  projects: `${LIVE_AGENT_ROUTE_PREFIX}/projects`,
  /**
   * POST, no body: a short-lived OpenAI client secret for real-time transcription, minted with
   * the speech key. Answers a `LiveAgentSpeechSecret`. Only while OpenAI speech is chosen and on.
   */
  speechSecret: `${LIVE_AGENT_ROUTE_PREFIX}/speech-secret`,
  /**
   * POST a `LiveAgentVoiceOpen` on a live grant, only while GPT-Live voice is chosen and on
   * (1953): opens one GPT-Live session and answers NDJSON `LiveAgentVoiceChunk` lines until it
   * ends. A refusal past the grant check (switch off, team rule, no key, consent, spend limit,
   * OpenAI) streams `fallback` then `end`, so the person sees why; the turn uses Apple.
   */
  voice: `${LIVE_AGENT_ROUTE_PREFIX}/voice`,
  /** POST a `LiveAgentVoiceSend` into an open voice session; answers `{ok: true}`. */
  voiceSend: `${LIVE_AGENT_ROUTE_PREFIX}/voice-send`,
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
  /** OpenAI refused the saved key (401 or 403) when listing models or minting a speech secret. */
  "key_rejected",
  /** The direct planner could not confirm access before the first frame. */
  "provider_auth",
  "provider_model",
  "provider_rate_limited",
  "provider_billing",
  "provider_overloaded",
  "provider_timeout",
  "provider_unavailable",
  /** OpenAI speech is chosen, but neither a speech key nor an OpenAI planner key is saved. */
  "no_speech_key",
  /** OpenAI could not mint a speech secret now: no answer in time, or an unexpected one. */
  "speech_unavailable",
  "internal",
] as const;
export type LiveAgentRouteError = (typeof LIVE_AGENT_ROUTE_ERRORS)[number];

export function parseRouteError(value: unknown): { readonly error: LiveAgentRouteError } | null {
  return isRecord(value) && keys(value, ["error"]) && oneOf(LIVE_AGENT_ROUTE_ERRORS, value.error)
    ? (value as { error: LiveAgentRouteError })
    : null;
}

/** What `LIVE_AGENT_ROUTES.speechSecret` answers. The secret is never logged or echoed. */
export interface LiveAgentSpeechSecret {
  readonly secret: string;
  /** When OpenAI stops accepting the secret for a new connection, in Unix milliseconds. */
  readonly expiresAtMs: number;
  readonly model: string;
}

/** The same bounds the helper's `speechKey` op takes: printable ASCII, no spaces. */
const SPEECH_SECRET = /^[\x21-\x7e]{1,512}$/;
const SPEECH_MODEL = /^[a-z0-9][a-z0-9.-]{0,63}$/;

export function parseSpeechSecret(value: unknown): LiveAgentSpeechSecret | null {
  return isRecord(value) &&
    keys(value, ["secret", "expiresAtMs", "model"]) &&
    typeof value.secret === "string" &&
    SPEECH_SECRET.test(value.secret) &&
    int(value.expiresAtMs, 1, MAX_T) &&
    typeof value.model === "string" &&
    SPEECH_MODEL.test(value.model)
    ? (value as unknown as LiveAgentSpeechSecret)
    : null;
}

// Config -------------------------------------------------------------------------------------

/** The lowest reasoning effort a preset accepts, for the quickest answer on a screen task. */
export type LiveAgentReasoningEffort = "none" | "low";

// Published standard input/output USD per million tokens. Terra, Astra, and Luna: official model
// pages checked December 19, 2026 (https://developers.openai.com/api/docs/models/), all take image
// input. Availability depends on the API account. Keep the pair in one patch: changing a model
// separately clears its prices and consent.
//
// `recommended` marks the preset the settings offer first. `retired` presets are no longer in the
// official catalog: they are not offered to a new setup, and a saved choice keeps its price.
// `effort` is the reasoning effort the planner asks for; null sends none. `imageRule` names the
// image token rule the spend meter may use for this preset (`LiveAgentSpend.patchImageTokens`);
// null keeps the ceiling for any model. `stepMs` is the measured median time of one planned step
// (request sent to answer done) on the t98 eval: the same 27 requests run twice per model, serial,
// on December 17, 2026 (Terra 93 steps, Astra 88); null when not measured.
export const LIVE_AGENT_VISION_MODELS = [
  {
    value: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    hint: "Everyday screen tasks",
    prices: { inputPerM: 1, outputPerM: 5 },
    recommended: true,
    retired: false,
    effort: "none",
    imageRule: "patch32",
    stepMs: 1722,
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
    imageRule: "patch32",
    stepMs: 1696,
  },
  {
    value: "gpt-6-luna",
    label: "GPT-6 Luna",
    hint: "Lowest-cost screen tasks",
    prices: { inputPerM: 0.1, outputPerM: 0.5 },
    recommended: false,
    retired: false,
    effort: "none",
    imageRule: "patch32",
    stepMs: null,
  },
  {
    value: "gpt-5.4-mini",
    label: "GPT-5.4 mini",
    hint: "Fast everyday guidance",
    prices: { inputPerM: 0.75, outputPerM: 4.5 },
    recommended: false,
    retired: true,
    effort: null,
    imageRule: null,
    stepMs: null,
  },
  {
    value: "gpt-5.4",
    label: "GPT-5.4",
    hint: "Detailed screen tasks",
    prices: { inputPerM: 2.5, outputPerM: 15 },
    recommended: false,
    retired: true,
    effort: null,
    imageRule: null,
    stepMs: null,
  },
] as const satisfies readonly {
  readonly value: string;
  readonly label: string;
  readonly hint: string;
  readonly prices: LiveAgentPrices;
  readonly recommended: boolean;
  readonly retired: boolean;
  readonly effort: LiveAgentReasoningEffort | null;
  readonly imageRule: "patch32" | null;
  readonly stepMs: number | null;
}[];

/**
 * t98: of measured step times, the id that is clearly fastest: at least `FASTEST_MARGIN` quicker
 * than every other one. Null when two are that close, so a tie is never called fastest.
 */
export const FASTEST_MARGIN = 0.1;
export function clearlyFastest(times: ReadonlyArray<readonly [string, number]>): string | null {
  const sorted = [...times].sort((a, b) => a[1] - b[1]);
  const [first, second] = sorted;
  if (first === undefined) return null;
  return second === undefined || first[1] <= second[1] * (1 - FASTEST_MARGIN) ? first[0] : null;
}

/** t98: the offered preset marked Fastest; null today, as Terra and Astra measured the same. */
export const FASTEST_VISION_MODEL: string | null = clearlyFastest(
  LIVE_AGENT_VISION_MODELS.flatMap((preset) =>
    !preset.retired && preset.stepMs !== null ? [[preset.value, preset.stepMs] as const] : [],
  ),
);

/** t98: the phrase that shows a measured step time; `{seconds}` comes from `stepSeconds`. */
export const STEP_TIME_PHRASE = "About {seconds} s a step in testing.";

/** t98: a measured step time in seconds with one decimal, as in "1.6". */
export function stepSeconds(ms: number): string {
  return (Math.round(ms / 100) / 10).toFixed(1);
}

/**
 * The reviewed preset this config uses at its published prices, or null: another provider, a
 * typed model or hand-entered prices. Only such a preset has a per-model image token rule.
 */
export function reviewedVisionPreset(
  config: Pick<LiveAgentConfig, "provider" | "model" | "prices">,
): (typeof LIVE_AGENT_VISION_MODELS)[number] | null {
  if (config.provider !== "openai" || config.prices === null) return null;
  const preset = LIVE_AGENT_VISION_MODELS.find((entry) => entry.value === config.model);
  if (preset === undefined || preset.retired || preset.imageRule === null) return null;
  return preset.prices.inputPerM === config.prices.inputPerM &&
    preset.prices.outputPerM === config.prices.outputPerM
    ? preset
    : null;
}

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
  /**
   * Companies that receive microphone audio, as the consent step named them. Only a consent step
   * that showed the audio sentence sends it; absent covers speech on this Mac only.
   */
  readonly audio?: readonly string[];
  /**
   * What the person agreed to share, as the consent step showed it. Optional on the wire, so an
   * older saved consent still loads; consent without it, or for another choice, covers nothing.
   */
  readonly share?: LiveAgentShare;
}

/** What GET answers. The key itself never leaves the server; `hasKey` says whether one is set. */
export interface LiveAgentConfig {
  readonly share: LiveAgentShare;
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
  /**
   * True when the saved file named Guide or Dry run, which now load as Act, and no change was
   * saved since: the settings page says so once. Optional on the wire; absent means false.
   */
  readonly modeChanged?: boolean;
  /** Required for a paid endpoint; a paid call without a known price is refused. */
  readonly prices: LiveAgentPrices | null;
  readonly decider: LiveAgentDecider;
  readonly mode: LiveAgentMode;
  readonly speak: boolean;
  /**
   * Where speech becomes text: absent or `apple` is the recognizer on this Mac. Any other value
   * is an explicit choice; read it only through `speechBackendOf`, which maps a value this build
   * does not know to `apple`. Changing it ends grants, like the model address does.
   */
  readonly speechBackend?: string;
  /**
   * The GPT-Live model for `speechBackend: "openai-live"` (1953). Absent means
   * `LIVE_AGENT_LIVE_DEFAULT_MODEL`; read it only through `liveModelOf`, which maps a value this
   * build does not know to the default. Changing it moves no recipient, so consent stays.
   */
  readonly liveModel?: string;
  /**
   * Whether an OpenAI key for speech is saved apart from the planner's key. Optional on the wire;
   * a server that has no such key slot leaves it out.
   */
  readonly hasSpeechKey?: boolean;
  /**
   * Which saved OpenAI key pays for speech: its own (`speech`), the OpenAI key saved for the model
   * (`model`, also after the model moved to a plan) or the one saved for safety checks
   * (`decisions`). Absent when no saved key can pay. Optional on the wire; an older server leaves
   * it out, and then only `hasSpeechKey` and an OpenAI model key count.
   */
  readonly speechKeyFrom?: LiveAgentSpeechKeyFrom;
  /**
   * An OpenAI API key saved for an earlier OpenAI model is still kept while the model is another
   * one; it can pay for speech, so Settings shows it and lets the person remove it. Optional on
   * the wire; absent means none.
   */
  readonly hasEarlierOpenAIKey?: boolean;
  /**
   * Show the pill, labels, ink and request text in screen recordings and screen sharing. Off by
   * default. Optional on the wire; absent means off. It never changes what the model sees.
   */
  readonly showInRecordings?: boolean;
  /**
   * The separate text window: shown during a session, its font (a `LIVE_AGENT_TEXT_FONTS` design
   * or an installed family name) and size in points, and a counter that Reset raises so the Mac
   * puts the window back. Display only and optional on the wire; absent means the defaults.
   */
  readonly textWindow?: boolean;
  readonly textFont?: string;
  readonly textSize?: number;
  readonly textReset?: number;
  /**
   * Show what Persi Jarvis heard: the person's own words in the bar, the bubble and the text
   * window, for every speech choice. On by default; absent means on. Display only: consent, what
   * the planner gets and the logs are the same either way.
   */
  readonly showHeard?: boolean;
  readonly capUsd: number;
  readonly confirmSeconds: number;
  readonly shortcut: string;
  readonly consent: LiveAgentConsent | null;
  /**
   * The last vision check the server ran for an OpenAI-compatible address and model. Written only
   * by the server, never by a patch; it speaks only for that exact address and model
   * (`visionCheckFor`). Optional on the wire; absent means none was run.
   */
  readonly visionCheck?: LiveAgentVisionCheck;
}

/** Whether the model at an address read the test picture, and when that was checked. */
export interface LiveAgentVisionCheck {
  readonly baseUrl: string;
  readonly model: string;
  readonly ok: boolean;
  readonly atMs: number;
}

/** What PUT takes. `apiKey` is write-only: a string sets it, an empty string clears it. */
export type LiveAgentConfigPatch = {
  readonly share?: LiveAgentShare;
  /** Reject a stale draft before staging any key or replacing the user's model. */
  readonly expectedVersion?: number;
  /** Setup requires a matching server-side vision pass before any settings or key are written. */
  readonly requireVision?: true;
  readonly enabled?: boolean;
  readonly provider?: LiveAgentProvider;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly apiKey?: string;
  /** Write-only like `apiKey`: the OpenAI key used only for OpenAI Decisions checks. */
  readonly decisionsApiKey?: string;
  /** Write-only like `apiKey`: the OpenAI key used only for speech to text. */
  readonly speechApiKey?: string;
  readonly speechBackend?: string;
  /** Only a model this build offers (`LIVE_AGENT_LIVE_MODELS`). */
  readonly liveModel?: LiveAgentLiveModel;
  readonly prices?: LiveAgentPrices | null;
  readonly decider?: LiveAgentDecider;
  readonly mode?: LiveAgentMode;
  readonly speak?: boolean;
  readonly showInRecordings?: boolean;
  readonly textWindow?: boolean;
  readonly textFont?: string;
  readonly textSize?: number;
  readonly textReset?: number;
  readonly showHeard?: boolean;
  readonly capUsd?: number;
  readonly confirmSeconds?: number;
  readonly shortcut?: string;
  readonly consent?: LiveAgentConsent | null;
};

export const LIVE_AGENT_CAP_USD = { min: 0.1, max: 50, default: 2 } as const;
export const LIVE_AGENT_CONFIRM_SECONDS = { min: 3, max: 30, default: 8 } as const;
export const LIVE_AGENT_DEFAULT_SHORTCUT = "Control+Alt+H";
/** Text window font size in points: small to very large, for reading from across a room. */
export const LIVE_AGENT_TEXT_SIZE = { min: 12, max: 160, default: 22 } as const;
/** System designs the helper maps to fonts; any other value is an installed family name. */
export const LIVE_AGENT_TEXT_FONTS = ["system", "serif", "rounded", "monospaced"] as const;
export const LIVE_AGENT_TEXT_FONT_MAX = 64;

export const LIVE_AGENT_DEFAULT_CONFIG: LiveAgentConfig = {
  share: LIVE_AGENT_SHARE_SCREEN,
  version: 0,
  enabled: false,
  provider: "openai",
  model: "",
  baseUrl: "",
  hasKey: false,
  prices: null,
  // The default provider is OpenAI, so the default check is OpenAI Decisions (`defaultDecider`);
  // the first save settles it against the team rules.
  decider: "openai-decisions",
  mode: "act",
  speak: false,
  showInRecordings: false,
  textWindow: false,
  textFont: "system",
  textSize: LIVE_AGENT_TEXT_SIZE.default,
  textReset: 0,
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
    keys(value, ["recipients", "version"], ["audio", "share"]) &&
    recipientList(value.recipients) &&
    (value.recipients as unknown[]).length > 0 &&
    int(value.version, 1, MAX_ID) &&
    optional(value.audio, recipientList) &&
    optional(value.share, isLiveAgentShare));

export const isVisionCheck = (value: unknown): value is LiveAgentVisionCheck =>
  isRecord(value) &&
  keys(value, ["baseUrl", "model", "ok", "atMs"]) &&
  typeof value.baseUrl === "string" &&
  isAllowedBaseUrl(value.baseUrl) &&
  typeof value.model === "string" &&
  value.model !== "" &&
  MODEL.test(value.model) &&
  bool(value.ok) &&
  int(value.atMs, 0, Number.MAX_SAFE_INTEGER);

const CONFIG_CHECKS = {
  share: isLiveAgentShare,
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

/**
 * Settings that change only how the overlays look to others, never what is sent, to whom, or what
 * a grant covers. Optional on the wire: a file saved before one existed still reads.
 */
const DISPLAY_CHECKS = {
  showInRecordings: bool,
  textWindow: bool,
  textFont,
  textSize: (v: unknown) => int(v, LIVE_AGENT_TEXT_SIZE.min, LIVE_AGENT_TEXT_SIZE.max),
  textReset: (v: unknown) => int(v, 0, MAX_ID),
  showHeard: bool,
} as const satisfies Record<string, (value: unknown) => boolean>;

const DISPLAY_FIELDS = Object.keys(DISPLAY_CHECKS) as (keyof typeof DISPLAY_CHECKS)[];

/**
 * A speech backend id. Any short id parses, so a file written by a build that knows more
 * backends still loads here; `speechBackendOf` decides what this build does with it.
 */
const SPEECH_BACKEND = /^[a-z0-9][a-z0-9-]{0,39}$/;
const speechBackend = (v: unknown) => typeof v === "string" && SPEECH_BACKEND.test(v);
/**
 * A saved GPT-Live model id: any short model id loads, so a file from a build that offers another
 * model still reads here; `liveModelOf` decides what this build runs.
 */
const savedLiveModel = (v: unknown) =>
  typeof v === "string" && /^[a-z0-9][a-z0-9.-]{0,39}$/.test(v);
/** An absolute folder on this Mac, with no control characters. */
const speechModelFolder = (v: unknown) =>
  typeof v === "string" && v.length <= 1024 && /^\/[^\0-\x1f\x7f]+$/.test(v);

const fieldCheck = (field: string): ((value: unknown) => boolean) | undefined =>
  Object.hasOwn(CONFIG_CHECKS, field)
    ? CONFIG_CHECKS[field as keyof typeof CONFIG_CHECKS]
    : Object.hasOwn(DISPLAY_CHECKS, field)
      ? DISPLAY_CHECKS[field as keyof typeof DISPLAY_CHECKS]
      : undefined;

/** Where the saved OpenAI key that pays for speech was saved: speech, the model or the checks. */
export const LIVE_AGENT_SPEECH_KEY_FROM = ["speech", "model", "decisions"] as const;
export type LiveAgentSpeechKeyFrom = (typeof LIVE_AGENT_SPEECH_KEY_FROM)[number];

/**
 * The query a client adds to the config route to receive `speechKeyFrom` and
 * `hasEarlierOpenAIKey`. A client without it (an older desktop, whose parser refuses fields it
 * does not know) gets the config without them.
 */
export const LIVE_AGENT_CONFIG_KEY_SOURCES_QUERY = "keySources=1";

/** The config as a client that did not ask for key sources reads it. */
export function withoutKeySources(config: LiveAgentConfig): LiveAgentConfig {
  const { speechKeyFrom: _from, hasEarlierOpenAIKey: _earlier, ...rest } = config;
  return rest;
}

export function parseConfig(value: unknown): LiveAgentConfig | null {
  if (
    !isRecord(value) ||
    !keys(
      value,
      ["version", "hasKey", ...CONFIG_FIELDS],
      [
        "hasDecisionsKey",
        "hasSpeechKey",
        "speechKeyFrom",
        "hasEarlierOpenAIKey",
        "speechBackend",
        "liveModel",
        "modeChanged",
        "visionCheck",
        ...DISPLAY_FIELDS,
      ],
    )
  )
    return null;
  if (value.provider === "anthropic" && value.baseUrl !== "") return null;
  if (value.hasSpeechKey !== undefined && !bool(value.hasSpeechKey)) return null;
  if (
    value.speechKeyFrom !== undefined &&
    !LIVE_AGENT_SPEECH_KEY_FROM.includes(value.speechKeyFrom as LiveAgentSpeechKeyFrom)
  )
    return null;
  if (value.hasEarlierOpenAIKey !== undefined && !bool(value.hasEarlierOpenAIKey)) return null;
  if (!optional(value.speechBackend, speechBackend)) return null;
  if (!optional(value.liveModel, savedLiveModel)) return null;
  if (value.visionCheck !== undefined && !isVisionCheck(value.visionCheck)) return null;
  if (!int(value.version, 0, MAX_T) || !bool(value.hasKey)) return null;
  if (value.hasDecisionsKey !== undefined && !bool(value.hasDecisionsKey)) return null;
  if (value.modeChanged !== undefined && !bool(value.modeChanged)) return null;
  if (!DISPLAY_FIELDS.every((field) => optional(value[field], DISPLAY_CHECKS[field]))) return null;
  return CONFIG_FIELDS.every((field) => CONFIG_CHECKS[field](value[field]))
    ? (value as unknown as LiveAgentConfig)
    : null;
}

/** A PUT body: at least one known field; `version` and `hasKey` are the server's to set. */
export function parseConfigPatch(value: unknown): LiveAgentConfigPatch | null {
  if (!isRecord(value) || Object.keys(value).length === 0) return null;
  if (
    !keys(
      value,
      [],
      [
        ...CONFIG_FIELDS,
        ...DISPLAY_FIELDS,
        "apiKey",
        "decisionsApiKey",
        "speechApiKey",
        "speechBackend",
        "liveModel",
        "requireVision",
        "expectedVersion",
      ],
    )
  )
    return null;
  if (value.provider === "anthropic" && value.baseUrl !== undefined && value.baseUrl !== "")
    return null;
  for (const [field, item] of Object.entries(value)) {
    if (field === "expectedVersion") {
      if (!int(item, 0, MAX_T) || Object.keys(value).length === 1) return null;
    } else if (field === "requireVision") {
      if (item !== true || value.provider !== "openai-compatible" || !value.baseUrl || !value.model)
        return null;
    } else if (field === "apiKey" || field === "decisionsApiKey" || field === "speechApiKey") {
      if (typeof item !== "string" || !API_KEY.test(item)) return null;
    } else if (field === "speechBackend") {
      if (!speechBackend(item)) return null;
    } else if (field === "liveModel") {
      if (!oneOf(LIVE_AGENT_LIVE_MODELS, item)) return null;
    } else if (!fieldCheck(field)?.(item)) return null;
  }
  return value as LiveAgentConfigPatch;
}

/**
 * A patch that changes only display settings: it keeps the config version, so running grants and
 * a running session go on, and the desktop applies it to the helper's windows at once.
 */
export function isDisplayOnlyPatch(patch: LiveAgentConfigPatch): boolean {
  const fields = Object.keys(patch);
  return fields.length > 0 && fields.every((field) => (DISPLAY_FIELDS as string[]).includes(field));
}

/**
 * Whether a saved config differs from the one a session runs with in display settings alone (or
 * not at all), at the same version: the grant still holds, so the session goes on. Anything else,
 * or a value that cannot be compared, is a real change.
 */
export function onlyDisplayChanged(before: LiveAgentConfig, after: LiveAgentConfig): boolean {
  if (before.version !== after.version) return false;
  const ignored = new Set<string>([...DISPLAY_FIELDS, "modeChanged"]);
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...fields].every(
    (field) =>
      ignored.has(field) ||
      JSON.stringify(before[field as keyof LiveAgentConfig]) ===
        JSON.stringify(after[field as keyof LiveAgentConfig]),
  );
}

/** Offer the choice. Only an explicit selection and separate audio consent allow cloud speech. */
export const LIVE_AGENT_CLOUD_SPEECH: boolean = true;

/**
 * The local speech model is offered only while this is true and the helper has `localSpeech`.
 * It is set from a real download, hash check, load and transcription on a Mac, compared with the
 * recognizer on this Mac on the same generated speech; when false the choice is not shown and a
 * saved choice reads as `apple`.
 */
export const LIVE_AGENT_LOCAL_SPEECH: boolean = false;
/** The backend id of the local model, also the model id of the download. */
export const LIVE_AGENT_LOCAL_SPEECH_BACKEND = "parakeet-v3";

export const LIVE_AGENT_SPEECH_BACKENDS = [
  "apple",
  "openai-realtime",
  "parakeet-v3",
  "openai-live",
  "chatgpt-voice",
] as const;
export type LiveAgentSpeechBackend = (typeof LIVE_AGENT_SPEECH_BACKENDS)[number];

/** The OpenAI streaming transcription model and its published price per minute of audio sent. */
export const LIVE_AGENT_CLOUD_SPEECH_MODEL = "gpt-live-transcribe";
export const LIVE_AGENT_CLOUD_SPEECH_USD_PER_MINUTE = 0.017;

/**
 * GPT-Live voice for Persi Jarvis (1953): OpenAI hears the person and speaks the lines the planner
 * released; the planner still plans and acts. Offered only while this is true. It stays false
 * until the owner's live microphone check passes; while false the choice is not shown, cannot be
 * saved, and a saved choice reads as `apple`.
 */
export const LIVE_AGENT_LIVE_VOICE: boolean = false;
/** The backend id of GPT-Live voice. */
export const LIVE_AGENT_LIVE_VOICE_BACKEND = "openai-live";
/**
 * The GPT-Live models Persi Jarvis offers. 1.2 is the default and "Recommended": on the paid
 * measurement of December 18, 2026 it made 8 word errors in 188 against 15 for 1.1. The phone's
 * port keeps its own default (`GPT_LIVE_DEFAULT_MODEL`, 1.1).
 */
export const LIVE_AGENT_LIVE_MODELS = ["gpt-live-1.2", "gpt-live-1.1"] as const;
export type LiveAgentLiveModel = (typeof LIVE_AGENT_LIVE_MODELS)[number];
export const LIVE_AGENT_LIVE_DEFAULT_MODEL: LiveAgentLiveModel = "gpt-live-1.2";
/**
 * Published price of both models for audio, per minute while the session is open (silence
 * included), billed per second to the OpenAI API key. It counts toward the Jarvis session cap.
 */
export const LIVE_AGENT_LIVE_USD_PER_MINUTE = 0.05;
/** OpenAI charges at least this much of every started session, even one closed sooner. */
export const LIVE_AGENT_LIVE_MIN_SECONDS = 15;
/** The audio recipient consent names for GPT-Live. Consent naming only "OpenAI" never covers it. */
export const LIVE_AGENT_LIVE_AUDIO_RECIPIENT = "OpenAI GPT-Live";
/** The team rules provider id that turns GPT-Live off, for the phone and Persi Jarvis alike. */
export const LIVE_AGENT_LIVE_TEAM_RULE = "openaiLive";

/**
 * ChatGPT voice for Persi Jarvis (1953, route B): the person's own signed-in Codex CLI hears them
 * and speaks the lines the planner released, over WebRTC, on their ChatGPT plan. Never an API key.
 * Offered only while this is true; it stays false until the voice check passes end to end on this
 * Mac. While false the choice is not shown, cannot be saved, and a saved choice reads as `apple`.
 * Separate from `LIVE_AGENT_LIVE_VOICE`.
 */
export const LIVE_AGENT_PLAN_VOICE: boolean = false;
/** The backend id of ChatGPT voice. */
export const LIVE_AGENT_PLAN_VOICE_BACKEND = "chatgpt-voice";
/**
 * The audio recipient consent names for ChatGPT voice. Consent naming "OpenAI" or "OpenAI
 * GPT-Live" never covers it.
 */
export const LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT = "OpenAI ChatGPT voice";

/** The GPT-Live model this build runs for a config: the saved one when offered, else the default. */
export function liveModelOf(config: Pick<LiveAgentConfig, "liveModel"> | null): LiveAgentLiveModel {
  const saved = config?.liveModel;
  return oneOf(LIVE_AGENT_LIVE_MODELS, saved) ? saved : LIVE_AGENT_LIVE_DEFAULT_MODEL;
}

/**
 * The speech backend this build runs for a config. The one reader of `speechBackend`: an absent
 * value, one this build does not know, or a cloud choice while the cloud route is switched off
 * all mean the recognizer on this Mac.
 */
export function speechBackendOf(
  config: Pick<LiveAgentConfig, "speechBackend"> | null,
  cloud: boolean = LIVE_AGENT_CLOUD_SPEECH,
  /** Whether the local model can run here: `LIVE_AGENT_LOCAL_SPEECH` and the helper's `localSpeech`. */
  local: boolean = false,
  /** Whether GPT-Live voice is offered: `LIVE_AGENT_LIVE_VOICE` (and, on the desktop, `liveVoice`). */
  live: boolean = LIVE_AGENT_LIVE_VOICE,
  /** Whether ChatGPT voice is offered: `LIVE_AGENT_PLAN_VOICE`. */
  plan: boolean = LIVE_AGENT_PLAN_VOICE,
): LiveAgentSpeechBackend {
  if (cloud && config?.speechBackend === "openai-realtime") return "openai-realtime";
  if (live && config?.speechBackend === LIVE_AGENT_LIVE_VOICE_BACKEND) return "openai-live";
  if (plan && config?.speechBackend === LIVE_AGENT_PLAN_VOICE_BACKEND) return "chatgpt-voice";
  if (local && config?.speechBackend === LIVE_AGENT_LOCAL_SPEECH_BACKEND) return "parakeet-v3";
  return "apple";
}

/** Whether the overlays show in screen recordings and screen sharing; absent means off. */
export const showsInRecordings = (config: Pick<LiveAgentConfig, "showInRecordings"> | null) =>
  config?.showInRecordings === true;

/** Whether the person's own words show in the bar and the bubble; absent means on. */
export const showsHeard = (config: Pick<LiveAgentConfig, "showHeard"> | null) =>
  config?.showHeard !== false;

/** The text window settings the helper uses, with defaults for a config saved before they existed. */
export function textWindowOf(config: LiveAgentConfig | null): {
  readonly visible: boolean;
  readonly font: string;
  readonly size: number;
  readonly reset: number;
} {
  return {
    visible: config?.textWindow === true,
    font: config?.textFont ?? "system",
    size: config?.textSize ?? LIVE_AGENT_TEXT_SIZE.default,
    reset: config?.textReset ?? 0,
  };
}

/**
 * The consent on file names every current recipient, every company in `audio` that receives
 * microphone audio, the current sharing choice, and is for the current text.
 */
export function consentCovers(
  config: LiveAgentConfig,
  recipients: readonly string[],
  audio: readonly string[] = [],
): boolean {
  const given = config.consent;
  return (
    given !== null &&
    given.version === LIVE_AGENT_CONSENT_VERSION &&
    given.share !== undefined &&
    sameLiveAgentShare(given.share, config.share) &&
    recipients.length > 0 &&
    recipients.every((name) => given.recipients.includes(name)) &&
    audio.every((name) => (given.audio ?? []).includes(name))
  );
}

/**
 * Who receives microphone audio for this config: "OpenAI" with OpenAI transcription, "OpenAI
 * GPT-Live" with GPT-Live voice, "OpenAI ChatGPT voice" with ChatGPT voice, else nobody. The names
 * differ, so an agreement to one never covers another: both voices hear the whole open session
 * and get Persi's replies as text, and each is paid by someone else (a key, or the ChatGPT plan).
 */
export function speechAudioRecipients(
  config: Pick<LiveAgentConfig, "speechBackend"> | null,
  cloud: boolean = LIVE_AGENT_CLOUD_SPEECH,
  live: boolean = LIVE_AGENT_LIVE_VOICE,
  plan: boolean = LIVE_AGENT_PLAN_VOICE,
): readonly string[] {
  const backend = speechBackendOf(config, cloud, false, live, plan);
  return backend === "openai-realtime"
    ? ["OpenAI"]
    : backend === "openai-live"
      ? [LIVE_AGENT_LIVE_AUDIO_RECIPIENT]
      : backend === "chatgpt-voice"
        ? [LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT]
        : [];
}

/**
 * Whether a settings save may name this speech choice: the recognizer on this Mac always, any
 * other only while this build offers it. The config route and the store both ask, so no consent
 * given while a choice is off covers one that only works later.
 */
export function speechChoiceOffered(
  backend: string,
  offered: {
    readonly cloud: boolean;
    readonly local: boolean;
    readonly live: boolean;
    /** ChatGPT voice; absent is off. */
    readonly plan?: boolean;
  },
): boolean {
  return (
    backend === "apple" ||
    (offered.cloud && backend === "openai-realtime") ||
    (offered.local && backend === LIVE_AGENT_LOCAL_SPEECH_BACKEND) ||
    (offered.live && backend === LIVE_AGENT_LIVE_VOICE_BACKEND) ||
    (offered.plan === true && backend === LIVE_AGENT_PLAN_VOICE_BACKEND)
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
  readonly share: LiveAgentShare;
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
      "share",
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
    isLiveAgentShare(value.share) &&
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

/**
 * An earlier request of this panel session, so a follow-up such as "the other one" has context.
 * Kept in memory only, never on disk; untrusted text for the model.
 */
export interface LiveAgentRecentRequest {
  readonly request: string;
  readonly outcome: string;
  readonly said?: string;
}

/** Confirmed targets kept for follow-ups in one Persi Jarvis session: at most this many. */
export const LIVE_AGENT_FOLLOW_UP_MAX = 5;
/** A kept target is used for a follow-up only this long after it was confirmed. */
export const LIVE_AGENT_FOLLOW_UP_TTL_MS = 10 * 60_000;
/** The app name and the workspace label of a follow-up fact: one short line each. */
export const LIVE_AGENT_MAX_FOLLOW_UP_TEXT = 120;
export const LIVE_AGENT_FOLLOW_UP_SOURCES = ["focus", "recent"] as const;

/**
 * The window a follow-up ("open Chapter 3" after "open VS Code") continues in. It always names
 * the app already in this turn's picture, and the workspace only when its window is that picture:
 * nothing beyond the screen goes with it. `focus`: the person's front window; `recent`: the window
 * an earlier request of this session opened, `agoS` seconds ago. Untrusted text for the model.
 */
export interface LiveAgentFollowUpFact {
  readonly app: string;
  readonly workspace?: string;
  readonly source: (typeof LIVE_AGENT_FOLLOW_UP_SOURCES)[number];
  readonly agoS?: number;
}

/** No observation id: the server never needs one. Frame, elements and history are untrusted. */
export interface LiveAgentTurnRequest {
  /** User requested the fastest available plan speed during this task. Never persisted. */
  readonly boost?: true;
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
  /** Earlier requests of this panel session, oldest first. */
  readonly recent?: readonly LiveAgentRecentRequest[];
  /** The request continues in the window shown, picked by the follow-up rule. */
  readonly followUp?: LiveAgentFollowUpFact;
  /**
   * The t83 lines this Mac's helper can run now, from its hello. The planner is told to write
   * `drag`, `draw`, `handwrite`, `text`, `ink` or `place` only when they are listed here.
   */
  readonly gestures?: readonly LiveAgentTurnGesture[];
  /**
   * Drawing apps installed on this Mac, by name, sent only for a drawing request: where to draw
   * when no canvas is open. Untrusted names from the app index.
   */
  readonly drawingApps?: readonly string[];
}

/** The t83 abilities a turn may list; `hitTest` and `windowFrame` are desktop-only. */
export const LIVE_AGENT_TURN_GESTURES = [
  "drag",
  "draw",
  "inkText",
  "inkPath",
  "inkStay",
  "place",
] as const satisfies readonly (typeof LIVE_AGENT_GESTURE_CAPABILITIES)[number][];
export type LiveAgentTurnGesture = (typeof LIVE_AGENT_TURN_GESTURES)[number];
/** At most this many drawing app names go with one turn. */
export const LIVE_AGENT_MAX_DRAWING_APPS = 8;

function readRecent(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > LIVE_AGENT_MAX_RECENT) return false;
  return (value as unknown[]).every(
    (item) =>
      isRecord(item) &&
      keys(item, ["request", "outcome"], ["said"]) &&
      label(item.request, LIVE_AGENT_MAX_RECENT_TEXT) &&
      label(item.outcome, LIVE_AGENT_MAX_RECENT_TEXT) &&
      optional(item.said, (x) => label(x, LIVE_AGENT_MAX_RECENT_TEXT)),
  );
}

function readFollowUp(value: unknown): boolean {
  return (
    isRecord(value) &&
    keys(value, ["app", "source"], ["workspace", "agoS"]) &&
    label(value.app, LIVE_AGENT_MAX_FOLLOW_UP_TEXT) &&
    optional(value.workspace, (x) => label(x, LIVE_AGENT_MAX_FOLLOW_UP_TEXT)) &&
    oneOf(LIVE_AGENT_FOLLOW_UP_SOURCES, value.source) &&
    optional(value.agoS, (x) => int(x, 0, LIVE_AGENT_FOLLOW_UP_TTL_MS / 1000))
  );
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
      ["feedback", "yielded", "recent", "followUp", "gestures", "drawingApps", "boost"],
    )
  )
    return null;
  const { session, turn, of, task, transcripts, speculative, frame, cursor, app, feedback } = value;
  if (value.boost !== undefined && value.boost !== true) return null;
  if (value.recent !== undefined && !readRecent(value.recent)) return null;
  if (value.followUp !== undefined && !readFollowUp(value.followUp)) return null;
  if (value.yielded !== undefined && value.yielded !== true) return null;
  if (
    value.gestures !== undefined &&
    !(
      Array.isArray(value.gestures) &&
      value.gestures.length <= LIVE_AGENT_TURN_GESTURES.length &&
      new Set(value.gestures as unknown[]).size === value.gestures.length &&
      (value.gestures as unknown[]).every((g) => oneOf(LIVE_AGENT_TURN_GESTURES, g))
    )
  )
    return null;
  if (
    value.drawingApps !== undefined &&
    !(
      Array.isArray(value.drawingApps) &&
      value.drawingApps.length <= LIVE_AGENT_MAX_DRAWING_APPS &&
      (value.drawingApps as unknown[]).every((name) => label(name, 80))
    )
  )
    return null;
  if (
    typeof session !== "string" ||
    !SESSION_ID.test(session) ||
    !int(of, 1, LIVE_AGENT_HARD_TURNS) ||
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
  "provider_billing",
  "provider_overloaded",
  "provider_model",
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

// GPT-Live voice (1953) ----------------------------------------------------------------------
//
// Helper (fd 3)            desktop                               server            OpenAI
// voiceIn {seq, pcm}  ->   voiceSend {m: "audio"}           ->   input_audio.append
// voicePlaying on/off ->   voiceSend {m: "mute" | "unmute"} ->   input_audio.mute / unmute
//                          voiceSend {m: "say"} (released)  ->   commentary.append
//                          voiceSend {m: "close"} (Stop)    ->   session.close
// voicePlay {seq,pcm} <-   chunk {t: "audio"}               <-   output_audio.delta (guarded)
//                          chunk {t: "line"}                <-   output_transcript.delta
//                          chunk {t: "transcript"}          <-   input_transcript.delta
// voiceStop {fallback} <-  chunk {t: "fallback"}            <-   refusal, limit, error
//
// The transcript is shown in the bubble and enters the existing turn entry; a turn starts only
// from the talk shortcut or the helper's own endpoint, never from GPT-Live. Only lines the planner
// released after the turn's effects are known go up as `say`, and never a line that reports a
// refusal, a failure, a blocked step or "nothing changed": this Mac speaks those. Reply audio
// plays only inside the window a released line opened, and GPT-Live may reword the line there;
// each line then gets a `line` verdict, and a line GPT-Live did not say is spoken by this Mac.

/** Every PCM chunk on both wires: 24 kHz mono PCM16 little endian. */
export const LIVE_AGENT_VOICE_SAMPLE_RATE = 24_000;
/** The helper's microphone frame: 20 ms, 960 bytes. */
export const LIVE_AGENT_VOICE_FRAME_MS = 20;
/** At most 200 ms of audio in one chunk, either way: 9,600 bytes, 12,800 base64 characters. */
export const LIVE_AGENT_VOICE_MAX_CHUNK_BYTES = 9_600;
const VOICE_MAX_PCM_BASE64 = Math.ceil(LIVE_AGENT_VOICE_MAX_CHUNK_BYTES / 3) * 4;
/** One NDJSON voice line or `voiceSend` body, with room for the largest chunk. */
export const LIVE_AGENT_VOICE_MAX_LINE = 16 * 1024;
/**
 * The helper reports `voicePlaying` off only after its queue stayed empty this long: OpenAI sends
 * no audio-done event on the WebSocket, and reply chunks arrive about 100 ms apart.
 */
export const LIVE_AGENT_VOICE_PLAY_HOLD_MS = 300;
/** The server closes a session after this long with no voiced frame; the next press reopens. */
export const LIVE_AGENT_VOICE_IDLE_SECONDS = 60;
/** A voice session id: the server's, never OpenAI's. */
const VOICE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Base64 of a non-empty whole number of PCM16 samples, within the chunk cap. */
export function isVoicePcm(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > VOICE_MAX_PCM_BASE64 ||
    value.length % 4 !== 0 ||
    !BASE64.test(value)
  )
    return false;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const bytes = (value.length / 4) * 3 - padding;
  return bytes > 0 && bytes % 2 === 0 && bytes <= LIVE_AGENT_VOICE_MAX_CHUNK_BYTES;
}

/**
 * Why GPT-Live cannot serve this turn. Each one sends the turn to the recognizer on this Mac and
 * the system voice, with a note; after `budget` nothing bills.
 */
export const LIVE_AGENT_VOICE_FALLBACK_REASONS = [
  /** `LIVE_AGENT_LIVE_VOICE` is off, or the helper lacks `liveVoice`. */
  "not_built",
  /** The team rule `openaiLive` (or the model rules) refuse GPT-Live. */
  "team_rules",
  /** No speech key and no OpenAI planner key is saved. */
  "no_key",
  /** OpenAI refused the key. */
  "key_rejected",
  /** The consent on file does not name "OpenAI GPT-Live". */
  "consent_required",
  /** The Jarvis session cap is reached, or the next minute would cross it. */
  "budget",
  /** Another voice session is open for this grant. */
  "busy",
  /** OpenAI could not be reached, or the socket dropped. */
  "unreachable",
  /** OpenAI refused the session start. */
  "refused",
  /** OpenAI answered something the port does not accept. */
  "invalid_response",
] as const;
export type LiveAgentVoiceFallbackReason = (typeof LIVE_AGENT_VOICE_FALLBACK_REASONS)[number];

/** Why a voice stream ended. `fallback` follows a `fallback` chunk. */
export const LIVE_AGENT_VOICE_END_REASONS = [
  /** The desktop sent `close` (Stop, the session ending). */
  "closed",
  /** `LIVE_AGENT_VOICE_IDLE_SECONDS` with no voiced frame. */
  "idle",
  "fallback",
  /** The grant ended or was revoked. */
  "revoked",
] as const;
export type LiveAgentVoiceEndReason = (typeof LIVE_AGENT_VOICE_END_REASONS)[number];

/** The `voice` route body. The model and key come from the saved config the grant pins. */
export interface LiveAgentVoiceOpen {
  /** The live grant id. */
  readonly session: string;
}

/** One NDJSON line of the `voice` stream, server to desktop. */
export type LiveAgentVoiceChunk =
  /** First line of a served session: its id for `voiceSend`, and the model it runs. */
  | { readonly t: "open"; readonly voice: string; readonly model: LiveAgentLiveModel }
  /**
   * What the person said in utterance `item` (1, 2, ... per voice session), the whole text so
   * far, not a delta. `final` once it settled (no new words for 900 ms): only a final enters the
   * turn entry, and only on a turn the shortcut or the helper's endpoint started.
   */
  | {
      readonly t: "transcript";
      readonly item: number;
      readonly text: string;
      readonly final: boolean;
    }
  /** Reply audio to forward as `voicePlay`, in `seq` order (1, 2, ...). */
  | { readonly t: "audio"; readonly seq: number; readonly pcm: string }
  /**
   * The verdict on released line `line` (the desktop's number from `say`): `spoken` once GPT-Live
   * said it, in its own words or Persi's, and its audio was sent; otherwise none of the rest of it
   * plays and this Mac speaks the exact line. Every line taken with `ok` gets one, before `end` at the latest.
   */
  | { readonly t: "line"; readonly line: number; readonly spoken: boolean }
  /** Cumulative billed seconds and dollars of this voice session, counted in the session cap. */
  | { readonly t: "spend"; readonly seconds: number; readonly usd: number }
  /** GPT-Live cannot serve this turn: send `voiceStop` with `fallback` and show the note. */
  | { readonly t: "fallback"; readonly reason: LiveAgentVoiceFallbackReason }
  /** Last line. The session is closed and bills nothing more. */
  | { readonly t: "end"; readonly reason: LiveAgentVoiceEndReason };

/** The `voiceSend` body, desktop to server, into the open session `voice`. */
export type LiveAgentVoiceSend = {
  readonly session: string;
  readonly voice: string;
} &
  /**
   * Microphone audio from helper `voiceIn` frames. The desktop keeps one `voiceSend` in flight
   * per voice session and joins the frames that queued meanwhile, in order, up to
   * `LIVE_AGENT_VOICE_MAX_CHUNK_BYTES`; `seq` is the desktop's own count (1, 2, ...), and the
   * server drops a `seq` not above the last one it took.
   */
  (
    | { readonly m: "audio"; readonly seq: number; readonly pcm: string }
    /** Reply audio started or stopped playing on the Mac (`voicePlaying`). */
    | { readonly m: "mute" }
    | { readonly m: "unmute" }
    /**
     * A line the planner released for utterance `item`, after the turn's effects are known, with
     * the desktop's own number for it (`line`, 1, 2, ... per voice session). The server answers
     * `not_found` when a later utterance superseded `item`; a refused command is never sent as
     * done. A line taken gets a `line` verdict later. The bubble text stays the record.
     */
    | { readonly m: "say"; readonly item: number; readonly line: number; readonly text: string }
    /** Stop: drop queued audio and send `session.close`. */
    | { readonly m: "close" }
  );

export function parseVoiceOpen(value: unknown): LiveAgentVoiceOpen | null {
  return isRecord(value) && keys(value, ["session"]) && label(value.session, 128)
    ? (value as unknown as LiveAgentVoiceOpen)
    : null;
}

function readVoiceChunk(v: unknown): LiveAgentVoiceChunk | null {
  if (!isRecord(v)) return null;
  const ok = (() => {
    switch (v.t) {
      case "open":
        return (
          keys(v, ["t", "voice", "model"]) &&
          typeof v.voice === "string" &&
          VOICE_ID.test(v.voice) &&
          oneOf(LIVE_AGENT_LIVE_MODELS, v.model)
        );
      case "transcript":
        return (
          keys(v, ["t", "item", "text", "final"]) &&
          int(v.item, 1, MAX_ID) &&
          label(v.text, LIVE_AGENT_MAX_TEXT, true) &&
          bool(v.final)
        );
      case "audio":
        return keys(v, ["t", "seq", "pcm"]) && int(v.seq, 1, MAX_ID) && isVoicePcm(v.pcm);
      case "line":
        return keys(v, ["t", "line", "spoken"]) && int(v.line, 1, MAX_ID) && bool(v.spoken);
      case "spend":
        return (
          keys(v, ["t", "seconds", "usd"]) &&
          num(v.seconds, 0, MAX_MS / 1000) &&
          num(v.usd, 0, 1000)
        );
      case "fallback":
        return keys(v, ["t", "reason"]) && oneOf(LIVE_AGENT_VOICE_FALLBACK_REASONS, v.reason);
      case "end":
        return keys(v, ["t", "reason"]) && oneOf(LIVE_AGENT_VOICE_END_REASONS, v.reason);
      default:
        return false;
    }
  })();
  return ok ? (v as LiveAgentVoiceChunk) : null;
}

/** One NDJSON line of the voice stream, without its newline. */
export function parseVoiceChunk(line: string): LiveAgentVoiceChunk | null {
  if (typeof line !== "string" || line.length > LIVE_AGENT_VOICE_MAX_LINE) return null;
  return readVoiceChunk(parseJson(line));
}

/** The newline-terminated line, or null when the chunk is invalid or would not fit the parser. */
export function encodeVoiceChunk(chunk: LiveAgentVoiceChunk): string | null {
  if (!readVoiceChunk(chunk)) return null;
  const line = JSON.stringify(chunk);
  return line.length > LIVE_AGENT_VOICE_MAX_LINE ? null : `${line}\n`;
}

export function parseVoiceSend(value: unknown): LiveAgentVoiceSend | null {
  if (
    !isRecord(value) ||
    !label(value.session, 128) ||
    typeof value.voice !== "string" ||
    !VOICE_ID.test(value.voice)
  )
    return null;
  const base = ["session", "voice", "m"];
  const ok = (() => {
    switch (value.m) {
      case "audio":
        return (
          keys(value, [...base, "seq", "pcm"]) && int(value.seq, 1, MAX_ID) && isVoicePcm(value.pcm)
        );
      case "say":
        return (
          keys(value, [...base, "item", "line", "text"]) &&
          int(value.item, 1, MAX_ID) &&
          int(value.line, 1, MAX_ID) &&
          label(value.text, LIVE_AGENT_MAX_SAY_TEXT) &&
          value.text.trim() !== ""
        );
      case "mute":
      case "unmute":
      case "close":
        return keys(value, base);
      default:
        return false;
    }
  })();
  return ok ? (value as unknown as LiveAgentVoiceSend) : null;
}

// Projects -----------------------------------------------------------------------------------

export const LIVE_AGENT_MAX_PROJECTS = 500;

/** One of Persi's projects on this Mac. The name is the person's; both fields stay local. */
export interface LiveAgentProject {
  readonly name: string;
  readonly path: string;
}

/** The body of a `projects` answer. A path that `isFolderPath` refuses fails the whole answer. */
export function parseProjectsResponse(
  value: unknown,
): { readonly projects: readonly LiveAgentProject[] } | null {
  if (
    !isRecord(value) ||
    !keys(value, ["projects"]) ||
    !Array.isArray(value.projects) ||
    value.projects.length > LIVE_AGENT_MAX_PROJECTS
  )
    return null;
  const ok = (value.projects as unknown[]).every(
    (item) =>
      isRecord(item) &&
      keys(item, ["name", "path"]) &&
      label(item.name, 200) &&
      typeof item.path === "string" &&
      isFolderPath(item.path),
  );
  return ok ? (value as { projects: readonly LiveAgentProject[] }) : null;
}

// Decide -------------------------------------------------------------------------------------

/** Risk only. The score is bound to this exact canonical command and target. */
export interface LiveAgentDecideRequest {
  readonly session: string;
  /** The canonical line of a click, type, press, drag or draw (`click 10 20`, `press #3`). */
  readonly command: string;
  readonly target: { readonly role: string; readonly name: string } | null;
  readonly app: string;
  readonly task: string;
}

/** Every verb `needsRiskScore` sends: a line the check refuses could never be scored. */
const SCORED_LINE = /^(?:click|double|type|press|drag|draw) /;

/** Whether `parseDecideRequest` accepts this line as its `command`: the shape and the length. */
export function isDecideCommandLine(line: string): boolean {
  return label(line, LIVE_AGENT_MAX_COMMAND_LINE) && SCORED_LINE.test(line);
}

export function parseDecideRequest(value: unknown): LiveAgentDecideRequest | null {
  if (!isRecord(value) || !keys(value, ["session", "command", "target", "app", "task"]))
    return null;
  const { target } = value;
  return typeof value.session === "string" &&
    SESSION_ID.test(value.session) &&
    typeof value.command === "string" &&
    isDecideCommandLine(value.command) &&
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
  /** The saved server's model did not read the test picture: it cannot plan from the screen. */
  "vision_failed",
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
// Permission probes use the same exclusive screen gate as starts.
export type LiveAgentBridgeError =
  | LiveAgentRouteError
  | (typeof LIVE_AGENT_BRIDGE_ERRORS)[number]
  | LiveAgentStartRefusal;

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
  "live_control_on",
  "project_call_on",
  "computer_action_on",
  "gate_busy",
  "not_macos",
  "rules_hold",
] as const;
export type LiveAgentStartRefusal = (typeof LIVE_AGENT_START_REFUSALS)[number];

/**
 * The refusals whose next step is in the setup window. The sidebar button, the talk shortcut and
 * the File menu all route these to setup; every other refusal is told as a notice.
 */
export const LIVE_AGENT_SETUP_REFUSALS: readonly string[] = [
  "disabled",
  "not_configured",
  "consent_required",
  "permissions",
] satisfies readonly LiveAgentStartRefusal[];

export type LiveAgentBridgeResult<T, E extends string = LiveAgentBridgeError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export interface LiveAgentPermissionReport {
  /** Development only. A private offline recording is available for the mic exercise. */
  readonly hasRehearsal?: boolean;
  /**
   * The helper has `speechBackup`: with OpenAI speech, Speech Recognition is only the backup.
   * Absent from an older helper, which still needs it to listen.
   */
  readonly speechBackup?: boolean;
  /**
   * What this Mac's System Settings calls the list behind `accessibility`: macOS 27 and later say
   * Device Control and Data Access, older macOS Accessibility. Absent from an older desktop.
   */
  readonly controlList?: "device_control" | "accessibility";
  readonly permissions: LiveAgentPermissions;
  /** For the configured mode. */
  readonly required: readonly LiveAgentPermissionName[];
  readonly ready: boolean;
  /** Modes the current grants allow. */
  readonly modes: readonly LiveAgentMode[];
}

export interface LiveAgentStartResult {
  readonly state: "started" | "focused";
  /** Only for `start({ input: true })`: whether the bar's text field now has the keyboard. */
  readonly input?: boolean;
}

/** What the desktop preload exposes to the settings UI. Only the desktop app on this Mac has it. */
export interface LiveAgentBridge {
  shareableApps?(): Promise<LiveAgentBridgeResult<readonly LiveAgentShareableApp[]>>;
  visionModels?(version: number): Promise<LiveAgentBridgeResult<readonly string[]>>;
  /** The connection or vision check of an OpenAI-compatible address. Absent on older desktops. */
  routeCheck?(
    request: LiveAgentRouteCheckRequest,
  ): Promise<LiveAgentBridgeResult<LiveAgentRouteCheckResult>>;
  /** Local registration state is never written to the server. */
  getConfig(): Promise<LiveAgentBridgeResult<LiveAgentConfig & { readonly shortcutTaken?: true }>>;
  saveConfig(patch: LiveAgentConfigPatch): Promise<LiveAgentBridgeResult<LiveAgentConfig>>;
  status(): Promise<LiveAgentBridgeResult<LiveAgentStatus>>;
  permissions(): Promise<LiveAgentBridgeResult<LiveAgentPermissionReport>>;
  /**
   * Starts or focuses a session. `listen` opens the bar and, when true, one microphone turn.
   * `input` (a "Show the bar" click) opens the bar's text field and gives it the keyboard; it
   * answers `{ state, input }` with whether the helper could, and holds replies until the next
   * request. Older desktops refuse it as `bad_request`. `reviewedVersion`: the setup or Settings
   * page must start the same screen choice the person reviewed.
   */
  start(
    options?:
      | { readonly listen?: boolean; readonly reviewedVersion?: number }
      | { readonly input: true; readonly card?: InputCard },
  ): Promise<
    LiveAgentBridgeResult<LiveAgentStartResult, LiveAgentStartRefusal | LiveAgentBridgeError>
  >;
}
