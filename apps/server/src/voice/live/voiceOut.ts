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
 * - ElevenLabs failing, or not starting an answer's audio within `SLOW_MS`,
 *   makes the rest of the session GPT-Live's voice: every answer it had not
 *   started plays its held audio, oldest first; one it had started ends where
 *   ElevenLabs stopped, never a switch of voice mid-sentence or a repeat.
 */
export const ANSWER_GAP_MS = 1_000;
/** An answer with no text for ElevenLabs this long after its first output plays in GPT-Live's voice. */
export const NO_TEXT_MS = 1_500;
/** ElevenLabs not starting an answer's audio this long after it could: the session falls back. */
export const SLOW_MS = 2_500;
/** Answers kept at once; more means ElevenLabs is far behind, and the session falls back. */
export const ANSWERS_KEPT = 8;
/** GPT-Live audio held per answer (base64 of 24 kHz PCM16): 15 s; beyond it the newest is dropped. */
const HELD_MAX_BYTES = 15 * 64_000;

export type VoiceOutAction =
  /** `heard`: ElevenLabs audio of that answer; report `elHeard` once the phone got it. */
  | { readonly type: "play"; readonly pcm: string; readonly heard?: number }
  | { readonly type: "speak"; readonly text: string; readonly answer: number }
  | { readonly type: "cancel" }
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
  readonly elFailed: (reason: string) => Array<VoiceOutAction>;
  readonly tick: (at: number) => Array<VoiceOutAction>;
}

export const makeVoiceOut = (): VoiceOut => {
  let epoch = 0;
  let fallback = false;
  let lastOutputAt = Number.NEGATIVE_INFINITY;
  const fresh = (id: number): Answer => ({
    id,
    phase: fallback ? "own" : "pending",
    held: [],
    heldBytes: 0,
    firstAt: null,
    pushes: 0,
    busy: false,
    requested: false,
    headSince: null,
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

  /** Plays what is free to play, in answer order, and forgets settled answers. */
  const pump = (out: Array<VoiceOutAction>) => {
    for (const answer of answers) {
      if (answer.phase === "own") {
        for (const pcm of take(answer)) out.push({ type: "play", pcm });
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

  /** ElevenLabs is out: GPT-Live's voice from here on, every unstarted answer in order. */
  const fallBack = (reason: string) => {
    if (fallback) return [];
    fallback = true;
    for (const answer of answers) {
      if (answer.phase === "pending") answer.phase = "own";
      else if (answer.phase === "eleven") {
        take(answer);
        answer.phase = "ended";
      }
    }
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
      if (answers.length > ANSWERS_KEPT) return fallBack("behind");
      return pump([]);
    },
    gptText: (text, at, squelched) => {
      if (text === "" || squelched) return [];
      const answer = output(at);
      if (answers.length > ANSWERS_KEPT) return fallBack("behind");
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
      if (from !== epoch || fallback) return [];
      const answer = find(id);
      if (answer === undefined || answer.phase === "own" || answer.phase === "ended") return [];
      // Earlier answers with no text left in ElevenLabs will get none: theirs first.
      for (const earlier of answers) {
        if (earlier === answer) break;
        if (earlier.phase === "pending" && !earlier.busy) earlier.phase = "own";
      }
      const out = pump([]);
      out.push({ type: "play", pcm, heard: answer.id });
      return out;
    },
    elHeard: (id) => {
      const answer = find(id);
      if (fallback || answer?.phase !== "pending") return [];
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
    elFailed: (reason) => fallBack(reason),
    tick: (at) => {
      if (fallback) return [];
      let earlierBusy = false;
      for (const answer of answers) {
        if (answer.phase === "pending") {
          if (answer.requested && answer.busy) {
            if (!earlierBusy) {
              answer.headSince ??= at;
              if (at - answer.headSince > SLOW_MS) return fallBack("slow");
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
