/**
 * ChatGPT voice for Persi Jarvis (1953, route B), the desktop's half. The server runs the person's
 * own Codex, which posts the hidden voice window's offer with its own ChatGPT sign-in; this relay
 * joins the helper, the window and that stream, behind the same seam GPT-Live voice uses.
 *
 * - The helper keeps the microphone. Its `voiceIn` frames go to the window's outgoing track, and
 *   the audio the window lets through (only inside a Persi line) plays on the helper, so its
 *   half duplex holds as for GPT-Live: no frames and no listening while it plays.
 * - A turn starts only from the helper's own final. Each helper utterance is named to the server
 *   when it opens and when it closes; the server binds Codex's user transcript to it. The final
 *   is held until that utterance's transcript is final, for at most
 *   `LIVE_AGENT_PLAN_VOICE_AWAIT_MS`; then the words from this Mac are used, with a note. A
 *   transcript for an utterance no final is waiting on, or one that came too late, starts nothing.
 * - Only lines the planner released are said, each for the utterance its turn came from. The
 *   server opens the window's gate just before Codex speaks it.
 * - Any refusal, a stream that drops, or a window that fails falls back to this Mac for the rest
 *   of the session.
 */
import {
  LIVE_AGENT_MAX_SAY_TEXT,
  LIVE_AGENT_MAX_TEXT,
} from "@specweave-studio/shared/liveAgent/limits";
import {
  LIVE_AGENT_PLAN_VOICE_BACKEND,
  isVoicePcm,
  toSayText,
  type LiveAgentBridgeError,
  type LiveAgentBridgeResult,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  LIVE_AGENT_PLAN_VOICE_AWAIT_MS,
  reportedVoiceModel,
  type LiveAgentPlanVoiceChunk,
  type LiveAgentPlanVoiceFallbackReason,
  type LiveAgentPlanVoiceSend,
} from "@specweave-studio/shared/liveAgent/voiceSession";

import type { PlanVoiceStreamResult } from "./LiveAgentServer.ts";
import type { OpenVoiceWindow, VoiceWindow } from "./LiveAgentVoiceWindow.ts";
import type { FinalEvent, VoiceHelperRequest } from "./liveAgentVoice.ts";

/**
 * The seam the session drives, whichever voice serves: GPT-Live (`VoiceRelay`) or ChatGPT voice
 * (`PlanVoiceRelay`). `utteranceOpened` gets the helper's utterance number.
 */
export interface LiveVoice {
  open(): void;
  input(pcm: string): void;
  utteranceOpened(utterance: number): void;
  final(event: FinalEvent, deliver: (event: FinalEvent) => void): void;
  typed(): void;
  say(text: string): Promise<boolean>;
  playing(on: boolean): void;
  interrupt(): void;
  close(): void;
}

/** No answer, or no connected peer, by then: ChatGPT voice is unreachable for this session. */
export const PLAN_VOICE_OPEN_WAIT_MS = 25_000;

/** Microphone audio kept while the peer connects, so the first word is heard. */
export const PLAN_VOICE_PREROLL_BYTES = 24_000 * 2;

/** Remote audio waiting for the helper, at most: older blocks are dropped first. */
const MAX_PLAY_QUEUE = 64;

/** The window's own cap on one span, as the server's: 2 s plus 80 ms a character. */
export const planSpanCapMs = (text: string) => 2_000 + 80 * text.length;

type FallbackReason = LiveAgentPlanVoiceFallbackReason;

