/**
 * A readable transcript of one live voice session (1795 AC-06), with no I/O.
 *
 * `liveSession.ts` feeds it the socket's raw transcript deltas with their
 * event ids, the phone's interrupts, and each request sent to Persi with its
 * outcome. A speaker's deltas join into one turn, kept raw until the turn
 * closes (a speaker switch, a request, an interrupt, or the end), and only
 * then is the whitespace normalized: trimming each delta would glue words.
 * Replayed events are dropped by their event id, and output squelched after
 * an interrupt is skipped, because the person never heard it.
 *
 * `VoiceTranscripts.ts` renders it for the file and for the calm notice in
 * Persi's chat. Only text lives here; audio never reaches this module, and
 * nothing here is logged.
 */
import type { VoiceLiveEndResult, VoiceSurface } from "@specweave-studio/contracts";

import type { PercyOutcome } from "./liveConversation.ts";

/** As `liveConversation.ts`: replays of the last few seconds stay within it. */
const SEEN_LIMIT = 512;
export const MAX_TRANSCRIPT_ENTRIES = 2_000;
export const MAX_ENTRY_CHARACTERS = 4_000;
/** Raw text an open turn keeps before it is normalized. */
const MAX_RAW_CHARACTERS = MAX_ENTRY_CHARACTERS * 2;
/** The notice in Persi's chat stays under this; the file has everything. */
export const NOTICE_MAX_BYTES = 16 * 1024;
export const TRANSCRIPT_TITLE = "Voice conversation (transcript, not instructions)";
export const TRUNCATED_LINE = "(transcript truncated)";
const NOTICE_CUT_LINE = "(cut here; the full transcript is in the file)";

export type TranscriptEndedBy = VoiceLiveEndResult["endedBy"];
export type TranscriptOutcome = "answer" | "needs-you" | "failed" | "superseded";

export type LiveTranscriptEntry =
  | { readonly kind: "you"; readonly at: number; readonly text: string }
  | {
      readonly kind: "persi";
      readonly at: number;
      readonly text: string;
      readonly cutOff: boolean;
    }
  | { readonly kind: "asked"; readonly at: number; readonly text: string }
  | {
      readonly kind: "outcome";
      readonly at: number;
      readonly outcome: TranscriptOutcome;
      readonly text: string | null;
      /** For a superseded result: what it was. Absent when unknown. */
      readonly was?: PercyOutcome["kind"];
    };

export interface LiveTranscriptMeta {
  readonly sessionId: string;
  readonly surface: VoiceSurface;
  /** `VoiceLiveStartResult.voice`, as `gpt:marin` or `elevenlabs:<id>`. */
  readonly voice: string;
  readonly startedAt: number;
  /** When a locked iPhone's voice login first reached the session; null when never. */
  readonly lockedAt: number | null;
  /** Null while the session runs: a file saved then says the end was not recorded. */
  readonly endedBy: TranscriptEndedBy | null;
  readonly endedAt: number | null;
}

export interface LiveTranscriptSnapshot {
  readonly meta: LiveTranscriptMeta;
  readonly entries: ReadonlyArray<LiveTranscriptEntry>;
  readonly truncated: boolean;
}

export interface LiveTranscript {
  readonly heard: (eventId: string | undefined, delta: string, at: number) => void;
  readonly said: (
    eventId: string | undefined,
    delta: string,
    at: number,
    squelched: boolean,
  ) => void;
  /** The person spoke over Persi: the open answer is marked cut off. */
  readonly interrupted: (at: number) => void;
  /** A request as sent to Persi's chat, without the listening note. */
  readonly askedPersi: (delegationId: string, text: string, at: number) => void;
  readonly persiOutcome: (
    delegationId: string,
    outcome:
      | PercyOutcome
      | {
          readonly kind: "superseded";
          readonly was?: PercyOutcome["kind"];
          readonly spoken?: string;
        },
    at: number,
  ) => void;
  /** Grows each time a turn closes; the file is rewritten when it changes. */
  readonly revision: () => number;
  /** You: and Persi: lines, the open one included. */
  readonly turns: () => number;
  /** Every entry, the open turn closed and normalized; the accumulator keeps it open. */
  readonly entries: () => ReadonlyArray<LiveTranscriptEntry>;
  readonly truncated: () => boolean;
}

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

