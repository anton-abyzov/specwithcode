/**
 * The Ask Persi turn loop. No Electron, no files and no timers of its own: the helper, the
 * server, the grant, the clocks and the timer are handed in, so every rule here runs in a plain
 * test.
 *
 * - One generation counter. Stop, takeover, a new request, a final that differs from the planned
 *   words, a broken stream and a disconnect each raise it, and every callback of an older
 *   generation does nothing.
 * - A final or typed request first tries the instant grammar: no model and no network. In Guide
 *   an instant command posts nothing.
 * - A stable partial starts a speculative turn. Until the final arrives only ink may run; every
 *   other line waits at the head of the queue, and a final with other words drops it.
 * - Each turn: grant check, observe, stream the planner's lines, parse each newline-complete
 *   line, check the mode, assess it and start its risk score when it is parsed, then run the
 *   lines strictly in order. A hold or a confirmation at the head blocks everything behind it.
 * - Effects carry the observation id they were planned on, pointer actions fly first, nothing is
 *   ever retried, and a stale target is observed again and reported to the next turn as feedback.
 *   After an uncertain effect no more input runs for the request; the next turn may only look.
 * - Before a turn's first input, and before keys or text, a frame older than `RECHECK_AFTER_MS` is
 *   read again: a changed app, window or focus, or a pointer the person moved, stops the turn.
 *   After an approval pill the app, window and focus are always read again, whatever the age.
 * - `done` is said only once the result showed on screen; a rejected line gets a correction turn.
 *   Every step result goes into the request's ledger, and `#verdict` alone decides from it what
 *   may be said: after a refused, failed or uncertain step no success is spoken (H10).
 * - Guide moves past a shown step only on evidence at that step's target (M2).
 * - A task ends as done, simulated, asked, stopped, failed, unverified, budget or refused, within 6 turns
 *   and 120 s of its first plan; a replacement counts toward both.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Act ids only need to differ between loops on one helper.
import * as NodeCrypto from "node:crypto";

import {
  ActionClocks,
  type ActionKind,
  type ActionOutcome,
  type ClockRow,
} from "@specweave-studio/shared/liveAgent/clocks";
import {
  LineParser,
  allowedInMode,
  historyLine,
  parseCommandLine,
  type LineResult,
  type ParsedLine,
} from "@specweave-studio/shared/liveAgent/commandLines";
import {
  launchTarget,
  matchInstant,
  matchNamedControl,
  onlyLaunches,
  scrollRepeat,
  type InstantMatch,
} from "@specweave-studio/shared/liveAgent/instantCommands";
import { typingBudgetMs } from "@specweave-studio/shared/liveAgent/limits";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_MAX_HANDOFF_TEXT,
  LIVE_AGENT_MAX_HISTORY,
  LIVE_AGENT_MAX_TASK_MS,
  LIVE_AGENT_MAX_TRANSCRIPTS,
  LIVE_AGENT_MAX_TURNS,
  LIVE_AGENT_CONFIRM_TEXT_MAX,
  decisionScore,
  inkToWire,
  toSayText,
  type AgentCommand,
  type HelperEvent,
  type HistoryOutcome,
  type InkCommand,
  type LiveAgentDecideRequest,
  type LiveAgentGrant,
  type LiveAgentHandoffQuery,
  type LiveAgentHandoffRequest,
  type LiveAgentHandoffStatus,
  type LiveAgentHistoryLine,
  type LiveAgentMode,
  type LiveAgentObserveYield,
  type LiveAgentState,
  type LiveAgentStreamChunk,
  type LiveAgentTurnRequest,
  type ObserveFrame,
  type ActOutcome,
  type HelperError,
  type ScreenElement,
  type WithheldReason,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  actionPrompt,
  describeAction,
  admitsSpeculative,
  assessCommand,
  couldBeKept,
  mergeRisk,
  scoreCounts,
  needsRiskScore,
  reachableElements,
  type Assessment,
  type SafetyContext,
  type SafetyFocus,
  type SafetyTarget,
} from "@specweave-studio/shared/liveAgent/safetyRules";
import {
  lessonCommand,
  stopPhrase,
  VoiceIntent,
  type VoiceAction,
} from "@specweave-studio/shared/liveAgent/voiceIntent";

import type { HelperRequestBody, ReplyFor } from "./LiveAgentPipe.ts";
import type { TurnResult } from "./LiveAgentServer.ts";

/** Where a hand-off goes; the panel names it next to the editable message. */
export const HANDOFF_DESTINATION = "Persi assistant";
/** How long a Guide step waits for the person to do what it showed. */
export const GUIDE_WAIT_MS = 10_000;
/** How long after an action the loop waits for the screen to change. */
export const CHANGE_WAIT_MS = 1_500;
export const HANDOFF_POLL_MS = 2_000;
export const HANDOFF_MAX_MS = 10 * 60_000;
/**
 * A frame older than this is read again before the turn's first input and before a key or text
 * goes in: the person may have clicked, typed or switched windows while the model was planning or
 * the pill was up, when the helper's takeover watch is off.
 */
export const RECHECK_AFTER_MS = 300;
/** An approval that arrives later than the pill's countdown plus this is treated as expired. */
export const CONFIRM_SLACK_MS = 500;
/** Said when a request ends without proof that its last step worked. */
export const UNSURE_TEXT = "I could not confirm that it worked. Check the screen.";
/** How long the loop waits before its one more look after the helper had no picture. */
export const NO_FRAME_RETRY_MS = 300;

export interface LoopHelper {
  readonly actOpen?: boolean;
  request<R extends Exclude<HelperRequestBody, { readonly op: "state" }>>(
    body: R,
  ): Promise<ReplyFor<R["op"]>>;
  notify(body: Extract<HelperRequestBody, { readonly op: "state" }>): boolean;
}

export interface LoopServer {
  turn(
    request: LiveAgentTurnRequest,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentStreamChunk) => void,
  ): Promise<TurnResult>;
  decide(request: LiveAgentDecideRequest, signal?: AbortSignal): Promise<unknown>;
  handoff(
    request: LiveAgentHandoffRequest,
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly value: LiveAgentHandoffStatus }
    | { readonly ok: false; readonly error?: string }
  >;
  handoffStatus(
    query: LiveAgentHandoffQuery,
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly value: LiveAgentHandoffStatus }
    | { readonly ok: false; readonly error?: string }
  >;
}

export interface LoopGrants {
  readonly grant: LiveAgentGrant | null;
  /** Asks this Mac's Persi service now; there is no cached answer (H5). */
  check(signal?: AbortSignal): Promise<boolean>;
}

/**
 * One line of the local timing log: numbers and verbs only, never text or coordinates. Each
 * request writes one `request` row (its first act's moments, as before) and then one `act` row
 * per real act it posted, numbered from 1, with that act's own fly, post, acknowledgement and
 * change times (M4). Action rows report their own proof, independent of later failures.
 */
export interface TimingRow extends ClockRow {
  readonly scope: "request" | "act";
  /** For an `act` row: which act of the request, from 1. */
  readonly act?: number;
  readonly verbs: readonly AgentCommand["verb"][];
  readonly turns: number;
}

export interface LoopDeps {
  readonly installedApp?: (name: string) => Promise<boolean>;
  readonly helper: LoopHelper;
  readonly server: LoopServer;
  readonly grants: LoopGrants;
  readonly speak: boolean;
  readonly confirmSeconds: number;
  /** Monotonic milliseconds. */
  readonly now: () => number;
  readonly after: (ms: number, run: () => void) => () => void;
  readonly record: (row: TimingRow) => void;
  /** The grant is gone: the session stops before the next effect. */
  readonly lost: () => void;
  /** The person picked another mode in the panel: a new grant is needed before any effect. */
  readonly modeChanged: (mode: LiveAgentMode) => void;
  /** A fresh hand-off id, `[A-Za-z0-9_-]{8,64}`. */
  readonly requestId: () => string;
}

interface Task {
  /** The request; a repeated lesson step takes the request it answered. */
  text: string;
  readonly transcripts: string[];
  /** The plan's `{utterance, revision}` while it rests on partial speech. */
  readonly bound: { readonly utterance: number; readonly revision: number } | null;
  speculative: boolean;
  readonly startedAt: number;
  turns: number;
  readonly history: LiveAgentHistoryLine[];
  feedback: string | undefined;
  clocks: ActionClocks | null;
  finalAt: number | null;
  readonly verbs: AgentCommand["verb"][];
  /** Each real act this request posted, with its own clocks (M4). */
  readonly acts: {
    readonly clocks: ActionClocks;
    readonly verb: AgentCommand["verb"];
    readonly step: number;
  }[];
  typedSinceFocus: boolean;
  typedSoFar: string;
  /** When the speech ended, by the helper's report, or when a typed request came; null if unknown. */
  audioEndAt: number | null;
  /** An effect was uncertain: no more input runs for this request, only looking and speaking. */
  inputClosed: boolean;
  /**
   * H10: what every step of this request came to, in order. `#verdict` reads only this to decide
   * what may be said: a refused, failed or uncertain step stays for the rest of the request, so
   * nothing after it can be spoken as a success. Posted input stays `unproven` until the screen
   * is seen to change after it.
   */
  readonly steps: StepResult[];
  /** Real input sent to the helper whose answer has not been handled yet (C4). */
  inFlight: number;
  finished: boolean;
  /** Held lines wait on this until the final promotes the plan, or their generation ends. */
  promoted: PromiseWithResolvers<void>;
  cancelDeadline: () => void;
  /**
   * A look may bring the app behind Persi forward at most once per request, and never after the
   * person took over or went back to Persi: their choice of window stands from then on.
   */
  yieldSpent: boolean;
}

interface Turn {
  readonly obs: ObserveFrame;
  readonly abort: AbortController;
  chain: Promise<void>;
  /** Nothing more of this turn runs; the next turn observes again. */
  halted: boolean;
  overLimit: boolean;
  acted: boolean;
  drew: boolean;
  guideMarked: boolean;
  said: boolean;
  done: boolean;
  /** The `done` line's summary; said only once the result is confirmed. */
  summary: string;
  /** `say` lines after this turn's input: a claim about the effect waits until it is seen. */
  held: string[];
  /** A model turn, not an instant command: its acts ask the server about the grant first. */
  planned: boolean;
  asked: boolean;
  /** A line was rejected: the turn never completes, and the next one gets the reason. */
  rejected: boolean;
  /** Generated locally from simulated commands, never the model's success claims. */
  readonly preview: string[];
  lostFrames: boolean;
  atTarget?: boolean;
  clickedTarget?: boolean | undefined;
  /** When the screen state this turn rests on was last read, on the desktop clock. */
  checkedAt: number;
  lastT: number;
  /**
   * Where keyboard focus is as far as this turn knows: the observation's, then what an earlier
   * line set. Null once a line may have moved it somewhere unknown.
   */
  focus: SafetyFocus | null;
  /** Last named field, even across a blur or a click on empty space. */
  lastFocus: SafetyTarget | null;
  /** The element an earlier line clicked or focused; `type` and `press` are judged against it. */
  focusHint: SafetyTarget | null;
  /** What this Guide turn said and drew, in order. */
  step: LessonLine[];
}

/** One line of a shown Guide step, kept so "repeat" and "back" can show it again. */
export type LessonLine =
  | { readonly kind: "say"; readonly text: string }
  | {
      readonly kind: "ink";
      readonly ink: InkCommand;
      /** The element a `point #N` named, found again by role and name on a new frame. */
      readonly element: { readonly role: string; readonly name: string } | null;
    };

interface LessonStep {
  /** The request the step answered; a repeated step continues that request. */
  readonly request: string;
  readonly lines: readonly LessonLine[];
  /** Where it was shown. */
  readonly view: StepView;
}

/** Lesson steps kept across requests in one Guide session. */
export const LESSON_MAX_STEPS = 20;

interface Item {
  readonly line: ParsedLine;
  readonly decision: Promise<number | null> | null;
}

/**
 * What the person hears when the helper gives no picture. Plain words, and never a step the person
 * must take for Persi: only `no_permission` names a permission, and only the helper says it.
 */
export const WITHHELD_TEXT: Readonly<Record<WithheldReason, string>> = {
  secure_input:
    "A password field is taking secure typing, so I can't look at the screen right now.",
  locked: "This Mac is locked.",
  persi_front: "Persi is in front, and I couldn't bring the app behind it forward.",
  denied_app: "That app is protected, so I don't look at it or act in it.",
  no_permission: "Persi isn't allowed to record the screen yet.",
  no_display: "I can't find a display to look at.",
  no_frame: "I couldn't get a picture of the screen just now. Ask me again in a moment.",
  stopped: "Stopped.",
};

