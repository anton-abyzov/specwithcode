/**
 * Size and range limits shared by the command grammar and both wires. Kept in their own module so
 * `protocol.ts` and `commandLines.ts` can both read them without importing each other's values.
 */

/** One encoded helper record, JSON escapes and the trailing newline included. */
export const LIVE_AGENT_MAX_RECORD_BYTES = 4 * 1024 * 1024;
/** Longest edge of a captured frame; frames are never upscaled. */
export const LIVE_AGENT_MAX_FRAME_EDGE = 1280;
export const LIVE_AGENT_MAX_ELEMENTS = 150;
/** The model writes on a 0-1000 grid when the grant says `grid`. */
export const LIVE_AGENT_GRID = 1000;

export const LIVE_AGENT_MAX_COMMAND_LINE = 4096;
export const LIVE_AGENT_MAX_TYPE_TEXT = 2000;
/** `say` and `done` text: one line, so it encodes on the helper wire as it parsed. */
export const LIVE_AGENT_MAX_SAY_TEXT = 500;
export const LIVE_AGENT_MAX_OPEN_NAME = 200;
export const LIVE_AGENT_MAX_INK_LABEL = 60;
export const LIVE_AGENT_MAX_HANDOFF_TEXT = 2000;
/** The assistant's answer is shown and spoken as one `say` line, so it obeys the same rule. */
export const LIVE_AGENT_MAX_HANDOFF_ANSWER = LIVE_AGENT_MAX_SAY_TEXT;
/** Non-blank planner lines one turn may write; the parser rejects the next one and stops. */
export const LIVE_AGENT_MAX_TURN_LINES = 40;
/** Characters of planner text one turn may stream; the server ends the stream past it too. */
export const LIVE_AGENT_MAX_TURN_TEXT = 64 * 1024;
export const LIVE_AGENT_MAX_WAIT_MS = 5000;
export const LIVE_AGENT_MAX_SCROLL_PX = 6000;
/** Largest circle radius in frame pixels. */
export const LIVE_AGENT_MAX_INK_RADIUS = LIVE_AGENT_MAX_FRAME_EDGE / 2;
export const LIVE_AGENT_MAX_HISTORY_LINE = 600;
export const LIVE_AGENT_MAX_TEXT = 2000;

/**
 * How the helper posts typed text by events (round 3 review, R3-3): runs of at most 16 UTF-16
 * units, split at every line break or tab, which is pressed as its own key. Before each run after
 * the first it waits for the last one to pass its tap (up to 400 ms) and gives the app 60 ms.
 */
export const LIVE_AGENT_TYPING_RUN_UNITS = 16;
/** One run after the first, at worst: the tap wait, the app's settle time and the key events. */
export const LIVE_AGENT_TYPING_RUN_MS = 400 + 60 + 200 + 300 + 8;
/** A line break or tab: its key press and the tap wait after it. */
export const LIVE_AGENT_TYPING_BREAK_MS = 400 + 60 + 200 + 300 + 20 + 400 + 300;
/** The final tap wait after the last run. */
export const LIVE_AGENT_TYPING_TAIL_MS = 400;
/** The most typing one step may take at worst; longer text is refused before any of it posts. */
export const LIVE_AGENT_MAX_TYPING_MS = 60_000;

/** Hermes has no `Intl.Segmenter`; the desktop and the server do. */
const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
const graphemes =
  Segmenter === undefined ? null : new Segmenter(undefined, { granularity: "grapheme" });

/**
 * The worst-case time the helper needs to type `text` by events, from the runs it will actually
 * post. The act's reply deadline and the refusal of over-long text both use this one number.
 */
export function typingBudgetMs(text: string): number {
  if (graphemes === null) {
    // Each code point costs at most the more expensive of a run and a line break.
    return (
      [...text].length * Math.max(LIVE_AGENT_TYPING_RUN_MS, LIVE_AGENT_TYPING_BREAK_MS) +
      LIVE_AGENT_TYPING_TAIL_MS
    );
  }
  let ms = 0;
  let run = 0;
  let sent = false;
  const flush = () => {
    if (run === 0) return;
    ms += sent ? LIVE_AGENT_TYPING_RUN_MS : 508;
    sent = true;
    run = 0;
  };
  for (const { segment } of graphemes.segment(text)) {
    if (segment === "\n" || segment === "\r\n" || segment === "\t") {
      flush();
      ms += LIVE_AGENT_TYPING_BREAK_MS;
      sent = true;
      continue;
    }
    if (run > 0 && run + segment.length > LIVE_AGENT_TYPING_RUN_UNITS) flush();
    run += segment.length;
  }
  flush();
  return ms + LIVE_AGENT_TYPING_TAIL_MS;
}
