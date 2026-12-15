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