/**
 * Said when Persi comes forward after the first look of a request. Only the request's first look
 * brings the app behind Persi forward; later the person chose Persi, and it is never taken away.
 */
export const PERSI_CHOSEN_TEXT = "You moved to Persi, so I stopped.";

const ONE_LINE = (text: string, max: number) => toSayText(text).slice(0, max);

/** The hand-off editor's first text: the person's request, within the helper's 2,000 units. */
function handoffSeed(request: string): string {
  return request.trim().slice(0, LIVE_AGENT_MAX_HANDOFF_TEXT);
}

/** Roles that take typed text; focusing one by Accessibility makes it the focused field. */
const TEXT_ROLE = /^(?:AXTextField|AXTextArea|AXComboBox|AXSearchField)$/;
/** Keys that move focus or submit, so the focus after them is unknown. */
const FOCUS_KEYS = new Set(["tab", "return", "enter", "space", "escape"]);
/**
 * Modifiers whose chords are shortcuts, not text: Ctrl+` or Cmd+J can open an editor's
 * terminal, so the focus after them is unknown too (H-02). Shift alone only changes a letter.
 */
const SHORTCUT_MODIFIERS = new Set(["cmd", "ctrl", "alt", "fn"]);

/** Hand-off status refusals that mean the grant it was sent on is gone. */
const HANDOFF_GONE: ReadonlySet<string> = new Set(["grant_expired", "grant_revoked"]);

/** Turn route refusals that mean the grant is gone, not that one answer failed. */
const LOST_GRANT: ReadonlySet<string> = new Set([
  "grant_expired",
  "grant_revoked",
  "rules_hold",
  "disabled",
  "forbidden",
  "unauthorized",
]);

function elementAt(elements: readonly ScreenElement[], x: number, y: number) {
  let best: ScreenElement | undefined;
  for (const element of elements) {
    if (x < element.x || y < element.y || x >= element.x + element.w || y >= element.y + element.h)
      continue;
    if (!best || element.w * element.h < best.w * best.h) best = element;
  }
  return best;
}

/** The pointer moved more than rounding between two reads of it. */
function moved(a: { x: number; y: number } | null, b: { x: number; y: number } | null): boolean {
  if (!a || !b) return a !== b;
  return Math.abs(a.x - b.x) > 2 || Math.abs(a.y - b.y) > 2;
}

/** The same focused element, as far as role, name and secure entry tell; both unknown counts. */
function sameFocus(a: SafetyFocus | null, b: SafetyFocus | null): boolean {
  if (!a || !b) return a === b;
  return a.role === b.role && a.name === b.name && a.isSecure === b.isSecure;
}

function centre(element: ScreenElement, frame: { width: number; height: number }) {
  const clamp = (value: number, size: number) => Math.min(size - 1, Math.max(0, value));
  return {
    x: clamp(Math.round(element.x + element.w / 2), frame.width),
    y: clamp(Math.round(element.y + element.h / 2), frame.height),
  };
}

/** The facts a Guide step can be checked against: app, window, focus and every element. */
function screenFacts(obs: ObserveFrame): string {
  return JSON.stringify([
    obs.app.pid,
    obs.window?.id ?? null,
    obs.focused ? [obs.focused.role, obs.focused.name] : null,
    obs.elements.map((element) => [
      element.role,
      element.name,
      element.x,
      element.y,
      element.w,
      element.h,
    ]),
  ]);
}

/** Where a step was shown: marks are drawn again only on the same window at the same size. */
interface StepView {
  readonly pid: number;
  readonly windowId: number | null;
  readonly width: number;
  readonly height: number;
}

function sameViewOf(view: StepView, obs: ObserveFrame): boolean {
  return (
    obs.app.pid === view.pid &&
    (obs.window?.id ?? null) === view.windowId &&
    obs.frame.width === view.width &&
    obs.frame.height === view.height
  );
}

function viewOf(obs: ObserveFrame): StepView {
  return {
    pid: obs.app.pid,
    windowId: obs.window?.id ?? null,
    width: obs.frame.width,
    height: obs.frame.height,
  };
}

/** A verified link may legitimately hand off to the default browser. */
function linkDestination(look: ObserveFrame): boolean {
  return /^(?:com\.apple\.safari(?:technologypreview)?|com\.google\.chrome(?:\.canary)?|com\.brave\.browser|org\.mozilla\.firefox|com\.microsoft\.edgemac|company\.thebrowser\.browser)$/i.test(
    look.app.bundleId,
  );
}

/** A new focus must identify only the most recent mark. A click needs an
 * independent consequence. A hover, the cursor position, or a mark that
 * was cleared is never a substitute for a click. */
export function lessonEvidence(
  lines: readonly LessonLine[],
  shown: ObserveFrame,
  look: ObserveFrame,
  changed: boolean,
  clickedTarget?: boolean,
  atTarget = false,
): "match" | "check" | "elsewhere" | "none" {
  const different = screenFacts(look) !== screenFacts(shown);
  if (!changed && !different && clickedTarget === undefined) return "none";
  const last = lines.findLast((line) => line.kind === "ink");
  if (!last || last.kind !== "ink" || last.ink.shape === "clear" || clickedTarget === false)
    return "elsewhere";
  const named = last.element;
  const sameOwner = look.app.pid === shown.app.pid && look.app.bundleId === shown.app.bundleId;
  if (!sameOwner)
    return clickedTarget && named?.role === "AXLink" && linkDestination(look)
      ? "match"
      : "elsewhere";
  if (clickedTarget && changed && atTarget) return "match";
  if (
    clickedTarget &&
    last.ink.shape === "pointElement" &&
    shown.window?.id !== look.window?.id &&
    expectedTransition({ verb: "pressElement", n: last.ink.n }, shown, look)
  )
    return "match";
  const sameView = sameViewOf(viewOf(shown), look);
  // A button can repaint the results instead of itself. A click and a
  // change in named content warrant a fresh visual check, never automatic
  // credit. A canvas-only repaint also needs that check. A changed
  // focus alone, reordering or a ticking clock cannot establish success.
  if (clickedTarget && changed && sameView) {
    const content = (obs: ObserveFrame) =>
      obs.elements
        .filter((e) => e.name.trim())
        .map((e) => JSON.stringify([e.role, e.name.replace(/\d+/gu, "#")]))
        .sort()
        .join("\n");
    if (!different || content(shown) !== content(look)) return "check";
  }
  const unverified = clickedTarget && sameView ? "none" : "elsewhere";
  if (!sameView || !named || !named.name || !look.focused || sameFocus(look.focused, shown.focused))
    return unverified;
  const matches = (e: { role: string; name: string }) =>
    e.role === named.role && e.name === named.name;
  const prior = shown.elements.filter(matches);
  const next = look.elements.filter(matches);
  if (
    shown.controlsComplete === false ||
    look.controlsComplete === false ||
    prior.length !== 1 ||
    next.length !== 1 ||
    !matches(look.focused)
  )
    return unverified;
  const a = prior[0]!,
    b = next[0]!;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h ? "match" : "elsewhere";
}

/** A different window proves only a transition the specific action can
 * produce. The rest of a multi-command transcript supplies no evidence. */
function expectedTransition(
  command: AgentCommand,
  before: ObserveFrame,
  look: ObserveFrame,
): boolean {
  const sameOwner = look.app.pid === before.app.pid && look.app.bundleId === before.app.bundleId;
  const target = targetOf(command, before)?.element;
  const hit = command.verb === "pressElement" || command.verb === "click";
  if (!sameOwner) return hit && target?.role === "AXLink" && linkDestination(look);
  if (look.window?.id === before.window?.id) return false;
  const key = command.verb === "press" ? command.keys.join("+").toLowerCase() : "";
  const label = hit
    ? (target?.name ?? "")
        .trim()
        .toLowerCase()
        .replace(/(?:…|\.\.\.)$/u, "")
    : "";
  const title = look.window?.title.trim().toLowerCase() ?? "";
  const appeared =
    !!look.window &&
    (before.window !== null || before.visibleWindows?.length === 0) &&
    before.visibleWindows?.includes(look.window.id) === false &&
    look.visibleWindows?.includes(look.window.id) === true;
  const closed =
    !!before.window &&
    (look.window !== null || look.visibleWindows?.length === 0) &&
    before.visibleWindows?.includes(before.window.id) === true &&
    look.visibleWindows?.includes(before.window.id) === false;
  if (key === "cmd+w" || key === "escape" || /^(?:close(?: window)?|cancel|dismiss)$/.test(label))
    return closed;
  if (label.length > 1 && label === title) return true;
  if (!appeared) return false;
  if (
    key === "cmd+n" ||
    /^(?:compose(?: mail| message)?|new(?: window| message| document| email)?)$/.test(label)
  )
    return /^(?:untitled|new (?:message|document|window|email)|compose|no subject)(?:\b|$)/i.test(
      title,
    );
  if (key === "cmd+o" || label === "open") return !title || /^open\b/.test(title);
  if (key === "cmd+s" || key === "cmd+shift+s" || /^(?:save|save as)$/.test(label))
    return !title || /^save\b/.test(title);
  if (key === "cmd+," || /^(settings|preferences)$/.test(label))
    return title === "general" || /\b(settings|preferences)\b/.test(title);
  if (label === "export") return /^export\b/.test(title);
  if (key === "cmd+p" || label === "print") return !title || /^print\b/.test(title);
  return hit && target?.role === "AXLink" && linkDestination(look);
}

/** Helper errors that answer an act before anything was posted. */
const NOT_POSTED_ERRORS: ReadonlySet<HelperError> = new Set([
  "bad_request",
  "guide_mode",
  "stale_observation",
  "unknown_observation",
]);
const NOT_POSTED_OUTCOMES: ReadonlySet<ActOutcome> = new Set(["refused", "stale_target"]);

/**
 * Helper refusals that end the request instead of a new plan: the helper's own safety rules said
 * no (a control nobody judged, a target it could not prove, a credential field), or the screen
 * changed between the steps of one gesture. Another plan on the same screen would only look for a
 * way around the refusal. `person_input` is not here: the next turn looks again, and the helper
 * still needs a new frame and 1.5 s of quiet before any act.
 */
const FINAL_REFUSALS: ReadonlySet<string> = new Set([
  "layout_windows",
  "unjudged_control",
  "unknown_target",
  "credential_field",
  "credential_paste",
  "cancelled",
  "target_changed",
  "changed_between_steps",
  "event_failed",
]);

/** What the person hears when the helper's refusal ends the request. */
function finalRefusalText(reason: string): string {
  switch (reason) {
    case "layout_windows":
      return "Keep one resizable window per app fully on this display. Bring one of them to the front and try again.";
    case "credential_field":
    case "credential_paste":
      return "That is a password or card field, so I stopped. Type it yourself.";
    case "unjudged_control":
    case "unknown_target":
      return "I couldn't be sure what that step would press, so I stopped.";
    default:
      return "The screen changed while I was acting, so I stopped. Check it and ask again.";
  }
}

/** Whether an act's answer proves that no input was posted. No answer proves nothing. */
function provenNotPosted(
  reply: { readonly error: HelperError } | { readonly outcome: ActOutcome } | null,
): boolean {
  if (!reply) return false;
  return "error" in reply
    ? NOT_POSTED_ERRORS.has(reply.error)
    : NOT_POSTED_OUTCOMES.has(reply.outcome);
}

/** Keys or text that land wherever keyboard focus is. */
function isKeyed(command: AgentCommand): boolean {
  return command.verb === "type" || command.verb === "press";
}

/** Where a pointer action lands, or null for keys, typing into focus and opening an app. */
function targetOf(command: AgentCommand, obs: ObserveFrame) {
  switch (command.verb) {
    case "move":
    case "click":
    case "scroll": {
      const element = elementAt(obs.elements, command.x, command.y);
      // The smallest element names the spot; any control around it may handle the click (C1).
      const reachable = reachableElements(obs.elements, command.x, command.y, element, "around");
      return { point: { x: command.x, y: command.y }, element, reachable };
    }
    case "pressElement":
    case "typeElement":
    case "focusElement": {
      const element = obs.elements.find((item) => item.n === command.n);
      if (!element) return null;
      const point = centre(element, obs.frame);
      // A press may fall back to a click at the centre: whatever is there, inside or around, is
      // reached. Focusing or typing into a field may click it: only what is inside counts (C1).
      const reachable = reachableElements(
        obs.elements,
        point.x,
        point.y,
        element,
        command.verb === "pressElement" ? "around" : "within",
      );
      return { point, element, reachable };
    }
    default:
      return null;
  }
}

