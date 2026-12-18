/**
 * When a request keeps going, when it stops, and what the person hears when it stops short. It
 * replaces the flat six-turn cap: a request continues while its turns make progress, up to a hard
 * turn limit, and stops early after `LIVE_AGENT_STALL_TURNS` turns in a row that add no new result.
 * The time limit (`LIVE_AGENT_MAX_TASK_MS`) and the spending cap still bound every request.
 *
 * Also the vocabulary of the local log: why a request ended and why steps were refused, as fixed
 * codes. No request text, app, window, folder or element name ever goes into a code.
 */
import type { AgentVerb } from "./protocol.ts";

/** The most planner turns one request may take, however much progress it makes. */
export const LIVE_AGENT_HARD_TURNS = 12;
/** Turns in a row with no new result that end a request. */
export const LIVE_AGENT_STALL_TURNS = 2;

/** Why a request ended, as the log keeps it. */
export const LIVE_AGENT_END_REASONS = [
  "done",
  "asked",
  "ambiguous",
  "not_found",
  "stalled",
  "turn_limit",
  "time_limit",
  "spend_limit",
  "refused",
  "withheld",
  "unverified",
  "stopped",
  "failed",
  "overtaken",
] as const;
export type EndReason = (typeof LIVE_AGENT_END_REASONS)[number];

/** Why a step did not run or did not work, as the log keeps it. */
export const LIVE_AGENT_REFUSAL_CODES = [
  "rejected_line",
  "denied_app",
  "app_not_found",
  "folder_not_found",
  "not_folder",
  "file_not_found",
  "not_file",
  "no_editor",
  "not_browser",
  "terminal",
  "terminal_focus_unknown",
  "secure_field",
  "secure_input_held",
  "key_tap_blind",
  "credential",
  "not_text_field",
  "shell_text",
  "focus_moved",
  "app_changed",
  "person_input",
  "persi_front",
  "no_screen",
  "declined",
  "risk_unavailable",
  "too_long",
  "stale_target",
  "unknown_effect",
  "file_manager",
  "other",
] as const;
export type RefusalCode = (typeof LIVE_AGENT_REFUSAL_CODES)[number];

/** Helper reason codes and local rule reasons that map to a log code. Checked in order. */
const REFUSAL_PATTERNS: ReadonlyArray<readonly [RegExp, RefusalCode]> = [
  [
    /^denied_app$|never acts in this app|never opens this app|cannot arrange these windows/,
    "denied_app",
  ],
  [/^app_not_found$/, "app_not_found"],
  [/^folder_not_found$/, "folder_not_found"],
  [/^not_folder$|^package$/, "not_folder"],
  [/^file_not_found$/, "file_not_found"],
  [/^not_file$/, "not_file"],
  [/^no_editor$|opens files only in a code editor/, "no_editor"],
  [/^not_browser$/, "not_browser"],
  [/cannot tell whether a terminal has focus/, "terminal_focus_unknown"],
  [/^terminal$|in a terminal/, "terminal"],
  [/^secure_input_held$/, "secure_input_held"],
  [/^key_tap_blind$/, "key_tap_blind"],
  [/secure field|^secure_input$/, "secure_field"],
  [/credential/, "credential"],
  [/text field/, "not_text_field"],
  [/^typed text /, "shell_text"],
  [/focus moved|^focus_changed$|^stale$/, "focus_moved"],
  [/front app or window changed|^app_changed$/, "app_changed"],
  [/^person_input$|used the mouse or keyboard/, "person_input"],
  [/went to persi|^persi_front$/, "persi_front"],
  [/could not be checked|^no_frame$|^no_display$|^no_permission$/, "no_screen"],
  [/^cancel$|^timeout$|^cancelled$|declined/, "declined"],
  [/risk check unavailable/, "risk_unavailable"],
  [/too long|not enough time/, "too_long"],
  [/^stale_target$|^stale_observation$|^unknown_observation$|target changed/, "stale_target"],
  [/^unknown_effect$|^uncertain_effect$|^ack_timeout$/, "unknown_effect"],
  [/^draw_moves_files$|in a file manager/, "file_manager"],
];

/** A refusal reason, helper code or local rule text, as a fixed code; text never passes. */
export function refusalCode(reason: string | undefined): RefusalCode {
  if (reason === undefined) return "other";
  const lower = reason.trim().toLowerCase();
  for (const [pattern, code] of REFUSAL_PATTERNS) if (pattern.test(lower)) return code;
  return "other";
}