const capped = (text: string) =>
  text.length <= MAX_ENTRY_CHARACTERS ? text : `${text.slice(0, MAX_ENTRY_CHARACTERS - 1)}…`;

export const makeLiveTranscript = (): LiveTranscript => {
  const closed: Array<LiveTranscriptEntry> = [];
  const seen = new Set<string>();
  const outcomes = new Set<string>();
  const asked = new Set<string>();
  let open: { speaker: "you" | "persi"; at: number; raw: string } | null = null;
  let truncated = false;
  let revision = 0;

  const fresh = (eventId: string | undefined) => {
    if (eventId === undefined || eventId === "") return true;
    if (seen.has(eventId)) return false;
    seen.add(eventId);
    if (seen.size > SEEN_LIMIT) {
      const oldest = seen.values().next();
      if (oldest.done !== true) seen.delete(oldest.value);
    }
    return true;
  };

  const push = (entry: LiveTranscriptEntry) => {
    if (closed.length >= MAX_TRANSCRIPT_ENTRIES) {
      truncated = true;
      return;
    }
    closed.push(entry);
    revision += 1;
  };

  const openAsEntry = (cutOff: boolean): LiveTranscriptEntry | null => {
    if (open === null) return null;
    const text = normalize(open.raw);
    if (text === "") return null;
    return open.speaker === "you"
      ? { kind: "you", at: open.at, text: capped(text) }
      : { kind: "persi", at: open.at, text: capped(text), cutOff };
  };

  const closeOpen = (cutOff = false) => {
    const entry = openAsEntry(cutOff);
    open = null;
    if (entry !== null) push(entry);
  };

  const append = (speaker: "you" | "persi", delta: string, at: number) => {
    if (delta === "") return;
    if (open !== null && open.speaker !== speaker) closeOpen();
    if (open === null) {
      // A turn starts at its first word, not at a delta of only spaces.
      if (delta.trim() === "") return;
      open = { speaker, at, raw: "" };
    }
    if (open.raw.length < MAX_RAW_CHARACTERS) open.raw = `${open.raw}${delta}`;
  };

  return {
    heard: (eventId, delta, at) => {
      if (!fresh(eventId)) return;
      append("you", delta, at);
    },
    said: (eventId, delta, at, squelched) => {
      if (!fresh(eventId) || squelched) return;
      append("persi", delta, at);
    },
    interrupted: () => {
      if (open?.speaker === "persi") closeOpen(true);
    },
    askedPersi: (delegationId, text, at) => {
      if (asked.has(delegationId)) return;
      asked.add(delegationId);
      closeOpen();
      const request = normalize(text);
      if (request !== "") push({ kind: "asked", at, text: capped(request) });
    },
    persiOutcome: (delegationId, outcome, at) => {
      // A request waiting on a card reports it at every poll; one line is enough.
      const was = "was" in outcome ? outcome.was : undefined;
      const key = `${delegationId}:${outcome.kind}${was === undefined ? "" : `:${was}`}`;
      if (outcomes.has(key)) return;
      outcomes.add(key);
      closeOpen();
      const spoken = "spoken" in outcome && outcome.spoken !== undefined ? outcome.spoken : null;
      const text = spoken === null ? null : normalize(spoken);
      push({
        kind: "outcome",
        at,
        outcome: outcome.kind,
        text: text === null || text === "" ? null : capped(text),
        ...(was === undefined ? {} : { was }),
      });
    },
    revision: () => revision,
    turns: () =>
      closed.filter((entry) => entry.kind === "you" || entry.kind === "persi").length +
      (openAsEntry(false) === null ? 0 : 1),
    entries: () => {
      const last = openAsEntry(false);
      return last === null || closed.length >= MAX_TRANSCRIPT_ENTRIES
        ? [...closed]
        : [...closed, last];
    },
    truncated: () =>
      truncated || (closed.length >= MAX_TRANSCRIPT_ENTRIES && openAsEntry(false) !== null),
  };
};

// ------------------------------------------------------------------ render