/**
 * What one step of a request came to (H10). Only `proven` is a success; `unproven` becomes
 * `proven` when the screen is seen to change after it. The others never change.
 */
type StepResult = "unproven" | "proven" | "refused" | "failed" | "unknown";

export class LiveAgentLoop {
  readonly #deps: LoopDeps;
  readonly #voice: VoiceIntent;
  #generation = 0;
  #release: Promise<boolean> | null = null;
  /** Numbers each act request; the helper refuses an act id it already posted. */
  #actSeq = 0;
  /** Keeps ids from two loops on one helper apart. */
  readonly #actPrefix = NodeCrypto.randomBytes(6).toString("base64url");
  #task: Task | null = null;
  #turnAbort: AbortController | null = null;
  #mode: LiveAgentMode;
  /** The mode the person last picked in the panel; `#mode` follows once a grant allows it. */
  #requested: LiveAgentMode;
  #paused = false;
  #closed = false;
  #cancelTick: (() => void) | null = null;
  #lastScroll: { dy: number; atMs: number; view: StepView } | undefined;
  /**
   * The last risk check asked for. The service runs one check per session at a time (H7) and
   * answers a second one with nothing, so checks are asked one after another, never together.
   */
  #lastDecide: Promise<unknown> = Promise.resolve();
  /** When the speech of the final being handled ended, if the helper said; read by its request. */
  #finalAudioEnd: number | null = null;
  /** What an utterance's plans already used, so a revised plan never starts its budget again. */
  #spent: { utterance: number; startedAt: number; turns: number } | null = null;
  readonly #handoffs = new Set<() => void>();
  /**
   * A plan on partial speech that could not go on (no frame, a broken answer): dropped without a
   * word, and run again from the start when its final promotes it (H-10).
   */
  #retry: { readonly utterance: number; readonly revision: number } | null = null;
  /** The Guide lesson so far, and the step last shown; "repeat" and "back" move over it. */
  #lesson: LessonStep[] = [];
  #lessonAt = -1;

  constructor(
    deps: LoopDeps,
    mode: LiveAgentMode,
    voice = new VoiceIntent(),
    requested: LiveAgentMode = mode,
  ) {
    this.#deps = deps;
    this.#mode = mode;
    this.#requested = requested;
    this.#voice = voice;
  }

  get generation(): number {
    return this.#generation;
  }

  get mode(): LiveAgentMode {
    return this.#mode;
  }

  get busy(): boolean {
    return this.#task !== null;
  }

  get paused(): boolean {
    return this.#paused;
  }

  /** The mode the loop plans in: at most what the current grant and the person's choice allow. */
  setMode(mode: LiveAgentMode): void {
    if (mode === this.#mode) return;
    this.#lesson = [];
    this.#lessonAt = -1;
    // A task planned in one mode never runs its queued lines under another (C-02): a Guide or
    // Dry-run plan that became Act mid-turn would post real input its risk check never scored.
    if (this.#task) this.#stopTask();
    this.#mode = mode;
  }

  /** The session ended: nothing more runs, and no answer is spoken. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#cancelTick?.();
    for (const cancel of this.#handoffs) cancel();
    this.#handoffs.clear();
    this.#invalidate(false);
    const task = this.#task;
    if (task) this.#finish(task, "stopped");
  }

  // ---------------------------------------------------------------------------------------------
  // Events from the helper

  handle(event: HelperEvent): void {
    if (this.#closed) return;
    const now = this.#deps.now();
    switch (event.event) {
      case "partial":
        this.#voiceActions(this.#voice.onPartial(event.utterance, event.revision, event.text, now));
        this.#scheduleTick();
        return;
      case "finishDictation": {
        // A move to Finish changes both the cursor and the helper's input epoch. Never promote
        // the earlier view, even if the words stay identical. Keep the real takeover counters.
        const task = this.#task;
        if (task?.speculative && task.bound?.utterance === event.utterance) {
          this.#retry = task.bound;
          this.#invalidate(true);
          this.#discard(task);
        }
        return;
      }
      case "final":
        this.#finalAudioEnd = event.audioEndMsAgo === undefined ? null : now - event.audioEndMsAgo;
        try {
          this.#voiceActions(this.#voice.onFinal(event.utterance, event.revision, event.text, now));
        } finally {
          this.#finalAudioEnd = null;
        }
        return;
      case "typed": {
        // A typed request closes any open utterance first; it has no utterance of its own.
        this.#voiceActions(this.#voice.retire());
        if (stopPhrase(event.text) !== null) return this.#stopTask();
        void this.#request(event.text, null, null, null, now);
        return;
      }
      case "speaking":
        this.#voiceActions(this.#voice.onSpeaking(event.on, now));
        return;
      case "mute":
        this.#voiceActions(this.#voice.onMute(event.on));
        return;
      case "mode":
        // Compared with the last choice, not the applied mode: a second change while a new grant
        // is on its way must reach the session too.
        if (event.mode === this.#requested) return;
        this.#requested = event.mode;
        this.#stopTask();
        this.#deps.modeChanged(event.mode);
        return;
      case "takeover":
        this.#takeover();
        return;
      case "idle":
        this.#resume();
        return;
      case "permissions":
      case "stop":
        // The session owns both: a checklist change or the end of the session.
        return;
    }
  }

  #scheduleTick(): void {
    this.#cancelTick?.();
    this.#cancelTick = this.#deps.after(360, () => {
      this.#cancelTick = null;
      if (!this.#closed) this.#voiceActions(this.#voice.onTick(this.#deps.now()));
    });
  }

  #voiceActions(actions: readonly VoiceAction[]): void {
    for (const action of actions) {
      const task = this.#task;
      switch (action.type) {
        case "plan":
          void this.#request(
            action.text,
            { utterance: action.utterance, revision: action.revision },
            null,
            action.utterance,
          );
          break;
        case "drop":
          if (task?.speculative && this.#boundTo(task, action.utterance, action.revision)) {
            // A plan for words that were never final leaves no row.
            this.#invalidate(true);
            this.#discard(task);
          }
          break;
        case "promote":
          if (task?.speculative && this.#boundTo(task, action.utterance, action.revision)) {
            task.speculative = false;
            task.finalAt = this.#deps.now();
            task.audioEndAt = this.#finalAudioEnd;
            if (task.audioEndAt !== null) task.clocks?.markAt("audioEnd", task.audioEndAt);
            task.clocks?.mark("final");
            task.promoted.resolve();
          } else if (
            !task &&
            this.#retry?.utterance === action.utterance &&
            this.#retry.revision === action.revision
          ) {
            // The plan on partial speech was dropped quietly: the final words run from the start.
            void this.#request(action.text, null, null, action.utterance, this.#finalAudioEnd);
          }
          break;
        case "replace": {
          const inherit =
            task && this.#boundTo(task, action.utterance, action.planRevision) ? task : null;
          void this.#request(action.text, null, inherit, action.utterance, this.#finalAudioEnd);
          break;
        }
        case "run":
          void this.#request(action.text, null, null, action.utterance, this.#finalAudioEnd);
          break;
        case "stop":
          this.#stopTask();
          break;
      }
    }
  }

  #boundTo(task: Task, utterance: number, revision: number): boolean {
    return task.bound?.utterance === utterance && task.bound.revision === revision;
  }

  // ---------------------------------------------------------------------------------------------
  // Generations

  /** Every outstanding callback of the current generation becomes a no-op. */
  #invalidate(cancelHelper: boolean): number {
    this.#generation++;
    this.#turnAbort?.abort();
    this.#turnAbort = null;
    const task = this.#task;
    // A held line waits on the plan: let it unwind and find its generation gone. A plan that
    // still rests on partial speech keeps holding its next turn's lines.
    if (task) {
      const held = task.promoted;
      if (task.speculative) task.promoted = Promise.withResolvers<void>();
      held.resolve();
    }
    if (cancelHelper) {
      const mustDrain =
        this.#release !== null || this.#deps.helper.actOpen || (task?.inFlight ?? 0) > 0;
      const release = this.#deps.helper
        .request({ op: "cancel", generation: this.#generation })
        .then((reply) => !("error" in reply) && reply.stopped && reply.released)
        .catch(() => false);
      if (mustDrain) {
        this.#release = release;
        void release.then((ok) => {
          if (ok && this.#release === release) this.#release = null;
        });
      }
    }
    return this.#generation;
  }

  #stale(gen: number): boolean {
    return this.#closed || gen !== this.#generation;
  }

  #stopTask(): void {
    const task = this.#task;
    this.#retry = null;
    this.#invalidate(true);
    this.#paused = false;
    if (task) this.#finish(task, "stopped");
  }

  #takeover(): void {
    const task = this.#task;
    if (!task || task.finished) return;
    // Input on its way when the person took over may still land (a cancel can release a held
    // button and finish a click): the request goes on read-only, never repeating it (C4).
    if (task.inFlight > 0 || task.steps.includes("unproven")) {
      task.steps.push("unknown");
      task.inputClosed = true;
    }
    // The person is in charge now: no later look of this request pulls them out of Persi.
    task.yieldSpent = true;
    this.#paused = true;
    this.#invalidate(true);
    this.#state("paused");
  }

  #resume(): void {
    if (!this.#paused) return;
    this.#paused = false;
    const task = this.#task;
    if (!task || task.finished) return;
    // An instant command never calls a model: the person took over, so its effect is unknown.
    if (task.clocks?.kind === "instant") return this.#finish(task, "unverified");
    // Taken over while the first look was on its way: the request is matched against the instant
    // grammar again before any model hears it (H-12).
    if (task.clocks === null) {
      void this.#begin(task, this.#generation);
      return;
    }
    task.feedback =
      "The person used the mouse or keyboard. Look at the screen again before acting.";
    void this.#run(task, this.#generation, null);
  }

  // ---------------------------------------------------------------------------------------------
  // Requests and tasks

  /**
   * `utterance` is the speech the request comes from, null for typed text: plans of the same
   * utterance share one turn count and one deadline. `audioEndAt` is when its speech ended, or when
   * typed text came, null when unknown.
   */
  async #request(
    text: string,
    bound: { readonly utterance: number; readonly revision: number } | null,
    inherit: Task | null,
    utterance: number | null = null,
    audioEndAt: number | null = null,
  ): Promise<void> {
    const previous = this.#task;
    const gen = this.#invalidate(previous !== null || this.#deps.helper.actOpen === true);
    this.#paused = false;
    this.#retry = null;
    if (previous) this.#remember(previous);
    if (previous && previous !== inherit) this.#finish(previous, "stopped");
    else if (previous) this.#discard(previous);
    const now = this.#deps.now();
    const carried = utterance !== null && this.#spent?.utterance === utterance ? this.#spent : null;
    const task: Task = {
      text: text.trim(),
      transcripts: [...(inherit?.transcripts ?? []), text.trim()].slice(
        -LIVE_AGENT_MAX_TRANSCRIPTS,
      ),
      bound,
      speculative: bound !== null,
      startedAt: inherit?.startedAt ?? carried?.startedAt ?? now,
      turns: Math.max(inherit?.turns ?? 0, carried?.turns ?? 0),
      history: [...(inherit?.history ?? [])],
      feedback: undefined,
      clocks: null,
      finalAt: bound === null ? now : null,
      verbs: [],
      acts: [],
      typedSinceFocus: false,
      typedSoFar: "",
      audioEndAt: bound === null ? audioEndAt : null,
      inputClosed: false,
      steps: [],
      inFlight: 0,
      finished: false,
      promoted: Promise.withResolvers<void>(),
      cancelDeadline: () => undefined,
      yieldSpent: false,
    };
    if (!task.text) return;
    this.#task = task;
    const left = LIVE_AGENT_MAX_TASK_MS - (now - task.startedAt);
    const cancel = this.#deps.after(Math.max(0, left), () => {
      if (this.#task !== task || task.finished) return;
      this.#invalidate(true);
      this.#budget(task);
    });
    task.cancelDeadline = cancel;
    this.#state("thinking", task.text);

    // A replacement must observe after the cancelled input has drained. A
    // speculative turn, animation or idle cancellation alone adds no delay.
    if (this.#release) {
      const released = await this.#release;
      if (this.#stale(gen) || task.finished) return;
      if (!released) return this.#finish(task, "unverified");
    }
    await this.#begin(task, gen);
  }