/**
 * Which rule or helper path gave a refusal, beside its code, so a timing row can tell an ack that
 * never came from an earlier uncertain step, or a moved control from a missing flight. Only these
 * fixed words are kept; any other reason is `other`, and no reason at all is `none`.
 */
export const LIVE_AGENT_REFUSAL_DETAILS = [
  "none",
  "other",
  // An effect that may have happened (`unknown_effect`).
  "ack_timeout",
  "uncertain_effect",
  "focus_unverified",
  "focus_changed",
  "focus_not_target",
  "event_failed",
  "release_failed",
  "typing_deadline",
  "cancelled",
  "user_input",
  "not_front",
  "layout_changed",
  "layout_unverified",
  "changed_between_steps",
  "released_mid_drag",
  "drop_target_changed",
  "target_changed",
  // A target that changed before the step (`stale_target`).
  "no_hit",
  "element_changed",
  "unlisted_control",
  "target_not_hit",
  "target_renamed",
  "outside_window",
  "front_changed",
  "focus_look",
  "no_flight",
  "stale_observation",
  "unknown_observation",
  // A step the helper refused.
  "key_tap_blind",
  "person_input",
  "repeat_act",
  "not_approved",
] as const;
export type RefusalDetail = (typeof LIVE_AGENT_REFUSAL_DETAILS)[number];

const DETAILS: ReadonlySet<string> = new Set(LIVE_AGENT_REFUSAL_DETAILS);

/** A helper reason as a fixed detail word; free text is never kept. */
export function refusalDetail(reason: string | undefined): RefusalDetail {
  if (reason === undefined) return "none";
  return DETAILS.has(reason) ? (reason as RefusalDetail) : "other";
}

/** What one finished turn produced, in codes, counts and opaque keys only. */
export interface TurnFacts {
  /**
   * One opaque key per step of the request proven so far, after this turn: a hash of the verb,
   * its arguments, the front window and the frame size before the step. Never text.
   */
  readonly proven: readonly string[];
  /**
   * One key per step outcome of this turn: verb, outcome and refusal code, never text. A refused
   * step's key may also carry an opaque target key and the refusal's detail word.
   */
  readonly outcomes: readonly string[];
  /** The front app and window after the turn, as an opaque key (bundle id and window id). */
  readonly front: string;
}

export type TurnVerdict =
  | { readonly go: true }
  | { readonly go: false; readonly reason: "stalled" | "turn_limit" };

/**
 * The outcome key for one step: `open:refused:app_not_found`. A refusal may name `which` step it
 * was, as an opaque target key and a detail word (`click:stale_target:stale_target:1a2b:no_hit`),
 * so the repeat rule only matches the very same refusal on the very same target.
 */
export function outcomeKey(
  verb: AgentVerb | "line",
  outcome: string,
  code?: RefusalCode,
  which?: { readonly target: string; readonly detail: RefusalDetail },
): string {
  if (code === undefined) return `${verb}:${outcome}`;
  const key = `${verb}:${outcome}:${code}`;
  return which === undefined ? key : `${key}:${which.target}:${which.detail}`;
}

/** An outcome key with a refusal code (`verb:outcome:code`): something did not run or work. */
const isRefusalKey = (key: string) => key.split(":").length >= 3;

/** An outcome key without its target and detail: `verb:outcome:code`. */
const outcomeKind = (key: string) => key.split(":").slice(0, 3).join(":");

/**
 * Refusals that may clear on their own between two fast turns, or whose code is a bucket of
 * unrelated reasons: one repeat of these never stops a request (the stall rule still does). The
 * helper refuses input for 1.5 s after the person's last input, and two warm turns fit in that.
 */
const TRANSIENT_REFUSALS: ReadonlySet<string> = new Set<RefusalCode>([
  "person_input",
  "risk_unavailable",
  "other",
]);

/** A refusal key the repeat rule may match: a refusal whose code is not transient. */
const isRepeatKey = (key: string) =>
  isRefusalKey(key) && !TRANSIENT_REFUSALS.has(key.split(":")[2]!);