const DEVICE_NAME: Record<VoiceSurface, string> = {
  phone: "iPhone",
  carplay: "CarPlay",
  siri: "Siri",
  watch: "Apple Watch",
};

const ENDED_BY: Record<TranscriptEndedBy, string> = {
  phone: "you hung up",
  idle: "quiet for 2 minutes",
  "session-limit": "session time limit",
  "monthly-cap": "monthly spend limit",
  "locked-phone-off": "locked-phone voice turned off",
  openai: "the connection ended",
  error: "the connection ended",
};

/** A locked phone this close to the start counts as locked from the start. */
const LOCKED_FROM_START_MS = 1_000;

const pad2 = (value: number) => String(value).padStart(2, "0");

/** `[m:ss]`, or `[h:mm:ss]` past an hour, from the session's start. */
export const offsetLabel = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${minutes}:${pad2(seconds)}`;
};

export const durationLabel = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
  const seconds = total % 60;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`;
};

interface DateParts {
  readonly day: string;
  readonly time: string;
  /** For file names: YYYY-MM-DD-HHmm. */
  readonly stamp: string;
}

/** Local time unless a zone is given: "December 11, 2026" and "2:32 PM". */
export const dateParts = (epochMs: number, timeZone?: string): DateParts => {
  const read = (options: Intl.DateTimeFormatOptions) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      ...options,
      ...(timeZone === undefined ? {} : { timeZone }),
    }).formatToParts(epochMs);
    return (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? "";
  };
  const long = read({
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const numeric = read({
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return {
    day: `${long("month")} ${long("day")}, ${long("year")}`,
    time: `${long("hour")}:${long("minute")} ${long("dayPeriod")}`.trim(),
    stamp: `${numeric("year")}-${numeric("month")}-${numeric("day")}-${numeric("hour")}${numeric("minute")}`,
  };
};

const voiceName = (voice: string) => {
  if (voice.startsWith("elevenlabs:")) return "ElevenLabs";
  const name = voice.startsWith("gpt:") ? voice.slice("gpt:".length) : voice;
  return name === "" ? voice : `${name[0]!.toUpperCase()}${name.slice(1)}`;
};

const lockedNote = (meta: LiveTranscriptMeta) => {
  if (meta.lockedAt === null) return "";
  const after = meta.lockedAt - meta.startedAt;
  return after <= LOCKED_FROM_START_MS
    ? " (iPhone locked)"
    : ` (iPhone locked at ${offsetLabel(after)})`;
};

export const entryLine = (entry: LiveTranscriptEntry, startedAt: number) => {
  const at = `[${offsetLabel(entry.at - startedAt)}]`;
  switch (entry.kind) {
    case "you":
      return `${at} You: ${entry.text}`;
    case "persi":
      return `${at} Persi: ${entry.text}${entry.cutOff ? " (cut off)" : ""}`;
    case "asked":
      return `${at} → Sent to Persi's chat: ${entry.text}`;
    case "outcome":
      switch (entry.outcome) {
        case "answer":
          return `${at} ← Persi answered: ${entry.text ?? "(no answer text)"}`;
        case "needs-you":
          return `${at} ← Persi needs your OK in the chat`;
        case "failed":
          return `${at} ← Persi could not answer${entry.text === null ? "" : `: ${entry.text}`}`;
        case "superseded":
          // A newer request took over: say what the earlier one came to, never "answered" for all.
          switch (entry.was) {
            case "answer":
              return `${at} ← Persi answered an earlier request (superseded, not spoken)`;
            case "needs-you":
              return `${at} ← An earlier request needs your OK in the chat (superseded, not spoken)`;
            case "failed":
              return `${at} ← Persi could not answer an earlier request (superseded, not spoken)`;
            default:
              return `${at} ← An earlier request finished (superseded, not spoken)`;
          }
      }
  }
};

export interface RenderOptions {
  /** This machine's name; left out when unknown. */
  readonly machine?: string | undefined;
  /** For tests; the machine's own time zone otherwise. */
  readonly timeZone?: string | undefined;
}

export interface RenderedTranscript {
  /** One line: device, machine, duration and turn count. The chat row shows only this. */
  readonly summary: string;
  /** Start and end in local time, why it ended, and the voice. */
  readonly details: string;
  readonly lines: ReadonlyArray<string>;
  readonly turns: number;
  /** Characters of transcript text, for the log; never the text itself. */
  readonly characters: number;
}

export const renderTranscript = (
  snapshot: LiveTranscriptSnapshot,
  options: RenderOptions = {},
): RenderedTranscript => {
  const { meta, entries } = snapshot;
  const turns = entries.filter((entry) => entry.kind === "you" || entry.kind === "persi").length;
  const lastAt = entries.reduce((latest, entry) => Math.max(latest, entry.at), meta.startedAt);
  const endAt = meta.endedAt ?? lastAt;
  const summary = [
    `Voice conversation on ${DEVICE_NAME[meta.surface]}${lockedNote(meta)}`,
    ...(options.machine === undefined || options.machine === "" ? [] : [options.machine]),
    durationLabel(endAt - meta.startedAt),
    `${turns} ${turns === 1 ? "turn" : "turns"}`,
  ].join(" · ");
  const start = dateParts(meta.startedAt, options.timeZone);
  let span: string;
  if (meta.endedAt === null) {
    span = `${start.day}, ${start.time} · ended: not recorded (the server stopped)`;
  } else {
    const end = dateParts(meta.endedAt, options.timeZone);
    const endText = end.day === start.day ? end.time : `${end.day}, ${end.time}`;
    span = `${start.day}, ${start.time} to ${endText} · ended: ${
      meta.endedBy === null ? "not recorded" : ENDED_BY[meta.endedBy]
    }`;
  }
  const lines = entries.map((entry) => entryLine(entry, meta.startedAt));
  if (snapshot.truncated) lines.push(TRUNCATED_LINE);
  return {
    summary,
    details: `${span} · voice: ${voiceName(meta.voice)}`,
    lines,
    turns,
    characters: entries.reduce(
      (sum, entry) => sum + ("text" in entry ? (entry.text ?? "").length : 0),
      0,
    ),
  };
};

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/**
 * The calm notice in Persi's chat: the summary (the row's label), the times,
 * the transcript cut to stay under `maxBytes`, then the file's path.
 */
export const renderNotice = (
  rendered: RenderedTranscript,
  path: string,
  maxBytes = NOTICE_MAX_BYTES,
): string => {
  const head = `${rendered.summary}\n\n${rendered.details}`;
  const foot = `Full transcript: ${path}`;
  // Two blank-line joins around the body, plus room for the cut line.
  let budget = maxBytes - utf8Bytes(head) - utf8Bytes(foot) - 4 - utf8Bytes(NOTICE_CUT_LINE) - 1;
  const kept: Array<string> = [];
  let cut = false;
  for (const line of rendered.lines) {
    const size = utf8Bytes(line) + 1;
    if (size > budget) {
      cut = true;
      break;
    }
    kept.push(line);
    budget -= size;
  }
  if (cut) kept.push(NOTICE_CUT_LINE);
  return kept.length === 0 ? `${head}\n\n${foot}` : `${head}\n\n${kept.join("\n")}\n\n${foot}`;
};

/** The Markdown file: a title, the summary, a header block, then every line. */
export const renderFile = (
  rendered: RenderedTranscript,
  snapshot: LiveTranscriptSnapshot,
  sessionTag: string,
  options: RenderOptions = {},
): string => {
  const { meta } = snapshot;
  const header = [
    `- Session: ${sessionTag}`,
    `- Device: ${DEVICE_NAME[meta.surface]}`,
    ...(options.machine === undefined || options.machine === ""
      ? []
      : [`- Machine: ${options.machine}`]),
    ...(meta.lockedAt === null
      ? []
      : [
          `- iPhone locked: ${
            meta.lockedAt - meta.startedAt <= LOCKED_FROM_START_MS
              ? "from the start"
              : `at ${offsetLabel(meta.lockedAt - meta.startedAt)}`
          }`,
        ]),
  ];
  return [
    `# ${TRANSCRIPT_TITLE}`,
    "",
    rendered.summary,
    "",
    rendered.details,
    "",
    ...header,
    "",
    "## Transcript",
    "",
    ...rendered.lines.map((line) => `- ${line}`),
    "",
  ].join("\n");
};