/** What the person reads in the pill when ChatGPT voice cannot serve. Shown, never spoken. */
const PLAN_VOICE_WHY: Record<FallbackReason, string> = {
  not_built: "ChatGPT voice is not available in this version of Persi.",
  team_rules: "Team rules turn off ChatGPT voice.",
  consent_required: "Confirm in Settings that OpenAI ChatGPT voice receives your voice first.",
  busy: "ChatGPT voice is already open for this session.",
  codex_missing: "ChatGPT voice needs Codex, and Codex is not installed or is off in Settings.",
  untested_version: "ChatGPT voice has not been checked with this Codex version.",
  not_isolated: "Codex could not run with every tool off.",
  signed_out: "Codex is signed out.",
  not_chatgpt: "Codex is not signed in with a ChatGPT account.",
  credits: "Your ChatGPT plan could charge credits for voice.",
  limit_reached: "Your ChatGPT plan's voice limit is reached.",
  refused: "ChatGPT voice refused the session.",
  unreachable: "ChatGPT voice could not be reached.",
  invalid_response: "ChatGPT voice sent an answer Persi does not accept.",
};

/** The pill's note for a ChatGPT voice fallback: this Mac hears and speaks for the rest. */
export function planVoiceFallbackText(reason: FallbackReason): string {
  return `${PLAN_VOICE_WHY[reason]} Using speech recognition and the voice on this Mac.`;
}

/** Shown when one request's words came from this Mac because ChatGPT voice's did not come in time. */
export const PLAN_VOICE_SLOW_TEXT =
  "ChatGPT voice was slow, so this request used speech recognition on this Mac.";

function refusalReason(
  error: LiveAgentBridgeError | "malformed" | "too_large" | "no_end",
): FallbackReason {
  switch (error) {
    case "consent_required":
      return "consent_required";
    case "rules_hold":
      return "team_rules";
    case "busy":
      return "busy";
    case "malformed":
    case "too_large":
      return "invalid_response";
    default:
      return "unreachable";
  }
}

export interface PlanVoiceServer {
  planVoice(
    session: string,
    sdp: string,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentPlanVoiceChunk) => void,
  ): Promise<PlanVoiceStreamResult>;
  planVoiceSend(
    body: LiveAgentPlanVoiceSend,
    signal?: AbortSignal,
  ): Promise<LiveAgentBridgeResult<{ readonly ok: true }>>;
}

export interface PlanVoiceRelayDeps {
  readonly server: PlanVoiceServer;
  readonly window: OpenVoiceWindow;
  /** The live grant's session id, or null while there is none. */
  readonly session: () => string | null;
  readonly helper: (request: VoiceHelperRequest) => Promise<unknown>;
  readonly now: () => number;
  readonly after: (ms: number, run: () => void) => () => void;
  /** ChatGPT voice gave up for this session: show `planVoiceFallbackText`. */
  readonly fallback: (reason: FallbackReason) => void;
  /** One request's words came from this Mac: show `PLAN_VOICE_SLOW_TEXT`. */
  readonly note: (text: string) => void;
}

interface Held {
  readonly event: FinalEvent;
  readonly deliver: (event: FinalEvent) => void;
  readonly at: number;
  readonly cancel: () => void;
}

/**
 * `closed`: none open, the next speech or talk press opens one. `opening`: the window is making
 * its offer or the server has not answered. `open`: answered, serving. `fallback`: this Mac serves
 * for the rest of the session. `over`: stopped.
 */
export type PlanVoiceRelayState = "closed" | "opening" | "open" | "fallback" | "over";

/** What goes up, in order, one send in flight: a line never overtakes its utterance. */
type Control =
  | { readonly m: "utterance"; readonly utterance: number; readonly open: boolean }
  | { readonly m: "interrupt" }
  | {
      readonly m: "say";
      readonly utterance: number;
      readonly text: string;
      /** True once the server took the line, false when this Mac must speak it. */
      readonly taken: (taken: boolean) => void;
    };

