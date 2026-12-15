/**
 * Which answer audio reaches the phone, and when, while ElevenLabs speaks
 * GPT-Live's answers (1705 AC-03). Pure state: the session feeds it GPT-Live's
 * output, the person speaking and the ElevenLabs speaker's events, and runs
 * the actions it returns, in order.
 *
 * - GPT-Live sends no reply ids and no "answer done": output after
 *   `ANSWER_GAP_MS` of quiet, or after the person spoke, is a new answer.
 * - ElevenLabs follows GPT-Live's own turn-taking. Answer text that falls in
 *   the interrupt squelch is lost, so that answer plays in GPT-Live's voice,
 *   as does an answer with no text to voice after `NO_TEXT_MS`.
 * - Each answer holds GPT-Live's own audio until ElevenLabs speaks it.
 *   Answers reach the phone strictly in order: an answer waits while an
 *   earlier one is still pending or still being voiced.
 * - ElevenLabs failing, not starting an answer's audio within `SLOW_MS`, or
 *   stopping mid-answer for `SLOW_MS`, puts the answers it was given into
 *   GPT-Live's voice (1886): one it had not started plays its held audio, one
 *   it had started ends where ElevenLabs stopped, never a switch of voice
 *   mid-sentence or a repeat. The next answer tries ElevenLabs again.
 * - Only a refused key or a spent quota (`elFailed(reason, true)`) makes the
 *   rest of the session GPT-Live's voice.
 * - Each time the voice the phone hears changes, a `voice` action comes
 *   before the audio, so the phone can say so (1886 AC-13).
 */
export const ANSWER_GAP_MS = 1_000;
/** An answer with no text for ElevenLabs this long after its first output plays in GPT-Live's voice. */
export const NO_TEXT_MS = 1_500;
/** ElevenLabs not starting, or not going on with, an answer's audio this long: that answer falls back. */
export const SLOW_MS = 2_500;
/** Answers kept at once; more means ElevenLabs is far behind, and every answer kept falls back. */
export const ANSWERS_KEPT = 8;
/** GPT-Live audio held per answer (base64 of 24 kHz PCM16): 15 s; beyond it the newest is dropped. */
const HELD_MAX_BYTES = 15 * 64_000;

export type VoiceOutAction =
  /** `heard`: ElevenLabs audio of that answer; report `elHeard` once the phone got it. */
  | { readonly type: "play"; readonly pcm: string; readonly heard?: number }
  | { readonly type: "speak"; readonly text: string; readonly answer: number }
  /** `reason`: ElevenLabs gave up on the answers it had, which play in GPT-Live's voice. */
  | { readonly type: "cancel"; readonly reason?: string }
  /** The audio after this is in GPT-Live's voice (`own`) or the chosen ElevenLabs voice. */
  | { readonly type: "voice"; readonly own: boolean }
  /** ElevenLabs is out for the rest of the session. */
  | { readonly type: "stop"; readonly reason: string };

/**
 * `pending`: waiting for ElevenLabs, GPT-Live's audio held. `eleven`:
 * ElevenLabs is speaking it. `own`: GPT-Live's voice. `ended`: nothing more.
 */
type Phase = "pending" | "eleven" | "own" | "ended";

interface Answer {
  readonly id: number;
  phase: Phase;
  held: Array<string>;
  heldBytes: number;
  /** Its first output from GPT-Live. */
  firstAt: number | null;
  /** Text pieces given to ElevenLabs. */
  pushes: number;
  /** ElevenLabs has text of it not yet spoken. */
  busy: boolean;
  /** ElevenLabs started a request for it. */
  requested: boolean;
  /** Since when it has been first in line with a request out. */
  headSince: number | null;
  /** ElevenLabs audio pieces of it, and the count the last tick saw. */
  audio: number;
  seen: number;
  /** Since when ElevenLabs has been speaking it with nothing new. */
  stallSince: number | null;
}