/**
 * The progress rule. Feed it each finished turn; it says whether another turn may start. A turn
 * makes progress when it proves a step no earlier turn proved (the same step on the same screen
 * again is not new), brings a window to the front that no earlier turn had, or has an outcome no
 * earlier turn had. Only the first new refusal of a request counts: a planner that fails each
 * time in another way, or toggles between two windows, stalls like one that repeats itself.
 * A turn that meets the very refusal the turn before it met (same verb, outcome, code, target and
 * detail), with nothing else new, stops the request at once: another turn would plan the same step
 * into the same rule. Only a turn that made no progress of its own is remembered for that, and a
 * transient refusal (the person's input, an unanswered risk check, an unnamed reason) never is.
 */
export class TurnProgress {
  #turns = 0;
  #idle = 0;
  #front: string | null = null;
  #refusalCredited = false;
  /** The refusal keys of the turn before, for the repeat rule; empty after a turn that progressed. */
  #lastRefusals: ReadonlySet<string> = new Set();
  readonly #seen = new Set<string>();
  readonly #provenSeen = new Set<string>();
  readonly #fronts = new Set<string>();
  readonly #hard: number;
  readonly #stall: number;

  constructor(options: { readonly hard?: number; readonly stall?: number } = {}) {
    this.#hard = options.hard ?? LIVE_AGENT_HARD_TURNS;
    this.#stall = options.stall ?? LIVE_AGENT_STALL_TURNS;
  }

  get turns(): number {
    return this.#turns;
  }

  /** Turns in a row, up to now, that added nothing new. */
  get idleTurns(): number {
    return this.#idle;
  }