export class PlanVoiceRelay implements LiveVoice {
  readonly #deps: PlanVoiceRelayDeps;
  #state: PlanVoiceRelayState = "closed";
  /** Moves with each voice session, so a late answer of an ended one changes nothing. */
  #generation = 0;
  #abort: AbortController | null = null;
  #cancelOpenWait: (() => void) | null = null;
  #window: VoiceWindow | null = null;
  #connected = false;
  #voice: string | null = null;
  /** The grant the open stream belongs to; every send names it. */
  #streamSession: string | null = null;
  #preroll: Buffer[] = [];
  #prerollBytes = 0;
  /** Control messages in order, one send in flight. */
  #out: Control[] = [];
  #sending = false;
  /** The helper's newest utterance, whether it is still open, and the newest the server knows. */
  #utterance = 0;
  #utteranceOpen = false;
  #announced = 0;
  /** A final transcript for the newest utterance that came before the helper's own final. */
  #early: { readonly utterance: number; readonly text: string } | null = null;
  /** The newest utterance a turn already went out for: later words for it start nothing. */
  #released = 0;
  #held: Held | null = null;
  /** The utterance the newest turn came from; null for a typed request. */
  #turnUtterance: number | null = null;
  /** The line sent last: the window's span cap is counted from it. */
  #sayText = "";
  /** After a talk press: remote audio is dropped until the next line opens the gate. */
  #squelched = false;
  #play: Buffer[] = [];
  #playing = false;
  #playSeq = 0;
  #model: string | null = null;

  constructor(deps: PlanVoiceRelayDeps) {
    this.#deps = deps;
  }

  get state(): PlanVoiceRelayState {
    return this.#state;
  }

  /** The model id the session itself reported, or null: never what Persi asked for. */
  get model(): string | null {
    return this.#model;
  }

