/**
 * The Persi Hands turn loop. No Electron, no files and no timers of its own: the helper, the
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
 *   ever retried, and a stale target or an uncertain effect is observed again and reported to the
 *   next turn as feedback.
 * - A task ends as done, asked, stopped, failed, unverified, budget or refused, within 6 turns
 *   and 120 s of its first plan; a replacement counts toward both.
 */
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
  matchInstant,
  type InstantMatch,
} from "@specweave-studio/shared/liveAgent/instantCommands";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_MAX_HISTORY,
  LIVE_AGENT_MAX_TASK_MS,
  LIVE_AGENT_MAX_TRANSCRIPTS,
  LIVE_AGENT_MAX_TURNS,
  decisionScore,
  inkToWire,
  toSayText,
  type AgentCommand,
  type HelperEvent,
  type HistoryOutcome,
  type LiveAgentDecideRequest,
  type LiveAgentGrant,
  type LiveAgentHandoffQuery,
  type LiveAgentHandoffRequest,
  type LiveAgentHandoffStatus,
  type LiveAgentHistoryLine,
  type LiveAgentMode,
  type LiveAgentState,
  type LiveAgentStreamChunk,
  type LiveAgentTurnRequest,
  type ObserveFrame,
  type ScreenElement,
  type WithheldReason,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  admitsSpeculative,
  assessCommand,
  mergeRisk,
  needsRiskScore,
  type Assessment,
  type SafetyFocus,
  type SafetyTarget,
} from "@specweave-studio/shared/liveAgent/safetyRules";
import {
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

export interface LoopHelper {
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
    { readonly ok: true; readonly value: LiveAgentHandoffStatus } | { readonly ok: false }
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
  check(signal?: AbortSignal): Promise<boolean>;
}

/** One line of the local timing log: numbers and verbs only, never text or coordinates. */
export interface TimingRow extends ClockRow {
  readonly verbs: readonly AgentCommand["verb"][];
  readonly turns: number;
}

export interface LoopDeps {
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
  readonly text: string;
  readonly transcripts: string[];
  /** The plan's `{utterance, revision}` while it rests on partial speech. */
  readonly bound: { readonly utterance: number; readonly revision: number } | null;
  speculative: boolean;
  readonly startedAt: number;
  turns: number;
  readonly history: LiveAgentHistoryLine[];
  feedback: string | undefined;
  unverified: boolean;
  clocks: ActionClocks | null;
  finalAt: number | null;
  readonly verbs: AgentCommand["verb"][];
  typedSinceFocus: boolean;
  typedSoFar: string;
  finished: boolean;
  /** Held lines wait on this until the final promotes the plan, or their generation ends. */
  promoted: PromiseWithResolvers<void>;
  cancelDeadline: () => void;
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
  said: boolean;
  done: boolean;
  asked: boolean;
  lastT: number;
  /**
   * Where keyboard focus is as far as this turn knows: the observation's, then what an earlier
   * line set. Null once a line may have moved it somewhere unknown.
   */
  focus: SafetyFocus | null;
  /** The element an earlier line clicked or focused; `type` and `press` are judged against it. */
  focusHint: SafetyTarget | null;
}

interface Item {
  readonly line: ParsedLine;
  readonly decision: Promise<number | null> | null;
}

const WITHHELD_TEXT: Readonly<Record<WithheldReason, string>> = {
  secure_input: "Secure typing is on, so I can't look at the screen right now.",
  locked: "This Mac is locked.",
  persi_front: "Persi is in front. Switch to the app you want help with.",
  denied_app: "I don't look at this app.",
  no_permission: "Screen Recording is not allowed for Persi yet.",
  no_display: "I can't find the display under the pointer.",
  no_frame: "I couldn't get a picture of the screen. Try again.",
  stopped: "Stopped.",
};

const ONE_LINE = (text: string, max: number) => toSayText(text).slice(0, max);

/** Roles that take typed text; focusing one by Accessibility makes it the focused field. */
const TEXT_ROLE = /^(?:AXTextField|AXTextArea|AXComboBox|AXSearchField)$/;
/** Keys that move focus or submit, so the focus after them is unknown. */
const FOCUS_KEYS = new Set(["tab", "return", "enter", "space", "escape"]);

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

function centre(element: ScreenElement, frame: { width: number; height: number }) {
  const clamp = (value: number, size: number) => Math.min(size - 1, Math.max(0, value));
  return {
    x: clamp(Math.round(element.x + element.w / 2), frame.width),
    y: clamp(Math.round(element.y + element.h / 2), frame.height),
  };
}

/** Where a pointer action lands, or null for keys, typing into focus and opening an app. */
function targetOf(command: AgentCommand, obs: ObserveFrame) {
  switch (command.verb) {
    case "move":
    case "click":
    case "scroll": {
      const element = elementAt(obs.elements, command.x, command.y);
      return { point: { x: command.x, y: command.y }, element };
    }
    case "pressElement":
    case "typeElement":
    case "focusElement": {
      const element = obs.elements.find((item) => item.n === command.n);
      return element ? { point: centre(element, obs.frame), element } : null;
    }
    default:
      return null;
  }
}

export class LiveAgentLoop {
  readonly #deps: LoopDeps;
  readonly #voice: VoiceIntent;
  #generation = 0;
  #task: Task | null = null;
  #turnAbort: AbortController | null = null;
  #mode: LiveAgentMode;
  /** The mode the person last picked in the panel; `#mode` follows once a grant allows it. */
  #requested: LiveAgentMode;
  #paused = false;
  #closed = false;
  #cancelTick: (() => void) | null = null;
  #lastScroll: { dy: number; atMs: number } | undefined;
  readonly #handoffs = new Set<() => void>();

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
      case "final":
        this.#voiceActions(this.#voice.onFinal(event.utterance, event.revision, event.text, now));
        return;
      case "typed": {
        // A typed request closes any open utterance first; it has no utterance of its own.
        this.#voiceActions(this.#voice.retire());
        if (stopPhrase(event.text) !== null) return this.#stopTask();
        void this.#request(event.text, null, null);
        return;
      }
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
            task.clocks?.mark("audioEnd");
            task.clocks?.mark("final");
            task.promoted.resolve();
          }
          break;
        case "replace": {
          const inherit =
            task && this.#boundTo(task, action.utterance, action.planRevision) ? task : null;
          void this.#request(action.text, null, inherit);
          break;
        }
        case "run":
          void this.#request(action.text, null, null);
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
    if (cancelHelper)
      this.#deps.helper
        .request({ op: "cancel", generation: this.#generation })
        .catch(() => undefined);
    return this.#generation;
  }

  #stale(gen: number): boolean {
    return this.#closed || gen !== this.#generation;
  }

  #stopTask(): void {
    const task = this.#task;
    this.#invalidate(true);
    this.#paused = false;
    if (task) this.#finish(task, "stopped");
  }

  #takeover(): void {
    const task = this.#task;
    if (!task || task.finished) return;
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
    task.feedback =
      "The person used the mouse or keyboard. Look at the screen again before acting.";
    void this.#run(task, this.#generation, null);
  }

  // ---------------------------------------------------------------------------------------------
  // Requests and tasks

  async #request(
    text: string,
    bound: { readonly utterance: number; readonly revision: number } | null,
    inherit: Task | null,
  ): Promise<void> {
    const previous = this.#task;
    const gen = this.#invalidate(previous !== null);
    this.#paused = false;
    if (previous && previous !== inherit) this.#finish(previous, "stopped");
    else if (previous) this.#discard(previous);
    const now = this.#deps.now();
    const task: Task = {
      text: text.trim(),
      transcripts: [...(inherit?.transcripts ?? []), text.trim()].slice(
        -LIVE_AGENT_MAX_TRANSCRIPTS,
      ),
      bound,
      speculative: bound !== null,
      startedAt: inherit?.startedAt ?? now,
      turns: inherit?.turns ?? 0,
      history: [...(inherit?.history ?? [])],
      feedback: undefined,
      unverified: false,
      clocks: null,
      finalAt: bound === null ? now : null,
      verbs: [],
      typedSinceFocus: false,
      typedSoFar: "",
      finished: false,
      promoted: Promise.withResolvers<void>(),
      cancelDeadline: () => undefined,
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

    let first: ObserveFrame | null = null;
    if (!task.speculative) {
      first = await this.#observe(task, gen);
      if (!first || this.#stale(gen)) return;
      const match = matchInstant(task.text, {
        pointer: first.cursor,
        frame: first.frame,
        ...(this.#lastScroll ? { lastScroll: this.#lastScroll } : {}),
        nowMs: this.#deps.now(),
      });
      if (match) return this.#instant(task, match, first, gen);
    }
    this.#clocks(task, this.#mode === "guide" ? "guide" : "act");
    await this.#run(task, gen, first);
  }

  #clocks(task: Task, kind: ActionKind): void {
    // The final came before the kind was known: replay its moment into the clocks.
    const stamps = task.finalAt === null ? [] : [task.finalAt, task.finalAt];
    task.clocks = new ActionClocks({
      kind,
      clock: () => stamps.shift() ?? this.#deps.now(),
    });
    if (task.finalAt !== null) {
      task.clocks.mark("audioEnd");
      task.clocks.mark("final");
    }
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
      observed = null;
      if (next === "end") return;
    }
  }

  #budget(task: Task): void {
    this.#say(`I ran out of steps for this request.`).catch(() => undefined);
    this.#finish(task, "budget");
  }

  /** Before every capture and every effect. A lost grant stops the session. */
  async #grantOk(task: Task, gen: number): Promise<boolean> {
    const ok = await this.#deps.grants.check().catch(() => false);
    if (this.#stale(gen)) return false;
    if (ok) return true;
    this.#invalidate(false);
    this.#finish(task, "stopped");
    this.#deps.lost();
    return false;
  }

  async #observe(task: Task, gen: number): Promise<ObserveFrame | null> {
    if (!(await this.#grantOk(task, gen))) return null;
    const reply = await this.#deps.helper
      .request({ op: "observe", elements: true })
      .catch(() => null);
    if (this.#stale(gen)) return null;
    if (!reply || "error" in reply) {
      this.#finish(task, "failed");
      return null;
    }
    if ("withheld" in reply) {
      if (reply.withheld === "persi_front" && task.turns > 0 && this.#mode === "guide") {
        // The person went to Persi in the middle of a lesson: the step is unanswered, not refused.
        this.#finish(task, "asked");
        return null;
      }
      await this.#say(WITHHELD_TEXT[reply.withheld]).catch(() => undefined);
      this.#finish(task, reply.withheld === "stopped" ? "stopped" : "refused");
      return null;
    }
    return reply;
  }

  #finish(task: Task, outcome: ActionOutcome): void {
    if (task.finished) return;
    task.finished = true;
    task.cancelDeadline();
    if (this.#task === task) this.#task = null;
    if (!task.clocks) this.#clocks(task, this.#mode === "guide" ? "guide" : "act");
    task.clocks!.finish(outcome);
    this.#deps.record({ ...task.clocks!.row(), verbs: [...task.verbs], turns: task.turns });
    if (!this.#closed)
      this.#state(outcome === "done" ? "done" : outcome === "failed" ? "error" : "idle");
  }

  /** A speculative plan that never became the request: no row, no word. */
  #discard(task: Task): void {
    if (task.finished) return;
    task.finished = true;
    task.cancelDeadline();
    if (this.#task === task) this.#task = null;
  }

  #state(state: LiveAgentState, transcript?: string): void {
    if (this.#closed) return;
    this.#deps.helper.notify({
      op: "state",
      state,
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
    const results = match.lines.map((line) => ({
      ...parseCommandLine(line, obs.frame),
      line,
    })) as ParsedLine[];
    if (this.#mode === "guide" && results.some((r) => !allowedInMode(r, "guide").admit)) {
      await this.#say(`Guide mode shows the way and never acts. Switch to Act to do it.`).catch(
        () => undefined,
      );
      return this.#finish(task, "refused");
    }
    const turn = this.#newTurn(obs);
    for (const line of results) {
      if (this.#stale(gen) || task.finished || turn.halted) break;
      await this.#process(task, turn, { line, decision: null }, gen);
      if (line.kind === "command" && line.command.verb === "scroll")
        this.#lastScroll = { dy: line.command.dy, atMs: this.#deps.now() };
    }
    if (this.#stale(gen) || task.finished) return;
    if (turn.halted) return this.#finish(task, task.unverified ? "unverified" : "failed");
    const changed = await this.#settle(task, turn, gen, CHANGE_WAIT_MS);
    if (this.#stale(gen) || task.finished) return;
    // Nothing visible changed (the end of a page, a pointer already there): not proven done.
    this.#finish(task, task.unverified || !changed ? "unverified" : "done");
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
      said: false,
      done: false,
      asked: false,
      lastT: obs.t,
      focus: obs.focused,
      focusHint: null,
    };
  }

  async #turn(task: Task, gen: number, first: ObserveFrame | null): Promise<"next" | "end"> {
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
      frame: { jpeg: obs.frame.jpeg, width: obs.frame.width, height: obs.frame.height, ageMs: 0 },
      cursor: obs.cursor,
      app: { name: obs.app.name },
      elements: obs.elements,
      history: task.history.slice(-LIVE_AGENT_MAX_HISTORY),
      ...(feedback ? { feedback } : {}),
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
    if (this.#stale(gen) || task.finished) return "end";
    if (turn.halted) return "next";
    if (turn.asked) {
      this.#finish(task, "asked");
      return "end";
    }
    if (turn.done) {
      if (turn.acted) await this.#settle(task, turn, gen, CHANGE_WAIT_MS);
      if (this.#stale(gen) || task.finished) return "end";
      this.#finish(task, task.unverified ? "unverified" : "done");
      return "end";
    }
    if (this.#mode === "guide" && (turn.drew || turn.said)) {
      // A lesson step: wait for the person to do it, then check whether it happened.
      const changed = await this.#settle(task, turn, gen, GUIDE_WAIT_MS);
      if (this.#stale(gen) || task.finished) return "end";
      if (!changed) {
        this.#finish(task, "asked");
        return "end";
      }
      this.#feedback(
        task,
        "The screen changed after the last step. Check whether the expected result appeared before the next step.",
      );
      return "next";
    }
    if (turn.acted) {
      await this.#settle(task, turn, gen, CHANGE_WAIT_MS);
      return this.#stale(gen) || task.finished ? "end" : "next";
    }
    this.#finish(task, "asked");
    return "end";
  }

  /** Waits for the screen to change after the turn's last effect; marks the change. */
  async #settle(task: Task, turn: Turn, gen: number, timeoutMs: number): Promise<boolean> {
    const reply = await this.#deps.helper
      .request({ op: "waitChange", after: turn.lastT, timeoutMs })
      .catch(() => null);
    if (this.#stale(gen) || !reply || "error" in reply) return false;
    if (reply.changed) task.clocks?.mark("changed");
    return reply.changed;
  }

  #enqueue(task: Task, turn: Turn, line: ParsedLine, gen: number): void {
    // The risk score starts as soon as the line is parsed, so it is ready at the head.
    let decision: Promise<number | null> | null = null;
    const grant = this.#deps.grants.grant;
    if (
      line.kind === "command" &&
      grant &&
      grant.decider !== "off" &&
      needsRiskScore(line.command) &&
      allowedInMode(line, this.#mode).admit
    ) {
      const target = targetOf(line.command, turn.obs)?.element;
      const request: LiveAgentDecideRequest = {
        session: grant.session,
        command: line.canonical,
        target: target ? { role: target.role, name: target.name } : null,
        app: turn.obs.app.name,
        task: task.text,
      };
      decision = this.#deps.server
        .decide(request, turn.abort.signal)
        .then((answer) => decisionScore(request, answer))
        .catch(() => null);
    }
    const item: Item = { line, decision };
    turn.chain = turn.chain.then(() => this.#process(task, turn, item, gen));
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
      if (line.kind === "reject")
        this.#feedback(task, `A line was rejected: ${ONE_LINE(admission.reason, 200)}.`);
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
        const t = await this.#say(line.text, gen);
        // A Guide step waits for change after the person heard it, not after the frame.
        if (t !== null) turn.lastT = Math.max(turn.lastT, t);
        return;
      }
      case "done":
        turn.done = true;
        if (line.summary) await this.#say(line.summary, gen);
        return;
      case "handoff":
        if (admission.simulated) {
          this.#history(task, line, "simulated");
          turn.asked = true;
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
    const now = this.#deps.now();
    this.#voiceActions(this.#voice.onSpeaking(true, now));
    try {
      const reply = await this.#deps.helper.request({
        op: "say",
        text: line,
        speak: this.#deps.speak,
      });
      return "t" in reply ? reply.t : null;
    } finally {
      this.#voiceActions(this.#voice.onSpeaking(false, this.#deps.now()));
    }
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
    task.clocks?.mark("firstTarget");
    const reply = await this.#deps.helper
      .request({ op: "ink", obs: turn.obs.obs, ...wire })
      .catch(() => null);
    if (this.#stale(gen)) return;
    turn.drew = true;
    // A change while the model was still writing is not the person doing the step.
    if (reply && "t" in reply) turn.lastT = Math.max(turn.lastT, reply.t);
    this.#history(task, line, reply && "drawn" in reply && reply.drawn ? "ok" : "error");
  }

  async #handoff(
    task: Task,
    turn: Turn,
    line: Extract<ParsedLine, { kind: "handoff" }>,
    gen: number,
  ): Promise<void> {
    const grant = this.#deps.grants.grant;
    if (!grant) return;
    turn.asked = true;
    const reply = await this.#deps.helper
      .request({ op: "handoff", text: line.text, destination: HANDOFF_DESTINATION })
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
    const sent = await this.#deps.server.handoff(request).catch(() => ({ ok: false }) as const);
    if (this.#closed) return;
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
      case "open":
        turn.focusHint = null;
        turn.focus = null;
        return;
      case "press":
        if (!known || command.keys.some((key) => FOCUS_KEYS.has(key))) {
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
    const obs = turn.obs;
    const target = targetOf(command, obs);
    const keyed = command.verb === "type" || command.verb === "press";
    let assessment: Assessment = assessCommand(command, {
      task: task.text,
      app: { name: obs.app.name, bundleId: obs.app.bundleId },
      target: target?.element
        ? { role: target.element.role, name: target.element.name }
        : keyed
          ? turn.focusHint
          : null,
      // Never the frame's focus once an earlier line of this turn may have moved it.
      focused: turn.focus,
      typedSinceFocus: task.typedSinceFocus,
      ...(task.typedSoFar ? { typedSoFar: task.typedSoFar } : {}),
      speculative: task.speculative,
    });
    if (decision && assessment.verdict === "allow") {
      const score = await decision;
      if (this.#stale(gen) || turn.halted) return;
      assessment = mergeRisk(assessment, score);
    }
    if (assessment.verdict === "deny" || assessment.verdict === "hold") {
      this.#history(
        task,
        line,
        assessment.verdict === "deny" ? "denied" : "held",
        assessment.reason,
      );
      this.#feedback(task, `A step was refused: ${ONE_LINE(assessment.reason, 200)}.`);
      turn.halted = true;
      turn.abort.abort();
      return;
    }
    if (assessment.verdict === "confirm") {
      if (!(await this.#grantOk(task, gen))) return;
      this.#state("waiting");
      const at = target?.point;
      const answer = await this.#deps.helper
        .request({
          op: "confirm",
          obs: obs.obs,
          text: ONE_LINE(assessment.confirmText ?? "Confirm this step", 200),
          seconds: this.#deps.confirmSeconds,
          ...(at ? { x: at.x, y: at.y } : {}),
        })
        .catch(() => null);
      if (this.#stale(gen)) return;
      if (!answer || "error" in answer || answer.answer !== "approve") {
        this.#history(task, line, "cancelled");
        return this.#finish(task, "stopped");
      }
    }
    if (!(await this.#grantOk(task, gen))) return;
    this.#state("working");
    if (target) {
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
        this.#feedback(task, "The pointer could not reach the target. Look again.");
        turn.halted = true;
        turn.abort.abort();
        return;
      }
      task.clocks?.mark("landed");
    }
    task.clocks?.mark("posted");
    task.verbs.push(command.verb);
    const reply = await this.#deps.helper
      .request({ op: "act", obs: obs.obs, command, dryRun: simulated })
      .catch(() => null);
    if (this.#stale(gen)) return;
    task.clocks?.mark("acknowledged");
    turn.acted = true;
    this.#moveFocus(turn, command, target?.element, reply && !("error" in reply) && reply.outcome);
    if (!reply) {
      // The pipe went away mid-action: delivery is uncertain and the session is ending.
      task.unverified = true;
      return this.#finish(task, "unverified");
    }
    if ("error" in reply) {
      if (reply.error === "stopped") return this.#finish(task, "stopped");
      const stale = reply.error === "stale_observation" || reply.error === "unknown_observation";
      this.#history(task, line, stale ? "stale_target" : "error", reply.error);
      this.#feedback(
        task,
        stale ? "The screen changed before the step. Look again." : "A step failed.",
      );
      turn.halted = true;
      turn.abort.abort();
      return;
    }
    turn.lastT = reply.t;
    switch (reply.outcome) {
      case "done":
        this.#history(task, line, simulated ? "simulated" : "ok");
        if (command.verb === "type" || command.verb === "typeElement") {
          task.typedSinceFocus = true;
          task.typedSoFar = (task.typedSoFar + command.text).slice(-4_000);
        } else if (
          command.verb === "click" ||
          command.verb === "pressElement" ||
          command.verb === "focusElement" ||
          command.verb === "open"
        ) {
          task.typedSinceFocus = false;
          task.typedSoFar = "";
        }
        return;
      case "refused":
        this.#history(task, line, "refused", reply.reason);
        this.#feedback(task, "The helper refused a step.");
        break;
      case "stale_target":
        this.#history(task, line, "stale_target");
        this.#feedback(task, "The target changed before the step. Look again.");
        break;
      case "unknown_effect":
        // Never retried, never success: the next turn looks at what actually happened.
        task.unverified = true;
        this.#history(task, line, "unknown_effect");
        this.#feedback(task, "It is not certain the last step happened. Look before repeating it.");
        break;
      case "stopped":
        return this.#finish(task, "stopped");
    }
    turn.halted = true;
    turn.abort.abort();
  }
}