  record(facts: TurnFacts): TurnVerdict {
    this.#turns += 1;
    // What is new is judged without the target: a refusal on another target is not new progress,
    // so naming the target only ever stops a request sooner, never later.
    const kinds = facts.outcomes.map(outcomeKind);
    const fresh = kinds.filter((key) => !this.#seen.has(key));
    for (const key of kinds) this.#seen.add(key);
    const newStep = facts.proven.some((key) => !this.#provenSeen.has(key));
    for (const key of facts.proven) this.#provenSeen.add(key);
    const newFront =
      this.#front !== null && facts.front !== this.#front && !this.#fronts.has(facts.front);
    this.#fronts.add(facts.front);
    let newOutcome = fresh.some((key) => !isRefusalKey(key));
    // Progress of the turn's own, before a first new refusal is credited: a turn that proved a
    // step, brought a new window or did something new is never the start of a repeat.
    const moved = newStep || newFront || newOutcome;
    const repeated =
      !moved && facts.outcomes.some((key) => isRepeatKey(key) && this.#lastRefusals.has(key));
    this.#lastRefusals = moved ? new Set() : new Set(facts.outcomes.filter(isRepeatKey));
    if (!newOutcome && !this.#refusalCredited && fresh.some(isRefusalKey)) {
      this.#refusalCredited = true;
      newOutcome = true;
    }
    const progressed = newStep || newFront || newOutcome;
    this.#front = facts.front;
    this.#idle = progressed ? 0 : this.#idle + 1;
    if (repeated || this.#idle >= this.#stall) return { go: false, reason: "stalled" };
    if (this.#turns >= this.#hard) return { go: false, reason: "turn_limit" };
    return { go: true };
  }
}

// ---------------------------------------------------------------------------------------------
// What the person hears when a request stops short

const DONE_PHRASES: Readonly<Partial<Record<AgentVerb, string>>> = {
  open: "opened the app",
  visit: "opened the page",
  openFolder: "opened the folder",
  openFile: "opened the file",
  click: "clicked",
  pressElement: "clicked",
  focusElement: "picked the field",
  type: "typed the text",
  typeElement: "typed the text",
  press: "pressed the keys",
  scroll: "scrolled",
  arrange: "arranged the windows",
  move: "moved the pointer",
};

/** What blocked the request, as a clause after "I stopped because". */
const BLOCKER_TEXT: Readonly<Partial<Record<RefusalCode, string>>> = {
  rejected_line: "the plan had a step I couldn't read",
  denied_app: "that app is protected, so I don't open or use it",
  app_not_found: "I couldn't find that app",
  folder_not_found: "I couldn't find that folder",
  not_folder: "that is not a folder",
  file_not_found: "I couldn't find that file",
  not_file: "that is not a file I open",
  no_editor: "I open files only in a code editor",
  terminal: "the step would go into a terminal",
  terminal_focus_unknown: "I can't tell whether a terminal has keyboard focus",
  secure_field: "the next step is in a password field",
  secure_input_held: "another app is holding the keyboard for a password",
  key_tap_blind: "I can't detect the Escape shortcut",
  credential: "the next step is in a password or code field",
  not_text_field: "keyboard focus is not in a text field",
  shell_text: "the text looks like a risky command",
  focus_moved: "keyboard focus kept moving",
  app_changed: "the window kept changing",
  person_input: "you were using the mouse or keyboard",
  persi_front: "you went to Persi",
  no_screen: "I couldn't see the screen",
  declined: "the step was not approved",
  risk_unavailable: "the risk check didn't answer",
  too_long: "the text is too long for one step",
  stale_target: "the screen changed before the step",
  unknown_effect: "I wasn't sure an earlier step had finished",
  file_manager: "drawing in a file manager would move files",
};

/** What to say next, by blocker. */
const NEXT_TEXT: Readonly<Partial<Record<RefusalCode, string>>> = {
  app_not_found: "Say the app's name as it appears in Applications.",
  folder_not_found: "Say the folder's name, or open it in Finder first.",
  terminal: "Click in the editor, not the terminal, then ask again.",
  terminal_focus_unknown: "Click where the keys should go, then ask again.",
  key_tap_blind: "Press and release Shift, then ask again.",
  not_text_field: "Click the field, then ask again.",
  focus_moved: "Click where the keys should go, then ask again.",
  app_changed: "Leave the window as it is and ask again.",
  person_input: "Let go of the mouse and ask again.",
  persi_front: "Go back to the app and ask again.",
  rejected_line: "Ask again in other words.",
  too_long: "Ask for a shorter piece at a time.",
};

/**
 * Blockers that are a fixed rule: asking in other words never changes them, so the ending never
 * invites it.
 */
const FIXED_RULES: ReadonlySet<RefusalCode> = new Set<RefusalCode>([
  "denied_app",
  "secure_field",
  "credential",
  "shell_text",
  "not_folder",
  "not_file",
  "no_editor",
  "file_manager",
]);

/**
 * The ending of a request whose every step was refused or found its target changed before it ran:
 * nothing happened, so it says so and why, never a doubt about an effect.
 */
export function notDoneText(blocker: RefusalCode | null): string {
  const reason = blocker !== null ? BLOCKER_TEXT[blocker] : undefined;
  const next =
    (blocker !== null ? NEXT_TEXT[blocker] : undefined) ??
    (blocker !== null && FIXED_RULES.has(blocker) ? "" : "Ask again when you're ready.");
  return `I didn't do that${reason ? `, because ${reason}` : ""}.${next ? ` ${next}` : ""}`;
}

/** The one line for a protected app, on every path. `name` is a cleaned app name, if known. */
export function deniedText(name?: string): string {
  return `${name ? name : "That app"} is protected, so I don't open or use it.`;
}

function joinAnd(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The ending of a request whose planner stopped without acting again or finishing: what was done
 * and that the rest is not. Never silence.
 */
export function partialText(proven: readonly AgentVerb[]): string {
  const did = [...new Set(proven.map((verb) => DONE_PHRASES[verb]).filter(Boolean))] as string[];
  return did.length > 0
    ? `I ${joinAnd(did)}, but the rest isn't done. Tell me the next step.`
    : "Nothing changed yet. Tell me the next step.";
}

/**
 * The spoken ending of a request that stopped short: what was done, what is missing and what to
 * say next. Never only "I ran out of steps". `proven` lists the verbs of proven steps, in order.
 */
export function stopText(input: {
  readonly reason: "stalled" | "turn_limit" | "time_limit";
  readonly proven: readonly AgentVerb[];
  readonly blocker: RefusalCode | null;
}): string {
  const did = [
    ...new Set(input.proven.map((verb) => DONE_PHRASES[verb]).filter(Boolean)),
  ] as string[];
  const first =
    did.length > 0 ? `I ${joinAnd(did)}, but the rest isn't done.` : "Nothing changed yet.";
  const why =
    input.blocker !== null && BLOCKER_TEXT[input.blocker]
      ? `I stopped because ${BLOCKER_TEXT[input.blocker]}.`
      : input.reason === "time_limit"
        ? "I stopped because this took too long."
        : input.reason === "stalled"
          ? "I stopped because the same step kept failing."
          : "I stopped because this needs more steps than one request allows.";
  const next =
    (input.blocker !== null ? NEXT_TEXT[input.blocker] : undefined) ??
    (input.blocker !== null && FIXED_RULES.has(input.blocker)
      ? ""
      : "Tell me the next step, or ask in other words.");
  return `${first} ${why}${next ? ` ${next}` : ""}`;
}