  /** The first look, the instant grammar and the lesson words, then the planner. */
  async #begin(task: Task, gen: number): Promise<void> {
    const lesson = this.#mode === "guide" ? lessonCommand(task.text) : null;
    if (lesson && !task.speculative) return this.#lessonStep(task, lesson, gen);
    let first: ObserveFrame | null = null;
    if (!task.speculative) {
      // A request that only opens an app or a site may look past Persi and a protected app: it
      // types and clicks nothing there. Any other request looks past Persi only.
      first = await this.#observe(task, gen, onlyLaunches(task.text) ? "any" : "persi");
      if (!first || this.#stale(gen)) return;
      const candidate = launchTarget(task.text);
      const installed = candidate ? await this.#deps.installedApp?.(candidate) : undefined;
      if (this.#stale(gen) || task.finished) return;
      const match = matchInstant(task.text, {
        ...(installed && candidate ? { installedApp: candidate } : {}),
        ...(installed === false && candidate ? { missingApp: candidate } : {}),
        pointer: first.cursor,
        frame: first.frame,
        ...(this.#lastScroll && first.window && sameViewOf(this.#lastScroll.view, first)
          ? { lastScroll: this.#lastScroll }
          : {}),
        nowMs: this.#deps.now(),
      });
      if (match) return this.#instant(task, match, first, gen);
      if (scrollRepeat(task.text)) {
        this.#lastScroll = undefined;
        this.#clocks(task, "instant");
        await this.#say("What should I repeat in this window?", gen).catch(() => null);
        if (!this.#stale(gen)) this.#finish(task, "asked");
        return;
      }
      // Right after the helper brought an app forward, the person never saw that window: a
      // named control there is the planner's to find, never pressed by name alone.
      if (
        (this.#mode !== "guide" || /^(?:please\s+)?find\s/i.test(task.text.trim())) &&
        !first.focusOnOtherDisplay &&
        first.yieldedFrom === undefined
      ) {
        const named = matchNamedControl(task.text, first.elements);
        // An omitted match may need a visual search, and two controls of one name need a look
        // at the screen: both go to the planner, which can see, instead of back to the person.
        if (named && named !== "ambiguous" && first.controlsComplete === true)
          return this.#instant(task, named, first, gen);
      }
    }
    this.#clocks(task, this.#mode === "guide" ? "guide" : "act");
    await this.#run(task, gen, first);
  }

  #clocks(task: Task, kind: ActionKind): void {
    // The final came before the kind was known: replay its moments into the clocks.
    task.clocks = new ActionClocks({ kind, clock: () => this.#deps.now() });
    if (task.audioEndAt !== null) task.clocks.markAt("audioEnd", task.audioEndAt);
    if (task.finalAt !== null) task.clocks.markAt("final", task.finalAt);
  }

  /** A plan of an utterance ends: the next plan of the same words carries on its budget. */
  #remember(task: Task): void {
    if (!task.bound) return;
    const before = this.#spent?.utterance === task.bound.utterance ? this.#spent.turns : 0;
    this.#spent = {
      utterance: task.bound.utterance,
      startedAt: task.startedAt,
      turns: Math.max(before, task.turns),
    };
  }

  async #run(task: Task, gen: number, first: ObserveFrame | null): Promise<void> {
    let observed = first;
    for (;;) {
      if (this.#stale(gen) || task.finished) return;
      if (
        task.turns >= LIVE_AGENT_MAX_TURNS ||
        this.#deps.now() - task.startedAt >= LIVE_AGENT_MAX_TASK_MS
      )
        return this.#budget(task);
      const next = await this.#turn(task, gen, observed);
      if (next === "end") return;
      // A Guide step's evidence look is the next turn's frame: no second capture.
      observed = next === "next" ? null : next;
    }
  }

  #budget(task: Task): void {
    if (this.#dropSpeculative(task)) return;
    this.#say(`I ran out of steps for this request.`).catch(() => undefined);
    this.#finish(task, "budget");
  }

  /**
   * A plan on partial speech hit a problem: it ends without a word, so nothing speaks over the
   * person, and its final runs the request again from the start (H-10). False for a final plan.
   */
  #dropSpeculative(task: Task): boolean {
    if (!task.speculative || !task.bound) return false;
    this.#retry = task.bound;
    this.#discard(task);
    this.#invalidate(false);
    return true;
  }

  /**
   * Before every capture and every effect, each one asking the service afresh (H5). A lost
   * grant, or an answer that cannot be had, stops the session.
   */
  async #grantOk(task: Task, gen: number): Promise<boolean> {
    const ok = await this.#deps.grants.check(undefined).catch(() => false);
    if (this.#stale(gen)) return false;
    if (ok) return true;
    this.#invalidate(false);
    this.#finish(task, "stopped");
    this.#deps.lost();
    return false;
  }

  /**
   * A full look, elements included. `yieldTo`, only on a request's first look after its final
   * words, lets the helper bring forward the app behind Persi (`persi`), or also past a protected
   * app (`any`, only for a request that just opens an app or a site). Any later look leaves Persi
   * in front when the person went there. A capture that came back empty gets one more look before
   * anything is said.
   */
  async #observe(
    task: Task,
    gen: number,
    yieldTo?: LiveAgentObserveYield,
  ): Promise<ObserveFrame | null> {
    // One yield per request, and none after a takeover: the second look never pulls the person
    // out of Persi again.
    let offered = task.yieldSpent ? undefined : yieldTo;
    if (offered) task.yieldSpent = true;
    let reply = await this.#look(task, gen, true, offered);
    if (reply !== "lost" && reply && "withheld" in reply && reply.withheld === "no_frame") {
      // A busy Mac sometimes has no picture for one look; the grant is still the gate.
      await new Promise<void>((resolve) => this.#deps.after(NO_FRAME_RETRY_MS, resolve));
      if (this.#stale(gen) || task.finished) return null;
      offered = undefined;
      reply = await this.#look(task, gen, true);
    }
    if (this.#stale(gen) || task.finished) return null;
    if (reply === "lost") return null;
    if (!reply || "error" in reply) {
      if (!this.#dropSpeculative(task)) this.#finish(task, "failed");
      return null;
    }
    if ("withheld" in reply) {
      if (reply.withheld !== "stopped" && this.#dropSpeculative(task)) return null;
      if (reply.withheld === "persi_front" && task.turns > 0 && this.#mode === "guide") {
        // The person went to Persi in the middle of a lesson: the step is unanswered, not refused.
        this.#finish(task, "asked");
        return null;
      }
      if (reply.withheld === "persi_front" && offered === undefined) {
        // The person went to Persi during the request: never pull the app back and act there.
        await this.#say(PERSI_CHOSEN_TEXT).catch(() => undefined);
        this.#finish(task, "stopped");
        return null;
      }
      // Never a request to switch apps: the helper already tried to look past Persi.
      await this.#say(WITHHELD_TEXT[reply.withheld]).catch(() => undefined);
      this.#finish(task, reply.withheld === "stopped" ? "stopped" : "refused");
      return null;
    }
    return reply;
  }

  /** One gated observe request; `lost` when the grant check ended the request. */
  async #look(task: Task, gen: number, elements: boolean, yieldTo?: LiveAgentObserveYield) {
    if (!(await this.#grantOk(task, gen))) return "lost" as const;
    const reply = await this.#deps.helper
      .request({ op: "observe", elements, ...(yieldTo ? { yield: yieldTo } : {}) })
      .catch(() => null);
    return this.#stale(gen) ? ("lost" as const) : reply;
  }

  #finish(task: Task, outcome: ActionOutcome): void {
    if (task.finished) return;
    task.finished = true;
    task.cancelDeadline();
    if (this.#task === task) {
      this.#task = null;
      // A stop on a pill or a dropped act must not leave the model writing and billing (M-07).
      this.#turnAbort?.abort();
      this.#turnAbort = null;
    }
    if (!task.clocks) this.#clocks(task, this.#mode === "guide" ? "guide" : "act");
    task.clocks!.finish(outcome);
    this.#deps.record({
      ...task.clocks!.row(),
      scope: "request",
      verbs: [...task.verbs],
      turns: task.turns,
    });
    task.acts.forEach((act, index) => {
      act.clocks.finish(task.steps[act.step] === "proven" ? "done" : "unverified");
      this.#deps.record({
        ...act.clocks.row(),
        scope: "act",
        act: index + 1,
        verbs: [act.verb],
        turns: task.turns,
      });
    });
    if (!this.#closed)
      this.#state(outcome === "done" ? "done" : outcome === "failed" ? "error" : "idle");
  }

  /** A speculative plan that never became the request: no row, no word. */
  #discard(task: Task): void {
    if (task.finished) return;
    this.#remember(task);
    task.finished = true;
    task.cancelDeadline();
    if (this.#task === task) this.#task = null;
  }

  #state(state: LiveAgentState, transcript?: string, label?: string): void {
    if (this.#closed) return;
    this.#deps.helper.notify({
      op: "state",
      state,
      ...(label ? { label: ONE_LINE(label, 110) } : {}),
      ...(transcript === undefined ? {} : { transcript: ONE_LINE(transcript, 2_000) }),
    });
  }

  #history(task: Task, line: LineResult, outcome: HistoryOutcome, reason?: string): void {
    task.history.push(historyLine(line, outcome, reason));
    if (task.history.length > LIVE_AGENT_MAX_HISTORY)
      task.history.splice(0, task.history.length - LIVE_AGENT_MAX_HISTORY);
  }