export interface VoiceOut {
  readonly epoch: () => number;
  readonly gptAudio: (pcm: string, at: number, squelched: boolean) => Array<VoiceOutAction>;
  readonly gptText: (text: string, at: number, squelched: boolean) => Array<VoiceOutAction>;
  /** The person spoke or interrupted: everything held goes, ElevenLabs stops. */
  readonly personSpoke: () => Array<VoiceOutAction>;
  readonly elRequested: (answer: number, epoch: number) => Array<VoiceOutAction>;
  readonly elAudio: (pcm: string, answer: number, epoch: number) => Array<VoiceOutAction>;
  /** The phone got ElevenLabs audio of this answer: its held GPT-Live audio goes. */
  readonly elHeard: (answer: number) => Array<VoiceOutAction>;
  readonly elDrained: (answer: number, pushes: number, epoch: number) => Array<VoiceOutAction>;
  /** `fatal`: the key is refused or the quota spent, for the rest of the session. */
  readonly elFailed: (reason: string, fatal: boolean, epoch?: number) => Array<VoiceOutAction>;
  readonly tick: (at: number) => Array<VoiceOutAction>;
}

export const makeVoiceOut = (): VoiceOut => {
  let epoch = 0;
  let disabled = false;
  /** The phone was told the chosen voice when the session started. */
  let shownOwn = false;
  let lastOutputAt = Number.NEGATIVE_INFINITY;
  const fresh = (id: number): Answer => ({
    id,
    phase: disabled ? "own" : "pending",
    held: [],
    heldBytes: 0,
    firstAt: null,
    pushes: 0,
    busy: false,
    requested: false,
    headSince: null,
    audio: 0,
    seen: 0,
    stallSince: null,
  });
  let answers: Array<Answer> = [fresh(0)];
  const current = () => answers.at(-1)!;
  const find = (id: number) => answers.find((answer) => answer.id === id);
  const blocks = (answer: Answer) =>
    answer.phase === "pending" || (answer.phase === "eleven" && answer.busy);
  const take = (answer: Answer) => {
    const held = answer.held;
    answer.held = [];
    answer.heldBytes = 0;
    return held;
  };

  /** Audio for the phone, told first when its voice is not the one it heard last. */
  const play = (out: Array<VoiceOutAction>, pcm: string, heard?: number) => {
    const own = heard === undefined;
    if (own !== shownOwn) {
      shownOwn = own;
      out.push({ type: "voice", own });
    }
    out.push(own ? { type: "play", pcm } : { type: "play", pcm, heard });
  };

  /** Plays what is free to play, in answer order, and forgets settled answers. */
  const pump = (out: Array<VoiceOutAction>) => {
    for (const answer of answers) {
      if (answer.phase === "own") {
        for (const pcm of take(answer)) play(out, pcm);
        continue;
      }
      if (blocks(answer)) break;
    }
    while (answers.length > 1) {
      const first = answers[0]!;
      const settled =
        first.phase === "ended" ||
        (first.phase === "own" && first.held.length === 0) ||
        (first.phase === "eleven" && !first.busy) ||
        (first.phase === "pending" && first.firstAt === null);
      if (!settled) break;
      answers.shift();
    }
    return out;
  };

  /** Moves an answer out of ElevenLabs: its held audio if it had not started, else it ends. */
  const leave = (answer: Answer) => {
    if (answer.phase === "pending") answer.phase = "own";
    else if (answer.phase === "eleven") {
      take(answer);
      answer.phase = "ended";
    }
    answer.busy = false;
  };

  /**
   * ElevenLabs gave up on what it had: the answers it was given (`all`: every
   * answer kept) are GPT-Live's voice, in order. Its later events are stale.
   */
  const fallBack = (reason: string, all: boolean) => {
    epoch += 1;
    for (const answer of answers) if (all || answer.pushes > 0) leave(answer);
    return pump([{ type: "cancel", reason }]);
  };

  /** ElevenLabs is out: GPT-Live's voice from here on, every unstarted answer in order. */
  const disable = (reason: string) => {
    if (disabled) return [];
    disabled = true;
    for (const answer of answers) leave(answer);
    return pump([{ type: "stop", reason }]);
  };

  /** Output from GPT-Live: the answer it belongs to. */
  const output = (at: number) => {
    if (at - lastOutputAt > ANSWER_GAP_MS && current().firstAt !== null) {
      answers.push(fresh(current().id + 1));
    }
    lastOutputAt = at;
    const answer = current();
    answer.firstAt ??= at;
    return answer;
  };

  return {
    epoch: () => epoch,
    gptAudio: (pcm, at, squelched) => {
      // Dropped output belongs to the answer that was interrupted: it must
      // not start, or mark as GPT-Live's own, the answer that comes next.
      if (squelched) return [];
      const answer = output(at);
      if (answer.phase === "eleven" || answer.phase === "ended") return [];
      if (answer.heldBytes + pcm.length <= HELD_MAX_BYTES) {
        answer.held.push(pcm);
        answer.heldBytes += pcm.length;
      }
      if (answers.length > ANSWERS_KEPT) return fallBack("behind", true);
      return pump([]);
    },
    gptText: (text, at, squelched) => {
      if (text === "" || squelched) return [];
      const answer = output(at);
      if (answers.length > ANSWERS_KEPT) return fallBack("behind", true);
      if (answer.phase !== "pending" && answer.phase !== "eleven") return [];
      answer.pushes += 1;
      answer.busy = true;
      return [{ type: "speak", text, answer: answer.id }];
    },
    personSpoke: () => {
      epoch += 1;
      answers = [fresh(current().id + 1)];
      return [{ type: "cancel" }];
    },
    elRequested: (id, from) => {
      if (from !== epoch) return [];
      const answer = find(id);
      if (answer !== undefined) answer.requested = true;
      return [];
    },
    elAudio: (pcm, id, from) => {
      if (from !== epoch || disabled) return [];
      const answer = find(id);
      if (answer === undefined || answer.phase === "own" || answer.phase === "ended") return [];
      answer.audio += 1;
      // Earlier answers with no text left in ElevenLabs will get none: theirs first.
      for (const earlier of answers) {
        if (earlier === answer) break;
        if (earlier.phase === "pending" && !earlier.busy) earlier.phase = "own";
      }
      const out = pump([]);
      play(out, pcm, answer.id);
      return out;
    },
    elHeard: (id) => {
      const answer = find(id);
      if (disabled || answer?.phase !== "pending") return [];
      answer.phase = "eleven";
      take(answer);
      return pump([]);
    },
    elDrained: (id, pushes, from) => {
      if (from !== epoch) return [];
      const answer = find(id);
      if (answer !== undefined && answer.pushes === pushes) answer.busy = false;
      return pump([]);
    },
    elFailed: (reason, fatal, from) => {
      if (fatal) return disable(reason);
      // A failure of an answer that was already stopped leaves the next one alone.
      if (from !== undefined && from !== epoch) return [];
      return fallBack(reason, false);
    },
    tick: (at) => {
      if (disabled) return [];
      let earlierBusy = false;
      for (const answer of answers) {
        if (answer.phase === "eleven" && answer.busy && !earlierBusy) {
          // Speaking it, then nothing more: it ends there.
          if (answer.audio !== answer.seen) {
            answer.seen = answer.audio;
            answer.stallSince = at;
          }
          answer.stallSince ??= at;
          if (at - answer.stallSince > SLOW_MS) return fallBack("stalled", false);
        } else answer.stallSince = null;
        if (answer.phase === "pending") {
          if (answer.requested && answer.busy) {
            if (!earlierBusy) {
              answer.headSince ??= at;
              if (at - answer.headSince > SLOW_MS) return fallBack("slow", false);
            }
          } else if (answer.requested) {
            // ElevenLabs spoke all of it and the phone heard none (it was away): its own voice.
            answer.phase = "own";
          } else if (!answer.busy && answer.firstAt !== null && at - answer.firstAt > NO_TEXT_MS) {
            answer.phase = "own";
          }
        }
        if (blocks(answer)) earlierBusy = true;
      }
      return pump([]);
    },
  };
};