  /** The talk shortcut or speech on the helper: opens a session unless one is open or it gave up. */
  open(): void {
    if (this.#state !== "closed") return;
    const session = this.#deps.session();
    if (session === null) return;
    const generation = ++this.#generation;
    const abort = new AbortController();
    this.#abort = abort;
    this.#state = "opening";
    this.#voice = null;
    this.#connected = false;
    this.#streamSession = session;
    this.#announced = 0;
    this.#early = null;
    this.#dropOut();
    const mine = () => this.#generation === generation;
    this.#cancelOpenWait = this.#deps.after(PLAN_VOICE_OPEN_WAIT_MS, () => {
      if (mine() && (this.#state === "opening" || !this.#connected)) this.#fallBack("unreachable");
    });
    const window = this.#deps.window({
      connected: () => {
        if (!mine()) return;
        this.#connected = true;
        if (this.#voice !== null) this.#ready();
      },
      failed: () => {
        if (mine()) this.#fallBack("unreachable");
      },
      audio: (pcm) => {
        if (mine()) this.#remote(pcm);
      },
      model: (id) => {
        if (mine()) this.#model = reportedVoiceModel(id);
      },
    });
    this.#window = window;
    void window
      .offer()
      .then((sdp) => {
        if (!mine() || this.#state !== "opening") return;
        if (sdp === null) return this.#fallBack("unreachable");
        void this.#deps.server
          .planVoice(session, sdp, abort.signal, (chunk) => {
            if (mine()) this.#chunk(chunk);
          })
          .catch((): PlanVoiceStreamResult => ({ ok: false, error: "unavailable" }))
          .then((result) => {
            if (mine()) this.#ended(result);
          });
      })
      .catch(() => {
        if (mine()) this.#fallBack("unreachable");
      });
  }

  /** One helper `voiceIn` frame: to the window's outgoing track once the peer is connected. */
  input(pcm: string): void {
    if (this.#state === "fallback" || this.#state === "over" || !isVoicePcm(pcm)) return;
    const bytes = Buffer.from(pcm, "base64");
    if (this.#state === "open" && this.#connected && this.#window !== null) {
      this.#window.pcm(bytes);
      return;
    }
    this.#preroll.push(bytes);
    this.#prerollBytes += bytes.length;
    while (this.#prerollBytes > PLAN_VOICE_PREROLL_BYTES && this.#preroll.length > 1)
      this.#prerollBytes -= this.#preroll.shift()!.length;
  }

  /** The helper heard utterance `utterance` start (its first partial). */
  utteranceOpened(utterance: number): void {
    // A final still waiting would take the new utterance's words: it uses this Mac's.
    this.#release(null);
    if (utterance > this.#utterance) {
      this.#utterance = utterance;
      this.#utteranceOpen = true;
      this.#early = null;
      if (this.#state === "open") this.#announce(utterance, true);
    }
    this.open();
  }

  /**
   * The helper's final: the one place a voice turn starts. Held for the server's transcript of the
   * same utterance only when the server knew that utterance; else delivered at once.
   */
  final(event: FinalEvent, deliver: (event: FinalEvent) => void): void {
    this.#release(null);
    const utterance = event.utterance;
    if (utterance > this.#utterance) {
      this.#utterance = utterance;
      this.#early = null;
    }
    const known = this.#state === "open" && this.#announced === utterance;
    if (utterance === this.#utterance && this.#utteranceOpen) {
      this.#utteranceOpen = false;
      if (known) this.#announce(utterance, false);
    }
    if (event.text.trim() === "") {
      deliver(event);
      return;
    }
    this.#turnUtterance = known ? utterance : null;
    if (!known) {
      this.#released = Math.max(this.#released, utterance);
      deliver(event);
      return;
    }
    const cancel = this.#deps.after(LIVE_AGENT_PLAN_VOICE_AWAIT_MS, () => {
      if (this.#held?.event === event) this.#release(null, true);
    });
    this.#held = { event, deliver, at: this.#deps.now(), cancel };
    const early = this.#early;
    if (early !== null && early.utterance === utterance) this.#release(early.text);
  }

  /** A typed request: its replies belong to no utterance, so this Mac speaks them. */
  typed(): void {
    this.#turnUtterance = null;
  }

  /**
   * A line the planner released. True once the server took it for ChatGPT voice to say, so the
   * helper only shows it; false when this Mac should speak it, also when the server dropped it.
   */
  say(text: string): Promise<boolean> {
    const line = toSayText(text).slice(0, LIVE_AGENT_MAX_SAY_TEXT);
    const utterance = this.#turnUtterance;
    if (
      this.#state !== "open" ||
      this.#voice === null ||
      utterance === null ||
      utterance !== this.#utterance ||
      line.trim() === ""
    )
      return Promise.resolve(false);
    const taken = Promise.withResolvers<boolean>();
    this.#queue({ m: "say", utterance, text: line, taken: taken.resolve });
    return taken.promise;
  }

  /** The helper's `voicePlaying`: the outgoing track sends silence while it plays. */
  playing(on: boolean): void {
    this.#window?.playing(on);
  }

  /** The talk shortcut: the line stops now, and what still comes of it is dropped. */
  interrupt(): void {
    this.#squelched = true;
    this.#play = [];
    if (this.#state === "over") return;
    this.#window?.interrupt();
    if (this.#state === "open") this.#queue({ m: "interrupt" });
    void this.#deps.helper({ op: "voiceStop" }).catch(() => undefined);
  }

  /** Stop or the end of the session: the window goes, and nothing more is sent or played. */
  close(): void {
    if (this.#state === "over") return;
    const voice = this.#state === "open" ? this.#voice : null;
    const session = this.#streamSession;
    this.#state = "over";
    this.#generation++;
    this.#release(null);
    this.#dropOut();
    this.#shutWindow();
    this.#play = [];
    this.#squelched = true;
    const abort = this.#abort;
    this.#abort = null;
    if (voice !== null && session !== null) {
      // The close goes first; the stream is dropped once the server took it or refused it.
      void this.#deps.server
        .planVoiceSend({ session, voice, m: "close" })
        .catch(() => undefined)
        .finally(() => abort?.abort());
    } else abort?.abort();
    void this.#deps.helper({ op: "voiceStop" }).catch(() => undefined);
  }

  #chunk(chunk: LiveAgentPlanVoiceChunk): void {
    if (this.#state === "over" || this.#state === "fallback") return;
    switch (chunk.t) {
      case "answer":
        if (this.#state !== "opening") return;
        this.#state = "open";
        this.#voice = chunk.voice;
        this.#window?.answer(chunk.sdp);
        // The helper's utterance still open goes up now, so its words bind to it.
        if (this.#utteranceOpen && this.#utterance > 0) this.#announce(this.#utterance, true);
        if (this.#connected) this.#ready();
        return;
      case "transcript": {
        if (!chunk.final || chunk.utterance <= this.#released) return;
        const text = chunk.text.trim();
        if (this.#held?.event.utterance === chunk.utterance) {
          this.#release(text === "" ? null : text);
          return;
        }
        // Words for the newest utterance before the helper's own final: kept for it.
        if (chunk.utterance === this.#utterance && text !== "")
          this.#early = { utterance: chunk.utterance, text };
        return;
      }
      case "line":
        if (chunk.on) {
          this.#squelched = false;
          this.#window?.line(true, planSpanCapMs(this.#sayText));
        } else this.#window?.line(false);
        return;
      case "fallback":
        this.#fallBack(chunk.reason);
        return;
      case "end":
        return;
    }
  }

  /** Answered and connected: the audio heard meanwhile goes to the window. */
  #ready(): void {
    this.#cancelOpenWait?.();
    this.#cancelOpenWait = null;
    const window = this.#window;
    if (window === null) return;
    for (const pcm of this.#preroll) window.pcm(pcm);
    this.#preroll = [];
    this.#prerollBytes = 0;
  }

  #ended(result: PlanVoiceStreamResult): void {
    this.#abort = null;
    this.#cancelOpenWait?.();
    this.#cancelOpenWait = null;
    if (this.#state === "over" || this.#state === "fallback") return;
    if (result.ok && (result.end === "idle" || result.end === "closed" || result.end === "limit")) {
      // Closed for quiet or its time cap: the next speech or talk press opens a new one.
      this.#toClosed();
      return;
    }
    if (result.ok && result.end === "revoked") {
      const current = this.#deps.session();
      // A mode change swapped the grant: the next speech opens on the new one. Else nothing does.
      const replaced = current !== null && current !== this.#streamSession;
      this.#toClosed();
      if (!replaced) this.#state = "over";
      return;
    }
    this.#fallBack(
      result.ok
        ? "unreachable"
        : refusalReason(result.error === "aborted" ? "unavailable" : result.error),
    );
  }

  #toClosed(): void {
    this.#generation++;
    this.#state = "closed";
    this.#voice = null;
    this.#dropOut();
    this.#release(null);
    this.#shutWindow();
  }

  #fallBack(reason: FallbackReason): void {
    if (this.#state === "over" || this.#state === "fallback") return;
    const voice = this.#state === "open" ? this.#voice : null;
    const session = this.#streamSession;
    this.#state = "fallback";
    this.#generation++;
    this.#cancelOpenWait?.();
    this.#cancelOpenWait = null;
    this.#dropOut();
    this.#play = [];
    this.#squelched = true;
    this.#turnUtterance = null;
    this.#shutWindow();
    const abort = this.#abort;
    this.#abort = null;
    if (voice !== null && session !== null)
      void this.#deps.server
        .planVoiceSend({ session, voice, m: "close" })
        .catch(() => undefined)
        .finally(() => abort?.abort());
    else abort?.abort();
    // The helper's recognizer and the system voice serve from now; a held final uses its words.
    this.#release(null);
    void this.#deps.helper({ op: "voiceStop", fallback: true }).catch(() => undefined);
    this.#deps.fallback(reason);
  }

  /** Nothing queued goes up: a line still waiting is spoken on this Mac. */
  #dropOut(): void {
    for (const control of this.#out.splice(0)) if (control.m === "say") control.taken(false);
  }

  #shutWindow(): void {
    const window = this.#window;
    this.#window = null;
    this.#connected = false;
    this.#preroll = [];
    this.#prerollBytes = 0;
    window?.close();
  }

  /** Lets the held final go: with ChatGPT voice's words, or with the words from this Mac. */
  #release(words: string | null, slow = false): void {
    const held = this.#held;
    if (!held) return;
    this.#held = null;
    held.cancel();
    this.#early = null;
    this.#released = Math.max(this.#released, held.event.utterance);
    const waited = Math.max(0, Math.round(this.#deps.now() - held.at));
    const later = (ms: number | undefined, max: number) =>
      ms === undefined ? undefined : Math.min(max, ms + waited);
    const timing: Partial<FinalEvent> = {};
    const audioEnd = later(held.event.audioEndMsAgo, 60_000);
    if (audioEnd !== undefined) Object.assign(timing, { audioEndMsAgo: audioEnd });
    for (const key of [
      "turnStartMsAgo",
      "firstSoundMsAgo",
      "firstSentMsAgo",
      "firstPartialMsAgo",
    ] as const) {
      const value = later(held.event[key], 120_000);
      if (value !== undefined) Object.assign(timing, { [key]: value });
    }
    if (words !== null) {
      held.deliver({
        ...held.event,
        ...timing,
        text: toSayText(words).slice(0, LIVE_AGENT_MAX_TEXT),
        speech: LIVE_AGENT_PLAN_VOICE_BACKEND,
      });
      return;
    }
    if (slow) this.#deps.note(PLAN_VOICE_SLOW_TEXT);
    held.deliver({ ...held.event, ...timing });
  }

  #announce(utterance: number, open: boolean): void {
    if (open) this.#announced = utterance;
    this.#queue({ m: "utterance", utterance, open });
  }

  #queue(control: Control): void {
    this.#out.push(control);
    this.#pump();
  }

  #pump(): void {
    if (this.#sending || this.#state !== "open" || this.#voice === null) return;
    const session = this.#streamSession;
    const head = this.#out.shift();
    if (session === null || head === undefined) return;
    const voice = this.#voice;
    let body: LiveAgentPlanVoiceSend;
    if (head.m === "say") {
      // A later utterance opened while this line waited: this Mac speaks it.
      if (head.utterance !== this.#utterance) {
        head.taken(false);
        return this.#pump();
      }
      this.#sayText = head.text;
      body = { session, voice, m: "say", utterance: head.utterance, text: head.text };
    } else
      body =
        head.m === "utterance"
          ? { session, voice, m: "utterance", utterance: head.utterance, open: head.open }
          : { session, voice, m: "interrupt" };
    const generation = this.#generation;
    this.#sending = true;
    void this.#deps.server
      .planVoiceSend(body, this.#abort?.signal)
      .catch(() => null)
      .then((result) => {
        this.#sending = false;
        if (head.m === "say")
          head.taken(
            result?.ok === true && this.#generation === generation && this.#state === "open",
          );
        if (this.#generation === generation) this.#pump();
      });
  }

  /** Remote audio inside a Persi line, to the helper's player, one request at a time, in order. */
  #remote(pcm: Buffer): void {
    if (this.#state !== "open" || this.#squelched) return;
    this.#play.push(pcm);
    if (this.#play.length > MAX_PLAY_QUEUE) this.#play.shift();
    void this.#playNext();
  }

  async #playNext(): Promise<void> {
    if (this.#playing) return;
    this.#playing = true;
    try {
      for (;;) {
        const pcm = this.#play.shift();
        if (pcm === undefined || this.#state !== "open") return;
        await this.#deps
          .helper({ op: "voicePlay", seq: ++this.#playSeq, pcm: pcm.toString("base64") })
          .catch(() => undefined);
      }
    } finally {
      this.#playing = false;
    }
  }
}