  #feedback(task: Task, text: string): void {
    task.feedback = task.feedback ? ONE_LINE(`${task.feedback} ${text}`, 2_000) : text;
  }

  // ---------------------------------------------------------------------------------------------
  // Instant commands: no model, no network

  async #instant(task: Task, match: InstantMatch, obs: ObserveFrame, gen: number): Promise<void> {
    this.#clocks(task, "instant");
    const results = match.lines.map((line): ParsedLine =>
      match.layout
        ? { kind: "command", command: match.layout, canonical: line, written: line, line }
        : {
            ...parseCommandLine(line, obs.frame, { elements: obs.elements.map(({ n }) => n) }),
            line,
          },
    );
    if (this.#mode === "guide" && results.some((r) => !allowedInMode(r, "guide").admit)) {
      await this.#say(
        "This session only points the way, so I didn't click or type anything.",
      ).catch(() => undefined);
      return this.#finish(task, "refused");
    }
    if (
      obs.focusOnOtherDisplay &&
      this.#mode !== "guide" &&
      !results.every(
        (r) => r.kind === "command" && (r.command.verb === "open" || r.command.verb === "visit"),
      )
    ) {
      // The focused window is on another display: the planner looks at what this one shows.
      this.#clocks(task, "act");
      return this.#run(task, gen, obs);
    }
    const turn: Turn = { ...this.#newTurn(obs), planned: false };
    for (const line of results) {
      if (this.#stale(gen) || task.finished || turn.halted) break;
      await this.#process(task, turn, { line, decision: null }, gen);
    }
    if (this.#stale(gen) || task.finished) return;
    if (this.#mode === "dry-run") return this.#preview(task, turn, gen);
    // For a local Find the visible pointer is the entire result. No input
    // steps are recorded, so an empty step list alone cannot prove success.
    if (results.some((line) => line.kind === "ink") && !turn.guideMarked) {
      await this.#say("I couldn’t find that control on the screen.", gen).catch(() => null);
      if (!this.#stale(gen) && !task.finished) this.#finish(task, "unverified");
      return;
    }
    if (turn.halted) {
      if (!turn.said) {
        const text = match.layout
          ? task.steps.includes("refused")
            ? "I can’t arrange those windows: one of them is protected or can’t be resized."
            : "The window changed before I could arrange it, so I stopped."
          : "I couldn’t complete that step in the window in front.";
        await this.#say(text, gen).catch(() => null);
        if (this.#stale(gen) || task.finished) return;
      }
      return this.#finish(task, task.steps.includes("unknown") ? "unverified" : "failed");
    }
    // Nothing visible changed (the end of a page, a pointer already there): not proven done.
    this.#finish(task, this.#verdict(task));
  }

  // ---------------------------------------------------------------------------------------------
  // Planner turns

  #newTurn(obs: ObserveFrame): Turn {
    return {
      obs,
      abort: new AbortController(),
      chain: Promise.resolve(),
      halted: false,
      overLimit: false,
      acted: false,
      drew: false,
      guideMarked: false,
      said: false,
      done: false,
      summary: "",
      held: [],
      planned: true,
      asked: false,
      rejected: false,
      preview: [],
      lostFrames: false,
      checkedAt: this.#deps.now() - (obs.ageMs ?? 0),
      lastT: obs.t,
      focus: obs.focused,
      lastFocus: obs.focused,
      focusHint: null,
      step: [],
    };
  }

  async #turn(
    task: Task,
    gen: number,
    first: ObserveFrame | null,
  ): Promise<"next" | "end" | ObserveFrame> {
    const obs = first ?? (await this.#observe(task, gen));
    if (!obs || this.#stale(gen)) return "end";
    const grant = this.#deps.grants.grant;
    if (!grant) {
      this.#finish(task, "stopped");
      return "end";
    }
    task.turns++;
    const turn = this.#newTurn(obs);
    this.#turnAbort = turn.abort;
    const parser = new LineParser(obs.frame, {
      grid: grant.grid,
      elements: obs.elements.map((element) => element.n),
    });
    const feedback = task.feedback;
    task.feedback = undefined;
    const request: LiveAgentTurnRequest = {
      session: grant.session,
      turn: task.turns,
      of: LIVE_AGENT_MAX_TURNS,
      mode: this.#mode,
      task: task.text,
      transcripts: task.transcripts,
      speculative: task.speculative,
      frame: {
        jpeg: obs.frame.jpeg,
        width: obs.frame.width,
        height: obs.frame.height,
        ageMs: obs.ageMs ?? 0,
      },
      cursor: obs.cursor,
      app: { name: obs.app.name },
      elements: obs.elements,
      history: task.history.slice(-LIVE_AGENT_MAX_HISTORY),
      ...(feedback ? { feedback } : {}),
      ...(obs.yieldedFrom !== undefined ? { yielded: true as const } : {}),
    };
    this.#state("thinking", task.text);
    const enqueue = (lines: readonly ParsedLine[]) => {
      for (const line of lines) this.#enqueue(task, turn, line, gen);
    };
    const result = await this.#deps.server.turn(request, turn.abort.signal, (chunk) => {
      if (this.#stale(gen) || turn.halted) return;
      if (chunk.t !== "text") return;
      enqueue(parser.push(chunk.v));
      if (parser.overLimit) {
        turn.overLimit = true;
        turn.abort.abort();
      }
    });
    if (this.#stale(gen)) return "end";
    const clean = result.ok && result.end.reason === "stop";
    // A cut-off last line never runs: only a clean stop releases it.
    enqueue(parser.end({ clean }));
    if (!clean && !turn.halted) {
      // Broken, refused, over budget or cut: nothing queued from this stream may run.
      this.#invalidate(true);
      if (!result.ok && LOST_GRANT.has(result.error)) {
        // The route refused the grant itself: the session stops before the next effect.
        this.#finish(task, "stopped");
        this.#deps.lost();
        return "end";
      }
      const reason = result.ok ? result.end.reason : result.error === "budget" ? "budget" : null;
      if (turn.overLimit) this.#feedback(task, "The last answer was too long.");
      if (this.#dropSpeculative(task)) return "end";
      const outcome: ActionOutcome =
        reason === "budget" ? "budget" : reason === "cancelled" ? "stopped" : "failed";
      await this.#say(
        outcome === "budget"
          ? "The spending cap for this session is reached."
          : `${LIVE_AGENT_NAME} lost the model's answer. Try again.`,
      ).catch(() => undefined);
      this.#finish(task, outcome);
      return "end";
    }
    await turn.chain;
    // A plan on partial speech never ends, speaks or waits for the learner before the final
    // promotes it (H-10): the person may still be talking, and the request may still change.
    while (task.speculative) {
      await task.promoted.promise;
      if (this.#stale(gen) || task.finished) return "end";
    }
    if (this.#stale(gen) || task.finished) return "end";
    if (this.#mode === "dry-run" && !turn.rejected) {
      await this.#preview(task, turn, gen);
      return "end";
    }
    // A hand-off ends the request, whatever else the turn stopped on (H-08).
    if (turn.asked) {
      this.#finish(task, "asked");
      return "end";
    }
    if (turn.halted) return "next";
    if (turn.rejected) {
      // The planner gets the reason and one more turn to correct itself; `done` beside a
      // rejected line is not a success, and the rejection stays in the ledger (H10). The turn
      // and time budget bound the corrections.
      return this.#stale(gen) || task.finished ? "end" : "next";
    }
    if (this.#mode === "guide" && (turn.drew || turn.said)) {
      // A step that was only shown or said is not done: `done` in Guide still waits for the
      // person, and the lesson moves on only on evidence at the step's target (M2).
      this.#keepStep(task, turn);
      return this.#awaitLesson(task, turn, turn.obs, turn.step, gen);
    }
    if (turn.done) {
      if (this.#stale(gen) || task.finished) return "end";
      await this.#conclude(task, turn, gen, turn.summary);
      return "end";
    }
    if (turn.acted) {
      await this.#sayHeld(task, turn, gen);
      return this.#stale(gen) || task.finished ? "end" : "next";
    }
    if (this.#mode !== "guide" && this.#verdict(task) !== "done") {
      // The request ends with a step that did not happen as planned: say so, never leave it
      // silent, and never with the planner's words.
      await this.#conclude(task, turn, gen, "");
      return "end";
    }
    await this.#sayHeld(task, turn, gen);
    if (!this.#stale(gen) && !task.finished) this.#finish(task, "asked");
    return "end";
  }

  /**
   * H10: the one decision about success, read only from the request's recorded step results.
   * `done` only when every step is proven; any refused, failed, uncertain or unproven step makes
   * it `unverified` for the rest of the request.
   */
  #verdict(task: Task): "done" | "unverified" {
    return task.steps.every((step) => step === "proven") ? "done" : "unverified";
  }

  /** Planner `say` lines held after input are spoken only on a `done` verdict (H10). */
  async #sayHeld(task: Task, turn: Turn, gen: number): Promise<void> {
    if (this.#verdict(task) !== "done") return;
    const held = turn.held.splice(0);
    for (const text of held) await this.#say(text, gen).catch(() => null);
  }

  /**
   * H10: the one place a request's spoken ending is chosen, from `#verdict`. Done: the held lines
   * and the summary. Anything else: only the doubt, and the task ends unverified.
   */
  async #conclude(task: Task, turn: Turn, gen: number, summary: string): Promise<void> {
    const outcome = this.#verdict(task);
    if (outcome === "done") {
      await this.#sayHeld(task, turn, gen);
      await this.#say(summary, gen).catch(() => null);
    } else await this.#say(UNSURE_TEXT, gen).catch(() => null);
    if (!this.#stale(gen) && !task.finished) this.#finish(task, outcome);
  }

  /** A simulation can describe a proposed action, never claim an effect. */
  async #preview(task: Task, turn: Turn, gen: number): Promise<void> {
    const refused = task.steps.includes("refused");
    const failed = task.steps.length > 0 || (turn.halted && !turn.asked);
    const outcome = refused ? "refused" : failed ? "failed" : "simulated";
    // Never pass through a planner's completion summary as proof. An
    // informational answer with no action is labelled as a suggestion.
    const suggestion = turn.held.join(" ").trim();
    const preview = turn.preview.length ? " I would " + turn.preview.join(", then ") + "." : "";
    const line = refused
      ? "Dry run refused a step. No action was taken." + preview
      : failed
        ? "I couldn't preview that step. No action was taken." + preview
        : turn.preview.length
          ? "I would " + turn.preview.join(", then ") + "."
          : suggestion
            ? "Dry run only. No action was taken. The model suggests “" + suggestion + "”"
            : "No actions to preview.";
    await this.#say(line, gen).catch(() => null);
    if (!this.#stale(gen)) this.#finish(task, outcome);
  }

  /** The sample time on the helper clock, with a new grant check before the wait. */
  async #settle(task: Task, turn: Turn, gen: number, timeoutMs: number): Promise<number | null> {
    if (!(await this.#grantOk(task, gen))) return null;
    const reply = await this.#deps.helper
      .request({ op: "waitChange", after: turn.lastT, timeoutMs })
      .catch(() => null);
    if (this.#stale(gen) || !reply || "error" in reply) return null;
    turn.lostFrames = reply.lost === true;
    turn.clickedTarget = reply.clickedTarget;
    turn.atTarget = reply.atTarget === true;
    return !turn.lostFrames && reply.changed && reply.t > turn.lastT ? reply.t : null;
  }

  /** Verify this input before another one may run. No later step can lend it a result. */
  async #prove(
    task: Task,
    turn: Turn,
    gen: number,
    command: AgentCommand,
    own: ActionClocks,
    postedAt: number,
    helperPost: number,
    dispatch: number,
    focused: boolean,
    opened: Pick<ObserveFrame["app"], "pid" | "bundleId"> | undefined,
  ): Promise<void> {
    const index = task.steps.push("unproven") - 1;
    turn.lastT = dispatch;
    turn.lostFrames = false;
    turn.atTarget = false;
    if (command.verb === "arrange" || command.verb === "visit") {
      // For a layout, native done means every AX frame was read back. For a page, native done
      // means the browser is frontmost. An unrelated pixel change cannot prove either.
      task.steps[index] = "proven";
      const verifiedAt = Math.min(this.#deps.now(), postedAt + (dispatch - helperPost));
      own.markAt("changed", verifiedAt);
      task.clocks?.markAt("changed", verifiedAt);
      return;
    }
    if (command.verb === "focusElement") {
      if (!focused) {
        task.inputClosed = true;
        return;
      }
      task.steps[index] = "proven";
      // An already focused field needs no visual change and gets no change time.
      return;
    }
    let at = command.verb === "move" ? null : await this.#settle(task, turn, gen, CHANGE_WAIT_MS);
    if (this.#stale(gen) || task.finished) return;
    if ((command.verb === "type" || command.verb === "typeElement") && !turn.atTarget) at = null;
    if (command.verb === "open" || command.verb === "move" || turn.lostFrames) {
      const look = await this.#peek(task, gen);
      const before = turn.obs;
      at = null;
      if (look && command.verb === "move") {
        // ScreenCaptureKit excludes the cursor. This position was read anew
        // by the helper after dispatch, even if the screen pixels stayed still.
        if (sameViewOf(viewOf(before), look) && look.cursor && !moved(look.cursor, command))
          at = helperPost + Math.max(0, this.#deps.now() - postedAt);
      } else if (look && look.t > dispatch) {
        const matched =
          command.verb === "open"
            ? opened !== undefined &&
              look.app.pid === opened.pid &&
              look.app.bundleId === opened.bundleId
            : expectedTransition(command, before, look);
        if (matched) at = look.t;
      }
    }
    if (this.#stale(gen) || task.finished) return;
    if (at === null) {
      task.inputClosed = true;
      return;
    }
    task.steps[index] = "proven";
    if (command.verb === "scroll" && command.dy !== 0 && turn.obs.window) {
      this.#lastScroll = { dy: command.dy, atMs: postedAt, view: viewOf(turn.obs) };
    }
    const changedAt = Math.min(this.#deps.now(), postedAt + (at - helperPost));
    own.markAt("changed", changedAt);
    task.clocks?.markAt("changed", changedAt);
  }

  /**
   * A short look for proof, gated like every capture. Null when no frame could be had; a missing
   * frame is not evidence either way.
   */
  async #peek(task: Task, gen: number): Promise<ObserveFrame | null> {
    if (!(await this.#grantOk(task, gen))) return null;
    // No yield: Persi in front now is the person's choice, and the look is no evidence then.
    const reply = await this.#deps.helper
      .request({ op: "observe", elements: false })
      .catch(() => null);
    if (this.#stale(gen) || task.finished) return null;
    if (reply && "withheld" in reply && reply.withheld === "stopped") {
      this.#finish(task, "stopped");
      return null;
    }
    if (!reply || "error" in reply || "withheld" in reply) return null;
    return reply;
  }

  /**
   * M2: after a Guide step was shown, waits for the person, then looks again. The lesson moves on
   * only when `lessonEvidence` finds the result at the step's target; the look is then the next
   * turn's frame. A change elsewhere shows the same step again and ends as asked; no change ends
   * as asked. The look happens even when the wait saw no change: a new app's window can appear
   * where the change wait cannot see it (R3-1).
   */
  async #awaitLesson(
    task: Task,
    turn: Turn,
    shown: ObserveFrame,
    lines: readonly LessonLine[],
    gen: number,
  ): Promise<"end" | ObserveFrame> {
    let changed = (await this.#settle(task, turn, gen, GUIDE_WAIT_MS)) !== null;
    if (this.#stale(gen) || task.finished) return "end";
    let look = await this.#observe(task, gen);
    if (!look || this.#stale(gen) || task.finished) return "end";
    let evidence = lessonEvidence(lines, shown, look, changed, turn.clickedTarget, turn.atTarget);
    if (evidence === "none" && turn.lostFrames && sameViewOf(viewOf(shown), look)) {
      // Planning and speech can outlast the idle lease. Restore the mark
      // on this freshly authorized, unchanged view and wait once more.
      const marks = lines.filter((line) => line.kind === "ink");
      turn.lastT = Math.max(look.t, await this.#showLines(marks, viewOf(shown), look, gen));
      if (this.#stale(gen) || task.finished) return "end";
      const baseline = look;
      changed = (await this.#settle(task, turn, gen, GUIDE_WAIT_MS)) !== null;
      if (this.#stale(gen) || task.finished) return "end";
      look = await this.#observe(task, gen);
      if (!look || this.#stale(gen) || task.finished) return "end";
      evidence = lessonEvidence(lines, baseline, look, changed, turn.clickedTarget, turn.atTarget);
    }
    if (evidence === "none") {
      this.#finish(task, "asked");
      return "end";
    }
    if (evidence === "check") {
      this.#feedback(
        task,
        "The learner clicked the marked control. Check the visible result before continuing. Other changes may be unrelated. Mark the step again if it is incomplete.",
      );
      return look;
    }
    if (evidence === "elsewhere" && lines.every((line) => line.kind !== "ink")) {
      // A spoken-only instruction has no mark. Ask for a visual check
      // on this new frame without claiming the person completed it.
      this.#feedback(
        task,
        "Check the last spoken step against the screen. The change may be unrelated. Mark the target if the step is incomplete.",
      );
      return look;
    }
    if (evidence === "elsewhere") {
      await this.#say("That doesn't look like this step yet. Here it is again.", gen).catch(
        () => null,
      );
      if (this.#stale(gen) || task.finished) return "end";
      await this.#showLines(lines, viewOf(shown), look, gen);
      if (!this.#stale(gen) && !task.finished) this.#finish(task, "asked");
      return "end";
    }
    task.clocks?.mark("changed");
    this.#feedback(
      task,
      "The learner did the last step at its target. Check the result on the screen before the next step.",
    );
    return look;
  }

  #enqueue(task: Task, turn: Turn, line: ParsedLine, gen: number): void {
    // The risk score starts as soon as the line is parsed, so it is ready at the head.
    let decision: Promise<number | null> | null = null;
    // Keys and text are scored when they are about to run, against the focus they land on
    // (M-05); a pointer target is known from the frame, so its score starts now.
    if (
      line.kind === "command" &&
      !isKeyed(line.command) &&
      allowedInMode(line, this.#mode).admit
    ) {
      const target = targetOf(line.command, turn.obs)?.element;
      decision = this.#decide(
        task,
        turn,
        line,
        target ? { role: target.role, name: target.name } : null,
      );
    }
    const item: Item = { line, decision };
    turn.chain = turn.chain.then(() => this.#process(task, turn, item, gen));
  }

  /** The risk score for a line, or null when no check is on or the line needs none. */
  #decide(
    task: Task,
    turn: Turn,
    line: Extract<ParsedLine, { kind: "command" }>,
    target: SafetyTarget | null,
  ): Promise<number | null> | null {
    const grant = this.#deps.grants.grant;
    if (!grant || grant.decider === "off" || !needsRiskScore(line.command)) return null;
    const request: LiveAgentDecideRequest = {
      session: grant.session,
      command: line.canonical,
      target: target ? { role: target.role, name: target.name } : null,
      app: turn.obs.app.name,
      task: task.text,
    };
    const signal = turn.abort.signal;
    const asked = this.#lastDecide
      .catch(() => undefined)
      .then(() => (signal.aborted ? null : this.#deps.server.decide(request, signal)))
      .then((answer) => decisionScore(request, answer))
      .catch(() => null);
    this.#lastDecide = asked;
    return asked;
  }

  async #process(task: Task, turn: Turn, item: Item, gen: number): Promise<void> {
    if (this.#stale(gen) || turn.halted || task.finished) return;
    const line = item.line;
    if (task.speculative && !admitsSpeculative(line)) {
      // The head waits for the end of speech, and everything behind it waits too.
      await task.promoted.promise;
      if (this.#stale(gen) || turn.halted || task.finished || task.speculative) return;
    }
    const admission = allowedInMode(line, this.#mode);
    if (!admission.admit) {
      this.#history(task, line, line.kind === "reject" ? "rejected" : "refused", admission.reason);
      if (line.kind === "reject") {
        turn.rejected = true;
        task.steps.push("refused");
        this.#feedback(task, `A line was rejected: ${ONE_LINE(admission.reason, 200)}.`);
      }
      return;
    }
    switch (line.kind) {
      case "prose":
      case "note":
        return;
      case "ink":
        return this.#ink(task, turn, line, gen);
      case "say": {
        turn.said = true;
        this.#history(task, line, "ok");
        if (this.#mode !== "guide") {
          // Even a leading line may claim success for a later, refused command.
          // Wait until the complete turn and its effects are known.
          turn.held.push(line.text);
          return;
        }
        if (this.#mode === "guide") turn.step.push({ kind: "say", text: line.text });
        const t = await this.#say(line.text, gen);
        // A visible target already accepts clicks while narration plays. Speech alone
        // starts the wait when the instruction finishes.
        if (t !== null && !turn.guideMarked) turn.lastT = Math.max(turn.lastT, t);
        return;
      }
      case "done":
        // Said at the end of the turn, and only if the result is confirmed.
        turn.done = true;
        turn.summary = line.summary;
        return;
      case "handoff":
        // A hand-off ends the turn: no later line of the same answer runs, before or after the
        // pill (H-08).
        turn.asked = true;
        turn.halted = true;
        turn.abort.abort();
        if (admission.simulated) {
          turn.preview.push("ask you before sending the request to Persi");
          this.#history(task, line, "simulated");
          return;
        }
        return this.#handoff(task, turn, line, gen);
      case "command":
        return this.#command(task, turn, line, item.decision, admission.simulated, gen);
      case "reject":
        return;
    }
  }

  /** Says one line; the helper's time when it was said, or null. */
  async #say(text: string, gen?: number): Promise<number | null> {
    const line = toSayText(text);
    if (!line || this.#closed || (gen !== undefined && this.#stale(gen))) return null;
    // Only the native synthesizer knows whether this line actually plays.
    const reply = await this.#deps.helper.request({
      op: "say",
      text: line,
      speak: this.#deps.speak,
    });
    return "t" in reply ? reply.t : null;
  }

  async #ink(
    task: Task,
    turn: Turn,
    line: Extract<ParsedLine, { kind: "ink" }>,
    gen: number,
  ): Promise<void> {
    if (
      task.bound &&
      task.speculative &&
      !this.#voice.isLive(task.bound.utterance, task.bound.revision)
    )
      return;
    const wire = inkToWire(line.ink, turn.obs.elements, turn.obs.frame);
    if (!wire) {
      this.#history(task, line, "rejected", "no such element");
      return;
    }
    if (line.ink.shape !== "clear")
      this.#state(
        "working",
        undefined,
        line.ink.shape === "pointElement" || line.ink.shape === "point"
          ? "Point out the control"
          : "Highlight the screen",
      );
    task.clocks?.mark("firstTarget");
    const reply = await this.#deps.helper
      .request({ op: "ink", obs: turn.obs.obs, ...wire })
      .catch(() => null);
    if (this.#stale(gen)) return;
    turn.drew = true;
    // A change while the model was still writing is not the person doing the step.
    if (reply && "t" in reply) turn.lastT = Math.max(turn.lastT, reply.t);
    const drawn = Boolean(reply && "drawn" in reply && reply.drawn);
    turn.guideMarked = drawn && line.ink.shape !== "clear";
    if (drawn) {
      const named =
        line.ink.shape === "pointElement"
          ? turn.obs.elements.find((element) => element.n === (line.ink as { n: number }).n)
          : undefined;
      turn.step.push({
        kind: "ink",
        ink: line.ink,
        element: named ? { role: named.role, name: named.name } : null,
      });
    }
    this.#history(task, line, drawn ? "ok" : "error");
  }

  // ---------------------------------------------------------------------------------------------
  // Guide lessons: "repeat" and "back" show a kept step again, with no model call

  #keepStep(task: Task, turn: Turn): void {
    if (turn.step.length === 0) return;
    // A step after "back" replaces the ones that came after it.
    this.#lesson = this.#lesson.slice(0, this.#lessonAt + 1);
    this.#lesson.push({
      request: task.text,
      lines: [...turn.step],
      view: viewOf(turn.obs),
    });
    if (this.#lesson.length > LESSON_MAX_STEPS)
      this.#lesson.splice(0, this.#lesson.length - LESSON_MAX_STEPS);
    this.#lessonAt = this.#lesson.length - 1;
  }

  async #lessonStep(task: Task, which: "repeat" | "back", gen: number): Promise<void> {
    this.#clocks(task, "guide");
    if (this.#lessonAt < 0) {
      await this.#say("There is no step to show again yet.", gen).catch(() => null);
      if (!this.#stale(gen)) this.#finish(task, "asked");
      return;
    }
    if (which === "back" && this.#lessonAt === 0) {
      await this.#say("This is the first step.", gen).catch(() => null);
      if (!this.#stale(gen)) this.#finish(task, "asked");
      return;
    }
    const at = which === "back" ? this.#lessonAt - 1 : this.#lessonAt;
    const step = this.#lesson[at]!;
    // A new look: marks are drawn on the screen as it is now, never on an old frame.
    const obs = await this.#observe(task, gen);
    if (!obs || this.#stale(gen) || task.finished) return;
    this.#lessonAt = at;
    // The step continues the request it answered, so the next turn knows the lesson.
    task.text = step.request;
    const turn: Turn = { ...this.#newTurn(obs), planned: false };
    turn.lastT = Math.max(turn.lastT, await this.#showLines(step.lines, step.view, obs, gen));
    if (this.#stale(gen) || task.finished) return;
    // The repeated step's marks are judged where they were drawn now, on this frame (M2).
    const redrawn = step.lines.flatMap((line): LessonLine[] => {
      if (line.kind === "say") return [line];
      const ink = this.#reink(line, obs, sameViewOf(step.view, obs));
      return ink ? [{ ...line, ink }] : [];
    });
    const next = await this.#awaitLesson(task, turn, obs, redrawn, gen);
    if (next === "end") return;
    // The common checker supplied either verified or still-uncertain feedback.
    this.#clocks(task, "guide");
    await this.#run(task, gen, next);
  }

  /** Replay a kept step and return when the learner could first act on its current mark. */
  async #showLines(
    lines: readonly LessonLine[],
    view: StepView,
    obs: ObserveFrame,
    gen: number,
  ): Promise<number> {
    const sameView = sameViewOf(view, obs);
    let last = 0;
    let marked = false;
    for (const line of lines) {
      if (this.#stale(gen)) return last;
      if (line.kind === "say") {
        const t = await this.#say(line.text, gen);
        if (t !== null && !marked) last = Math.max(last, t);
        continue;
      }
      const ink = this.#reink(line, obs, sameView);
      // A mark that cannot be placed on this screen is left out, never drawn somewhere else.
      if (!ink) continue;
      const wire = inkToWire(ink, obs.elements, obs.frame);
      if (!wire) continue;
      const reply = await this.#deps.helper
        .request({ op: "ink", obs: obs.obs, ...wire })
        .catch(() => null);
      if (this.#stale(gen)) return last;
      marked = Boolean(reply && "drawn" in reply && reply.drawn && ink.shape !== "clear");
      if (reply && "t" in reply) last = Math.max(last, reply.t);
    }
    return last;
  }

  /** The kept mark for this screen: an element found again by role and name, or the same view. */
  #reink(line: Extract<LessonLine, { kind: "ink" }>, obs: ObserveFrame, sameView: boolean) {
    if (line.ink.shape === "pointElement") {
      const named = line.element;
      if (!named) return null;
      const found = obs.elements.filter(
        (element) => element.role === named.role && element.name === named.name,
      );
      return found.length === 1 ? { ...line.ink, n: found[0]!.n } : null;
    }
    return sameView || line.ink.shape === "clear" ? line.ink : null;
  }

  async #handoff(
    task: Task,
    turn: Turn,
    line: Extract<ParsedLine, { kind: "handoff" }>,
    gen: number,
  ): Promise<void> {
    // The pill shows the person's words and sends them on: only on a grant that still holds.
    if (!(await this.#grantOk(task, gen))) return;
    const grant = this.#deps.grants.grant;
    if (!grant) return;
    // The person reads and edits the pill for as long as it allows; the request's own 120 s
    // budget is for the agent's steps, and none run once the pill is up (H-08).
    task.cancelDeadline();
    // Waiting, not working: moving to the panel and editing it is not a takeover.
    this.#state("waiting");
    const reply = await this.#deps.helper
      // Seeded from the person's own request, never the planner's text, which can carry
      // screen text the panel promises is not sent (finding 20).
      .request({
        op: "handoff",
        text: handoffSeed(task.text),
        destination: HANDOFF_DESTINATION,
      })
      .catch(() => null);
    if (this.#stale(gen)) return;
    // Only a physical Send click on the pill sends it, with the text as the person left it.
    if (!reply || "error" in reply || reply.answer !== "send" || !reply.text.trim()) {
      this.#history(task, line, "cancelled");
      return;
    }
    this.#history(task, line, "ok");
    const request: LiveAgentHandoffRequest = {
      session: grant.session,
      requestId: this.#deps.requestId(),
      text: reply.text,
    };
    const sent = await this.#deps.server
      .handoff(request)
      .catch(() => ({ ok: false, error: undefined }) as const);
    if (this.#closed) return;
    if (!sent.ok && sent.error !== undefined && LOST_GRANT.has(sent.error)) {
      // The grant ended while the pill was up: the session stops, nothing is said.
      if (!this.#stale(gen)) {
        this.#invalidate(false);
        this.#finish(task, "stopped");
      }
      this.#deps.lost();
      return;
    }
    if (!sent.ok) {
      await this.#say("The message could not be passed on. Try again later.").catch(
        () => undefined,
      );
      return;
    }
    this.#follow(grant.session, request.requestId, sent.value);
  }

  /** Waits for the assistant's answer and says it once. The answer is never a command. */
  #follow(session: string, requestId: string, first: LiveAgentHandoffStatus): void {
    const startedAt = this.#deps.now();
    let cancelTimer: (() => void) | null = null;
    let over = false;
    const cancel = () => {
      over = true;
      cancelTimer?.();
      this.#handoffs.delete(cancel);
    };
    this.#handoffs.add(cancel);
    const settle = (status: LiveAgentHandoffStatus) => {
      if (over || this.#closed) return cancel();
      if (status.state === "done") {
        cancel();
        if (status.answer) this.#say(status.answer).catch(() => undefined);
        return;
      }
      if (status.state === "failed" || this.#deps.now() - startedAt > HANDOFF_MAX_MS) {
        cancel();
        if (status.state === "failed")
          this.#say("The Persi assistant could not finish that.").catch(() => undefined);
        return;
      }
      cancelTimer = this.#deps.after(HANDOFF_POLL_MS, () => {
        cancelTimer = null;
        if (over || this.#closed) return cancel();
        void this.#deps.server.handoffStatus({ session, requestId }).then(
          (next) => {
            if (next.ok) return settle(next.value);
            if (next.error !== undefined && HANDOFF_GONE.has(next.error)) {
              // A new grant (a mode change) ended the one it was sent on: stop asking.
              cancel();
              if (!this.#closed)
                this.#say("The answer from the Persi assistant is in its chat.").catch(
                  () => undefined,
                );
              return;
            }
            settle({ state: "working" });
          },
          () => settle({ state: "working" }),
        );
      });
    };
    settle(first);
  }

  /** What this turn may assume about keyboard focus after an effect that was posted. */
  #moveFocus(
    turn: Turn,
    command: AgentCommand,
    element: ScreenElement | undefined,
    outcome: string | false | null,
  ): void {
    if (outcome === "refused" || outcome === "stale_target") return;
    if (turn.focus?.isTextField && turn.focus.name.trim()) turn.lastFocus = turn.focus;
    else if (turn.focusHint?.name.trim() && TEXT_ROLE.test(turn.focusHint.role))
      turn.lastFocus = turn.focusHint;
    const known = outcome === "done";
    switch (command.verb) {
      case "focusElement":
      case "typeElement":
        // The helper sets Accessibility focus on the element before anything else.
        turn.focusHint = element ? { role: element.role, name: element.name } : null;
        turn.focus =
          known && element
            ? {
                role: element.role,
                name: element.name,
                isTextField: TEXT_ROLE.test(element.role),
                isSecure: false,
              }
            : null;
        return;
      case "click":
      case "pressElement":
        turn.focusHint = element ? { role: element.role, name: element.name } : null;
        turn.focus = null;
        return;
      case "arrange":
      case "open":
      case "visit":
        turn.focusHint = null;
        turn.focus = null;
        return;
      case "press":
        if (
          !known ||
          command.keys.some((key) => FOCUS_KEYS.has(key) || SHORTCUT_MODIFIERS.has(key))
        ) {
          turn.focusHint = null;
          turn.focus = null;
        }
        return;
      case "type":
        if (!known) turn.focus = null;
        return;
      default:
        return;
    }
  }

  /**
   * Stops this turn before its next effect; the next turn observes again with `text`. The step
   * did not happen as planned, which the ledger keeps for the rest of the request (H10).
   */
  #halt(task: Task, turn: Turn, text: string, result: StepResult = "failed"): void {
    this.#feedback(task, text);
    task.steps.push(result);
    turn.halted = true;
    turn.abort.abort();
  }

  /**
   * Reads the screen state again before input, without the elements. Null, with the turn halted,
   * when the front app or window changed, when `pointer` is set and the pointer moved since the
   * frame (only the person moves it before the turn's first input), or when no frame comes.
   */
  async #recheck(
    task: Task,
    turn: Turn,
    gen: number,
    options: { readonly pointer: boolean },
  ): Promise<ObserveFrame | null> {
    // Every capture is gated, this short one too (H5): a hold that came while the model planned
    // stops it.
    if (!(await this.#grantOk(task, gen))) return null;
    // No yield: Persi in front just before a step means the person went there, so the step
    // stops instead of pulling the app back.
    const reply = await this.#deps.helper
      .request({ op: "observe", elements: false })
      .catch(() => null);
    if (this.#stale(gen) || task.finished) return null;
    if (reply && "withheld" in reply && reply.withheld === "stopped") {
      this.#finish(task, "stopped");
      return null;
    }
    if (reply && "withheld" in reply && reply.withheld === "persi_front") {
      this.#halt(task, turn, "The person went to Persi before the step.");
      return null;
    }
    if (!reply || "error" in reply || "withheld" in reply) {
      this.#halt(task, turn, "The screen could not be checked before the step. Look again.");
      return null;
    }
    // Focus, pointer and window were read afresh at this check. An older
    // static JPEG does not make that new focus read old too.
    turn.checkedAt = this.#deps.now();
    const was = turn.obs;
    if (
      reply.app.pid !== was.app.pid ||
      reply.app.bundleId !== was.app.bundleId ||
      (reply.window?.id ?? null) !== (was.window?.id ?? null)
    ) {
      this.#halt(task, turn, "The front app or window changed before the step. Look again.");
      return null;
    }
    if (options.pointer && moved(was.cursor, reply.cursor)) {
      this.#halt(
        task,
        turn,
        "The person used the mouse or keyboard. Look at the screen again before acting.",
      );
      return null;
    }
    return reply;
  }

  async #command(
    task: Task,
    turn: Turn,
    line: Extract<ParsedLine, { kind: "command" }>,
    decision: Promise<number | null> | null,
    simulated: boolean,
    gen: number,
  ): Promise<void> {
    const command = line.command;
    if (command.verb === "wait") {
      await new Promise<void>((resolve) => this.#deps.after(command.ms, resolve));
      if (!this.#stale(gen)) this.#history(task, line, "ok");
      return;
    }
    if (task.inputClosed && !simulated) {
      // An earlier step may have happened after all: never risk doing it twice.
      this.#history(task, line, "refused", "an earlier step may already have happened");
      await this.#say(
        "I'm not sure the last step happened, so I stopped. Check the screen and ask again.",
        gen,
      ).catch(() => null);
      if (!this.#stale(gen)) this.#finish(task, "unverified");
      return;
    }
    const obs = turn.obs;
    const target = targetOf(command, obs);
    const keyed = command.verb === "type" || command.verb === "press";
    const real = !simulated;
    if (real && keyed && obs.focusOnOtherDisplay) {
      // Keys go to the focused window, which this screenshot does not show.
      this.#history(task, line, "refused", "keyboard focus is on another display");
      this.#halt(
        task,
        turn,
        "Keyboard focus is in a window on another display. Click the window you want to type in first.",
      );
      return;
    }
    /** The observation the effect is bound to: the helper checks it again at delivery. */
    let bound = obs.obs;
    const anonymousClick =
      (command.verb === "click" || command.verb === "pressElement") &&
      !target?.element?.name?.trim();
    if (real && anonymousClick) {
      // A click may have moved focus to a web composer. A missing AX
      // result is not proof we left it. Preserve the judged target's
      // observation, since this short read has no element IDs.
      const fresh = await this.#recheck(task, turn, gen, { pointer: !turn.acted });
      if (!fresh) return;
      // An earlier Search field cannot exempt a newer Message target.
      // History is evidence for caution only, never the current focus.
      turn.focus = fresh.focused;
    }
    if (real && keyed) {
      // Where keys land decides the rules (C2): focus is always read again right before the
      // assessment, and the act and its pill are bound to that read, so the helper compares
      // delivery with the focus that was judged, never an older frame's.
      const known = turn.focus;
      const fresh = await this.#recheck(task, turn, gen, { pointer: !turn.acted });
      if (!fresh) return;
      // A combo may focus its own editor. The helper must also prove
      // ancestry, window and the exact editor object before posting.
      const comboEditor =
        known?.role === "AXComboBox" &&
        !!known.name &&
        !known.isSecure &&
        fresh.focused?.role === "AXTextField" &&
        fresh.focused.isTextField &&
        !fresh.focused.isSecure &&
        fresh.focused.name === known.name;
      if (known !== null && !sameFocus(fresh.focused, known) && !comboEditor) {
        // The frame, or an earlier line, said focus was elsewhere: what was planned on is gone.
        this.#history(task, line, "stale_target", "keyboard focus moved");
        this.#halt(task, turn, "Keyboard focus moved before the step. Look again.");
        return;
      }
      turn.focus = fresh.focused;
      bound = fresh.obs;
    }
    const context: SafetyContext = {
      task: task.text,
      app: { name: obs.app.name, bundleId: obs.app.bundleId },
      target: target?.element
        ? { role: target.element.role, name: target.element.name }
        : keyed
          ? turn.focusHint
          : null,
      reachable: target?.reachable ?? [],
      // Never the frame's focus once an earlier line of this turn may have moved it.
      focused: turn.focus,
      previousField: anonymousClick
        ? turn.focusHint?.name.trim() && TEXT_ROLE.test(turn.focusHint.role)
          ? turn.focusHint
          : turn.lastFocus
        : null,
      typedSinceFocus: task.typedSinceFocus,
      ...(task.typedSoFar ? { typedSoFar: task.typedSoFar } : {}),
      speculative: task.speculative,
    };
    let assessment: Assessment = assessCommand(command, context);
    // A high score adds a pill to any step that is not plainly harmless, named or not. A missing
    // score adds one only to a step that could be a send, payment, deletion or another kept kind,
    // so an ordinary named control is never stopped by a check that did not answer.
    const plausible = couldBeKept(command, context);
    const counts = scoreCounts(command, context);
    // Only a model turn is scored: an instant command never calls a model (H4, AC-16).
    if (keyed && turn.planned && assessment.verdict === "allow")
      decision = this.#decide(task, turn, line, turn.focus ?? context.target);
    if (decision && assessment.verdict === "allow") {
      const score = await decision;
      if (this.#stale(gen) || turn.halted) return;
      // An enabled check that gave no valid answer grants nothing: a local click decides
      // instead of the step running unchecked (finding 23).
      assessment =
        score === null && plausible
          ? {
              verdict: "confirm",
              reason: "risk check unavailable",
              confirmText: actionPrompt(command, context),
            }
          : mergeRisk(assessment, score, actionPrompt(command, context), counts);
    }
    if (assessment.verdict === "deny" || assessment.verdict === "hold") {
      this.#history(
        task,
        line,
        assessment.verdict === "deny" ? "denied" : "held",
        assessment.reason,
      );
      this.#halt(task, turn, `A step was refused: ${ONE_LINE(assessment.reason, 200)}.`, "refused");
      return;
    }
    const confirmed = assessment.verdict === "confirm";
    const enoughTime = () =>
      !real ||
      (command.verb !== "type" && command.verb !== "typeElement") ||
      typingBudgetMs(command.text) <= LIVE_AGENT_MAX_TASK_MS - (this.#deps.now() - task.startedAt);
    const tooLate = () => {
      // R3-3: the request's deadline would cancel the typing part way; nothing is posted.
      this.#history(task, line, "denied", "not enough time left to type it");
      this.#halt(
        task,
        turn,
        "Not enough time is left in this request to type that text.",
        "refused",
      );
    };
    if (!enoughTime()) return tooLate();
    if (
      confirmed &&
      (command.verb === "type" || command.verb === "typeElement") &&
      [...command.text].length > LIVE_AGENT_CONFIRM_TEXT_MAX
    ) {
      // Approving text nobody could read whole is not approval (finding 24).
      this.#history(task, line, "denied", "text too long to show for approval");
      this.#halt(
        task,
        turn,
        `A step that needs approval types text too long to show. Type at most ${LIVE_AGENT_CONFIRM_TEXT_MAX} characters per step.`,
        "refused",
      );
      return;
    }
    if (simulated && (confirmed || (keyed && turn.acted))) {
      // A proposal grants nothing. Do not validate a hypothetical later key
      // against the actual field that a simulated focus never changed.
      const proposal =
        command.verb === "type" || command.verb === "typeElement"
          ? "type the requested text"
          : command.verb === "press"
            ? "press " + command.keys.join(" + ")
            : actionPrompt(command, context);
      turn.preview.push(
        confirmed
          ? "ask for approval before I " + proposal
          : "if focus moves as expected, " + proposal,
      );
      this.#history(task, line, "simulated");
      this.#moveFocus(turn, command, target?.element, "done");
      turn.acted = true;
      if (command.verb === "type" || command.verb === "typeElement") {
        task.typedSinceFocus = true;
        task.typedSoFar = (task.typedSoFar + command.text).slice(-4_000);
      }
      return;
    }
    if (confirmed) {
      if (!(await this.#grantOk(task, gen))) return;
      this.#state("waiting");
      const at = target?.point;
      const asked = this.#deps.now();
      const answer = await this.#deps.helper
        .request({
          op: "confirm",
          obs: bound,
          text: ONE_LINE(assessment.confirmText ?? actionPrompt(command, context), 200),
          seconds: this.#deps.confirmSeconds,
          ...(at ? { x: at.x, y: at.y } : {}),
          action: command,
        })
        .catch(() => null);
      if (this.#stale(gen)) return;
      // A late approval is an expired one, whatever the pill's own timer did.
      const late = this.#deps.now() - asked > this.#deps.confirmSeconds * 1_000 + CONFIRM_SLACK_MS;
      if (!answer || "error" in answer || answer.answer !== "approve" || late) {
        this.#history(task, line, "cancelled", late ? "the approval came too late" : undefined);
        return this.#finish(task, "stopped");
      }
    }
    if (!(await this.#grantOk(task, gen))) return;
    // Describe the real gesture. Typed contents (including verification
    // codes) belong only on the physical confirmation, never in the status.
    const activity =
      command.verb === "type" || command.verb === "typeElement"
        ? "Enter text"
        : describeAction(command, context);
    this.#state("working", undefined, simulated ? "Preview step" : activity);
    // After a pill the app and window are always read again (H-13), however fast the approval
    // came: a dialog or another window may now be where the step would land (round 5 L-02).
    if (
      real &&
      (confirmed ||
        ((keyed || anonymousClick || !turn.acted) &&
          this.#deps.now() - turn.checkedAt > RECHECK_AFTER_MS))
    ) {
      // The model planned, or the pill waited, while nothing watched for the person. After a
      // pill the pointer moved to approve it, so only the app, window and focus are compared.
      const fresh = await this.#recheck(task, turn, gen, {
        pointer: !turn.acted && !confirmed,
      });
      if (!fresh) return;
      if ((keyed || (anonymousClick && fresh.focused)) && !sameFocus(fresh.focused, turn.focus)) {
        this.#history(task, line, "stale_target", "keyboard focus moved");
        this.#halt(task, turn, "Keyboard focus moved before the step. Look again.");
        return;
      }
    }
    /** This act's own moments, on the desktop clock (M4). */
    let flewAt: number | null = null;
    let landedAt: number | null = null;
    if (target) {
      flewAt = this.#deps.now();
      task.clocks?.mark("firstTarget");
      const label = target.element?.name ? ONE_LINE(target.element.name, 60) : undefined;
      const flown = await this.#deps.helper
        .request({
          op: "fly",
          obs: obs.obs,
          x: target.point.x,
          y: target.point.y,
          ...(label ? { label } : {}),
        })
        .catch(() => null);
      if (this.#stale(gen)) return;
      if (!flown || "error" in flown || !flown.landed) {
        this.#history(task, line, "stale_target");
        this.#halt(task, turn, "The pointer could not reach the target. Look again.");
        return;
      }
      landedAt = this.#deps.now();
      task.clocks?.mark("landed");
    }
    // The flight took time: a hold or a revoke in that time stops the act. Every real act asks
    // this Mac's Persi service, instant commands too (H5): a cached answer cannot see a hold that
    // came since. The service is local; no model and no outside host is asked.
    if (real && this.#release) {
      const released = await this.#release;
      if (this.#stale(gen) || task.finished) return;
      if (!released) return this.#finish(task, "unverified");
    }
    if (real && !(await this.#grantOk(task, gen))) return;
    if (!enoughTime()) return tooLate();
    task.verbs.push(command.verb);
    const sentAt = this.#deps.now();
    const mutating = real;
    if (mutating) task.inFlight++;
    const reply = await this.#deps.helper
      .request({
        op: "act",
        obs: bound,
        command,
        dryRun: simulated,
        actId: `${this.#actPrefix}-${++this.#actSeq}`,
      })
      .catch(() => null);
    if (mutating) task.inFlight--;
    if (this.#stale(gen)) {
      // Answered after a takeover, a stop or a new request: unless the answer proves nothing was
      // posted, the step may have happened, so this request never posts input again (C4).
      if (mutating && !provenNotPosted(reply)) {
        task.steps.push("unknown");
        task.inputClosed = true;
      }
      return;
    }
    turn.acted = true;
    this.#moveFocus(turn, command, target?.element, reply && !("error" in reply) && reply.outcome);
    if (!reply) {
      // The pipe went away mid-action: delivery is uncertain and the session is ending.
      task.steps.push("unknown");
      task.inputClosed = true;
      return this.#finish(task, "unverified");
    }
    if ("error" in reply) {
      if (reply.error === "stopped") return this.#finish(task, "stopped");
      const stale = reply.error === "stale_observation" || reply.error === "unknown_observation";
      this.#history(task, line, stale ? "stale_target" : "error", reply.error);
      this.#halt(
        task,
        turn,
        stale ? "The screen changed before the step. Look again." : "A step failed.",
      );
      return;
    }
    turn.lastT = reply.t;
    switch (reply.outcome) {
      case "done":
        this.#history(task, line, simulated ? "simulated" : "ok");
        if (real) {
          // Only input that really posted is timed; a refusal or a simulation is not an action.
          this.#lastScroll = undefined;
          // The helper says when this act's first event posted and when its tap saw the last
          // one, on its own clock (M4). Its reply time `t` maps that clock onto this one; the
          // error is the local socket's one-way delay. Without them, the send and answer times.
          const answered = this.#deps.now();
          const local = (helperT: number | undefined) =>
            helperT === undefined || helperT > reply.t ? undefined : answered - (reply.t - helperT);
          const postedAt = Math.max(sentAt, local(reply.postT) ?? sentAt);
          const ackedAt = Math.max(postedAt, local(reply.ackT) ?? answered);
          task.clocks?.markAt("posted", postedAt);
          task.clocks?.markAt("acknowledged", ackedAt);
          // Each act also gets its own row, so a second act's latency is never lost (M4).
          const own = new ActionClocks({ kind: task.clocks?.kind ?? "act", clock: this.#deps.now });
          if (task.audioEndAt !== null) own.markAt("audioEnd", task.audioEndAt);
          if (task.finalAt !== null) own.markAt("final", task.finalAt);
          if (flewAt !== null) own.markAt("firstTarget", flewAt);
          if (landedAt !== null) own.markAt("landed", landedAt);
          own.markAt("posted", postedAt);
          own.markAt("acknowledged", ackedAt);
          task.acts.push({ clocks: own, verb: command.verb, step: task.steps.length });
          const helperPost =
            reply.postT !== undefined && reply.postT <= reply.t ? reply.postT : reply.t;
          const dispatch =
            reply.effectT === undefined
              ? helperPost
              : reply.effectT >= helperPost && reply.effectT <= reply.t
                ? reply.effectT
                : reply.t;
          await this.#prove(
            task,
            turn,
            gen,
            command,
            own,
            postedAt,
            helperPost,
            dispatch,
            reply.focusedTarget === true,
            reply.opened,
          );
          if (this.#stale(gen) || task.finished) return;
        } else {
          const name = target?.element?.name.trim();
          switch (command.verb) {
            case "click": {
              const gesture = command.button === "left" ? "click" : command.button + "-click";
              const times =
                command.count === 2 ? " twice" : command.count === 3 ? " three times" : "";
              const at = name || "at " + command.x + ", " + command.y;
              turn.preview.push(gesture + " " + at + times);
              break;
            }
            case "pressElement":
              turn.preview.push("click " + (name || "control " + command.n));
              break;
            case "focusElement":
              turn.preview.push(name ? "focus " + name : "focus the field");
              break;
            case "move":
              turn.preview.push("move the pointer");
              break;
            case "scroll": {
              const directions = [
                command.dy < 0 ? "up" : command.dy > 0 ? "down" : "",
                command.dx < 0 ? "left" : command.dx > 0 ? "right" : "",
              ].filter(Boolean);
              turn.preview.push(
                "scroll " + directions.join(" and ") + (name ? " over " + name : ""),
              );
              break;
            }
            case "type":
            case "typeElement":
              turn.preview.push("type the requested text");
              break;
            case "press":
              turn.preview.push("press " + command.keys.join(" + "));
              break;
            case "arrange":
              turn.preview.push(
                command.layout === "pair"
                  ? "put " + command.apps.join(" and ") + " side by side"
                  : command.layout === "fill"
                    ? "fill the screen"
                    : "move this window to the " + command.layout + " half",
              );
              break;
            case "open":
              turn.preview.push("open " + command.name);
              break;
            case "visit":
              turn.preview.push(
                "open " + command.url + (command.app === null ? "" : " in " + command.app),
              );
              break;
          }
        }
        if (command.verb === "type" || command.verb === "typeElement") {
          task.typedSinceFocus = true;
          task.typedSoFar = (task.typedSoFar + command.text).slice(-4_000);
        } else if (
          command.verb === "click" ||
          command.verb === "pressElement" ||
          command.verb === "focusElement" ||
          command.verb === "open" ||
          command.verb === "visit" ||
          command.verb === "arrange"
        ) {
          task.typedSinceFocus = false;
          task.typedSoFar = "";
        }
        return;
      case "refused":
        this.#history(task, line, "refused", reply.reason);
        if (reply.reason !== undefined && FINAL_REFUSALS.has(reply.reason)) {
          task.steps.push("refused");
          await this.#say(finalRefusalText(reply.reason), gen).catch(() => null);
          if (!this.#stale(gen)) this.#finish(task, "refused");
          return;
        }
        this.#feedback(
          task,
          reply.reason === "person_input"
            ? "The person used the mouse or keyboard since the screenshot. Look at the screen again before acting."
            : "The helper refused a step.",
        );
        break;
      case "stale_target":
        this.#history(task, line, "stale_target");
        this.#feedback(task, "The target changed before the step. Look again.");
        break;
      case "unknown_effect":
        // Never retried, never success, and no further input for this request: the next turn
        // may only look at what actually happened and say so.
        task.steps.push("unknown");
        task.inputClosed = true;
        this.#history(task, line, "unknown_effect", reply.reason);
        if (command.verb === "arrange") {
          await this.#say(
            "I couldn't verify the window sizes. Check the layout before trying again.",
            gen,
          ).catch(() => null);
          if (!this.#stale(gen)) this.#finish(task, "unverified");
          return;
        }
        if (reply.reason === "cancelled") {
          // Cut short by a takeover or a stop: the person is in charge now, so no new plan.
          await this.#say(
            "I'm not sure the last step happened, so I stopped. Check the screen and ask again.",
            gen,
          ).catch(() => null);
          if (!this.#stale(gen)) this.#finish(task, "unverified");
          return;
        }
        this.#feedback(
          task,
          "It is not certain the last step happened. Do not act again; look and report what you see.",
        );
        break;
      case "stopped":
        return this.#finish(task, "stopped");
    }
    // A refusal or a stale target did not happen as planned; an unknown effect is already
    // recorded as unknown (H10).
    if (reply.outcome !== "unknown_effect")
      task.steps.push(reply.outcome === "refused" ? "refused" : "failed");
    turn.halted = true;
    turn.abort.abort();
  }
}
